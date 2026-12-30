import { Ajv } from 'ajv';
import type { Fingerprint } from 'healguard';
import { fromRoot } from '../configuration/config.ts';
import type { Verdict } from '../models/types.ts';
import { readJson } from '../utilities/files.ts';
import type {
  ElementState,
  EntryState,
  ExternalEntry,
  ExternalFormat,
  ExternalResults,
  Problem,
  ReviewLabel,
} from './model.ts';

/** Fields any format may have. They can only take a verdict away. */
interface Outcome {
  recorded?: boolean;
  status?: 'completed' | 'recorded-only' | 'unresolved' | 'execution-error' | 'not-checked';
  error?: string | null;
  /** False: Healenium proposed nothing, so there was no element to verify. */
  healenium_healed?: boolean;
}
interface BenchmarkRow extends Outcome {
  id?: string;
  caller?: string;
  originalLocator?: string;
  proposedLocator?: string;
  before?: ElementState;
  after?: ElementState;
  verdict: Verdict | null;
  reasons?: string[];
  score?: number | null;
}
/** `.healguard/report.json`, written by HealGuard's flush(). */
interface HealGuardReport {
  summary: Record<'checks' | 'recorded' | 'same' | 'uncertain' | 'different', number>;
  results: (Outcome & {
    key: string;
    recorded: boolean;
    verdict: Verdict;
    reasons: string[];
    score: number;
  })[];
}
/** The file HealGuard's own Healenium evaluation writes, optionally with the locators of the heal. */
interface HealGuardVerdicts {
  healguard_version: string;
  rows: (Outcome & {
    id?: string;
    pageObject?: string;
    locator?: string;
    healedTo?: string;
    /** Role and name before and after, for example `button "in cart"`. */
    original?: string | null;
    healenium_picked?: string | null;
    healguard_verdict?: Verdict | null;
    healguard_reasons?: string[];
  })[];
}

/** One check() of a replayed journey: a plain list of these, without any metadata of the run. */
interface JourneyCheck {
  journey: string;
  method: string;
  locator: string;
  healedTo: string;
  review: ReviewLabel;
  verdict: Verdict;
  reasons: string[];
  baseline: Fingerprint;
  actual: Fingerprint;
}

/** An input that cannot be used, with every problem found. */
export class SubmissionError extends Error {
  readonly problems: Problem[];
  constructor(problems: Problem[]) {
    super(problems.map((p) => p.message).join('; '));
    this.problems = problems;
  }
}

export const problem = (message: string, detail = message, row: number | null = null): Problem => ({
  row,
  message,
  detail,
});

const SCHEMAS = fromRoot('datasets', 'schemas');

/** Schema problems of a value. The messages name fields and rows, never the values in them. */
export function schemaProblems(value: unknown, file: string, definition?: string): Problem[] {
  const schema = readJson<{ $id: string }>(`${SCHEMAS}/${file}`);
  const ajv = new Ajv({ allErrors: true, strict: false });
  ajv.addSchema(schema);
  const validate = ajv.getSchema(definition ? `${schema.$id}#/$defs/${definition}` : schema.$id);
  if (!validate) throw new Error(`Schema ${file} has no definition "${definition}"`);
  if (validate(value)) return [];
  return (validate.errors ?? []).map((e) => {
    const [, index, field] = /^(?:\/results|\/rows)?\/(\d+)(?:\/(.*))?$/.exec(e.instancePath) ?? [];
    const row = index === undefined ? null : Number(index) + 1;
    const where = row === null ? e.instancePath || 'the file' : field || 'the row';
    return problem(`${where} ${e.message ?? 'is invalid'}`, undefined, row);
  });
}

function detect(value: unknown): ExternalFormat {
  if (Array.isArray(value) && value.length) return 'journey-checks';
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    if ('rows' in value) return 'healguard-verdicts';
    if ('results' in value) return 'summary' in value ? 'healguard-report' : 'benchmark';
  }
  throw new SubmissionError([
    problem(
      'unknown format: expected the benchmark format, a HealGuard report.json, a HealGuard verdict file or a list of journey checks. ' +
        'A heals.jsonl ledger holds decisions of HealGuard as healer, not checks of the proposed elements',
    ),
  ]);
}

/** An error or a missing check always wins over a verdict: it may be left over from an earlier step. */
function stateOf(row: Outcome, verdict: Verdict | null | undefined): EntryState {
  if (row.error || row.status === 'execution-error') return 'execution-error';
  if (row.status === 'unresolved') return 'unresolved';
  // HealGuard answers "same" when it records an unknown element. Nothing was compared, so it is no verdict
  if (row.recorded || row.status === 'recorded-only') return 'recorded-only';
  // Also when the status says completed: a verdict without a heal can only be left over
  if (row.healenium_healed === false || row.status === 'not-checked' || !verdict) return 'not-checked';
  return 'verified';
}

type Identity = Pick<
  ExternalEntry,
  'nativeId' | 'caller' | 'originalLocator' | 'proposedLocator' | 'recorded' | 'checked' | 'step'
>;

function entry(
  index: number,
  identity: Partial<Identity>,
  row: Outcome,
  verdict: Verdict | null | undefined,
  reasons: string[] = [],
  score: number | null = null,
): ExternalEntry {
  const state = stateOf(row, verdict);
  const checked = state === 'verified';
  return {
    row: index + 1,
    nativeId: null,
    caller: null,
    originalLocator: null,
    proposedLocator: null,
    recorded: null,
    checked: null,
    step: null,
    ...identity,
    state,
    verdict: checked ? (verdict ?? null) : null,
    reasons,
    score: checked ? score : null,
  };
}

function fromReport(file: HealGuardReport): ExternalEntry[] {
  const count = (verdict: Verdict): number =>
    file.results.filter((r) => !r.recorded && r.verdict === verdict).length;
  const actual = {
    checks: file.results.length,
    recorded: file.results.filter((r) => r.recorded).length,
    same: count('same'),
    uncertain: count('uncertain'),
    different: count('different'),
  };
  const wrong = Object.entries(actual)
    .filter(([name, value]) => file.summary[name as keyof typeof actual] !== value)
    .map(([name, value]) =>
      problem(
        `the summary says ${name} ${file.summary[name as keyof typeof actual]}, but the results have ${value}`,
      ),
    );
  if (wrong.length) throw new SubmissionError(wrong);
  return file.results.map((r, i) => {
    const [caller, originalLocator, proposedLocator, ...rest] = r.key.split(' | ');
    // A key can be the heal itself: the page-object method and both locators
    const heal = proposedLocator && !rest.length ? { caller, originalLocator, proposedLocator } : {};
    return entry(i, { nativeId: r.key, ...heal }, r, r.verdict, r.reasons, r.score);
  });
}

function element(text: string | null | undefined): ElementState | null {
  const match = /^(\S*) ?"([\s\S]*)"$/.exec(text ?? '');
  return match ? { role: match[1] ?? '', name: match[2] ?? '' } : null;
}

const fromVerdicts = (file: HealGuardVerdicts): ExternalEntry[] =>
  file.rows.map((r, i) =>
    entry(
      i,
      {
        nativeId: r.id ?? null,
        caller: r.pageObject ?? null,
        originalLocator: r.locator ?? null,
        proposedLocator: r.healedTo ?? null,
        recorded: element(r.original),
        checked: element(r.healenium_picked),
      },
      r,
      r.healguard_verdict,
      r.healguard_reasons,
    ),
  );

const fromBenchmark = (rows: BenchmarkRow[]): ExternalEntry[] =>
  rows.map((r, i) =>
    entry(
      i,
      {
        nativeId: r.id ?? null,
        caller: r.caller ?? null,
        originalLocator: r.originalLocator ?? null,
        proposedLocator: r.proposedLocator ?? null,
        recorded: r.before ?? null,
        checked: r.after ?? null,
      },
      r,
      r.verdict,
      r.reasons,
      r.score,
    ),
  );

function fromJourneys(checks: JourneyCheck[]): ExternalEntry[] {
  const seen = new Map<string, number>();
  const state = ({ role, name }: Fingerprint): ElementState => ({ role, name });
  return checks.map((c, i) => {
    const key = JSON.stringify([c.journey, c.method, c.locator, c.healedTo, c.review]);
    const occurrence = (seen.get(key) ?? 0) + 1;
    seen.set(key, occurrence);
    return entry(
      i,
      {
        caller: c.method,
        originalLocator: c.locator,
        proposedLocator: c.healedTo,
        recorded: state(c.baseline),
        checked: state(c.actual),
        step: { journey: c.journey, occurrence, review: c.review },
      },
      {},
      c.verdict,
      c.reasons,
    );
  });
}

/** Reads a raw result file without changing any verdict. */
export function parseExternal(value: unknown): ExternalResults {
  const format = detect(value);
  const problems = schemaProblems(value, 'external-results.schema.json', format);
  if (problems.length) throw new SubmissionError(problems);
  switch (format) {
    case 'benchmark': {
      const file = value as { tool?: { name: string; version?: string }; results: BenchmarkRow[] };
      const { name = null, version = null } = file.tool ?? {};
      return { format, toolName: name, toolVersion: version, entries: fromBenchmark(file.results) };
    }
    case 'healguard-report':
      return { format, toolName: null, toolVersion: null, entries: fromReport(value as HealGuardReport) };
    case 'healguard-verdicts': {
      const file = value as HealGuardVerdicts;
      return { format, toolName: null, toolVersion: file.healguard_version, entries: fromVerdicts(file) };
    }
    case 'journey-checks':
      return { format, toolName: null, toolVersion: null, entries: fromJourneys(value as JourneyCheck[]) };
  }
}
