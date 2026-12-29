import type { Fingerprint } from 'healguard';
import type { Metrics, Outcome, Ratio } from '../metrics/metrics.ts';
import type { Classification, EffectResult, Verdict } from '../models/types.ts';

export const STATUS = {
  awaiting: 'Awaiting external evaluation results',
  compared: 'External evaluation results compared',
  incomplete: 'External evaluation incomplete: no comparable verdict',
  synthetic: 'Synthetic test data, not an evaluation result',
} as const;
export type Status = (typeof STATUS)[keyof typeof STATUS];

/** The name decides, never the version: other tools have a 1.0.0 too. A fork is another tool. */
export const isHealGuard = (name: string | undefined): boolean => name?.trim().toLowerCase() === 'healguard';

/** Picks one row by its number (from 1), or every row with this native id. */
export interface RowSelector {
  row?: number;
  externalId?: string;
}

/**
 * Describes one external evaluation. The tracked example has no raw file; a real one lives in `private/`, because
 * this file names the evaluator.
 */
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
  /** Assigns rows whose own data does not name a scenario. It cannot overrule what a row says about itself. */
  mapping: (RowSelector & { scenarioId: string })[];
  /** Rows that are not about these scenarios. Nothing is dropped without a reason. */
  outOfScope: (RowSelector & { reason: string })[];
  /** Scenarios for which a person checked the proposal and page state that the raw file does not contain. */
  confirmed: { scenarioId: string; basis: string }[];
}

export type ExternalFormat = 'benchmark' | 'healguard-report' | 'healguard-verdicts';

/** Role and name of an element, enough to see in which state a page was. */
export interface ElementState {
  role: string;
  name: string;
}

/** `verified` is the only state that carries a verdict. */
export type EntryState = 'verified' | 'recorded-only' | 'unresolved' | 'execution-error' | 'not-checked';

/** One row of a raw file with everything it says about its own identity. */
export interface ExternalEntry {
  /** Position in the raw file, from 1. */
  row: number;
  nativeId: string | null;
  caller: string | null;
  originalLocator: string | null;
  proposedLocator: string | null;
  /** The element when it was recorded, and the healed element. */
  recorded: ElementState | null;
  checked: ElementState | null;
  state: EntryState;
  verdict: Verdict | null;
  reasons: string[];
  score: number | null;
}

export interface ExternalResults {
  format: ExternalFormat;
  /** Tool and version the raw file itself names, if it does. */
  toolName: string | null;
  toolVersion: string | null;
  entries: ExternalEntry[];
}

/** Why a scenario or a row has no verdict that can be compared. */
export type Exclusion =
  | 'missing'
  | Exclude<EntryState, 'verified'>
  | 'different-proposal'
  | 'proposal-unverified'
  | 'different-page-state'
  | 'page-state-unverified';

/** A row with the scenario it belongs to. `scenarioId` is null only for a row that is out of scope. */
export interface ResolvedRow {
  entry: ExternalEntry;
  scenarioId: string | null;
  exclusion: Exclusion | null;
  /** The file itself shows proposal and page state, or a person confirmed them. */
  basis: 'file' | 'person' | null;
}

/** `message` is safe to print anywhere; `detail` may quote the private file. */
export interface Problem {
  row: number | null;
  message: string;
  detail: string;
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
  /** How many comparable rows the external file has for this scenario. */
  observations: number;
  basis: ResolvedRow['basis'];
  relation: Relation;
  /** Both sides give the same reasons. Null when there is nothing to compare. */
  sameReasons: boolean | null;
  /** The side whose decision matches the label; null when both, neither or only one side decided. */
  supportedByLabel: 'benchmark' | 'external' | null;
  /** Empty when the scenario is compared or nothing was submitted. */
  exclusions: Exclusion[];
}

export interface ErrorLists {
  /** Correct repairs answered `different`. */
  falsePositives: string[];
  /** Wrong repairs answered `same`. */
  missed: string[];
  /** Wrong repairs answered `uncertain`: used in HealGuard's default mode, stopped in strict mode. */
  undecidedWrong: string[];
}

export interface Agreement {
  /** Scenarios with a comparable verdict, of all 18. */
  coverage: Ratio;
  /** Equal verdicts, of the compared scenarios. No share when nothing could be compared. */
  equal: Ratio;
  opposite: number;
  certainty: number;
  /** Rows: benchmark verdict. Columns: external verdict. */
  table: Record<Verdict, Record<Verdict, number>>;
}

/** The complete comparison. It quotes the external file, so it is private unless the data is synthetic. */
export interface Comparison {
  id: string;
  status: Status;
  synthetic: boolean;
  reference: Reference;
  /** What was submitted, or null while nothing was. */
  external: { submission: Submission; format: ExternalFormat; rows: ResolvedRow[] } | null;
  /** Differences in version or browser that could explain a different verdict. */
  conditions: string[];
  scenarios: ScenarioComparison[];
  agreement: Agreement | null;
  benchmark: { all: Metrics; errors: ErrorLists };
  /** Both sides on the scenarios both evaluated, so neither is judged on easier ones. */
  common: { benchmark: Metrics; external: Metrics; errors: ErrorLists } | null;
}

/**
 * What may be published: only the fields listed here, copied one by one. It has verdicts and numbers, and no evaluator,
 * reason, native id, locator, environment, file name or checksum of the external side.
 */
export interface PublicSummary {
  schemaVersion: string;
  id: string;
  status: Status;
  synthetic: boolean;
  subject: { repository: string; commit: string };
  benchmark: Pick<Reference, 'run' | 'artifact' | 'dataset'>;
  /** Version of the external HealGuard, only if it is a plain version number. */
  externalVersion: string | null;
  /** Rows left out because they are not about these scenarios. */
  rowsOutOfScope: number;
  scenarios: {
    scenarioId: string;
    title: string;
    truth: Classification;
    benchmark: Side;
    external: Omit<Side, 'reasons'> | null;
    relation: Relation;
    supportedByLabel: ScenarioComparison['supportedByLabel'];
    confirmedByPerson: boolean;
    exclusions: Exclusion[];
  }[];
  agreement: Agreement | null;
  metrics: { benchmark: Metrics; common: { benchmark: Metrics; external: Metrics } | null };
  errors: { benchmark: ErrorLists; external: ErrorLists | null };
}
