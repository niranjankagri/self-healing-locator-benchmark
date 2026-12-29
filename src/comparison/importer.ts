import { Ajv } from 'ajv';
import { toSeleniumBy } from '../adapters/healenium/locators.ts';
import { fromRoot } from '../configuration/config.ts';
import type { CaseInput, Verdict } from '../models/types.ts';
import { readJson } from '../utilities/files.ts';
import type { ExternalEntry, ExternalFormat, ExternalResults, Submission } from './model.ts';

interface BenchmarkFile {
  results: { id: string; verdict: Verdict | null; reasons?: string[]; score?: number | null }[];
}
/** `.healguard/report.json`, written by HealGuard's flush(). */
interface HealGuardReport {
  summary: Record<'checks' | 'recorded' | 'same' | 'uncertain' | 'different', number>;
  results: { key: string; recorded: boolean; verdict: Verdict; reasons: string[]; score: number }[];
}
/** The file HealGuard's own Healenium evaluation writes, optionally with the locators of the heal. */
interface HealGuardVerdicts {
  healguard_version: string;
  rows: {
    id?: string;
    pageObject?: string;
    locator?: string;
    healedTo?: string;
    healguard_verdict?: Verdict;
    healguard_reasons?: string[];
  }[];
}

const SCHEMAS = fromRoot('datasets', 'schemas');

/** Schema problems of a value, in words. An empty list means it is valid. */
export function schemaProblems(value: unknown, file: string, definition?: string): string[] {
  const schema = readJson<{ $id: string }>(`${SCHEMAS}/${file}`);
  const ajv = new Ajv({ allErrors: true, strict: false });
  ajv.addSchema(schema);
  const validate = ajv.getSchema(definition ? `${schema.$id}#/$defs/${definition}` : schema.$id);
  if (!validate) throw new Error(`Schema ${file} has no definition "${definition}"`);
  if (validate(value)) return [];
  return (validate.errors ?? []).map((e) => `${e.instancePath || '/'} ${e.message ?? 'is invalid'}`);
}

function detect(value: unknown): ExternalFormat {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    if ('rows' in value) return 'healguard-verdicts';
    if ('results' in value) return 'summary' in value ? 'healguard-report' : 'benchmark';
  }
  throw new Error(
    'Unknown format: expected the benchmark format, a HealGuard report.json or a HealGuard verdict file. ' +
      'A heals.jsonl ledger holds decisions of HealGuard as healer, not checks of the proposed elements',
  );
}

const verified = (
  externalId: string,
  verdict: Verdict | null | undefined,
  reasons: string[] = [],
  score: number | null = null,
): ExternalEntry => ({
  externalId,
  state: verdict ? 'verified' : 'not-checked',
  verdict: verdict ?? null,
  reasons,
  score,
});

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
  for (const [name, value] of Object.entries(actual)) {
    const stated = file.summary[name as keyof typeof actual];
    if (stated !== value)
      throw new Error(`The summary says ${name} ${stated}, but the results have ${value}`);
  }
  return file.results.map((r) =>
    // HealGuard answers "same" when it records an unknown element. Nothing was compared, so it is no verdict
    r.recorded
      ? { externalId: r.key, state: 'recorded-only', verdict: null, reasons: r.reasons, score: null }
      : verified(r.key, r.verdict, r.reasons, r.score),
  );
}

/** Name of a heal made of its page-object method and both locators, in Selenium's notation. */
export const healKey = (pageObject: string, locator: string, healedTo: string): string =>
  [pageObject, locator, healedTo].join(' | ');

function fromVerdicts(file: HealGuardVerdicts): ExternalEntry[] {
  return file.rows.map((r) => {
    const id = r.id ?? healKey(r.pageObject ?? '', r.locator ?? '', r.healedTo ?? '');
    return verified(id, r.healguard_verdict, r.healguard_reasons);
  });
}

/** Reads a raw result file without changing any verdict. */
export function parseExternal(value: unknown): ExternalResults {
  const format = detect(value);
  const problems = schemaProblems(value, 'external-results.schema.json', format);
  if (problems.length) throw new Error(`Invalid ${format} file: ${problems.join('; ')}`);
  switch (format) {
    case 'benchmark': {
      const entries = (value as BenchmarkFile).results.map((r) =>
        verified(r.id, r.verdict, r.reasons, r.score),
      );
      return { format, toolVersion: null, entries };
    }
    case 'healguard-report':
      return { format, toolVersion: null, entries: fromReport(value as HealGuardReport) };
    case 'healguard-verdicts': {
      const file = value as HealGuardVerdicts;
      return { format, toolVersion: file.healguard_version, entries: fromVerdicts(file) };
    }
  }
}

/**
 * Assigns raw entries to scenarios by id, by the submission's mapping or by the exact heal. A name that fits none of
 * them is a problem for a person: guessing could attach a verdict to the wrong scenario.
 */
export function mapEntries(
  entries: ExternalEntry[],
  cases: CaseInput[],
  submission: Pick<Submission, 'mapping' | 'outOfScope'>,
): { byScenario: Map<string, ExternalEntry[]>; problems: string[] } {
  const problems: string[] = [];
  const ids = new Set(cases.map((c) => c.id));
  const byHeal = new Map(
    cases.map((c) => [
      healKey(c.pageObjectMethod, toSeleniumBy(c.originalLocator), toSeleniumBy(c.proposedLocator)),
      c.id,
    ]),
  );
  const mapping = new Map(submission.mapping.map((m) => [m.externalId, m.scenarioId]));
  const skipped = new Set(submission.outOfScope.map((o) => o.externalId));
  const present = new Set(entries.map((e) => e.externalId));
  if (mapping.size !== submission.mapping.length) problems.push('the mapping names one external id twice');
  for (const [externalId, scenarioId] of mapping) {
    if (!ids.has(scenarioId)) problems.push(`mapping of "${externalId}": unknown scenario ${scenarioId}`);
    if (skipped.has(externalId)) problems.push(`"${externalId}" is both mapped and out of scope`);
  }
  for (const id of [...mapping.keys(), ...skipped]) {
    if (!present.has(id)) problems.push(`"${id}" is not in the raw file`);
  }
  const byScenario = new Map<string, ExternalEntry[]>();
  for (const entry of entries) {
    if (skipped.has(entry.externalId)) continue;
    const scenarioId =
      mapping.get(entry.externalId) ??
      (ids.has(entry.externalId) ? entry.externalId : byHeal.get(entry.externalId));
    if (!scenarioId) {
      const near = cases.filter((c) => entry.externalId.includes(c.pageObjectMethod)).map((c) => c.id);
      const hint = near.length ? ` (same page-object method: ${near.join(', ')})` : '';
      problems.push(`"${entry.externalId}" fits no scenario${hint}: add it to mapping or outOfScope`);
    } else byScenario.set(scenarioId, [...(byScenario.get(scenarioId) ?? []), entry]);
  }
  return { byScenario, problems };
}
