import { classify, computeMetrics, type Decision, type Metrics } from '../metrics/metrics.ts';
import type { CaseInput, Classification, GroundTruth, Verdict } from '../models/types.ts';
import {
  STATUS,
  type Comparison,
  type ErrorLists,
  type ExternalEntry,
  type ExternalFormat,
  type Reference,
  type Relation,
  type ScenarioComparison,
  type Side,
  type Submission,
} from './model.ts';

const DECISION: Record<Verdict, Decision> = { same: 'accept', different: 'reject', uncertain: 'uncertain' };
const VERDICTS = Object.keys(DECISION) as Verdict[];

const side = (truth: Classification, verdict: Verdict, reasons: string[]): Side => ({
  verdict,
  outcome: classify(truth, DECISION[verdict]),
  reasons,
});

const isRight = (s: Side): boolean => s.outcome === 'TP' || s.outcome === 'TN';

/** The one verdict the entries of a scenario agree on, or why there is none. */
function settle(entries: ExternalEntry[]): { entry: ExternalEntry | null; note: string | null } {
  if (!entries.length) return { entry: null, note: 'not in the external results' };
  const verdicts = entries.filter((e) => e.state === 'verified');
  const distinct = [...new Set(verdicts.map((e) => e.verdict))];
  if (distinct.length > 1) {
    return { entry: null, note: `the external results contradict each other: ${distinct.join(', ')}` };
  }
  if (verdicts[0]) return { entry: verdicts[0], note: null };
  return entries.some((e) => e.state === 'recorded-only')
    ? { entry: null, note: 'the element was only recorded, not checked' }
    : { entry: null, note: 'the external evaluation gave no verdict' };
}

function relate(benchmark: Side, external: Side | null): Relation {
  if (!external) return 'not-compared';
  if (benchmark.verdict === external.verdict) return 'agree';
  return benchmark.verdict === 'uncertain' || external.verdict === 'uncertain' ? 'certainty' : 'opposite';
}

const metricsOf = (rows: ScenarioComparison[], pick: (r: ScenarioComparison) => Side | null): Metrics =>
  computeMetrics(
    rows.flatMap((r) => {
      const s = pick(r);
      return s ? [{ truth: r.truth, decision: DECISION[s.verdict] }] : [];
    }),
  );

function errorsOf(rows: ScenarioComparison[], pick: (r: ScenarioComparison) => Side | null): ErrorLists {
  const ids = (test: (s: Side, r: ScenarioComparison) => boolean): string[] =>
    rows
      .filter((r) => {
        const s = pick(r);
        return s !== null && test(s, r);
      })
      .map((r) => r.scenarioId);
  return {
    falsePositives: ids((s) => s.outcome === 'FP'),
    missed: ids((s) => s.outcome === 'FN'),
    undecidedWrong: ids((s, r) => s.outcome === 'uncertain' && r.truth === 'incorrect'),
  };
}

/** Facts that differ between the two evaluations. Reported, never used to change a verdict. */
function conditions(reference: Reference, submission: Submission): string[] {
  const { run } = reference;
  const notes: string[] = [];
  const ours = run.dependencies.healguard;
  if (submission.tool && submission.tool.version !== ours) {
    notes.push(`HealGuard ${submission.tool.version} instead of ${ours}`);
  }
  if (submission.tool?.commit) notes.push(`HealGuard built from commit ${submission.tool.commit}`);
  const browser = submission.environment?.browser;
  const own = `${run.browser.name} ${run.browser.version}`;
  if (!browser) notes.push('the external browser is not known');
  else if (browser.toLowerCase() !== own) notes.push(`browser ${browser} instead of ${own}`);
  return notes;
}

export interface ComparisonInput {
  submission: Submission;
  reference: Reference;
  cases: CaseInput[];
  truths: GroundTruth[];
  external: { format: ExternalFormat; byScenario: Map<string, ExternalEntry[]> } | null;
}

export function compareResults(input: ComparisonInput): Comparison {
  const { submission, reference, external } = input;
  const cases = new Map(input.cases.map((c) => [c.id, c]));
  const truths = new Map(input.truths.map((t) => [t.caseId, t.classification]));

  const scenarios = reference.scenarios.map((own): ScenarioComparison => {
    const truth = truths.get(own.scenarioId);
    const title = cases.get(own.scenarioId)?.title;
    if (!truth || !title) throw new Error(`${own.scenarioId} is in the reference but not in the dataset`);
    const entries = external?.byScenario.get(own.scenarioId) ?? [];
    const { entry, note } = settle(entries);
    const benchmark = side(truth, own.verdict, own.reasons);
    const theirs = entry?.verdict ? side(truth, entry.verdict, entry.reasons) : null;
    const decided = theirs !== null && isRight(benchmark) !== isRight(theirs);
    return {
      scenarioId: own.scenarioId,
      title,
      truth,
      benchmark,
      external: theirs,
      observations: entries.length,
      relation: relate(benchmark, theirs),
      sameReasons: theirs && theirs.reasons.join('\n') === benchmark.reasons.join('\n'),
      supportedByLabel: decided ? (isRight(benchmark) ? 'benchmark' : 'external') : null,
      note: external ? note : null,
    };
  });

  const common = scenarios.filter((s) => s.external);
  const count = (relation: Relation): number => scenarios.filter((s) => s.relation === relation).length;
  const cell = (ours: Verdict, theirs: Verdict): number =>
    common.filter((s) => s.benchmark.verdict === ours && s.external?.verdict === theirs).length;

  return {
    schemaVersion: '1.0.0',
    id: submission.id,
    status:
      submission.origin === 'synthetic' ? STATUS.synthetic : external ? STATUS.compared : STATUS.awaiting,
    subject: submission.subject,
    reference: { run: reference.run, artifact: reference.artifact, dataset: reference.dataset },
    external:
      external && submission.raw
        ? {
            evaluator: submission.evaluator,
            executedAt: submission.executedAt,
            tool: submission.tool,
            environment: submission.environment,
            format: external.format,
            rawSha256: submission.raw.sha256,
            outOfScope: submission.outOfScope,
          }
        : null,
    conditions: external ? conditions(reference, submission) : [],
    scenarios,
    agreement: external && {
      compared: common.length,
      agree: count('agree'),
      opposite: count('opposite'),
      certainty: count('certainty'),
      notCompared: count('not-compared'),
      table: Object.fromEntries(
        VERDICTS.map((ours) => [
          ours,
          Object.fromEntries(VERDICTS.map((theirs) => [theirs, cell(ours, theirs)])),
        ]),
      ) as Record<Verdict, Record<Verdict, number>>,
    },
    benchmark: {
      all: metricsOf(scenarios, (s) => s.benchmark),
      errors: errorsOf(scenarios, (s) => s.benchmark),
    },
    common: external && {
      benchmark: metricsOf(common, (s) => s.benchmark),
      external: metricsOf(common, (s) => s.external),
      errors: errorsOf(common, (s) => s.external),
    },
  };
}
