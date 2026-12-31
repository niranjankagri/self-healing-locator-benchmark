import type { Effect, Fingerprint, HealDecision } from 'healguard';

export const DATASETS = ['original', 'extended', 'holdout', 'healenium-extended'] as const;
export type DatasetName = (typeof DATASETS)[number];
export const BROWSERS = ['chromium', 'firefox', 'webkit'] as const;
export type BrowserName = (typeof BROWSERS)[number];
export const STRATEGIES = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type StrategyId = (typeof STRATEGIES)[number];
export type Release = 'v1' | 'v2';
export type ApplicationName = 'toolbox-shop' | 'depot';

export interface LocatorSpec {
  by: 'id' | 'css' | 'xpath';
  value: string;
}
export type PerRelease<T> = Record<Release, T>;

export interface Step {
  action: 'click' | 'fill';
  target: PerRelease<LocatorSpec>;
  value?: string;
  /** Path the browser must reach after the step. */
  expectUrl?: string;
}

export interface HealeniumCandidate {
  score: number;
  element: string;
}

/** What the real Healenium backend reported for a proposal. Null for hand-written proposals. */
export interface HealeniumEvidence {
  score: number;
  runnerUp: number | null;
  candidates: HealeniumCandidate[];
  upstreamDecision?: string;
  upstreamTest?: string;
}

/**
 * Everything the engine and the verifiers may see. It deliberately has no expected result: that lives in
 * {@link GroundTruth}, in another file, and is joined only after the verdicts are written.
 */
export interface CaseInput {
  id: string;
  dataset: DatasetName;
  /** Cases with the same page state and original locator share one lookup, one baseline and one heal. */
  lookupId: string;
  title: string;
  category: string;
  subcategory: string;
  application: ApplicationName;
  page: string;
  releases: { original: Release; modified: Release };
  pageObjectMethod: string;
  interactionSequence: string[];
  setup: Step[];
  /** Element that must exist before the page counts as loaded (late-rendered content). */
  ready?: PerRelease<LocatorSpec>;
  action: 'click' | 'fill' | 'read';
  value?: string;
  followUp: Step[];
  originalLocator: LocatorSpec;
  proposedLocator: LocatorSpec;
  proposalSource: 'healenium-recorded' | 'healenium-live' | 'synthetic';
  healenium: HealeniumEvidence | null;
}

export type Assertion =
  | { type: 'request'; method: string; path: string; body?: Record<string, unknown> }
  | { type: 'url'; path: string }
  | { type: 'text'; pattern: string }
  | { type: 'state'; key: string; equals: unknown };

export type Classification = 'correct' | 'incorrect';

export interface GroundTruth {
  caseId: string;
  classification: Classification;
  businessTarget: string;
  /** The right element on the modified release, or null when the release removed it. */
  expectedTarget: LocatorSpec | null;
  expectedOutcome: 'accept' | 'reject';
  justification: string;
  /** `executable`: the business assertion alone proves the label. `judgement`: a person's call the assertion cannot settle. */
  basis: 'executable' | 'judgement' | 'derived';
  assertion: Assertion;
  source: string;
}

export interface ObservedRequest {
  method: string;
  /** Path with its query string. */
  path: string;
  body: unknown;
}

/** What a step visibly did, recorded by the benchmark itself and independent of HealGuard. */
export interface Observation {
  requests: ObservedRequest[];
  path: string;
  dialogs: string[];
  storage: Record<string, string>;
  text: string | null;
  /** The action or a follow-up step could not be carried out. */
  failure: string | null;
}

export type Verdict = 'same' | 'different' | 'uncertain';

export interface IdentityResult {
  verdict: Verdict;
  kind: string | null;
  reasons: string[];
  score: number;
  /** HealGuard's default mode throws FalseHealError for `different`. */
  threw: boolean;
  baseline: Fingerprint;
  actual: Fingerprint;
}

export interface EffectResult {
  /** `not-applicable`: the lookup only reads text, so there is no action whose effect could be compared. */
  status: 'compared' | 'not-applicable' | 'action-failed';
  verdict: Verdict | null;
  reasons: string[];
  baseline: Effect | null;
  actual: Effect | null;
  error: string | null;
}

export interface Timings {
  stateMs: number;
  identityMs: number;
  effectMs: number;
  totalMs: number;
}

export interface Execution {
  caseId: string;
  lookupId: string;
  dataset: DatasetName;
  browser: BrowserName;
  repeat: number;
  status: 'completed' | 'unresolved' | 'execution-error';
  matchCount: number;
  /** Structural path of the element the proposal resolved to. */
  proposedPath: string | null;
  identity: IdentityResult | null;
  effect: EffectResult | null;
  observation: Observation | null;
  payload: { verdict: 'same' | 'different' | 'not-applicable'; reasons: string[] };
  timings: Timings;
  error: string | null;
}

export interface HealExecution {
  lookupId: string;
  dataset: DatasetName;
  browser: BrowserName;
  repeat: number;
  status: 'completed' | 'execution-error';
  decision: HealDecision | null;
  acceptedPath: string | null;
  healMs: number;
  error: string | null;
}

/** Checks of the dataset itself, made after the verdicts, on the running application. */
export interface AuditRecord {
  caseId: string;
  expectedPath: string | null;
  proposedPath: string | null;
  originalMatchesOnModified: number;
  originalAssertionPassed: boolean;
  expectedAssertionPassed: boolean | null;
  proposedAssertionPassed: boolean | null;
  classification: Classification;
  problems: string[];
  screenshots: { original: string | null; modified: string | null };
}

export interface LookupBaseline {
  effect: Effect | null;
  observation: Observation;
}

export interface Manifest {
  runId: string;
  startedAt: string;
  finishedAt: string;
  mode: 'recorded' | 'live';
  browser: { name: BrowserName; version: string };
  baseline: 'committed' | 'fresh';
  /** Only set when the build that checked also recorded the baseline, instead of the benchmark release. */
  baselineBy?: string;
  repeats: number;
  workers: number;
  node: string;
  platform: string;
  dependencies: Record<string, string>;
  commit: string | null;
  upstream: Record<string, { repository: string; commit: string }>;
  datasets: { name: DatasetName; version: string; cases: number; sha256: string }[];
  filters: { scenario: string | null; category: string | null };
}

export interface RunResults {
  manifest: Manifest;
  cases: CaseInput[];
  truths: GroundTruth[];
  executions: Execution[];
  heals: HealExecution[];
  audits: AuditRecord[];
}
