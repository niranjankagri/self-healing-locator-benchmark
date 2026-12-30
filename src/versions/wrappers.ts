import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { launch } from '../benchmark/runner.ts';
import { fromRoot } from '../configuration/config.ts';
import type { BrowserName, Classification, Verdict } from '../models/types.ts';
import { readJson, writeText } from '../utilities/files.ts';
import { REVIEWED as REVIEWED_VERSIONS } from './command.ts';
import {
  MESSAGE_SETS,
  MessageBench,
  messageChecksum,
  messageManifest,
  messageTruths,
  type MessageSet,
} from './messages.ts';
import { ruleEffect, RULES, wouldReject, type RuleEffect, type RuleId } from './rules.ts';
import type { VersionSummary } from './summary.ts';
import { RELEASES, type MessageResult, type PerRelease, type ReleaseId } from './types.ts';
import { wrapperMarkdown } from './wrappers-report.ts';

export const REVIEWED_WRAPPERS = {
  json: fromRoot('reports', 'comparison', 'message-wrappers.json'),
  markdown: fromRoot('docs', 'WRAPPER_BENCHMARK.md'),
};
export const WRAPPER_BROWSERS: BrowserName[] = ['chromium', 'firefox', 'webkit'];
export const MODES = ['default', 'strict'] as const;
export type Mode = (typeof MODES)[number];
export type SetOrAll = MessageSet | 'all';

/** One proposal in one browser: the answers, and whether each mode really stopped the test. */
export interface WrapperRow extends MessageResult {
  set: MessageSet;
  stopped: Record<Mode, PerRelease<boolean>>;
}

interface Side {
  total: number;
  accepted: number;
  uncertain: number;
  rejected: number;
}
export interface WrapperOutcome {
  wrong: Side;
  right: Side;
  /** Counted from what HealGuard did in each mode, not derived from the verdict. */
  modes: Record<Mode, { wrongPassed: number; rightStopped: number }>;
}

export interface WrapperSummary {
  schemaVersion: string;
  releases: ReleaseId[];
  browsers: BrowserName[];
  sets: { name: MessageSet; repairs: number; sha256: string }[];
  outcomes: Record<SetOrAll, PerRelease<WrapperOutcome>>;
  /** Simulated on the uncertain answers of 1.1.0, each rule on its own. */
  rules: Record<RuleId, Record<SetOrAll, RuleEffect>>;
  results: (Omit<WrapperRow, 'input'> & {
    truth: Classification;
    controls: number | null;
    rules: Record<RuleId, boolean>;
  })[];
}

export function summariseWrappers(
  rows: WrapperRow[],
  truths: Map<string, Classification>,
  browsers: BrowserName[],
): WrapperSummary {
  const truthOf = (id: string): Classification => {
    const truth = truths.get(id);
    if (!truth) throw new Error(`${id}: no label`);
    return truth;
  };
  const inSet = (set: SetOrAll): WrapperRow[] => rows.filter((r) => set === 'all' || r.set === set);
  const bySet = <T>(value: (own: WrapperRow[]) => T): Record<SetOrAll, T> =>
    Object.fromEntries((['all', ...MESSAGE_SETS] as const).map((s) => [s, value(inSet(s))])) as Record<
      SetOrAll,
      T
    >;
  const outcome = (own: WrapperRow[], release: ReleaseId): WrapperOutcome => {
    const wrong = own.filter((r) => truthOf(r.caseId) === 'incorrect');
    const right = own.filter((r) => truthOf(r.caseId) === 'correct');
    const side = (part: WrapperRow[]): Side => {
      const count = (v: Verdict): number => part.filter((r) => r.answers[release].verdict === v).length;
      return {
        total: part.length,
        accepted: count('same'),
        uncertain: count('uncertain'),
        rejected: count('different'),
      };
    };
    const mode = (m: Mode) => ({
      wrongPassed: wrong.filter((r) => !r.stopped[m][release]).length,
      rightStopped: right.filter((r) => r.stopped[m][release]).length,
    });
    return {
      wrong: side(wrong),
      right: side(right),
      modes: { default: mode('default'), strict: mode('strict') },
    };
  };
  return {
    schemaVersion: '1.0.0',
    releases: [...RELEASES],
    browsers,
    sets: MESSAGE_SETS.map((name) => ({ name, repairs: inSet(name).length, sha256: messageChecksum(name) })),
    outcomes: bySet((own) => ({ '1.0.0': outcome(own, '1.0.0'), '1.1.0': outcome(own, '1.1.0') })),
    rules: Object.fromEntries(
      RULES.map((rule) => [rule, bySet((own) => ruleEffect(rule, own, truths))]),
    ) as WrapperSummary['rules'],
    results: rows.map(({ input, ...row }) => ({
      ...row,
      truth: truthOf(row.caseId),
      controls: input.after.controls,
      rules: { A: wouldReject('A', input) === true, B: wouldReject('B', input) === true },
    })),
  };
}

/** Every proposal of every set in one browser, in both modes and with both releases. */
async function collect(name: BrowserName, output: string, repeats: number) {
  const problems: string[] = [];
  const rows: WrapperRow[] = [];
  const browser = await launch(name, true);
  try {
    for (const set of MESSAGE_SETS) {
      const folder = path.join(output, name, set);
      fs.mkdirSync(folder, { recursive: true });
      const benches = {
        default: await MessageBench.open(browser, folder, { set }),
        strict: await MessageBench.open(browser, folder, { set, strict: true }),
      };
      for (const pair of messageManifest(set).pairs) {
        let first: WrapperRow[] | null = null;
        for (let repeat = 1; repeat <= repeats; repeat++) {
          const normal = await benches.default.run(pair);
          const strict = await benches.strict.run(pair);
          problems.push(...[...normal.problems, ...strict.problems].map((p) => `${name}: ${p}`));
          if (!isDeepStrictEqual(normal.results, strict.results)) {
            problems.push(`${name}: ${pair.id}: the modes give different verdicts`);
          }
          const now = normal.results.map((result): WrapperRow => {
            const stopped = [normal.stopped.get(result.caseId), strict.stopped.get(result.caseId)];
            if (!stopped[0] || !stopped[1]) throw new Error(`${result.caseId} was not checked in both modes`);
            return { ...result, set, stopped: { default: stopped[0], strict: stopped[1] } };
          });
          first ??= now;
          if (!isDeepStrictEqual(first, now)) problems.push(`${name}: ${pair.id}: repeat ${repeat} differs`);
        }
        rows.push(...(first ?? []));
      }
      await benches.default.close();
      await benches.strict.close();
    }
  } finally {
    await browser.close();
  }
  return { name, rows, problems };
}

/** The first set was published before. Its answers must stay what they were. */
export function publishedProblems(
  summary: WrapperSummary,
  published: VersionSummary['synthetic']['results'],
): string[] {
  const facts = (r: { answers: object; truth: string; rules: object }) => [r.answers, r.truth, r.rules];
  const now = summary.results.filter((r) => r.set === 'message-wrappers');
  return [
    ...(now.length === published.length ? [] : ['the published set has another number of repairs']),
    ...now.flatMap((r) => {
      const old = published.find((p) => p.caseId === r.caseId);
      return old && isDeepStrictEqual(facts(old), facts(r)) ? [] : [`${r.caseId} is not as published`];
    }),
  ];
}

export async function compareWrappers(options: {
  repeats: number;
  output: string;
  write: boolean;
  reviewed?: typeof REVIEWED_WRAPPERS;
}): Promise<{ summary: WrapperSummary; problems: string[] }> {
  const output = path.join(options.output, 'message-wrappers');
  fs.rmSync(output, { recursive: true, force: true });
  const runs = await Promise.all(WRAPPER_BROWSERS.map((b) => collect(b, output, options.repeats)));
  const [reference] = runs;
  if (!reference) throw new Error('No browser');
  const problems = runs.flatMap((r) => r.problems);
  for (const { name, rows } of runs) {
    for (const row of rows) {
      const other = reference.rows.find((r) => r.caseId === row.caseId);
      if (!isDeepStrictEqual(other, row))
        problems.push(`${row.caseId}: ${name} is not like ${reference.name}`);
    }
  }
  // Every answer exists now, so the labels may be read
  const truths = new Map(
    MESSAGE_SETS.flatMap((s) => messageTruths(s).truths.map((t) => [t.caseId, t.classification] as const)),
  );
  const summary = summariseWrappers(reference.rows, truths, WRAPPER_BROWSERS);
  problems.push(
    ...publishedProblems(summary, readJson<VersionSummary>(REVIEWED_VERSIONS.json).synthetic.results),
  );
  const files = { json: `${JSON.stringify(summary, null, 2)}\n`, markdown: wrapperMarkdown(summary) };
  writeText(path.join(output, 'summary.json'), files.json);
  writeText(path.join(output, 'report.md'), files.markdown);
  const reviewed = options.reviewed ?? REVIEWED_WRAPPERS;
  if (options.write && !problems.length) {
    writeText(reviewed.json, files.json);
    writeText(reviewed.markdown, files.markdown);
  }
  for (const part of ['json', 'markdown'] as const) {
    const stored = fs.existsSync(reviewed[part])
      ? fs.readFileSync(reviewed[part], 'utf8').replaceAll('\r\n', '\n')
      : null;
    if (stored !== files[part]) problems.push(`the reviewed ${part} is not what this run gives`);
  }
  return { summary, problems };
}
