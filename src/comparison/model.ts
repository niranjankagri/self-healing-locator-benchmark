import type { Fingerprint } from 'healguard';
import type { Outcome, Metrics } from '../metrics/metrics.ts';
import type { Classification, EffectResult, Verdict } from '../models/types.ts';

export const STATUS = {
  awaiting: 'Awaiting external evaluation results',
  compared: 'External evaluation results compared',
  synthetic: 'Synthetic test data, not an evaluation result',
} as const;

/** Describes one external evaluation. `raw` stays null until the evaluator's own file is stored beside it. */
export interface Submission {
  schemaVersion: string;
  id: string;
  /** `synthetic` marks invented data for tests and demonstrations. It can never be published as a result. */
  origin: 'external' | 'synthetic';
  subject: { repository: string; commit: string };
  evaluator: string | null;
  executedAt: string | null;
  tool: { name: string; version: string; commit: string | null } | null;
  environment: { os?: string; node?: string; browser?: string } | null;
  raw: { file: string; sha256: string } | null;
  /** Names the evaluator used, where they are not scenario ids. */
  mapping: { externalId: string; scenarioId: string }[];
  /** Raw entries that are not about these scenarios. Nothing is dropped without a reason. */
  outOfScope: { externalId: string; reason: string }[];
}

export type ExternalFormat = 'benchmark' | 'healguard-report' | 'healguard-verdicts';

/** One entry of a raw file. `verified` is the only state that carries a verdict. */
export interface ExternalEntry {
  externalId: string;
  state: 'verified' | 'recorded-only' | 'not-checked';
  verdict: Verdict | null;
  reasons: string[];
  score: number | null;
}

export interface ExternalResults {
  format: ExternalFormat;
  /** Version the raw file itself names, if it does. */
  toolVersion: string | null;
  entries: ExternalEntry[];
}

export interface ReferenceScenario {
  scenarioId: string;
  verdict: Verdict;
  kind: string | null;
  reasons: string[];
  score: number;
  effect: Pick<EffectResult, 'status' | 'verdict' | 'reasons'>;
  /** What HealGuard recorded and saw, so its compare() can be repeated without a browser. */
  baseline: Fingerprint;
  actual: Fingerprint;
}

/** The verdicts of the preserved run, small enough to keep after GitHub deletes the artifact. */
export interface Reference {
  schemaVersion: string;
  run: {
    url: string;
    commit: string;
    startedAt: string;
    finishedAt: string;
    browser: { name: string; version: string };
    repeats: number;
    node: string;
    platform: string;
    dependencies: Record<string, string>;
  };
  artifact: { name: string; id: number; bytes: number; sha256: string; expiresAt: string };
  files: { path: string; bytes: number; sha256: string }[];
  /** Checksums of the labels and cases the run used. A changed label must never pass unnoticed. */
  dataset: { cases: string; groundTruth: string };
  scenarios: ReferenceScenario[];
}

export interface Side {
  verdict: Verdict;
  outcome: Outcome;
  reasons: string[];
}

export type Relation = 'agree' | 'opposite' | 'certainty' | 'not-compared';

export interface ScenarioComparison {
  scenarioId: string;
  title: string;
  truth: Classification;
  benchmark: Side;
  external: Side | null;
  /** How often the external file has this scenario. */
  observations: number;
  relation: Relation;
  /** Both sides give the same reasons. Null when there is nothing to compare. */
  sameReasons: boolean | null;
  /** The side whose decision matches the label; null when both, neither or only one side decided. */
  supportedByLabel: 'benchmark' | 'external' | null;
  note: string | null;
}

export interface ErrorLists {
  /** Correct repairs answered `different`. */
  falsePositives: string[];
  /** Wrong repairs answered `same`. */
  missed: string[];
  /** Wrong repairs answered `uncertain`: used in HealGuard's default mode, stopped in strict mode. */
  undecidedWrong: string[];
}

export interface Comparison {
  schemaVersion: string;
  id: string;
  status: (typeof STATUS)[keyof typeof STATUS];
  subject: Submission['subject'];
  reference: Pick<Reference, 'run' | 'artifact' | 'dataset'>;
  external: {
    evaluator: string | null;
    executedAt: string | null;
    tool: Submission['tool'];
    environment: Submission['environment'];
    format: ExternalFormat;
    rawSha256: string;
    outOfScope: Submission['outOfScope'];
  } | null;
  /** Differences in version or browser that could explain a different verdict. */
  conditions: string[];
  scenarios: ScenarioComparison[];
  agreement: {
    compared: number;
    agree: number;
    opposite: number;
    certainty: number;
    notCompared: number;
    /** Rows: benchmark verdict. Columns: external verdict. */
    table: Record<Verdict, Record<Verdict, number>>;
  } | null;
  benchmark: { all: Metrics; errors: ErrorLists };
  /** Both sides on the scenarios both evaluated, so neither is judged on easier ones. */
  common: { benchmark: Metrics; external: Metrics; errors: ErrorLists } | null;
}
