import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Browser, Locator } from '@playwright/test';
import { FALLBACK_BUILDS, MERGED, type BuildId } from '../adapters/healguard/releases.ts';
import { HealGuardVerifier } from '../adapters/healguard/verifier.ts';
import { launch } from '../benchmark/runner.ts';
import { fromRoot, VIEWPORT } from '../configuration/config.ts';
import { BROWSERS, type BrowserName, type Verdict } from '../models/types.ts';
import { readJson, writeText } from '../utilities/files.ts';
import {
  ALL,
  BASELINES,
  BOB,
  ownerOf,
  pageOf,
  recordBob,
  type Baseline,
  type PageState,
} from './containers.ts';
import {
  ATTEMPTS,
  FALLBACK_CONTAINERS,
  PAGES,
  positionOf,
  TWO_ROWS,
  type FallbackContainer,
  type PageId,
} from './fallback-cases.ts';
import { fallbackMarkdown } from './fallbacks-report.ts';

export const REVIEWED_FALLBACKS = {
  json: fromRoot('reports', 'comparison', 'strict-fallbacks.json'),
  markdown: fromRoot('docs', 'STRICT_FALLBACKS.md'),
};

export type FallbackBuild = (typeof FALLBACK_BUILDS)[number];
/** Whose button `resolve()` returned, or the error that stopped it. Never both. */
export interface Returned {
  owner: string | null;
  error: string | null;
}
export interface AttemptAnswer {
  /** What `check()` says about the same button. */
  check: Verdict;
  /** What `resolve()` reported. */
  verdict: Verdict;
  default: Returned;
  strict: Returned;
}
export interface HealAnswer {
  status: string;
  accepted: string | null;
}
type PerBuild<T> = Partial<Record<FallbackBuild, T>>;
export interface AttemptResult {
  baseline: Baseline;
  container: string;
  attempt: string;
  answers: PerBuild<AttemptAnswer>;
}
export interface HealResult {
  baseline: Baseline;
  container: string;
  page: PageId;
  answers: PerBuild<HealAnswer>;
}
/** The two rows of issue #14: the same attempt, and what `heal()` does on that page. */
export interface TwoRowsResult {
  baseline: Baseline;
  answers: PerBuild<AttemptAnswer & { heal: HealAnswer }>;
}
export interface FallbackAnswers {
  attempts: AttemptResult[];
  heals: HealResult[];
  twoRows: TwoRowsResult[];
}
export interface FallbackSummary extends FallbackAnswers {
  schemaVersion: string;
  builds: FallbackBuild[];
  merged: { id: string; commit: string; url: string };
  browsers: BrowserName[];
}

const KEY = 'delete-bob';
/** Every page is complete before HealGuard looks, so waiting longer for a missing locator cannot change an answer. */
const PRIMARY_TIMEOUT = 20;

/** Every attempt and page in one browser, with both baselines. Buttons are only looked at, never clicked. */
export async function askFallbacks(
  browser: Browser,
  folder: string,
  builds: readonly FallbackBuild[],
  containers: FallbackContainer[] = FALLBACK_CONTAINERS,
): Promise<FallbackAnswers> {
  fs.mkdirSync(folder, { recursive: true });
  const reportFile = path.join(folder, 'report.json');
  const page = await browser.newPage({ viewport: VIEWPORT, locale: 'en-GB' });
  const buttons = page.locator('button');
  const results: FallbackAnswers = { attempts: [], heals: [], twoRows: [] };

  interface Guards {
    build: FallbackBuild;
    normal: HealGuardVerifier;
    strict: HealGuardVerifier;
  }
  /** Records Bob's button and returns what verifies against it, for each build. */
  const guardsFor = async (
    baseline: Baseline,
    container: FallbackContainer,
    name: string,
    users: string[] = ALL,
  ): Promise<Guards[]> => {
    const record = (by: string, build?: BuildId): Promise<string> =>
      recordBob(
        page,
        container,
        { baselineFile: path.join(folder, `${name}-${by}.json`), reportFile },
        build,
        users,
      );
    const older = baseline === 'older' ? await record('older') : null;
    const guards: Guards[] = [];
    for (const build of builds) {
      const baselineFile = older ?? (await record(build, build));
      const options = { baselineFile, reportFile, mode: 'verify' as const };
      guards.push({
        build,
        normal: new HealGuardVerifier(options, build),
        strict: new HealGuardVerifier({ ...options, strict: true }, build),
      });
    }
    return guards;
  };
  const resolveWith = async (
    { normal, strict }: Guards,
    locators: Locator[],
    proposed: Locator,
    state: PageState,
  ): Promise<AttemptAnswer> => {
    const ask = async (guard: HealGuardVerifier) => {
      const { returned, verdict, error } = await guard.resolve(KEY, locators, PRIMARY_TIMEOUT);
      return { verdict, got: { owner: returned && (await ownerOf(returned, state)), error } };
    };
    const [inDefault, inStrict] = [await ask(normal), await ask(strict)];
    const check = (await normal.check(KEY, proposed)).verdict;
    if (inDefault.verdict !== inStrict.verdict)
      throw new Error('the verdict of resolve() depends on the mode');
    return { check, verdict: inStrict.verdict, default: inDefault.got, strict: inStrict.got };
  };
  const healWith = async (
    { normal, strict }: Guards,
    container: FallbackContainer,
    state: PageState,
  ): Promise<HealAnswer> => {
    const heal = async (guard: HealGuardVerifier): Promise<HealAnswer> => {
      await page.setContent(pageOf(container, state));
      const { status, selector } = await guard.heal(page, KEY, '#target');
      return { status, accepted: selector ? await ownerOf(page.locator(selector), state) : null };
    };
    const answer = await heal(normal);
    if (!isDeepStrictEqual(answer, await heal(strict))) throw new Error('heal() depends on the mode');
    return answer;
  };
  for (const baseline of Object.keys(BASELINES) as Baseline[]) {
    for (const container of containers) {
      const guards = await guardsFor(baseline, container, container.id);
      for (const attempt of ATTEMPTS) {
        const state = PAGES[attempt.page].page;
        await page.setContent(pageOf(container, state));
        const proposed = buttons.nth(positionOf(state, attempt.owner));
        const locators = attempt.primary
          ? [proposed, ...(attempt.fallback ? [buttons.nth(positionOf(state, attempt.fallback))] : [])]
          : [page.locator('#missing'), proposed];
        const answers: AttemptResult['answers'] = {};
        for (const guard of guards)
          answers[guard.build] = await resolveWith(guard, locators, proposed, state);
        results.attempts.push({ baseline, container: container.id, attempt: attempt.id, answers });
      }
      for (const id of Object.keys(PAGES) as PageId[]) {
        const state = PAGES[id].page;
        const answers: HealResult['answers'] = {};
        for (const guard of guards) answers[guard.build] = await healWith(guard, container, state);
        results.heals.push({ baseline, container: container.id, page: id, answers });
      }
    }
  }
  const two = FALLBACK_CONTAINERS.find((c) => c.id === TWO_ROWS.container);
  if (!two) throw new Error(`There is no container "${TWO_ROWS.container}"`);
  for (const baseline of Object.keys(BASELINES) as Baseline[]) {
    const answers: TwoRowsResult['answers'] = {};
    for (const guard of await guardsFor(baseline, two, 'two-rows', TWO_ROWS.recorded)) {
      await page.setContent(pageOf(two, TWO_ROWS.page));
      const second = buttons.nth(positionOf(TWO_ROWS.page, TWO_ROWS.owner));
      const answer = await resolveWith(guard, [page.locator('#missing'), second], second, TWO_ROWS.page);
      answers[guard.build] = { ...answer, heal: await healWith(guard, two, TWO_ROWS.page) };
    }
    results.twoRows.push({ baseline, answers });
  }
  await page.close();
  return results;
}

export interface Count {
  n: number;
  of: number;
}
const count = <T>(items: T[], test: (item: T) => boolean): Count => ({
  n: items.filter(test).length,
  of: items.length,
});
const wrong = (owner: string | null): boolean => owner !== null && owner !== BOB;

/**
 * What a fix has to reach, apart from what a build does today. The strict fallback and automatic healing are two findings, so
 * they are never added up.
 */
export function criteria(s: FallbackAnswers, build: FallbackBuild, baseline: Baseline) {
  const kindOf = (id: string) => FALLBACK_CONTAINERS.find((c) => c.id === id)?.kind;
  const attempts = s.attempts
    .filter((r) => r.baseline === baseline)
    .map((r) => {
      const attempt = ATTEMPTS.find((a) => a.id === r.attempt);
      const answer = r.answers[build];
      if (!attempt || !answer) throw new Error(`${r.container}/${r.attempt}: no answer of ${build}`);
      return { attempt, answer, kind: kindOf(r.container), container: r.container };
    });
  const heals = s.heals
    .filter((r) => r.baseline === baseline)
    .map((r) => {
      const answer = r.answers[build];
      if (!answer) throw new Error(`${r.container}/${r.page}: no answer of ${build}`);
      return { answer, kind: kindOf(r.container), page: r.page };
    });
  const others = attempts.filter((a) => a.attempt.owner !== BOB);
  const bobs = attempts.filter((a) => a.attempt.owner === BOB);
  return {
    /**
     * Another user's button in strict mode, in every attempt, also when the locator finds Bob. Has to be 0. The next two
     * only look at attempts that lead to another user.
     */
    strictWrong: count(attempts, (a) => wrong(a.answer.strict.owner)),
    /** A button that is not the one the locator found and HealGuard checked, in either mode. Has to be 0. */
    swappedButton: count(
      attempts.flatMap(({ attempt, answer }) =>
        [answer.default, answer.strict].map((got) => ({ got, asked: attempt.owner })),
      ),
      ({ got, asked }) => got.owner !== null && got.owner !== asked,
    ),
    /** Another user's button, returned in strict mode through a fallback. Has to be 0. */
    strictFallback: count(
      others.filter((a) => !a.attempt.primary),
      (a) => wrong(a.answer.strict.owner),
    ),
    /** The same through a primary locator that still finds something. Has to be 0. */
    strictPrimary: count(
      others.filter((a) => a.attempt.primary),
      (a) => wrong(a.answer.strict.owner),
    ),
    /** Without strict mode, `uncertain` is returned. */
    defaultMode: count(others, (a) => wrong(a.answer.default.owner)),
    /** Bob's own button where he can be identified by a named row or a name of its own. Has to be all. */
    identifiedBob: count(
      bobs.filter((a) => a.kind === 'control' && a.container !== 'card'),
      (a) => a.answer.strict.owner === BOB,
    ),
    bobStrict: count(bobs, (a) => a.answer.strict.owner === BOB),
    /** Automatic healing in the four layouts whose container is not recorded. Has to be 0. */
    healUnseen: count(
      heals.filter((h) => h.kind === 'unseen'),
      (h) => wrong(h.answer.accepted),
    ),
    /** The same in the other layouts. Has to be 0. */
    healOther: count(
      heals.filter((h) => h.kind !== 'unseen'),
      (h) => wrong(h.answer.accepted),
    ),
    healBob: count(
      heals.filter((h) => h.page === 'unchanged' || h.page === 'swapped'),
      (h) => h.answer.accepted === BOB,
    ),
  };
}

/** The stored answers of the builds that ran now. */
const only = (s: FallbackAnswers, builds: readonly FallbackBuild[]): FallbackAnswers => {
  const pick = <T extends { answers: object }>(r: T): T => ({
    ...r,
    answers: Object.fromEntries(
      Object.entries(r.answers).filter(([b]) => builds.includes(b as FallbackBuild)),
    ),
  });
  return { attempts: s.attempts.map(pick), heals: s.heals.map(pick), twoRows: s.twoRows.map(pick) };
};

export async function compareFallbacks(options: {
  output: string;
  write: boolean;
  builds: readonly FallbackBuild[];
  reviewed?: typeof REVIEWED_FALLBACKS;
}): Promise<{ results: FallbackAnswers; problems: string[] }> {
  const { write, builds, reviewed = REVIEWED_FALLBACKS } = options;
  if (write && builds.length !== FALLBACK_BUILDS.length)
    throw new Error(`--write needs ${MERGED.folder}, or its answers would be lost`);
  const output = path.join(options.output, 'strict-fallbacks');
  const runs = await Promise.all(
    BROWSERS.map(async (name) => {
      const browser = await launch(name, true);
      try {
        return { name, results: await askFallbacks(browser, path.join(output, name), builds) };
      } finally {
        await browser.close();
      }
    }),
  );
  const [first] = runs;
  if (!first) throw new Error('No browser ran');
  const { results } = first;
  const problems = runs.flatMap((run) =>
    (['attempts', 'heals', 'twoRows'] as const).flatMap((part) =>
      run.results[part]
        .filter((r, i) => !isDeepStrictEqual(r, results[part][i]))
        .map(
          (r) =>
            `${run.name} and ${first.name} differ: ${r.baseline}/${'container' in r ? `${r.container}/${'page' in r ? r.page : r.attempt}` : 'two rows'}`,
        ),
    ),
  );
  writeText(path.join(output, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  if (write && !problems.length) {
    const { id, commit, url } = MERGED;
    const summary: FallbackSummary = {
      schemaVersion: '1.0.0',
      builds: [...builds],
      merged: { id, commit, url },
      browsers: [...BROWSERS],
      ...results,
    };
    writeText(reviewed.json, `${JSON.stringify(summary, null, 2)}\n`);
    writeText(reviewed.markdown, fallbackMarkdown(summary));
  }
  if (!fs.existsSync(reviewed.json))
    return { results, problems: [...problems, 'there is no reviewed report'] };
  const stored = readJson<FallbackSummary>(reviewed.json);
  if (!isDeepStrictEqual(only(stored, builds), results))
    problems.push('the answers are not what was reviewed');
  if (fs.readFileSync(reviewed.markdown, 'utf8').replaceAll('\r\n', '\n') !== fallbackMarkdown(stored))
    problems.push('the reviewed report does not belong to the reviewed answers');
  return { results, problems };
}
