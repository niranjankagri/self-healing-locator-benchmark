import { CONFIDENCE_THRESHOLD, MIN_MARGIN } from '../configuration/config.ts';
import type { Decision } from '../metrics/metrics.ts';
import type { CaseInput, Execution, StrategyId, Verdict } from '../models/types.ts';

export interface StrategyInfo {
  id: StrategyId;
  name: string;
  description: string;
}

export const STRATEGY_INFO: Record<StrategyId, StrategyInfo> = {
  A: {
    id: 'A',
    name: 'Native Healenium',
    description: 'Every heal Healenium proposes is used. Needs a real Healenium score.',
  },
  B: {
    id: 'B',
    name: 'Healenium with threshold and margin',
    description: `Used only with a score of at least ${CONFIDENCE_THRESHOLD} and a lead of at least ${MIN_MARGIN} over the runner-up; anything else goes to a person.`,
  },
  C: {
    id: 'C',
    name: 'Healenium with human review',
    description:
      'The reviewed decisions of the upstream project. They are the ground truth of the original cases, so this is the reference, not a competitor.',
  },
  D: {
    id: 'D',
    name: 'HealGuard identity check',
    description: "HealGuard's check() on the proposed element.",
  },
  E: {
    id: 'E',
    name: 'HealGuard identity and effect',
    description:
      'Rejects when either check says different, accepts when neither objects or doubts, otherwise uncertain. Lookups that only read text have no effect to compare, so there the identity check decides alone.',
  },
  F: {
    id: 'F',
    name: "HealGuard's own healing",
    description: 'HealGuard finds the element itself with heal() and accepts only a verified, unique match.',
  },
};

export interface Judgement {
  decision: Decision;
  reason: string;
}

const NOT_APPLICABLE = (reason: string): Judgement => ({ decision: 'not-applicable', reason });
const fromVerdict: Record<Verdict, Decision> = {
  same: 'accept',
  different: 'reject',
  uncertain: 'uncertain',
};

/** Guards against 0.85 - 0.80 being 0.04999..., the same rounding the upstream rule allows for. */
const ROUNDING = 1e-9;

export function thresholdAndMargin(
  c: CaseInput,
  threshold = CONFIDENCE_THRESHOLD,
  margin = MIN_MARGIN,
): Judgement {
  if (!c.healenium) return NOT_APPLICABLE('synthetic proposal: Healenium gave no score');
  const { score, runnerUp } = c.healenium;
  if (score < threshold)
    return { decision: 'uncertain', reason: `score ${score.toFixed(3)} is below ${threshold}` };
  if (runnerUp !== null && score - runnerUp < margin - ROUNDING) {
    return { decision: 'uncertain', reason: `lead of ${(score - runnerUp).toFixed(3)} is below ${margin}` };
  }
  const lead = runnerUp === null ? 'no runner-up' : `lead of ${(score - runnerUp).toFixed(3)}`;
  return { decision: 'accept', reason: `score ${score.toFixed(3)}, ${lead}` };
}

/** Outcome of a check that could not run at all, shared by every strategy that needs the browser. */
function notExecuted(e: Execution | undefined): Judgement | null {
  if (!e) return { decision: 'failed', reason: 'not executed' };
  if (e.status === 'execution-error') return { decision: 'failed', reason: e.error ?? 'execution error' };
  if (e.status === 'unresolved')
    return { decision: 'unresolved', reason: 'the proposed locator matches nothing' };
  return null;
}

function identity(e: Execution | undefined): Judgement {
  const stopped = notExecuted(e);
  if (stopped) return stopped;
  if (!e?.identity) return { decision: 'failed', reason: 'no identity verdict' };
  return { decision: fromVerdict[e.identity.verdict], reason: e.identity.reasons.join('; ') };
}

function identityAndEffect(e: Execution | undefined): Judgement {
  const first = identity(e);
  const effect = e?.effect;
  if (first.decision === 'failed' || first.decision === 'unresolved' || !effect) return first;
  if (effect.status === 'not-applicable') return first;
  if (first.decision === 'reject') return first;
  if (effect.status === 'action-failed') {
    return { decision: 'failed', reason: `the action could not be performed: ${effect.error}` };
  }
  if (effect.verdict === 'different') return { decision: 'reject', reason: effect.reasons.join('; ') };
  if (first.decision === 'uncertain') return first;
  if (effect.verdict === 'uncertain') return { decision: 'uncertain', reason: effect.reasons.join('; ') };
  return first;
}

/**
 * What a strategy decides about one proposal. `reviewed` is the upstream reviewer's decision and is read by
 * strategy C only. Strategy F makes its own proposals, so it is evaluated per lookup in `evaluate.ts`.
 */
export function judge(
  strategy: Exclude<StrategyId, 'F'>,
  c: CaseInput,
  execution: Execution | undefined,
  reviewed: 'correct' | 'incorrect',
): Judgement {
  switch (strategy) {
    case 'A':
      return c.healenium
        ? { decision: 'accept', reason: `score ${c.healenium.score.toFixed(3)}` }
        : NOT_APPLICABLE('synthetic proposal: Healenium did not make it');
    case 'B':
      return thresholdAndMargin(c);
    case 'C':
      return c.dataset === 'original'
        ? { decision: reviewed === 'correct' ? 'accept' : 'reject', reason: 'upstream review' }
        : NOT_APPLICABLE('nobody reviewed this proposal upstream');
    case 'D':
      return identity(execution);
    case 'E':
      return identityAndEffect(execution);
  }
}
