import type { Classification } from '../models/types.ts';

export type Decision = 'accept' | 'reject' | 'uncertain' | 'failed' | 'unresolved' | 'not-applicable';
export type Outcome = 'TP' | 'FN' | 'FP' | 'TN' | Exclude<Decision, 'accept' | 'reject'>;

/** Rejecting is the positive prediction: the question is whether a wrong repair is found. */
export function classify(truth: Classification, decision: Decision): Outcome {
  if (decision === 'reject') return truth === 'incorrect' ? 'TP' : 'FP';
  if (decision === 'accept') return truth === 'incorrect' ? 'FN' : 'TN';
  return decision;
}

/** A share with its raw counts. `value` is null when the denominator is zero: no share, not 0 % and not 100 %. */
export interface Ratio {
  numerator: number;
  denominator: number;
  value: number | null;
  /** 95 % Wilson interval. The cases were chosen, not sampled, so it shows small counts, not a population. */
  low: number | null;
  high: number | null;
}

const Z = 1.959964;

export function ratio(numerator: number, denominator: number): Ratio {
  if (denominator === 0) return { numerator, denominator, value: null, low: null, high: null };
  const p = numerator / denominator;
  const z2 = Z * Z;
  const centre = (p + z2 / (2 * denominator)) / (1 + z2 / denominator);
  const half =
    (Z / (1 + z2 / denominator)) *
    Math.sqrt((p * (1 - p)) / denominator + z2 / (4 * denominator * denominator));
  return {
    numerator,
    denominator,
    value: p,
    low: Math.max(0, centre - half),
    high: Math.min(1, centre + half),
  };
}

export interface Judged {
  truth: Classification;
  decision: Decision;
}

export interface Counts {
  total: number;
  notApplicable: number;
  applicable: number;
  correct: number;
  incorrect: number;
  tp: number;
  tn: number;
  fp: number;
  fn: number;
  uncertainCorrect: number;
  uncertainIncorrect: number;
  failedCorrect: number;
  failedIncorrect: number;
  unresolvedCorrect: number;
  unresolvedIncorrect: number;
}

export interface Metrics {
  counts: Counts;
  /** Only cases with an accept or a reject. */
  decisive: {
    precision: Ratio;
    recall: Ratio;
    specificity: Ratio;
    accuracy: Ratio;
    falsePositiveRate: Ratio;
    falseNegativeRate: Ratio;
    balancedAccuracy: number | null;
    f1: number | null;
  };
  /** Every applicable case, so an uncertain or failed check counts as "not detected" or "not verified". */
  overall: {
    detectionRate: Ratio;
    escapeRate: Ratio;
    verifiedRepairRate: Ratio;
    blockedRepairRate: Ratio;
    uncertainRate: Ratio;
    abstentionRate: Ratio;
    coverage: Ratio;
    failureRate: Ratio;
    reviewWorkload: Ratio;
  };
  /** What happens in a test run: HealGuard lets `uncertain` pass by default and stops it in strict mode. */
  operating: Record<'lenient' | 'strict', { wrongRepairsUsed: Ratio; rightRepairsStopped: Ratio }>;
}

export function computeMetrics(rows: Judged[]): Metrics {
  const n = (truth: Classification, ...decisions: Decision[]): number =>
    rows.filter((r) => r.truth === truth && decisions.includes(r.decision)).length;
  const applicableRows = rows.filter((r) => r.decision !== 'not-applicable');
  const counts: Counts = {
    total: rows.length,
    notApplicable: rows.length - applicableRows.length,
    applicable: applicableRows.length,
    correct: applicableRows.filter((r) => r.truth === 'correct').length,
    incorrect: applicableRows.filter((r) => r.truth === 'incorrect').length,
    tp: n('incorrect', 'reject'),
    fn: n('incorrect', 'accept'),
    fp: n('correct', 'reject'),
    tn: n('correct', 'accept'),
    uncertainCorrect: n('correct', 'uncertain'),
    uncertainIncorrect: n('incorrect', 'uncertain'),
    failedCorrect: n('correct', 'failed'),
    failedIncorrect: n('incorrect', 'failed'),
    unresolvedCorrect: n('correct', 'unresolved'),
    unresolvedIncorrect: n('incorrect', 'unresolved'),
  };
  const { tp, tn, fp, fn, applicable, correct, incorrect } = counts;
  const uncertain = counts.uncertainCorrect + counts.uncertainIncorrect;
  const failed = counts.failedCorrect + counts.failedIncorrect;
  const unresolved = counts.unresolvedCorrect + counts.unresolvedIncorrect;
  const recall = ratio(tp, tp + fn);
  const specificity = ratio(tn, tn + fp);
  return {
    counts,
    decisive: {
      precision: ratio(tp, tp + fp),
      recall,
      specificity,
      accuracy: ratio(tp + tn, tp + tn + fp + fn),
      falsePositiveRate: ratio(fp, fp + tn),
      falseNegativeRate: ratio(fn, fn + tp),
      balancedAccuracy:
        recall.value === null || specificity.value === null ? null : (recall.value + specificity.value) / 2,
      f1: 2 * tp + fp + fn === 0 ? null : (2 * tp) / (2 * tp + fp + fn),
    },
    overall: {
      detectionRate: ratio(tp, incorrect),
      escapeRate: ratio(fn, incorrect),
      verifiedRepairRate: ratio(tn, correct),
      blockedRepairRate: ratio(fp, correct),
      uncertainRate: ratio(uncertain, applicable),
      abstentionRate: ratio(uncertain + failed + unresolved, applicable),
      coverage: ratio(tp + tn + fp + fn, applicable),
      failureRate: ratio(failed + unresolved, applicable),
      reviewWorkload: ratio(tp + fp + uncertain + failed + unresolved, applicable),
    },
    operating: {
      lenient: {
        wrongRepairsUsed: ratio(fn + counts.uncertainIncorrect, incorrect),
        rightRepairsStopped: ratio(fp + counts.failedCorrect + counts.unresolvedCorrect, correct),
      },
      strict: {
        wrongRepairsUsed: ratio(fn, incorrect),
        rightRepairsStopped: ratio(
          fp + counts.uncertainCorrect + counts.failedCorrect + counts.unresolvedCorrect,
          correct,
        ),
      },
    },
  };
}

export interface Distribution {
  samples: number;
  mean: number;
  median: number;
  p95: number;
  min: number;
  max: number;
  /** Sample standard deviation; null for fewer than two samples. */
  sd: number | null;
}

/** Percentiles use the nearest-rank method, so every reported value was really measured. */
export function distribution(values: number[]): Distribution | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (p: number): number => sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] as number;
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  const sd =
    sorted.length < 2
      ? null
      : Math.sqrt(sorted.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (sorted.length - 1));
  return {
    samples: sorted.length,
    mean,
    median: rank(0.5),
    p95: rank(0.95),
    min: sorted[0] as number,
    max: sorted.at(-1) as number,
    sd,
  };
}
