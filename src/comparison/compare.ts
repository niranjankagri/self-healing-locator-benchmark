import { isDeepStrictEqual } from 'node:util';
import { classify, computeMetrics, ratio, type Decision, type Metrics } from '../metrics/metrics.ts';
import type { CaseInput, Classification, GroundTruth, Verdict } from '../models/types.ts';
import {
  isHealGuard,
  STATUS,
  type Agreement,
  type Comparison,
  type ControlRow,
  type ErrorLists,
  type ExternalFormat,
  type LabelDifference,
  type Reference,
  type Relation,
  type ResolvedRow,
  type ScenarioComparison,
  type Side,
  type Status,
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
function conditions({ run }: Reference, { tool, environment }: Submission): string[] {
  const notes: string[] = [];
  const ours = run.dependencies.healguard;
  if (tool && !isHealGuard(tool.name)) {
    notes.push(`${tool.name} ${tool.version} instead of HealGuard ${ours}`);
  } else if (tool) {
    if (tool.version !== ours) notes.push(`HealGuard ${tool.version} instead of ${ours}`);
    if (tool.commit) notes.push(`HealGuard built from commit ${tool.commit}`);
  }
  const node = environment?.node?.replace(/^v/, '');
  if (node && node !== run.node.replace(/^v/, ''))
    notes.push(`Node ${node} instead of ${run.node.replace(/^v/, '')}`);
  const browser = environment?.browser;
  const own = `${run.browser.name} ${run.browser.version}`;
  if (!browser) notes.push('the external browser is not known');
  else if (browser.toLowerCase() !== own) notes.push(`browser ${browser} instead of ${own}`);
  return notes;
}

function agreementOf(scenarios: ScenarioComparison[]): Agreement {
  const compared = scenarios.filter((s) => s.external);
  const count = (relation: Relation): number => scenarios.filter((s) => s.relation === relation).length;
  const cell = (ours: Verdict, theirs: Verdict): number =>
    compared.filter((s) => s.benchmark.verdict === ours && s.external?.verdict === theirs).length;
  return {
    coverage: ratio(compared.length, scenarios.length),
    equal: ratio(count('agree'), compared.length),
    opposite: count('opposite'),
    certainty: count('certainty'),
    table: Object.fromEntries(
      VERDICTS.map((ours) => [
        ours,
        Object.fromEntries(VERDICTS.map((theirs) => [theirs, cell(ours, theirs)])),
      ]),
    ) as Agreement['table'],
  };
}

function statusOf(external: ComparisonInput['external'], synthetic: boolean, compared: number): Status {
  if (!external) return STATUS.awaiting;
  if (!compared) return STATUS.incomplete;
  return synthetic ? STATUS.synthetic : STATUS.compared;
}

export interface ComparisonInput {
  submission: Submission;
  reference: Reference;
  cases: CaseInput[];
  truths: GroundTruth[];
  external: { format: ExternalFormat; rows: ResolvedRow[]; controls: ControlRow[] } | null;
}

/** The evaluator saw the labels, so a copy that differs is worth a look. It never changes the ground truth. */
const labelDifferences = (rows: ResolvedRow[], truths: Map<string, Classification>): LabelDifference[] =>
  rows.flatMap(({ entry, scenarioId, exclusion }) => {
    const truth = truths.get(scenarioId ?? '');
    const review = entry.step?.review;
    if (!truth || !scenarioId || !review || exclusion === 'different-proposal') return [];
    if ((review === 'approved') === (truth === 'correct')) return [];
    return [{ row: entry.row, scenarioId, review, truth }];
  });

export function compareResults(input: ComparisonInput): Comparison {
  const { submission, reference, external } = input;
  const cases = new Map(input.cases.map((c) => [c.id, c]));
  const truths = new Map(input.truths.map((t) => [t.caseId, t.classification]));

  const scenarios = reference.scenarios.map((own): ScenarioComparison => {
    const truth = truths.get(own.scenarioId);
    const title = cases.get(own.scenarioId)?.title;
    if (!truth || !title) throw new Error(`${own.scenarioId} is in the reference but not in the dataset`);
    const rows = external?.rows.filter((r) => r.scenarioId === own.scenarioId) ?? [];
    // Contradictory verdicts were refused before, so all comparable rows say the same
    const comparable = rows.filter((r) => r.exclusion === null);
    const [first] = comparable;
    const benchmark = side(truth, own.verdict, own.reasons);
    const theirs = first?.entry.verdict ? side(truth, first.entry.verdict, first.entry.reasons) : null;
    const decided = theirs !== null && isRight(benchmark) !== isRight(theirs);
    // Later repeats count too. The lists are compared as they are: joined, a line break could hide a difference
    const otherReasons = comparable
      .filter((r) => !isDeepStrictEqual(r.entry.reasons, own.reasons))
      .map((r) => r.entry.row);
    const excluded = [...new Set(rows.flatMap((r) => r.exclusion ?? []))];
    return {
      scenarioId: own.scenarioId,
      title,
      truth,
      benchmark,
      external: theirs,
      observations: comparable.length,
      basis: first?.basis ?? null,
      relation: relate(benchmark, theirs),
      sameReasons: theirs && !otherReasons.length,
      otherReasons,
      supportedByLabel: decided ? (isRight(benchmark) ? 'benchmark' : 'external') : null,
      exclusions: !external || theirs ? [] : excluded.length ? excluded : ['missing'],
    };
  });

  const common = scenarios.filter((s) => s.external);
  const synthetic = submission.origin === 'synthetic';
  return {
    id: submission.id,
    status: statusOf(external, synthetic, common.length),
    synthetic,
    reference,
    external: external && {
      submission,
      ...external,
      labelDifferences: labelDifferences(external.rows, truths),
    },
    conditions: external ? conditions(reference, submission) : [],
    scenarios,
    agreement: external && agreementOf(scenarios),
    benchmark: {
      all: metricsOf(scenarios, (s) => s.benchmark),
      errors: errorsOf(scenarios, (s) => s.benchmark),
    },
    common: common.length
      ? {
          benchmark: metricsOf(common, (s) => s.benchmark),
          external: metricsOf(common, (s) => s.external),
          errors: errorsOf(common, (s) => s.external),
        }
      : null,
  };
}
