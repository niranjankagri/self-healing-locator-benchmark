import { describe, expect, it } from 'vitest';
import {
  classify,
  computeMetrics,
  distribution,
  ratio,
  type Decision,
  type Judged,
} from '../../src/metrics/metrics.ts';
import type { Classification } from '../../src/models/types.ts';

const many = (n: number, truth: Classification, decision: Decision): Judged[] =>
  Array.from({ length: n }, () => ({ truth, decision }));

describe('classification of one decision', () => {
  it.each([
    ['tc001', 'incorrect', 'reject', 'TP'],
    ['tc002', 'incorrect', 'accept', 'FN'],
    ['tc003', 'correct', 'reject', 'FP'],
    ['tc004', 'correct', 'accept', 'TN'],
    ['tc005', 'correct', 'uncertain', 'uncertain'],
    ['tc006', 'incorrect', 'failed', 'failed'],
    ['tc007', 'incorrect', 'unresolved', 'unresolved'],
    ['tc008', 'correct', 'not-applicable', 'not-applicable'],
  ] as const)('%s %s repair, decision %s: %s', (_id, truth, decision, outcome) => {
    expect(classify(truth, decision)).toBe(outcome);
  });
});

describe('metric formulas', () => {
  // Worked out by hand: 6 TP, 2 FN, 3 FP, 9 TN, 1 + 3 uncertain, 1 failed, 1 unresolved, 5 not applicable
  const m = computeMetrics([
    ...many(6, 'incorrect', 'reject'),
    ...many(2, 'incorrect', 'accept'),
    ...many(3, 'correct', 'reject'),
    ...many(9, 'correct', 'accept'),
    ...many(1, 'incorrect', 'uncertain'),
    ...many(3, 'correct', 'uncertain'),
    ...many(1, 'incorrect', 'failed'),
    ...many(1, 'correct', 'unresolved'),
    ...many(5, 'correct', 'not-applicable'),
  ]);

  it('tc009 every case is counted exactly once', () => {
    expect(m.counts).toMatchObject({
      total: 31,
      applicable: 26,
      notApplicable: 5,
      correct: 16,
      incorrect: 10,
    });
    const { tp, tn, fp, fn, ...c } = m.counts;
    const open =
      c.uncertainCorrect +
      c.uncertainIncorrect +
      c.failedCorrect +
      c.failedIncorrect +
      c.unresolvedCorrect +
      c.unresolvedIncorrect;
    expect(tp + tn + fp + fn + open).toBe(c.applicable);
  });

  it('tc010 decisive metrics use only accepts and rejects', () => {
    expect(m.decisive.precision.value).toBeCloseTo(6 / 9, 12);
    expect(m.decisive.recall.value).toBeCloseTo(6 / 8, 12);
    expect(m.decisive.specificity.value).toBeCloseTo(9 / 12, 12);
    expect(m.decisive.accuracy.value).toBeCloseTo(15 / 20, 12);
    expect(m.decisive.falsePositiveRate.value).toBeCloseTo(3 / 12, 12);
    expect(m.decisive.falseNegativeRate.value).toBeCloseTo(2 / 8, 12);
    expect(m.decisive.balancedAccuracy).toBeCloseTo(0.75, 12);
    expect(m.decisive.f1).toBeCloseTo(12 / 17, 12);
  });

  it('tc011 overall rates divide by every applicable case, so open cases are not hidden', () => {
    const counts = (r: { numerator: number; denominator: number }): number[] => [r.numerator, r.denominator];
    expect(counts(m.overall.detectionRate)).toEqual([6, 10]);
    expect(counts(m.overall.escapeRate)).toEqual([2, 10]);
    expect(counts(m.overall.verifiedRepairRate)).toEqual([9, 16]);
    expect(counts(m.overall.blockedRepairRate)).toEqual([3, 16]);
    expect(counts(m.overall.uncertainRate)).toEqual([4, 26]);
    expect(counts(m.overall.abstentionRate)).toEqual([6, 26]);
    expect(counts(m.overall.coverage)).toEqual([20, 26]);
    expect(counts(m.overall.failureRate)).toEqual([2, 26]);
    expect(counts(m.overall.reviewWorkload)).toEqual([15, 26]);
  });

  it('tc012 the default mode uses uncertain repairs and strict mode stops them', () => {
    expect(m.operating.lenient.wrongRepairsUsed.numerator).toBe(3);
    expect(m.operating.strict.wrongRepairsUsed.numerator).toBe(2);
    expect(m.operating.lenient.rightRepairsStopped.numerator).toBe(4);
    expect(m.operating.strict.rightRepairsStopped.numerator).toBe(7);
  });
});

describe('edge cases', () => {
  it('tc013 a zero denominator gives no share instead of 0 or 100 percent', () => {
    expect(ratio(0, 0)).toEqual({ numerator: 0, denominator: 0, value: null, low: null, high: null });
    const empty = computeMetrics([]);
    expect(empty.decisive.f1).toBeNull();
    expect(empty.decisive.balancedAccuracy).toBeNull();
    expect(empty.decisive.precision.value).toBeNull();
  });

  it('tc014 only correct repairs: recall does not exist, specificity does', () => {
    const m = computeMetrics(many(4, 'correct', 'accept'));
    expect(m.decisive.recall.value).toBeNull();
    expect(m.decisive.specificity.value).toBe(1);
    expect(m.decisive.balancedAccuracy).toBeNull();
  });

  it('tc015 the Wilson interval matches published values', () => {
    // 10 of 20: 29.9 % to 70.1 % (Newcombe 1998, method 3)
    const half = ratio(10, 20);
    expect(half.low).toBeCloseTo(0.2993, 3);
    expect(half.high).toBeCloseTo(0.7007, 3);
    const none = ratio(0, 5);
    expect(none.low).toBeCloseTo(0, 12);
    expect(none.high).toBeGreaterThan(0.4);
  });

  it('tc016 percentiles are measured values, by nearest rank', () => {
    const d = distribution([5, 1, 4, 2, 3, 6, 7, 8, 9, 100]);
    expect(d).toMatchObject({ samples: 10, median: 5, p95: 100, min: 1, max: 100, mean: 14.5 });
    expect(d?.sd).toBeCloseTo(30.152, 3);
  });

  it('tc017 no samples give no distribution, one sample gives no deviation', () => {
    expect(distribution([])).toBeNull();
    expect(distribution([7])).toMatchObject({ median: 7, p95: 7, sd: null });
  });
});
