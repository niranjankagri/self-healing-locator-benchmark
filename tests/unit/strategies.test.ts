import { describe, expect, it } from 'vitest';
import { judge, thresholdAndMargin } from '../../src/classification/strategies.ts';
import type { HealeniumEvidence, Verdict } from '../../src/models/types.ts';
import { aCase, anEffect, anExecution, anIdentity } from '../support/factory.ts';

const scored = (score: number, runnerUp: number | null) =>
  aCase({ dataset: 'original', healenium: { score, runnerUp, candidates: [] } satisfies HealeniumEvidence });

describe('strategies without a browser', () => {
  it('tc020 A uses every real heal and does not apply to a synthetic proposal', () => {
    expect(judge('A', scored(0.6, 0.6), undefined, 'incorrect').decision).toBe('accept');
    expect(judge('A', aCase(), undefined, 'incorrect').decision).toBe('not-applicable');
  });

  it.each([
    ['tc021', 0.897, 0.781, 'accept'],
    ['tc022', 0.8, 0.8, 'uncertain'],
    ['tc023', 0.49, null, 'uncertain'],
    ['tc024', 0.5, null, 'accept'],
    ['tc025', 0.85, 0.8, 'accept'],
    ['tc026', 0.849, 0.8, 'uncertain'],
  ] as const)('%s B with score %s and runner-up %s: %s', (_id, score, runnerUp, decision) => {
    expect(thresholdAndMargin(scored(score, runnerUp)).decision).toBe(decision);
  });

  it('tc027 B does not apply without a Healenium score', () => {
    expect(judge('B', aCase(), undefined, 'correct').decision).toBe('not-applicable');
  });

  it('tc028 C repeats the upstream review and applies to the original cases only', () => {
    expect(judge('C', scored(0.9, null), undefined, 'incorrect').decision).toBe('reject');
    expect(judge('C', scored(0.9, null), undefined, 'correct').decision).toBe('accept');
    expect(judge('C', aCase(), undefined, 'correct').decision).toBe('not-applicable');
  });
});

describe('strategies with HealGuard', () => {
  it.each([
    ['tc029', 'same', 'accept'],
    ['tc030', 'different', 'reject'],
    ['tc031', 'uncertain', 'uncertain'],
  ] as const)('%s D maps %s to %s', (_id, verdict, decision) => {
    expect(judge('D', aCase(), anExecution({ identity: anIdentity(verdict) }), 'correct').decision).toBe(
      decision,
    );
  });

  it.each([
    ['tc032', 'same', 'same', 'accept'],
    ['tc033', 'same', 'different', 'reject'],
    ['tc034', 'same', 'uncertain', 'uncertain'],
    ['tc035', 'uncertain', 'same', 'uncertain'],
    ['tc036', 'uncertain', 'different', 'reject'],
    ['tc037', 'different', 'same', 'reject'],
    ['tc038', 'different', 'action-failed', 'reject'],
    ['tc039', 'same', 'action-failed', 'failed'],
    ['tc040', 'same', 'not-applicable', 'accept'],
    ['tc041', 'uncertain', 'not-applicable', 'uncertain'],
  ] as const)('%s E with identity %s and effect %s: %s', (_id, identity, effect, decision) => {
    const execution = anExecution({ identity: anIdentity(identity as Verdict), effect: anEffect(effect) });
    expect(judge('E', aCase(), execution, 'correct').decision).toBe(decision);
  });

  it('tc042 a check that could not run is failed, a locator without a match unresolved', () => {
    const broken = anExecution({
      status: 'execution-error',
      identity: null,
      effect: null,
      error: 'browser closed',
    });
    const missing = anExecution({ status: 'unresolved', identity: null, effect: null });
    for (const strategy of ['D', 'E'] as const) {
      expect(judge(strategy, aCase(), broken, 'correct')).toEqual({
        decision: 'failed',
        reason: 'browser closed',
      });
      expect(judge(strategy, aCase(), missing, 'correct').decision).toBe('unresolved');
      expect(judge(strategy, aCase(), undefined, 'correct').decision).toBe('failed');
      expect(judge(strategy, aCase(), anExecution({ identity: null }), 'correct').decision).toBe('failed');
    }
  });

  it('tc043 A, B, D and E give the same answer whatever the label says', () => {
    const c = scored(0.9, 0.7);
    for (const strategy of ['A', 'B', 'D', 'E'] as const) {
      expect(judge(strategy, c, anExecution(), 'correct')).toEqual(
        judge(strategy, c, anExecution(), 'incorrect'),
      );
    }
  });
});
