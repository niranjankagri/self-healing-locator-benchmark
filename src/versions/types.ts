import type { PerRelease, ReleaseId } from '../adapters/healguard/releases.ts';
import type { Classification, DatasetName, IdentityResult, LocatorSpec, Verdict } from '../models/types.ts';

export { RELEASES, type PerRelease, type ReleaseId } from '../adapters/healguard/releases.ts';

/** Healenium's 72 own heals on the benchmark pages stay out: they repeat lookups of the extended and holdout sets. */
export const COMPARED_DATASETS = ['original', 'extended', 'holdout'] as const satisfies DatasetName[];
export type ComparedDataset = (typeof COMPARED_DATASETS)[number];

export interface CaseKey {
  dataset: ComparedDataset;
  caseId: string;
  lookupId: string;
}

/** What one release answered for one proposal in one repeat. */
export interface ReleaseCheck extends CaseKey {
  release: ReleaseId;
  repeat: number;
  status: 'completed' | 'unresolved' | 'execution-error';
  matchCount: number;
  /** Structural path of the checked element, read right before and right after the check. */
  path: { before: string; after: string } | null;
  identity: IdentityResult | null;
  /** Visible controls inside the checked element. */
  controls: number | null;
  error: string | null;
}

/** An answer without the fingerprints, which are the same for both releases. */
export type Answer = Pick<IdentityResult, 'verdict' | 'kind' | 'reasons' | 'score'>;

export interface Changes {
  verdict: boolean;
  reasons: boolean;
  kind: boolean;
  score: boolean;
}

/** One proposal, checked by both releases with the same answer in every repeat. */
export interface PairedCase extends CaseKey {
  path: string;
  answers: PerRelease<Answer>;
  changed: Changes;
  baseline: IdentityResult['baseline'];
  actual: IdentityResult['actual'];
  controls: number | null;
}

/** Everything a simulated rule may look at. No label, case id or expected element. */
export interface RuleInput {
  verdict: Verdict;
  before: { name?: string; heading?: string; container?: string; controls: number | null };
  after: { name?: string; heading?: string; container?: string; controls: number | null };
}

export interface MessageProposal {
  id: string;
  locator: LocatorSpec;
  source: 'synthetic';
}
export interface MessagePair {
  id: string;
  page: string;
  change: string;
  isolates: string;
  /** Where the changed page has a Dismiss button. */
  dismiss: 'inside' | 'beside' | null;
  proposals: MessageProposal[];
}
export interface MessageManifest {
  version: string;
  description: string;
  before: string;
  originalLocator: LocatorSpec;
  pairs: MessagePair[];
  /** Only the first set has this control. */
  alertOnly?: MessageProposal & { page: string; change: string };
}
export interface MessageTruths {
  version: string;
  description: string;
  target: LocatorSpec;
  truths: { caseId: string; classification: Classification; text: string; justification: string }[];
}

/** One synthetic proposal after both checks and the audit of its page. */
export interface MessageResult {
  caseId: string;
  pair: string;
  change: string;
  answers: PerRelease<Answer>;
  input: RuleInput;
  /** Whether the checked element contains the message as an element of its own. */
  containsMessage: boolean;
}
