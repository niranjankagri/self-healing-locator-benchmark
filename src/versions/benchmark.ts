import { isDeepStrictEqual } from 'node:util';
import { RELEASES, type PerRelease, type ReleaseId } from '../adapters/healguard/releases.ts';
import { gateProblems, verdictsOf, type ReviewedVerdicts } from '../benchmark/gates.ts';
import type { Decision } from '../metrics/metrics.ts';
import {
  BROWSERS,
  type BrowserName,
  type Classification,
  type DatasetName,
  type Execution,
  type HealExecution,
  type RunResults,
} from '../models/types.ts';
import { evaluate, type HealOutcome } from '../reporting/evaluate.ts';

/** How often a strategy decided what, for right and wrong repairs. */
export type Tally = Record<Classification, Partial<Record<Decision, number>>>;

export interface CaseChange {
  caseId: string;
  dataset: DatasetName;
  truth: Classification;
  /** What is not the same: a verdict, or only the words that explain it. */
  fields: string[];
  before: string;
  after: string;
}
export interface HealChange {
  lookupId: string;
  dataset: DatasetName;
  fields: string[];
  before: HealOutcome;
  after: HealOutcome;
}

/** Both releases on the complete benchmark in one browser. */
export interface BrowserComparison {
  /** Part of the result: WebKit gives a clicked button the focus on Linux, and not on Windows. */
  platform: string;
  cases: number;
  lookups: number;
  /** D: identity alone. E: identity and effect. */
  strategies: Record<'D' | 'E', Record<'all' | 'healenium', PerRelease<Tally>>>;
  effects: PerRelease<Partial<Record<string, number>>>;
  heals: PerRelease<Partial<Record<HealOutcome, number>>>;
  caseChanges: CaseChange[];
  healChanges: HealChange[];
  /** Every verdict of 1.1.0, as the reviewed verdicts of 1.0.0 are kept. */
  verdicts: ReviewedVerdicts;
}
export type BenchmarkComparison = Partial<Record<BrowserName, BrowserComparison>>;

/** Datasets whose proposals come from Healenium itself. */
const REAL_HEALS: DatasetName[] = ['original', 'healenium-extended'];

/** Text positions depend on fonts and only word one reason. The benchmark leaves them out of baseline checks too. */
const withoutBox = (fingerprint: object | null | undefined): object => ({ ...fingerprint, box: undefined });

export const caseAnswer = (e: Execution) => ({
  identity: e.identity?.verdict ?? e.status,
  'identity reasons': e.identity?.reasons ?? [],
  'identity kind': e.identity?.kind ?? null,
  'identity score': e.identity?.score ?? null,
  effect: e.effect?.verdict ?? e.effect?.status ?? 'none',
  'effect reasons': e.effect?.reasons ?? [],
  payload: e.payload.verdict,
});
export const healAnswer = (h: HealExecution) => ({
  status: h.decision?.status ?? h.status,
  element: h.acceptedPath,
  locator: h.decision?.suggestedLocator ?? null,
  explanation: h.decision?.explanation ?? null,
  candidates: h.decision?.candidates ?? [],
});

const differing = (a: object, b: object): string[] =>
  Object.keys(a).filter((k) => !isDeepStrictEqual(a[k as keyof typeof a], b[k as keyof typeof b]));

/** Every repeat has to give the first answer again. */
function unstable<T extends { repeat: number }>(
  records: T[],
  id: (r: T) => string,
  answer: (r: T) => object,
): string[] {
  const first = new Map(records.filter((r) => r.repeat === 1).map((r) => [id(r), answer(r)]));
  return [...new Set(records.filter((r) => !isDeepStrictEqual(answer(r), first.get(id(r)))).map(id))];
}

/** Reasons why the two runs cannot be compared at all. */
export function runProblems(browser: BrowserName, runs: PerRelease<RunResults>, output: string): string[] {
  const problems: string[] = [];
  const [a, b] = [runs['1.0.0'], runs['1.1.0']];
  for (const release of RELEASES) {
    const { manifest, executions, heals } = runs[release];
    const name = `${browser}, ${release}`;
    problems.push(...gateProblems(runs[release], output, false).map((p) => `${name}: ${p}`));
    if (manifest.dependencies.healguard !== release) {
      problems.push(`${name}: the run used HealGuard ${manifest.dependencies.healguard}`);
    }
    if (manifest.browser.name !== browser) problems.push(`${name}: the run used ${manifest.browser.name}`);
    const changing = [
      ...unstable(executions, (e) => e.caseId, caseAnswer),
      ...unstable(heals, (h) => `heal ${h.dataset}/${h.lookupId}`, healAnswer),
    ];
    problems.push(...changing.map((id) => `${name}: ${id} does not give the same answer in every repeat`));
  }
  if (a.manifest.browser.version !== b.manifest.browser.version) {
    problems.push(`${browser}: the runs used two browser versions`);
  }
  if (a.manifest.platform !== b.manifest.platform) {
    problems.push(`${browser}: the runs were made on ${a.manifest.platform} and ${b.manifest.platform}`);
  }
  if (!isDeepStrictEqual(a.manifest.datasets, b.manifest.datasets)) {
    problems.push(`${browser}: the runs used other datasets`);
  }
  const caseIds = (run: RunResults): string[] => run.cases.map((c) => c.id);
  const healed = (run: RunResults): string[] => firstHeals(run).map((h) => `${h.dataset}/${h.lookupId}`);
  if (!isDeepStrictEqual(caseIds(a), caseIds(b)) || !isDeepStrictEqual(healed(a), healed(b))) {
    problems.push(`${browser}: the runs have other cases or lookups`);
  }
  const later = new Map(firstExecutions(b).map((e) => [e.caseId, e]));
  const moved: string[] = [];
  for (const e of firstExecutions(a)) {
    const other = later.get(e.caseId);
    const facts = (x: Execution | undefined) => [
      x?.proposedPath,
      withoutBox(x?.identity?.baseline),
      withoutBox(x?.identity?.actual),
      x?.effect?.baseline ?? null,
    ];
    if (!isDeepStrictEqual(facts(e), facts(other))) moved.push(e.caseId);
  }
  if (moved.length) {
    problems.push(
      `${browser}: not the same element with the same baseline in both runs: ${moved.join(', ')}`,
    );
  }
  return problems;
}

const firstExecutions = (run: RunResults): Execution[] => run.executions.filter((e) => e.repeat === 1);
const firstHeals = (run: RunResults): HealExecution[] => run.heals.filter((h) => h.repeat === 1);

function count<T extends string>(values: T[]): Partial<Record<T, number>> {
  const counts: Partial<Record<T, number>> = {};
  for (const v of [...values].sort()) counts[v] = (counts[v] ?? 0) + 1;
  return counts;
}

/** Pure: the same two runs always give the same comparison. */
export function compareRuns(runs: PerRelease<RunResults>): BrowserComparison {
  const [old, now] = [runs['1.0.0'], runs['1.1.0']];
  const each = <T>(read: (release: ReleaseId) => T): PerRelease<T> => ({
    '1.0.0': read('1.0.0'),
    '1.1.0': read('1.1.0'),
  });
  const summaries = each((r) => evaluate(runs[r]));
  const tally = (strategy: 'D' | 'E', datasets: DatasetName[] | null) =>
    each((r) => {
      const rows = summaries[r].rows.filter(
        (row) => row.strategy === strategy && (!datasets || datasets.includes(row.dataset)),
      );
      const of = (truth: Classification) =>
        count(rows.filter((row) => row.truth === truth).map((row) => row.decision));
      return { correct: of('correct'), incorrect: of('incorrect') };
    });

  const truths = new Map(old.truths.map((t) => [t.caseId, t.classification]));
  const verdicts = each((r) => verdictsOf(runs[r]));
  const later = new Map(firstExecutions(now).map((e) => [e.caseId, e]));
  const caseChanges = firstExecutions(old).flatMap((e): CaseChange[] => {
    const after = later.get(e.caseId);
    const truth = truths.get(e.caseId);
    if (!after || !truth) throw new Error(`${e.caseId}: not in both runs`);
    const fields = differing(caseAnswer(e), caseAnswer(after));
    if (!fields.length) return [];
    const line = (r: ReleaseId): string => verdicts[r].cases[e.caseId] ?? '';
    return [
      { caseId: e.caseId, dataset: e.dataset, truth, fields, before: line('1.0.0'), after: line('1.1.0') },
    ];
  });

  const key = (h: { dataset: string; lookupId: string }): string => `${h.dataset}/${h.lookupId}`;
  const laterHeals = new Map(firstHeals(now).map((h) => [key(h), h]));
  const outcomes = each((r) => new Map(summaries[r].healRows.map((h) => [key(h), h.outcome])));
  const healChanges = firstHeals(old).flatMap((h): HealChange[] => {
    const after = laterHeals.get(key(h));
    const [was, is] = [outcomes['1.0.0'].get(key(h)), outcomes['1.1.0'].get(key(h))];
    if (!after || !was || !is) throw new Error(`${key(h)}: not healed in both runs`);
    const fields = differing(healAnswer(h), healAnswer(after));
    return fields.length || was !== is
      ? [{ lookupId: h.lookupId, dataset: h.dataset, fields, before: was, after: is }]
      : [];
  });

  return {
    platform: old.manifest.platform,
    cases: old.cases.length,
    lookups: firstHeals(old).length,
    strategies: {
      D: { all: tally('D', null), healenium: tally('D', REAL_HEALS) },
      E: { all: tally('E', null), healenium: tally('E', REAL_HEALS) },
    },
    effects: each((r) => count(firstExecutions(runs[r]).map((e) => caseAnswer(e).effect))),
    heals: each((r) => count(summaries[r].healRows.map((h) => h.outcome))),
    caseChanges,
    healChanges,
    verdicts: verdicts['1.1.0'],
  };
}

/** Cases and lookups where 1.1.0 does not say the same in every browser. */
export function browserDifferences(all: BenchmarkComparison): { id: string; answers: string[] }[] {
  const present = BROWSERS.flatMap((b) => {
    const own = all[b];
    return own ? [own.verdicts] : [];
  });
  return (['cases', 'heals'] as const).flatMap((kind) =>
    Object.keys(present[0]?.[kind] ?? {}).flatMap((id) => {
      const answers = present.map((v) => v[kind][id] ?? 'missing');
      return new Set(answers).size > 1 ? [{ id, answers }] : [];
    }),
  );
}
