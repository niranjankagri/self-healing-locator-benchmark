import { judge, STRATEGY_INFO, thresholdAndMargin, type StrategyInfo } from '../classification/strategies.ts';
import {
  classify,
  computeMetrics,
  distribution,
  type Decision,
  type Distribution,
  type Metrics,
  type Outcome,
} from '../metrics/metrics.ts';
import {
  DATASETS,
  type AuditRecord,
  type CaseInput,
  type Classification,
  type DatasetName,
  type Execution,
  type GroundTruth,
  type HealExecution,
  type Manifest,
  type RunResults,
  type StrategyId,
} from '../models/types.ts';

export interface Row {
  caseId: string;
  strategy: StrategyId;
  dataset: DatasetName;
  category: string;
  truth: Classification;
  decision: Decision;
  outcome: Outcome;
  reason: string;
}

/** What HealGuard's own healing did with one lookup, compared with the expected element. */
export type HealOutcome =
  | 'accepted-right'
  | 'accepted-wrong'
  | 'abstained'
  | 'rejected-target-present'
  | 'rejected-target-gone'
  | 'failed';

export interface HealRow {
  lookupId: string;
  dataset: DatasetName;
  method: string;
  targetExists: boolean;
  outcome: HealOutcome;
  explanation: string;
  suggestedLocator: string | null;
}

export interface Consistency {
  repeats: number;
  cases: number;
  consistent: number;
  /** Cases whose identity or effect verdict was not the same in every repeat. */
  changed: { caseId: string; verdicts: string[] }[];
}

export interface CrossTab {
  dataset: DatasetName;
  truth: Classification;
  identity: string;
  effect: string;
  payload: string;
  cases: string[];
}

export interface Summary {
  manifest: Manifest;
  strategies: StrategyInfo[];
  rows: Row[];
  healRows: HealRow[];
  metrics: { dataset: DatasetName; strategy: StrategyId; metrics: Metrics }[];
  byCategory: { dataset: DatasetName; strategy: StrategyId; category: string; metrics: Metrics }[];
  healCounts: { dataset: DatasetName; lookups: number; counts: Record<HealOutcome, number> }[];
  crossTab: CrossTab[];
  sweep: { dataset: DatasetName; threshold: number; margin: number; metrics: Metrics }[];
  consistency: Consistency;
  timings: Record<'state' | 'identity' | 'effect' | 'total' | 'heal', Distribution | null>;
  auditProblems: { caseId: string; problems: string[] }[];
}

const SCORED: Exclude<StrategyId, 'F'>[] = ['A', 'B', 'C', 'D', 'E'];
const HEAL_OUTCOMES: HealOutcome[] = [
  'accepted-right',
  'accepted-wrong',
  'abstained',
  'rejected-target-present',
  'rejected-target-gone',
  'failed',
];
const THRESHOLDS = [0.5, 0.6, 0.7, 0.8, 0.9];
const MARGINS = [0, 0.05, 0.1, 0.15];

export function healOutcome(heal: HealExecution, expectedPath: string | null): HealOutcome {
  const status = heal.decision?.status;
  if (heal.status === 'execution-error' || !status) return 'failed';
  if (status === 'accepted') {
    return heal.acceptedPath !== null && heal.acceptedPath === expectedPath
      ? 'accepted-right'
      : 'accepted-wrong';
  }
  if (status === 'abstained') return 'abstained';
  return expectedPath === null ? 'rejected-target-gone' : 'rejected-target-present';
}

/** A case counts once, whatever the number of repeats: the matrix uses the first run, the rest measures stability. */
export function consistencyOf(executions: Execution[]): Consistency {
  const verdicts = new Map<string, string[]>();
  for (const e of executions) {
    const verdict = `${e.identity?.verdict ?? e.status}/${e.effect?.verdict ?? e.effect?.status ?? '-'}`;
    verdicts.set(e.caseId, [...(verdicts.get(e.caseId) ?? []), verdict]);
  }
  const changed = [...verdicts].filter(([, v]) => new Set(v).size > 1);
  return {
    repeats: Math.max(0, ...executions.map((e) => e.repeat)),
    cases: verdicts.size,
    consistent: verdicts.size - changed.length,
    changed: changed.map(([caseId, v]) => ({ caseId, verdicts: v })),
  };
}

function crossTabulate(
  cases: CaseInput[],
  truth: (id: string) => Classification,
  first: Map<string, Execution>,
): CrossTab[] {
  const cells = new Map<string, CrossTab>();
  for (const c of cases) {
    const e = first.get(c.id);
    const cell = {
      dataset: c.dataset,
      truth: truth(c.id),
      identity: e?.identity?.verdict ?? e?.status ?? 'not executed',
      effect: e?.effect?.verdict ?? e?.effect?.status ?? 'not executed',
      payload: e?.payload.verdict ?? 'not executed',
    };
    const key = Object.values(cell).join('|');
    const known = cells.get(key) ?? { ...cell, cases: [] };
    known.cases.push(c.id);
    cells.set(key, known);
  }
  return [...cells.values()];
}

/** Turns raw results into decisions and metrics. Pure: the same results always give the same summary. */
export function evaluate(run: RunResults): Summary {
  const { cases, executions, heals, manifest } = run;
  const truths = new Map<string, GroundTruth>(run.truths.map((t) => [t.caseId, t]));
  const audits = new Map<string, AuditRecord>(run.audits.map((a) => [a.caseId, a]));
  const first = new Map(executions.filter((e) => e.repeat === 1).map((e) => [e.caseId, e]));
  const truth = (id: string): Classification => {
    const found = truths.get(id);
    if (!found) throw new Error(`${id}: no ground truth`);
    return found.classification;
  };

  const rows: Row[] = cases.flatMap((c) =>
    SCORED.map((strategy) => {
      const label = truth(c.id);
      const { decision, reason } = judge(strategy, c, first.get(c.id), label);
      return {
        caseId: c.id,
        strategy,
        dataset: c.dataset,
        category: c.category,
        truth: label,
        decision,
        outcome: classify(label, decision),
        reason,
      };
    }),
  );

  const healRows: HealRow[] = heals
    .filter((h) => h.repeat === 1)
    .map((h) => {
      const c = cases.find((x) => x.lookupId === h.lookupId && x.dataset === h.dataset);
      const expected = (c && audits.get(c.id)?.expectedPath) ?? null;
      return {
        lookupId: h.lookupId,
        dataset: h.dataset,
        method: c?.pageObjectMethod ?? h.lookupId,
        targetExists: expected !== null,
        outcome: healOutcome(h, expected),
        explanation: h.decision?.explanation ?? h.error ?? '',
        suggestedLocator: h.decision?.suggestedLocator ?? null,
      };
    });

  const present = DATASETS.filter((d) => cases.some((c) => c.dataset === d));
  const categories = [...new Set(cases.map((c) => c.category))].sort();
  const pick = (dataset: DatasetName, strategy: StrategyId, category?: string): Row[] =>
    rows.filter(
      (r) =>
        r.dataset === dataset &&
        r.strategy === strategy &&
        (category === undefined || r.category === category),
    );
  const ms = (read: (e: Execution) => number): Distribution | null =>
    distribution(
      executions
        .filter((e) => e.status === 'completed')
        .map(read)
        .filter((v) => v > 0),
    );

  return {
    manifest,
    strategies: Object.values(STRATEGY_INFO),
    rows,
    healRows,
    metrics: present.flatMap((dataset) =>
      SCORED.map((strategy) => ({ dataset, strategy, metrics: computeMetrics(pick(dataset, strategy)) })),
    ),
    byCategory: present.flatMap((dataset) =>
      categories.flatMap((category) =>
        SCORED.filter((s) => pick(dataset, s, category).some((r) => r.decision !== 'not-applicable')).map(
          (strategy) => ({
            dataset,
            strategy,
            category,
            metrics: computeMetrics(pick(dataset, strategy, category)),
          }),
        ),
      ),
    ),
    healCounts: present
      .filter((d) => healRows.some((h) => h.dataset === d))
      .map((dataset) => {
        const own = healRows.filter((h) => h.dataset === dataset);
        const counts = Object.fromEntries(
          HEAL_OUTCOMES.map((o) => [o, own.filter((h) => h.outcome === o).length]),
        ) as Record<HealOutcome, number>;
        return { dataset, lookups: own.length, counts };
      }),
    crossTab: crossTabulate(cases, truth, first),
    sweep: present
      .filter((d) => cases.some((c) => c.dataset === d && c.healenium))
      .flatMap((dataset) =>
        THRESHOLDS.flatMap((threshold) =>
          MARGINS.map((margin) => ({
            dataset,
            threshold,
            margin,
            metrics: computeMetrics(
              cases
                .filter((c) => c.dataset === dataset)
                .map((c) => ({
                  truth: truth(c.id),
                  decision: thresholdAndMargin(c, threshold, margin).decision,
                })),
            ),
          })),
        ),
      ),
    consistency: consistencyOf(executions),
    timings: {
      state: ms((e) => e.timings.stateMs),
      identity: ms((e) => e.timings.identityMs),
      effect: ms((e) => e.timings.effectMs),
      total: ms((e) => e.timings.totalMs),
      heal: distribution(heals.filter((h) => h.status === 'completed').map((h) => h.healMs)),
    },
    auditProblems: run.audits
      .filter((a) => a.problems.length)
      .map(({ caseId, problems }) => ({ caseId, problems })),
  };
}
