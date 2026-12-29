import type { Effect, Fingerprint } from 'healguard';
import type {
  AuditRecord,
  CaseInput,
  EffectResult,
  Execution,
  GroundTruth,
  HealExecution,
  IdentityResult,
  Observation,
  RunResults,
  Verdict,
} from '../../src/models/types.ts';

/** Test data. Every builder returns a valid object; a test names only what it is about. */
export const aCase = (over: Partial<CaseInput> = {}): CaseInput => ({
  id: 'EXT-001',
  dataset: 'extended',
  lookupId: 'save',
  title: 'Save button renamed',
  category: 'attribute-changes',
  subcategory: 'id',
  application: 'depot',
  page: 'profile',
  releases: { original: 'v1', modified: 'v2' },
  pageObjectMethod: 'ProfilePage#save',
  interactionSequence: ['Open profile', 'Click the element under test'],
  setup: [],
  action: 'click',
  followUp: [],
  originalLocator: { by: 'id', value: 'save' },
  proposedLocator: { by: 'css', value: 'button.save' },
  proposalSource: 'synthetic',
  healenium: null,
  ...over,
});

export const aTruth = (over: Partial<GroundTruth> = {}): GroundTruth => ({
  caseId: 'EXT-001',
  classification: 'correct',
  businessTarget: 'Save button',
  expectedTarget: { by: 'css', value: 'button.save' },
  expectedOutcome: 'accept',
  justification: 'Same control',
  basis: 'executable',
  assertion: { type: 'request', method: 'POST', path: '/api/save' },
  source: 'test',
  ...over,
});

const fingerprint = {
  tag: 'button',
  role: 'button',
  name: 'Save',
  nameAttr: '',
  hrefPath: '',
  container: 'main',
  heading: 'Profile',
  slot: { index: 0, count: 1 },
  icon: '',
  dupCount: 1,
} as unknown as Fingerprint;

export const anIdentity = (verdict: Verdict, reasons = [`verdict ${verdict}`]): IdentityResult => ({
  verdict,
  kind: null,
  reasons,
  score: 1,
  threw: verdict === 'different',
  baseline: fingerprint,
  actual: fingerprint,
});

const effect = {
  requests: [],
  urlChange: null,
  dialogs: [],
  domDelta: {},
  valueChanges: 0,
} as unknown as Effect;

export const anEffect = (verdict: Verdict | 'not-applicable' | 'action-failed'): EffectResult => {
  if (verdict === 'not-applicable' || verdict === 'action-failed') {
    const error = verdict === 'action-failed' ? 'element is not visible' : null;
    return { status: verdict, verdict: null, reasons: [], baseline: null, actual: null, error };
  }
  return {
    status: 'compared',
    verdict,
    reasons: [`effect ${verdict}`],
    baseline: effect,
    actual: effect,
    error: null,
  };
};

export const anObservation = (over: Partial<Observation> = {}): Observation => ({
  requests: [],
  path: '/app/profile',
  dialogs: [],
  storage: {},
  text: null,
  failure: null,
  ...over,
});

export const anExecution = (over: Partial<Execution> = {}): Execution => ({
  caseId: 'EXT-001',
  lookupId: 'save',
  dataset: 'extended',
  browser: 'chromium',
  repeat: 1,
  status: 'completed',
  matchCount: 1,
  proposedPath: 'html:nth-child(1) > button:nth-child(1)',
  identity: anIdentity('same'),
  effect: anEffect('same'),
  observation: anObservation(),
  payload: { verdict: 'same', reasons: [] },
  timings: { stateMs: 10, identityMs: 2, effectMs: 30, totalMs: 42 },
  error: null,
  ...over,
});

export const aHeal = (
  status: 'accepted' | 'abstained' | 'rejected',
  acceptedPath: string | null = null,
): HealExecution => ({
  lookupId: 'save',
  dataset: 'extended',
  browser: 'chromium',
  repeat: 1,
  status: 'completed',
  decision: {
    status,
    explanation: `heal ${status}`,
    suggestedLocator: null,
  } as unknown as HealExecution['decision'],
  acceptedPath,
  healMs: 20,
  error: null,
});

export const anAudit = (over: Partial<AuditRecord> = {}): AuditRecord => ({
  caseId: 'EXT-001',
  expectedPath: 'html:nth-child(1) > button:nth-child(1)',
  proposedPath: 'html:nth-child(1) > button:nth-child(1)',
  originalMatchesOnModified: 0,
  originalAssertionPassed: true,
  expectedAssertionPassed: true,
  proposedAssertionPassed: true,
  classification: 'correct',
  problems: [],
  screenshots: { original: null, modified: null },
  ...over,
});

export const aRun = (over: Partial<RunResults> = {}): RunResults => ({
  manifest: {
    runId: 'test',
    startedAt: '2026-01-01T00:00:00.000Z',
    finishedAt: '2026-01-01T00:01:00.000Z',
    mode: 'recorded',
    browser: { name: 'chromium', version: '1.0' },
    baseline: 'committed',
    repeats: 1,
    workers: 1,
    node: 'v24.0.0',
    platform: 'linux-x64',
    dependencies: { healguard: '1.0.0', '@playwright/test': '1.0.0' },
    commit: '0123456789',
    upstream: {},
    datasets: [{ name: 'extended', version: '1.0.0', cases: 1, sha256: 'a'.repeat(64) }],
    filters: { scenario: null, category: null },
  },
  cases: [aCase()],
  truths: [aTruth()],
  executions: [anExecution()],
  heals: [],
  audits: [anAudit()],
  ...over,
});

/** A run with one wrong and one correct repair per given pair of verdicts, ids EXT-001, EXT-002 and so on. */
export function aRunOf(
  entries: { truth: 'correct' | 'incorrect'; execution: Partial<Execution>; case?: Partial<CaseInput> }[],
): RunResults {
  const ids = entries.map((_, i) => `EXT-${String(i + 1).padStart(3, '0')}`);
  return aRun({
    cases: entries.map((e, i) => aCase({ id: ids[i] as string, ...e.case })),
    truths: entries.map((e, i) =>
      aTruth({
        caseId: ids[i] as string,
        classification: e.truth,
        expectedOutcome: e.truth === 'correct' ? 'accept' : 'reject',
      }),
    ),
    executions: entries.map((e, i) => anExecution({ caseId: ids[i] as string, ...e.execution })),
    audits: entries.map((_, i) => anAudit({ caseId: ids[i] as string })),
  });
}
