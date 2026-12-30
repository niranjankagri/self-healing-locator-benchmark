import { toSeleniumBy } from '../adapters/healenium/locators.ts';
import type { CaseInput, GroundTruth } from '../models/types.ts';
import { isControl, normalised, relabelled, resolveControls, sameElement } from './controls.ts';
import { problem } from './importer.ts';
import type {
  ControlRow,
  Exclusion,
  ExternalEntry,
  Problem,
  ReferenceScenario,
  ResolvedRow,
  RowSelector,
  Submission,
} from './model.ts';

/** What one field of a row says about its scenario. An empty set fits no scenario at all. */
interface Source {
  name: string;
  value: string;
  cases: Set<string>;
}

type Plan = Pick<Submission, 'mapping' | 'outOfScope' | 'confirmed'>;

const picks = (s: RowSelector, e: ExternalEntry): boolean =>
  (s.row === undefined || s.row === e.row) && (s.externalId === undefined || s.externalId === e.nativeId);
const nameOf = (s: RowSelector): string =>
  [s.row && `row ${s.row}`, s.externalId && `"${s.externalId}"`].filter(Boolean).join(', ');

/** Benchmark ids in any spelling (`hlm 4`, `run-HLM-04`), so a mapping cannot redirect one that is written differently. */
function benchmarkIds(nativeId: string): string[] {
  const found = nativeId.matchAll(/(?<![a-z0-9])(HLM|EXT|HLD|HEX)[\s_-]*(\d+)(?!\d)/gi);
  return [
    ...new Set(
      [...found].map(([, kind = '', number = '']) => {
        const width = kind.toUpperCase() === 'HLM' ? 2 : 3;
        return `${kind.toUpperCase()}-${String(Number(number)).padStart(width, '0')}`;
      }),
    ),
  ];
}

/** Every field that says something about the scenario, each looked up on its own. */
function sources(e: ExternalEntry, cases: CaseInput[], plan: Plan): { found: Source[]; problems: Problem[] } {
  const found: Source[] = [];
  const problems: Problem[] = [];
  const add = (name: string, value: string, test: (c: CaseInput) => boolean): void => {
    found.push({ name, value, cases: new Set(cases.filter(test).map((c) => c.id)) });
  };
  for (const id of benchmarkIds(e.nativeId ?? '')) add('id', id, (c) => c.id === id);
  for (const m of plan.mapping) {
    if (picks(m, e)) add('mapping', m.scenarioId, (c) => c.id === m.scenarioId);
  }
  if (e.caller !== null) add('caller', e.caller, (c) => c.pageObjectMethod === e.caller?.trim());
  for (const [name, text, of] of [
    ['old locator', e.originalLocator, (c: CaseInput) => c.originalLocator],
    ['proposed locator', e.proposedLocator, (c: CaseInput) => c.proposedLocator],
  ] as const) {
    if (text === null) continue;
    const locator = normalised(text);
    if (locator) add(name, locator, (c) => toSeleniumBy(of(c)) === locator);
    else problems.push(problem(`the ${name} is not in Selenium notation`, `${name}: ${text}`, e.row));
  }
  return { found, problems };
}

const describe = (about: Source[]): string =>
  about.map((s) => `${s.name} "${s.value}" fits ${[...s.cases].join(', ') || 'none'}`).join('; ');
const namesOf = (about: Source[]): string => [...new Set(about.map((s) => s.name))].join(', ');
const shared = (about: Source[], cases: CaseInput[]): string[] =>
  cases.map((c) => c.id).filter((id) => about.every((s) => s.cases.has(id)));
const names = (s: Source): boolean => s.name === 'id' || s.name === 'mapping';

/**
 * Leaving out a row about a known scenario would hide a result, so the evidence is checked before the exclusion. A
 * known id or mapping is enough. Without one it takes two fields of the heal, and a caller or old locator that no
 * scenario has shows another case.
 */
function outOfScopeProblems(e: ExternalEntry, cases: CaseInput[], plan: Plan): Problem[] {
  const { found } = sources(e, cases, plan);
  const known = found.filter((s) => s.cases.size);
  const foreign = found.some((s) => !s.cases.size && (s.name === 'caller' || s.name === 'old locator'));
  if (!known.some(names) && (foreign || known.length < 2)) return [];
  const message = shared(known, cases).length
    ? 'the row is out of scope, but it is about a known scenario'
    : `the row is out of scope, but its sources point to different known scenarios (${namesOf(known)})`;
  return [problem(message, `${message}: ${describe(known)}`, e.row)];
}

/** The scenario of a row, or why it has none. A field is never ignored because another one is more convenient. */
function identify(
  e: ExternalEntry,
  cases: CaseInput[],
  plan: Plan,
): { id: string | null; problems: Problem[] } {
  const { found, problems } = sources(e, cases, plan);
  if (problems.length) return { id: null, problems };
  const fail = (message: string, about: Source[]): { id: null; problems: Problem[] } => ({
    id: null,
    problems: [problem(message, `${message}: ${describe(about)}`, e.row)],
  });
  // A proposal nobody recorded is another heal of the same lookup, not a wrong name
  const naming = found.filter((s) => s.name !== 'proposed locator' || s.cases.size);
  const unknown = naming.filter((s) => !s.cases.size);
  if (unknown.length)
    return fail(`the ${unknown.map((s) => s.name).join(' and ')} fits no scenario`, unknown);
  const common = shared(naming, cases);
  if (naming.length && !common.length) {
    return fail(`the sources point to different scenarios (${namesOf(naming)})`, naming);
  }
  const named = naming.some(names);
  const tuple = e.caller !== null && e.originalLocator !== null && e.proposedLocator !== null;
  if (!named && !tuple) {
    return fail('no scenario id, mapping or complete heal (caller, old and proposed locator)', naming);
  }
  if (common.length !== 1) return fail('the row fits several scenarios', naming);
  return { id: common[0] ?? null, problems: [] };
}

/** Whether a row's verdict is about the same proposal on the same page state as the benchmark's. */
function comparable(
  e: ExternalEntry,
  c: CaseInput,
  reference: ReferenceScenario,
  confirmed: boolean,
): Pick<ResolvedRow, 'exclusion' | 'basis'> {
  const no = (exclusion: Exclusion): Pick<ResolvedRow, 'exclusion' | 'basis'> => ({ exclusion, basis: null });
  if (e.state !== 'verified') return no(e.state);
  if (e.proposedLocator !== null && normalised(e.proposedLocator) !== toSeleniumBy(c.proposedLocator)) {
    return no('different-proposal');
  }
  // A person can fill a gap in the file, but not overrule what it shows
  if (
    (e.recorded && !sameElement(e.recorded, reference.baseline)) ||
    (e.checked && !sameElement(e.checked, reference.actual))
  ) {
    return no('different-page-state');
  }
  if (e.proposedLocator !== null && e.recorded && e.checked) return { exclusion: null, basis: 'file' };
  if (confirmed) return { exclusion: null, basis: 'person' };
  return no(e.proposedLocator === null ? 'proposal-unverified' : 'page-state-unverified');
}

function planProblems(entries: ExternalEntry[], cases: CaseInput[], plan: Plan): Problem[] {
  const ids = new Set(cases.map((c) => c.id));
  const problems: Problem[] = [];
  for (const [list, items] of [
    ['mapping', plan.mapping],
    ['outOfScope', plan.outOfScope],
  ] as const) {
    items.forEach((s, i) => {
      if (!entries.some((e) => picks(s, e))) {
        problems.push(problem(`${list} entry ${i + 1} fits no row`, `${list}: ${nameOf(s)} fits no row`));
      }
    });
  }
  for (const [list, items] of [
    ['mapping', plan.mapping],
    ['confirmed', plan.confirmed],
  ] as const) {
    items.forEach((s, i) => {
      if (!ids.has(s.scenarioId)) problems.push(problem(`${list} entry ${i + 1} names an unknown scenario`));
    });
  }
  return problems;
}

/** Two verdicts for the same heal. Which one is right cannot be decided here, so the input is refused. */
function contradictions(rows: ResolvedRow[]): Problem[] {
  const elsewhere: (Exclusion | null)[] = ['different-proposal', 'different-page-state'];
  const seen = new Map<string, ResolvedRow>();
  return rows.flatMap((r) => {
    if (r.entry.state !== 'verified' || r.scenarioId === null || elsewhere.includes(r.exclusion)) return [];
    const first = seen.get(r.scenarioId);
    if (!first) seen.set(r.scenarioId, r);
    if (!first || first.entry.verdict === r.entry.verdict) return [];
    const message = `the verdict contradicts row ${first.entry.row} for the same scenario`;
    const detail = `${message}: ${r.scenarioId} is ${first.entry.verdict} and ${r.entry.verdict}`;
    return [problem(message, detail, r.entry.row)];
  });
}

/** Assigns every row to its scenario and says whether its verdict can be compared. */
export function resolveRows(
  entries: ExternalEntry[],
  cases: CaseInput[],
  truths: GroundTruth[],
  reference: ReferenceScenario[],
  plan: Plan,
): { rows: ResolvedRow[]; controls: ControlRow[]; problems: Problem[] } {
  const problems = planProblems(entries, cases, plan);
  if (problems.length) return { rows: [], controls: [], problems };
  const byId = new Map(cases.map((c) => [c.id, c]));
  const recorded = new Map(reference.map((r) => [r.scenarioId, r]));
  const confirmed = new Set(plan.confirmed.map((c) => c.scenarioId));
  // Set apart first: the locator of a control is plain CSS, which no scored row may have
  const [controls, scored] = [entries.filter(isControl), entries.filter((e) => !isControl(e))];
  const rows = scored.map((entry): ResolvedRow => {
    problems.push(...relabelled(entry, cases));
    if (plan.outOfScope.some((s) => picks(s, entry))) {
      problems.push(...outOfScopeProblems(entry, cases, plan));
      return { entry, scenarioId: null, exclusion: null, basis: null };
    }
    const { id, problems: found } = identify(entry, cases, plan);
    problems.push(...found);
    const c = byId.get(id ?? '');
    const own = recorded.get(id ?? '');
    if (!c || !own) return { entry, scenarioId: null, exclusion: null, basis: null };
    return { entry, scenarioId: c.id, ...comparable(entry, c, own, confirmed.has(c.id)) };
  });
  const paired = resolveControls(controls, rows, { cases, truths, reference, plan });
  problems.push(...contradictions(rows), ...paired.problems);
  return { rows, controls: paired.controls, problems };
}
