import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { deflateRawSync } from 'node:zlib';
import { compare as healguardCompare } from 'healguard';
import { afterAll, describe, expect, it } from 'vitest';
import { toSeleniumBy } from '../../src/adapters/healenium/locators.ts';
import { baselineEffect, changedPairs } from '../../src/comparison/baselines.ts';
import { PUBLISHED, runCompare, showPublished, type CompareResult } from '../../src/comparison/command.ts';
import { compareResults } from '../../src/comparison/compare.ts';
import { parseExternal, SubmissionError } from '../../src/comparison/importer.ts';
import {
  STATUS,
  type Comparison,
  type Exclusion,
  type PublicSummary,
  type Submission,
} from '../../src/comparison/model.ts';
import { publicationProblems, publicFiles, publish, type Targets } from '../../src/comparison/publish.ts';
import { datasetProblems, extractReference, loadReference } from '../../src/comparison/reference.ts';
import {
  baselineMarkdown,
  detailedMarkdown,
  observationCounts,
  publicMarkdown,
} from '../../src/comparison/report.ts';
import { DEFAULT_SUBMISSION, evaluateSubmission } from '../../src/comparison/submission.ts';
import { fromRoot, PRESERVED_RUN } from '../../src/configuration/config.ts';
import { loadCases, loadTruths } from '../../src/scenarios/loader.ts';
import { listFiles, readJson, sha256Bytes, writeJson } from '../../src/utilities/files.ts';
import { readZip } from '../../src/utilities/zip.ts';

const DEMO = fromRoot('tests', 'fixtures', 'external', 'synthetic-demo');
const { cases } = loadCases('original');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-comparison-'));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

type Row = Record<string, unknown>;

/** An invented verdict with the real identity of a scenario. `undefined` removes a field. */
function row(id: string, verdict: string | null, over: Row = {}): Row {
  const c = cases.find((x) => x.id === id);
  const r = loadReference().scenarios.find((x) => x.scenarioId === id);
  if (!c || !r) throw new Error(`no scenario ${id}`);
  return {
    id,
    caller: c.pageObjectMethod,
    originalLocator: toSeleniumBy(c.originalLocator),
    proposedLocator: toSeleniumBy(c.proposedLocator),
    before: { role: r.baseline.role, name: r.baseline.name },
    after: { role: r.actual.role, name: r.actual.name },
    verdict,
    reasons: ['invented'],
    ...over,
  };
}

/** A private submission folder with invented results, outside the repository. */
function folderWith(
  results: unknown,
  over: Partial<Submission> = {},
  text = JSON.stringify(Array.isArray(results) ? { results } : results),
): string {
  const dir = fs.mkdtempSync(path.join(temp, 'submission-'));
  fs.writeFileSync(path.join(dir, 'raw.json'), text);
  writeJson(path.join(dir, 'submission.json'), {
    ...readJson<Submission>(path.join(DEMO, 'submission.json')),
    origin: 'external',
    id: 'invented',
    tool: { name: 'HealGuard', version: '1.0.0', commit: null },
    raw: { file: 'raw.json', sha256: sha256Bytes(Buffer.from(text)) },
    mapping: [],
    outOfScope: [],
    ...over,
  });
  return dir;
}
const evaluateRows = (rows: Row[], over: Partial<Submission> = {}): Comparison =>
  evaluateSubmission(folderWith(rows, over));

/** Every problem as `row: message`, with the private detail behind it. */
function problemsOf(action: () => unknown): string {
  try {
    action();
  } catch (error) {
    if (!(error instanceof SubmissionError)) return (error as Error).message;
    return error.problems.map((p) => `${p.row ?? '-'}: ${p.message} [${p.detail}]`).join('\n');
  }
  return '';
}
const scenario = (c: Comparison, id: string): Comparison['scenarios'][number] => {
  const found = c.scenarios.find((s) => s.scenarioId === id);
  if (!found) throw new Error(`no scenario ${id}`);
  return found;
};
const exclusionOf = (c: Comparison, id: string): Exclusion[] => scenario(c, id).exclusions;

describe('external result formats', () => {
  it('tc220 the benchmark format keeps the identity, the row and every reason', () => {
    const { format, entries } = parseExternal({ results: [row('HLM-01', 'same'), row('HLM-02', null)] });
    expect(format).toBe('benchmark');
    expect(entries.map((e) => [e.row, e.nativeId, e.state, e.verdict, e.reasons[0]])).toEqual([
      [1, 'HLM-01', 'verified', 'same', 'invented'],
      [2, 'HLM-02', 'not-checked', null, 'invented'],
    ]);
    expect(entries[0]).toMatchObject({
      caller: 'LoginPage#submit',
      originalLocator: 'By.id: email',
      proposedLocator: 'By.cssSelector: input#user-email',
    });
  });

  const report = (summary: object, key = 'HLM-11'): unknown => ({
    generatedAt: '2026-01-01T00:00:00.000Z',
    summary: { checks: 2, recorded: 1, healed: 1, same: 0, uncertain: 0, different: 1, ...summary },
    results: [
      { key: 'HLM-01', recorded: true, healed: false, verdict: 'same', reasons: ['recorded'], score: 1 },
      { key, recorded: false, healed: true, verdict: 'different', reasons: ['x'], score: 0 },
    ],
  });

  it('tc221 a HealGuard report: an element that was only recorded has no verdict, although it says same', () => {
    expect(parseExternal(report({})).entries.map((e) => [e.state, e.verdict])).toEqual([
      ['recorded-only', null],
      ['verified', 'different'],
    ]);
  });

  it('tc222 a HealGuard report whose summary does not fit its results is refused', () => {
    expect(problemsOf(() => parseExternal(report({ different: 2 })))).toContain(
      'different 2, but the results have 1',
    );
  });

  it('tc223 HealGuard files: a key or a row can be the heal itself', () => {
    const c = row('HLM-06', 'uncertain');
    const key = [c.caller, c.originalLocator, c.proposedLocator].join(' | ');
    expect(parseExternal(report({}, key)).entries[1]).toMatchObject({
      nativeId: key,
      caller: 'LoginPage#errorText',
      proposedLocator: 'By.cssSelector: div.card',
    });
    const parsed = parseExternal({
      healguard_version: '1.0.0',
      rows: [
        {
          pageObject: c.caller,
          locator: c.originalLocator,
          healedTo: c.proposedLocator,
          original: 'button "in cart"',
          healenium_picked: ' "plain text"',
          healguard_verdict: 'uncertain',
        },
        { id: 'HLM-02', healenium_healed: false, healguard_verdict: 'same' },
      ],
    });
    expect(parsed.toolVersion).toBe('1.0.0');
    expect(parsed.entries[0]).toMatchObject({
      nativeId: null,
      recorded: { role: 'button', name: 'in cart' },
      checked: { role: '', name: 'plain text' },
    });
    expect(parsed.entries[1]).toMatchObject({ state: 'not-checked', verdict: null });
  });

  it.each([
    ['a list', []],
    ['nothing', null],
    ['a ledger line', { status: 'accepted', key: 'x' }],
  ])('tc224 %s is an unknown format', (_, value) => {
    expect(problemsOf(() => parseExternal(value))).toContain('unknown format');
  });

  it('tc225 an unknown verdict is refused with its row, and its text is not repeated', () => {
    const found = problemsOf(() =>
      parseExternal({ results: [row('HLM-01', 'same'), row('HLM-02', 'secret-word')] }),
    );
    expect(found).toMatch(/^2: verdict must be equal/);
    expect(found).not.toContain('secret-word');
  });

  it.each([
    ['an error', { error: 'timeout' }, 'execution-error'],
    ['the status execution-error', { status: 'execution-error' }, 'execution-error'],
    ['the status unresolved', { status: 'unresolved' }, 'unresolved'],
    ['the status not-checked', { status: 'not-checked' }, 'not-checked'],
    ['the flag recorded', { recorded: true }, 'recorded-only'],
    ['an error although completed', { status: 'completed', error: 'late' }, 'execution-error'],
  ])('tc226 a verdict beside %s is stale and never scored', (_, over, state) => {
    const c = evaluateRows([row('HLM-11', 'same', { ...over, score: 1 }), row('HLM-07', 'same')]);
    const [stale] = c.external?.rows ?? [];
    expect(stale?.entry).toMatchObject({ state, verdict: null, score: null });
    expect(scenario(c, 'HLM-11')).toMatchObject({ external: null, exclusions: [state] });
    expect(c.common?.errors.missed).toEqual([]);
  });
});

describe('journey checks', () => {
  type Check = Row & { baseline: Row; actual: Row; reasons: string[] };

  /** An invented check of a replay with the real identity and page state of a scenario. */
  function check(id: string, over: Row = {}): Check {
    const c = cases.find((x) => x.id === id);
    const r = loadReference().scenarios.find((x) => x.scenarioId === id);
    const truth = loadTruths('original', cases).find((t) => t.caseId === id);
    if (!c || !r) throw new Error(`no scenario ${id}`);
    return {
      journey: 'invented-a',
      method: c.pageObjectMethod,
      locator: toSeleniumBy(c.originalLocator),
      healedTo: toSeleniumBy(c.proposedLocator),
      review: truth?.classification === 'correct' ? 'approved' : 'rejected',
      verdict: r.verdict,
      reasons: r.reasons,
      baseline: { ...r.baseline },
      actual: { ...r.actual },
      ...over,
    };
  }
  /** The right message instead of the form around it. */
  const control = (over: Row = {}): Check => {
    const { actual } = check('HLM-06');
    return check('HLM-06', {
      healedTo: 'div.form-alert',
      review: 'control-correct-element',
      verdict: 'same',
      reasons: ['invented'],
      actual: { ...actual, role: 'alert', name: 'email or password is wrong.' },
      ...over,
    });
  };
  const JOURNEY: Partial<Submission> = {
    executedAt: null,
    receivedAt: '2026-01-02T03:04:05Z',
    baseline: 'matched-state',
  };
  const journeyFolder = (checks: unknown[], over: Partial<Submission> = {}): string =>
    folderWith(checks, { ...JOURNEY, ...over }, JSON.stringify(checks));
  const evaluate = (checks: unknown[], over: Partial<Submission> = {}): Comparison =>
    evaluateSubmission(journeyFolder(checks, over));
  const problemsIn = (checks: unknown[], over: Partial<Submission> = {}): string =>
    problemsOf(() => evaluate(checks, over));
  const wait = { submission: null, output: temp, accept: false, reviewed: null };

  it('tc330 a plain list keeps journey, occurrence, label, an empty role and every reason', () => {
    const { format, entries } = parseExternal([
      check('HLM-07', { reasons: ['one', 'two'] }),
      check('HLM-07'),
      check('HLM-07', { journey: 'invented-b' }),
    ]);
    expect(format).toBe('journey-checks');
    expect(entries[0]).toMatchObject({
      row: 1,
      nativeId: null,
      caller: 'HeaderComponent#cartCount',
      originalLocator: 'By.cssSelector: .cart-count',
      proposedLocator: 'By.cssSelector: span.basket-badge',
      recorded: { role: '', name: '2' },
      checked: { role: '', name: '2' },
      state: 'verified',
      reasons: ['one', 'two'],
      step: { journey: 'invented-a', occurrence: 1, review: 'approved' },
    });
    expect(entries.map((e) => [e.step?.journey, e.step?.occurrence])).toEqual([
      ['invented-a', 1],
      ['invented-a', 2],
      ['invented-b', 1],
    ]);
    expect(parseExternal({ results: [row('HLM-07', 'same')] }).entries[0]?.step).toBeNull();
  });

  it.each([
    ['a text', 'x', /^2: the row must be object/],
    [
      'a missing field',
      { ...check('HLM-07'), method: undefined },
      /^2: the row must have required property 'method'/,
    ],
    ['an unknown verdict', check('HLM-07', { verdict: 'secret-word' }), /^2: verdict must be equal/],
    ['an unknown label', check('HLM-07', { review: 'secret-word' }), /^2: review must be equal/],
    ['reasons that are no list', check('HLM-07', { reasons: 'secret-word' }), /^2: reasons must be array/],
    ['a broken fingerprint', check('HLM-07', { actual: { role: '', name: 7 } }), /^2: actual/],
    // Another field could take the verdict back, so it is not ignored
    ['an extra field', check('HLM-07', { error: 'secret-word' }), /^2: the row must NOT have additional/],
  ])('tc331 a list with %s is refused with its row', (_, bad, expected) => {
    const found = problemsIn([check('HLM-08'), JSON.parse(JSON.stringify(bad))]);
    expect(found).toMatch(expected);
    expect(found).not.toContain('secret-word');
  });

  it('tc332 all 18 heals are found in any order, also the two with one old locator', () => {
    const checks = cases.map((c) => check(c.id));
    for (const list of [checks, checks.toReversed()]) {
      const c = evaluate(list);
      expect(c.agreement?.coverage.numerator).toBe(18);
      expect(c.external?.rows.map((r) => r.scenarioId).sort()).toEqual(cases.map((x) => x.id));
      expect(c.external?.rows.every((r) => r.basis === 'file')).toBe(true);
    }
    expect(check('HLM-04').locator).toBe(check('HLM-11').locator);
  });

  it('tc333 repeats give one vote, and a reason that differs only in the last one is found', () => {
    const again = (n: number, over: Row = {}): Check =>
      check('HLM-01', { journey: `invented-${n}`, ...over });
    const good = evaluate([again(1), again(2), again(3)]);
    expect(scenario(good, 'HLM-01')).toMatchObject({ observations: 3, sameReasons: true, otherReasons: [] });
    expect(good.agreement?.coverage.numerator).toBe(1);
    const c = evaluate([again(1), again(2), again(3, { reasons: ['another'] })]);
    expect(scenario(c, 'HLM-01')).toMatchObject({ relation: 'agree', sameReasons: false, otherReasons: [3] });
    expect(detailedMarkdown(c)).toContain('Same verdict for another reason: HLM-01 (row 3).');
    expect(observationCounts(c)).toMatchObject({ Comparable: 3, 'Comparable with other reasons': 1 });
  });

  it('tc334 a line break inside a reason is not the border between two reasons', () => {
    const [reason = ''] = check('HLM-01').reasons;
    const own = loadReference();
    const first = own.scenarios.find((s) => s.scenarioId === 'HLM-01');
    if (!first) throw new Error('HLM-01 is missing');
    first.reasons = [reason, 'second'];
    const { external } = evaluate([check('HLM-01', { reasons: [`${reason}\nsecond`] })]);
    if (!external) throw new Error('nothing was imported');
    const c = compareResults({
      submission: external.submission,
      reference: own,
      cases,
      truths: loadTruths('original', cases),
      external,
    });
    expect(scenario(c, 'HLM-01').sameReasons).toBe(false);
  });

  it('tc335 another page state is left out with its reason, beside the comparable check', () => {
    const { baseline } = check('HLM-08');
    const other = check('HLM-08', {
      journey: 'invented-b',
      verdict: 'different',
      baseline: { ...baseline, name: '1' },
    });
    const c = evaluate([check('HLM-08'), other]);
    expect(scenario(c, 'HLM-08')).toMatchObject({ relation: 'agree', observations: 1 });
    expect(c.external?.rows[1]).toMatchObject({ exclusion: 'different-page-state', basis: null });
    expect(detailedMarkdown(c)).toContain('| 2 | HLM-08 | the page was in another state |');
    // Alone, it covers nothing
    expect(evaluate([other]).status).toBe(STATUS.incomplete);
  });

  it('tc336 contradictory checks of one state are refused; a disagreement with the benchmark is a result', () => {
    const wrong = check('HLM-08', { journey: 'invented-b', verdict: 'different' });
    expect(problemsIn([check('HLM-08'), wrong])).toMatch(/^2: the verdict contradicts row 1/);
    const c = evaluate([wrong, check('HLM-07')]);
    expect(scenario(c, 'HLM-08')).toMatchObject({ relation: 'opposite', sameReasons: true });
    expect(c.status).toBe(STATUS.compared);
  });

  it('tc337 a review label that differs is reported in private and changes nothing', () => {
    const c = evaluate([check('HLM-11', { review: 'approved' }), check('HLM-07')]);
    expect(c.external?.labelDifferences).toEqual([
      { row: 1, scenarioId: 'HLM-11', review: 'approved', truth: 'incorrect' },
    ]);
    expect(scenario(c, 'HLM-11')).toMatchObject({ truth: 'incorrect', relation: 'agree' });
    expect(detailedMarkdown(c)).toContain('row 1 (HLM-11: approved, ground truth incorrect)');
    expect(publicFiles(c).markdown).not.toContain('approved');
  });

  it('tc338 a control is paired with the wrong heal of its journey and never scored', () => {
    const checks = [check('HLM-06'), check('HLM-07')];
    const c = evaluate([control(), ...checks]);
    const without = evaluate(checks);
    expect(c.external?.controls).toMatchObject([
      { entry: { row: 1 }, scenarioId: 'HLM-06', pairedRow: 2, pairedVerdict: 'uncertain', sameState: true },
    ]);
    expect(c.agreement).toEqual(without.agreement);
    expect(c.common).toEqual(without.common);
    // Not even its number is public
    expect(publicFiles(c)).toEqual(publicFiles(without));
    expect(detailedMarkdown(c)).toContain('## Controls');
  });

  it('tc339 a control on another page state is marked', () => {
    const early = control({ actual: { ...control().actual, name: 'something else' } });
    expect(evaluate([check('HLM-06'), early]).external?.controls[0]?.sameState).toBe(false);
  });

  const scored = check('HLM-06');
  it.each<[string, Row[], RegExp]>([
    ['without a scored check', [check('HLM-07'), control()], /^2: the control has no scored check/],
    ['of another journey', [scored, control({ journey: 'other' })], /^2: the control has no scored check/],
    ['of another caller', [scored, control({ method: 'LoginPage#submit' })], /^2: the control has no scored/],
    ['of another old locator', [scored, control({ locator: 'By.id: x' })], /^2: the control has no scored/],
    [
      'with an unknown target',
      [scored, control({ healedTo: 'div.other' })],
      /^2: .*not check the right element/,
    ],
    [
      'that is a scored proposal',
      [scored, control({ healedTo: 'div.card' })],
      /^2: .*a proposal of Healenium/,
    ],
    [
      'that hides the scored check itself',
      [check('HLM-07'), { ...scored, review: 'control-correct-element' }],
      /^2: .*a proposal of Healenium/,
    ],
    [
      'given twice',
      [scored, control(), control()],
      /^2: the control fits several checks\D+[\s\S]*3: the control fits/,
    ],
    ['for two scored checks', [scored, scored, control()], /^3: the control fits several checks/],
    [
      'for a right heal',
      [check('HLM-07'), check('HLM-07', { healedTo: 'span.other', review: 'control-correct-element' })],
      /^2: .*does not belong to a heal that chose a wrong element/,
    ],
    [
      'called an approved heal',
      [scored, control({ review: 'approved', healedTo: 'By.cssSelector: div.form-alert' })],
      /^2: the row checks the right element, but it is not marked as a control/,
    ],
  ])('tc340 a control %s is refused', (_, checks, expected) => {
    expect(problemsIn(checks)).toMatch(expected);
  });

  it('tc341 no entry of the plan can hide or move a check', () => {
    const checks = [scored, control()];
    const left = { outOfScope: [{ row: 2, reason: 'x' }] };
    expect(problemsIn(checks, left)).toMatch(/^2: a control cannot be mapped or left out/);
    const moved = { mapping: [{ row: 2, scenarioId: 'HLM-11' }] };
    expect(problemsIn(checks, moved)).toMatch(/^2: a control cannot be mapped or left out/);
    expect(problemsIn([scored], { outOfScope: [{ row: 1, reason: 'x' }] })).toContain(
      'about a known scenario',
    );
    expect(problemsIn([scored], { mapping: [{ row: 1, scenarioId: 'HLM-11' }] })).toContain(
      'different scenarios',
    );
  });

  it('tc342 only a journey file may have a time of receipt instead of a run date', () => {
    const c = evaluate([check('HLM-07')]);
    expect(detailedMarkdown(c)).toContain('| Received, not the run date | `2026-01-02T03:04:05Z` |');
    expect(detailedMarkdown(c)).toContain('| Executed | `not given` |');
    expect(problemsIn([check('HLM-07')], { receivedAt: null })).toContain('executedAt is missing');
    expect(problemsIn([check('HLM-07')], { receivedAt: '2026-01-02' })).toContain('/receivedAt');
    for (const receivedAt of ['2026-02-31T03:04:05Z', '2026-01-02T25:04:05Z']) {
      expect(problemsIn([check('HLM-07')], { receivedAt })).toContain('receivedAt is not a valid time');
    }
    const older = [
      { results: [row('HLM-07', 'same')] },
      { healguard_version: '1.0.0', rows: [{ id: 'HLM-07', healguard_verdict: 'same' }] },
    ];
    for (const file of older) {
      const found = problemsOf(() => evaluateSubmission(folderWith(file, { ...JOURNEY, baseline: null })));
      expect(found).toContain('executedAt is missing');
    }
    expect(problemsOf(() => evaluateRows([row('HLM-07', 'same')], { baseline: 'matched-state' }))).toContain(
      'baseline is only for journey files',
    );
    expect(problemsIn([check('HLM-07')], { baseline: null })).toContain('baseline is missing');
  });

  it('tc343 checksum, subject and tool are checked as for every other format', () => {
    const list = [check('HLM-07')];
    expect(problemsIn(list, { raw: { file: 'raw.json', sha256: 'a'.repeat(64) } })).toContain(
      'it was changed',
    );
    const subject = { repository: 'https://example.com/other', commit: 'a'.repeat(40) };
    expect(problemsIn(list, { subject })).toContain('must be about');
    const tool = { name: 'OtherTool', version: '1.0.0', commit: null };
    expect(problemsIn(list, { tool })).toContain('not HealGuard');
    // The list names no version itself, so another declared one is shown as a difference
    const newer = evaluate(list, { tool: { name: 'HealGuard', version: '1.1.0', commit: null } });
    expect(newer.conditions).toContain('HealGuard 1.1.0 instead of 1.0.0');
    const environment = { node: 'v1.2.3', browser: 'chromium 161.0.8219.4' };
    expect(evaluate(list, { environment }).conditions).toEqual(['Node 1.2.3 instead of 24.24.0']);
  });

  it('tc344 the baseline effect pairs two replays and shows only what changed', () => {
    const price = check('HLM-08');
    const late = check('HLM-08', {
      verdict: 'different',
      reasons: ['x'],
      baseline: { ...price.baseline, name: '1' },
    });
    const rest = [scored, control(), check('HLM-01'), check('HLM-01')];
    const matched = evaluate([price, ...rest]);
    const last = evaluate([...rest, late], { baseline: 'last-recorded' });
    const effect = baselineEffect(matched, last);
    expect(effect.pairs).toHaveLength(5);
    expect(effect.unpaired).toEqual([]);
    expect(changedPairs(effect)).toMatchObject([
      { scenarioId: 'HLM-08', recordedChanged: true, checkedChanged: false, verdictChanged: true },
    ]);
    expect(effect.coverage.matched).toEqual(['HLM-01', 'HLM-06', 'HLM-08']);
    expect(effect.coverage.last).toEqual(['HLM-01', 'HLM-06']);
    expect(baselineMarkdown(effect)).toContain('| Covered only with the matched state | HLM-08 |');
    expect(() => baselineEffect(last, matched)).toThrow(
      'needs a journey file with the matched-state baseline',
    );
    expect(() => baselineEffect(matched, evaluateRows([row('HLM-08', 'same')]))).toThrow(
      'last-recorded baseline',
    );
  });

  it('tc345 a check without a certain pair is flagged, not guessed', () => {
    const matched = evaluate([check('HLM-01'), check('HLM-01'), check('HLM-07')]);
    const last = evaluate([check('HLM-01'), check('HLM-08')], { baseline: 'last-recorded' });
    const effect = baselineEffect(matched, last);
    expect(effect.pairs).toEqual([]);
    expect(effect.unpaired).toEqual([
      { kind: 'ambiguous', matchedRows: [1, 2], lastRows: [1] },
      { kind: 'missing', matchedRows: [3], lastRows: [] },
      { kind: 'missing', matchedRows: [], lastRows: [2] },
    ]);
    expect(baselineMarkdown(effect)).toContain('| ambiguous | 1, 2 | 1 |');
  });

  it('tc346 the last-recorded replay is compared beside the other one and cannot be published', () => {
    const against = journeyFolder([check('HLM-07'), check('HLM-08')]);
    const folder = journeyFolder([check('HLM-07'), check('HLM-08')], { baseline: 'last-recorded' });
    const shown = runCompare({ ...wait, submission: folder, against });
    expect([shown.code, shown.errors]).toEqual([0, []]);
    expect(shown.output).toContain('Baseline effect: 2 pairs, 0 changed, 0 without a certain pair');
    expect(shown.output).not.toContain('invented-a');
    expect(fs.existsSync(path.join(folder, 'comparison', 'baseline-effect.md'))).toBe(true);
    const targets = { json: path.join(folder, 'p.json'), markdown: path.join(folder, 'p.md') };
    const reviewed = /public summary: ([0-9a-f]{64})/.exec(shown.output)?.[1] ?? '';
    const refused = runCompare({ ...wait, submission: folder, accept: true, reviewed, targets });
    expect(refused.errors.join()).toContain('never published as the result');
    expect(fs.existsSync(targets.json)).toBe(false);
    // Without the option, the pairing of the earlier call is gone
    runCompare({ ...wait, submission: folder });
    expect(fs.existsSync(path.join(folder, 'comparison', 'baseline-effect.md'))).toBe(false);
    expect(runCompare({ ...wait, against }).errors.join()).toContain('needs --submission');
  });

  it('tc347 a reviewed journey file is published without anything of its own, twice the same', () => {
    const folder = journeyFolder([check('HLM-07'), scored, control()]);
    const targets = { json: path.join(folder, 'p.json'), markdown: path.join(folder, 'p.md') };
    const read = (): string =>
      fs.readFileSync(targets.json, 'utf8') + fs.readFileSync(targets.markdown, 'utf8');
    const reviewed = publicFiles(evaluateSubmission(folder)).checksum;
    const publishIt = (sum: string): CompareResult =>
      runCompare({ ...wait, submission: folder, accept: true, reviewed: sum, targets });
    expect(publishIt('f'.repeat(64)).errors.join()).toContain('needs --reviewed');
    expect(publishIt(reviewed).errors).toEqual([]);
    const first = read();
    expect(publishIt(reviewed).errors).toEqual([]);
    expect(read()).toBe(first);
    for (const text of [
      'invented-a',
      'control',
      'approved',
      'matched-state',
      '2026-01-02',
      'raw.json',
      'form-alert',
    ]) {
      expect(first).not.toContain(text);
    }
    expect(showPublished(targets)).toMatchObject({ code: 0, errors: [] });
  });

  it('tc348 private text of a check or a control stops the publication', () => {
    const c = evaluate([
      check('HLM-07', { journey: 'erika-journey' }),
      scored,
      control({ reasons: ['erika saw it'] }),
    ]);
    const waiting = evaluateSubmission(DEFAULT_SUBMISSION);
    const to = { json: path.join(temp, 'no.json'), markdown: path.join(temp, 'no.md') };
    for (const [secret, found] of [
      ['erika-journey', 1],
      ['Erika saw it', 1],
      ['2026-01-02T03:04:05Z', 1],
      ['harmless', 0],
    ] as const) {
      const leaking = structuredClone(c);
      const [first] = leaking.scenarios;
      if (first) first.title = `title ${secret}`;
      const options = { folder: temp, reviewed: publicFiles(leaking).checksum, targets: to };
      const messages = publish(leaking, waiting, options).map((p) => p.message);
      expect(messages.filter((m) => m.includes('text of the external submission')).length > 0).toBe(
        found === 1,
      );
    }
  });

  it('tc349 the published files are refused when they do not belong together', () => {
    expect(showPublished()).toMatchObject({ code: 0, errors: [] });
    const targets = { json: path.join(temp, 'pair.json'), markdown: path.join(temp, 'pair.md') };
    fs.copyFileSync(PUBLISHED.json, targets.json);
    fs.writeFileSync(targets.markdown, 'edited by hand');
    const { code, output, errors } = showPublished(targets);
    expect([code, output]).toEqual([1, '']);
    expect(errors.join()).toContain('not made from the published JSON');
  });
});

describe('unsuccessful heals', () => {
  /** A row as HealGuard's own Healenium evaluation writes it, with the full identity of a scenario. */
  const verdictRow = (id: string, over: Row = {}): Row => {
    const { caller, originalLocator, proposedLocator, before, after } = row(id, null);
    const text = (e: unknown): string => {
      const { role, name } = e as { role: string; name: string };
      return `${role} "${name}"`;
    };
    return {
      id,
      pageObject: caller,
      locator: originalLocator,
      healedTo: proposedLocator,
      original: text(before),
      healenium_picked: text(after),
      healenium_healed: true,
      healguard_verdict: 'same',
      ...over,
    };
  };
  const evaluateVerdicts = (...rows: Row[]): Comparison =>
    evaluateSubmission(folderWith({ healguard_version: '1.0.0', rows }));

  it.each([
    ['no status', {}, 'not-checked'],
    ['the status completed', { status: 'completed' }, 'not-checked'],
    ['the status completed and no error', { status: 'completed', error: null }, 'not-checked'],
    ['the status not-checked', { status: 'not-checked' }, 'not-checked'],
    ['the status unresolved', { status: 'unresolved' }, 'unresolved'],
    ['the status execution-error', { status: 'execution-error' }, 'execution-error'],
    ['an error although completed', { status: 'completed', error: 'late' }, 'execution-error'],
    ['the status recorded-only', { status: 'recorded-only' }, 'recorded-only'],
  ])('tc314 healenium_healed false with %s: the verdict is never scored', (_, over, state) => {
    const good = verdictRow('HLM-07');
    // "same" for HLM-11 would be a missed wrong repair, so scoring it would show in the metrics
    const c = evaluateVerdicts(good, verdictRow('HLM-11', { healenium_healed: false, ...over }));
    expect(c.external?.rows[1]?.entry).toMatchObject({ state, verdict: null, score: null });
    expect(scenario(c, 'HLM-11')).toMatchObject({ external: null, exclusions: [state] });
    const without = evaluateVerdicts(good);
    expect(c.common).toEqual(without.common);
    expect(c.agreement).toEqual(without.agreement);
  });

  it('tc315 the same row is scored when Healenium did heal', () => {
    const c = evaluateVerdicts(verdictRow('HLM-11', { status: 'completed' }));
    expect(scenario(c, 'HLM-11').external?.verdict).toBe('same');
    expect(c.common?.errors.missed).toEqual(['HLM-11']);
  });

  it('tc316 the flag counts in the benchmark format too', () => {
    const c = evaluateRows([row('HLM-11', 'same', { healenium_healed: false, status: 'completed' })]);
    expect(exclusionOf(c, 'HLM-11')).toEqual(['not-checked']);
    expect(c.status).toBe(STATUS.incomplete);
  });

  it('tc317 a stale verdict neither contradicts a real one nor replaces it', () => {
    const stale = verdictRow('HLM-07', { healenium_healed: false, healguard_verdict: 'different' });
    const c = evaluateVerdicts(stale, verdictRow('HLM-07', { status: 'completed' }));
    expect(scenario(c, 'HLM-07')).toMatchObject({ relation: 'agree', observations: 1 });
  });
});

describe('identity of a row', () => {
  const only = (id: string, fields: string[], over: Row = {}): Row => {
    const full = row(id, 'same');
    const kept = Object.entries(full).filter(([k]) => ['verdict', 'before', 'after', ...fields].includes(k));
    return { ...Object.fromEntries(kept), ...over };
  };

  it('tc227 every scenario is found by its complete heal alone, whatever its own id is', () => {
    const rows = cases.map((c, i) => row(c.id, 'same', { id: i % 2 ? undefined : `their-${i}` }));
    const c = evaluateRows(rows);
    expect(c.external?.rows.map((r) => r.scenarioId)).toEqual(cases.map((x) => x.id));
    expect(c.agreement?.coverage.numerator).toBe(18);
  });

  it('tc228 HLM-04 and HLM-11 share an XPath and stay apart by their caller', () => {
    const [add, label] = [row('HLM-04', 'uncertain', { id: 'a' }), row('HLM-11', 'different', { id: 'b' })];
    expect(add.originalLocator).toBe(label.originalLocator);
    const c = evaluateRows([label, add]);
    expect(scenario(c, 'HLM-04').external?.verdict).toBe('uncertain');
    expect(scenario(c, 'HLM-11').external?.verdict).toBe('different');
    // Without the caller, the XPath alone fits both
    const vague = only('HLM-04', ['originalLocator'], { id: 'x' });
    expect(problemsOf(() => evaluateRows([vague]))).toContain('no scenario id, mapping or complete heal');
  });

  it.each(['HLM-04', 'hlm-4', 'run HLM_04 chromium'])(
    'tc229 a mapping cannot redirect the known id %s',
    (id) => {
      const mapping = [{ externalId: id, scenarioId: 'HLM-11' }];
      const found = problemsOf(() =>
        evaluateRows([row('HLM-07', 'same'), only('HLM-04', [], { id })], { mapping }),
      );
      expect(found).toMatch(/^2: the sources point to different scenarios \(id, mapping\)/);
    },
  );

  it('tc230 a mapping that says the same as the id is accepted', () => {
    const mapping = [{ externalId: 'HLM-04', scenarioId: 'HLM-04' }];
    expect(evaluateRows([row('HLM-04', 'same')], { mapping }).agreement?.coverage.numerator).toBe(1);
  });

  const other = row('HLM-11', 'same');
  it.each([
    ['caller', { caller: other.caller }, 'id, caller, old locator, proposed locator'],
    ['old locator', { originalLocator: 'By.id: email' }, 'id, caller, old locator, proposed locator'],
    [
      'proposed locator',
      { proposedLocator: other.proposedLocator },
      'id, caller, old locator, proposed locator',
    ],
  ])('tc231 a %s of another scenario contradicts the id', (_, over, names) => {
    expect(problemsOf(() => evaluateRows([row('HLM-04', 'same', over)]))).toContain(
      `1: the sources point to different scenarios (${names})`,
    );
  });

  it('tc232 partial evidence is checked too, against the id and against a mapping', () => {
    const partial = only('HLM-01', [], { id: 'HLM-01', caller: 'CartPage#total' });
    expect(problemsOf(() => evaluateRows([partial]))).toContain('different scenarios (id, caller)');
    const mapped = only('HLM-01', ['originalLocator'], { id: 'theirs' });
    const mapping = [{ externalId: 'theirs', scenarioId: 'HLM-02' }];
    expect(problemsOf(() => evaluateRows([mapped], { mapping }))).toContain(
      'different scenarios (mapping, old locator)',
    );
    const unknown = only('HLM-01', [], { id: 'HLM-01', caller: 'Other#method' });
    expect(problemsOf(() => evaluateRows([unknown]))).toContain('the caller fits no scenario');
  });

  it('tc233 one id for several heals needs a mapping by row', () => {
    const rows = ['HLM-01', 'HLM-02'].map((id) => only(id, ['proposedLocator'], { id: 'LoginPage#submit' }));
    const both = [1, 2].map((n) => ({ row: n, scenarioId: `HLM-0${n}` }));
    const c = evaluateRows(rows, { mapping: both });
    expect(c.external?.rows.map((r) => r.scenarioId)).toEqual(['HLM-01', 'HLM-02']);
    const twice = [{ externalId: 'LoginPage#submit', scenarioId: 'HLM-01' }];
    expect(problemsOf(() => evaluateRows(rows, { mapping: twice }))).toMatch(/^2: the sources point/);
  });

  it('tc234 ids that do not exist, belong to another dataset or contradict each other are refused', () => {
    for (const id of ['HLM-99', 'EXT-131']) {
      expect(problemsOf(() => evaluateRows([row('HLM-11', 'same', { id })]))).toContain('the id fits no');
    }
    expect(problemsOf(() => evaluateRows([row('HLM-11', 'same', { id: 'HLM-04/HLM-11' })]))).toContain(
      'different scenarios',
    );
  });

  it('tc235 another locator notation is named, not taken for another proposal', () => {
    const found = problemsOf(() => evaluateRows([row('HLM-01', 'same', { proposedLocator: '#user-email' })]));
    expect(found).toContain('1: the proposed locator is not in Selenium notation');
  });

  it('tc236 mistakes in the plan are found; a known scenario cannot be left out', () => {
    const rows = [row('HLM-01', 'same')];
    expect(
      problemsOf(() =>
        evaluateRows(rows, {
          mapping: [{ row: 1, scenarioId: 'HLM-99' }],
          outOfScope: [{ externalId: 'gone', reason: 'x' }],
          confirmed: [{ scenarioId: 'EXT-001', basis: 'x' }],
        }),
      ),
    ).toMatch(
      /outOfScope entry 1 fits no row[\s\S]*mapping entry 1 names an unknown[\s\S]*confirmed entry 1/,
    );
    expect(problemsOf(() => evaluateRows(rows, { outOfScope: [{ row: 1, reason: 'x' }] }))).toContain(
      'about a known scenario',
    );
  });

  const leftOut = (over: Row, plan: Partial<Submission> = {}): string =>
    problemsOf(() =>
      evaluateRows([row('HLM-07', 'same'), over], { outOfScope: [{ row: 2, reason: 'x' }], ...plan }),
    );

  it('tc318 out of scope cannot hide a contradiction between known scenarios', () => {
    expect(leftOut(row('HLM-04', 'same', { id: 'HLM-11' }))).toMatch(
      /^2: the row is out of scope, but its sources point to different known scenarios \(id, caller/,
    );
    // The same without an id: the caller is of one scenario, the old locator of another
    const mixed = row('HLM-04', 'same', { id: 'theirs', originalLocator: 'By.id: email' });
    expect(leftOut(mixed)).toMatch(
      /^2: .*different known scenarios \(caller, old locator, proposed locator\)/,
    );
    const mapping = [{ row: 2, scenarioId: 'HLM-11' }];
    expect(leftOut(row('HLM-04', 'same', { id: 'theirs' }), { mapping })).toMatch(/^2: .*\(mapping, caller/);
  });

  it.each([
    ['an unknown caller', { caller: 'Other#method' }],
    ['an unknown old locator', { originalLocator: 'By.id: other' }],
    ['a locator in another notation', { originalLocator: '#other', proposedLocator: '#that' }],
    ['no other field', { caller: undefined, originalLocator: undefined, proposedLocator: undefined }],
  ])('tc319 a known id cannot be left out with %s', (_, over) => {
    expect(leftOut(row('HLM-04', 'same', over))).toMatch(/^2: .*about a known scenario/);
  });

  it('tc320 a heal of a known scenario without its caller or id cannot be left out', () => {
    const over = { id: 'theirs', caller: undefined };
    expect(leftOut(row('HLM-04', 'same', over))).toMatch(/^2: .*about a known scenario/);
  });

  it.each([
    ['only an own name', { id: 'extra', verdict: 'same' }],
    ['a scenario of another dataset', { id: 'EXT-131', verdict: 'same' }],
    [
      'another heal',
      row('HLM-04', 'same', { id: 'x', caller: 'Other#open', originalLocator: 'By.id: other' }),
    ],
    // Page objects and short proposals such as "a" are shared with heals outside the 18
    [
      'a known page object with another locator',
      row('HLM-12', 'same', { id: 'x', originalLocator: 'By.id: z' }),
    ],
    [
      'another notation',
      { id: 'x', caller: 'Other#open', originalLocator: '#z', proposedLocator: '#y', verdict: 'same' },
    ],
  ])('tc321 an unrelated case can be left out: %s', (_, over) => {
    expect(leftOut(over)).toBe('');
  });
});

describe('external tool', () => {
  const rows = [row('HLM-07', 'same')];
  const tool = (name: string, version = '1.0.0'): Partial<Submission> => ({
    tool: { name, version, commit: null },
  });

  it.each(['HealGuard', 'healguard', ' HEALGUARD '])('tc322 %s is accepted and named', (name) => {
    const c = evaluateRows(rows, tool(name));
    expect(c.status).toBe(STATUS.compared);
    expect(publicFiles(c).markdown).toContain('| External results | HealGuard 1.0.0 |');
  });

  it.each(['OtherTool', 'healguard-fork', 'not HealGuard', 'Healenium'])(
    'tc323 %s is refused although its version is the same',
    (name) => {
      const dir = folderWith(rows, tool(name));
      const refused = runCompare({ submission: dir, output: temp, accept: false, reviewed: null });
      expect(refused.code).toBe(1);
      expect(refused.output).toBe('');
      // The name is private: only the file beside the submission has it
      expect(refused.errors).toEqual(['the tool of the submission is not HealGuard']);
      expect(fs.readFileSync(path.join(dir, 'comparison', 'problems.json'), 'utf8')).toContain(name);
      expect(fs.readdirSync(path.join(dir, 'comparison'))).toEqual(['problems.json']);
    },
  );

  it('tc324 a raw file that names another tool or version contradicts the submission', () => {
    const raw = (t: object): string => folderWith({ tool: t, results: rows });
    expect(problemsOf(() => evaluateSubmission(raw({ name: 'OtherTool', version: '1.0.0' })))).toContain(
      'the raw file names a tool that is not HealGuard',
    );
    expect(problemsOf(() => evaluateSubmission(raw({ name: 'HealGuard', version: '2.0.0' })))).toContain(
      'different HealGuard versions',
    );
    expect(evaluateSubmission(raw({ name: 'healguard', version: '1.0.0' })).status).toBe(STATUS.compared);
  });

  it('tc325 invented data of another tool is never called HealGuard, whatever its version', () => {
    const c = evaluateRows(rows, { origin: 'synthetic', ...tool('OtherTool') });
    expect(c.conditions[0]).toBe('OtherTool 1.0.0 instead of HealGuard 1.0.0');
    const { json, markdown } = publicFiles(c);
    expect(JSON.parse(json)).toMatchObject({ externalVersion: null });
    expect(markdown).toContain('| External results | invented data, not from HealGuard |');
    expect(json + markdown).not.toContain('OtherTool');
  });
});

describe('comparable verdicts', () => {
  it('tc237 another proposal for the same lookup is not compared', () => {
    const c = evaluateRows([
      row('HLM-07', 'same'),
      row('HLM-11', 'same', { proposedLocator: 'By.cssSelector: article.other > button' }),
    ]);
    expect(exclusionOf(c, 'HLM-11')).toEqual(['different-proposal']);
  });

  it('tc238 another page state is not compared, and nobody can confirm it away', () => {
    // The label before the click instead of after it
    const early = row('HLM-11', 'uncertain', { before: { role: 'button', name: 'Add to cart' } });
    const confirmed = [{ scenarioId: 'HLM-11', basis: 'invented' }];
    const c = evaluateRows([early, row('HLM-07', 'same')], { confirmed });
    expect(exclusionOf(c, 'HLM-11')).toEqual(['different-page-state']);
  });

  it('tc239 without evidence, proposal and page state are unverified until a person confirms them', () => {
    const bare = { id: 'HLM-07', verdict: 'same' };
    const noState = row('HLM-08', 'same', { before: undefined });
    const open = evaluateRows([bare, noState, row('HLM-09', 'same')]);
    expect(exclusionOf(open, 'HLM-07')).toEqual(['proposal-unverified']);
    expect(exclusionOf(open, 'HLM-08')).toEqual(['page-state-unverified']);
    const confirmed = [{ scenarioId: 'HLM-07', basis: 'invented' }];
    const c = evaluateRows([bare, noState, row('HLM-09', 'same')], { confirmed });
    expect(scenario(c, 'HLM-07')).toMatchObject({ relation: 'agree', basis: 'person', exclusions: [] });
    expect(scenario(c, 'HLM-09').basis).toBe('file');
    expect(publicFiles(c).markdown).toContain('confirmed by a person, not by the file: HLM-07.');
  });

  it('tc240 agreement, opposite verdicts and uncertainty are told apart, with the label as judge', () => {
    // Benchmark: HLM-11 different, HLM-06 uncertain, HLM-07 same, HLM-03 different
    const c = evaluateRows([
      row('HLM-11', 'same'),
      row('HLM-06', 'different'),
      row('HLM-07', 'same'),
      row('HLM-03', 'same'),
    ]);
    const view = (id: string): unknown[] => {
      const s = scenario(c, id);
      return [s.relation, s.external?.outcome, s.supportedByLabel];
    };
    expect(view('HLM-11')).toEqual(['opposite', 'FN', 'benchmark']);
    expect(view('HLM-06')).toEqual(['certainty', 'TP', 'external']);
    expect(view('HLM-07')).toEqual(['agree', 'TN', null]);
    expect(view('HLM-03')).toEqual(['opposite', 'TN', 'external']);
    expect(c.agreement).toMatchObject({ opposite: 2, certainty: 1 });
    expect(c.agreement?.table.different.same).toBe(2);
    expect(c.common?.errors).toEqual({ falsePositives: [], missed: ['HLM-11'], undecidedWrong: [] });
  });

  it('tc241 a partial run: coverage of 18, agreement of the compared scenarios, metrics on the same ones', () => {
    const c = evaluateRows([row('HLM-07', 'same'), row('HLM-10', 'uncertain')]);
    expect(c.status).toBe(STATUS.compared);
    expect(c.agreement?.coverage).toMatchObject({ numerator: 2, denominator: 18 });
    expect(c.agreement?.equal).toMatchObject({ numerator: 1, denominator: 2 });
    expect(c.common?.benchmark.counts).toMatchObject({ total: 2, tn: 1, fp: 1 });
    expect(c.common?.external.counts).toMatchObject({ total: 2, tn: 1, uncertainCorrect: 1 });
    expect(c.benchmark.all.counts.total).toBe(18);
    expect(exclusionOf(c, 'HLM-01')).toEqual(['missing']);
  });

  it('tc242 contradictory verdicts for one scenario are refused; repeated ones are counted', () => {
    const found = problemsOf(() =>
      evaluateRows([
        row('HLM-07', 'same'),
        row('HLM-01', 'same'),
        row('HLM-01', 'different', { id: 'again' }),
      ]),
    );
    expect(found).toMatch(/^3: the verdict contradicts row 2/);
    const unverified = [
      { id: 'HLM-01', verdict: 'same' },
      { id: 'HLM-01', verdict: 'uncertain' },
    ];
    expect(problemsOf(() => evaluateRows(unverified))).toContain('contradicts row 1');
    const c = evaluateRows([
      row('HLM-07', 'same'),
      row('HLM-07', 'same'),
      row('HLM-07', 'same', { recorded: true }),
    ]);
    expect(scenario(c, 'HLM-07')).toMatchObject({ relation: 'agree', observations: 2, exclusions: [] });
  });

  it('tc243 a different version, commit or browser is named', () => {
    const c = evaluateRows([row('HLM-07', 'same')], {
      tool: { name: 'HealGuard', version: '1.1.0', commit: 'abcdef1' },
      environment: null,
    });
    expect(c.conditions).toEqual([
      'HealGuard 1.1.0 instead of 1.0.0',
      'HealGuard built from commit abcdef1',
      'the external browser is not known',
    ]);
  });

  it('tc244 a scenario of the reference that the dataset does not have is an error', () => {
    expect(() =>
      compareResults({
        submission: readJson(path.join(DEFAULT_SUBMISSION, 'submission.json')),
        reference: loadReference(),
        cases: cases.slice(1),
        truths: loadTruths('original', cases),
        external: null,
      }),
    ).toThrow('HLM-01');
  });
});

describe('submissions', () => {
  it('tc290 a changed or missing raw file is refused', () => {
    const dir = folderWith([row('HLM-07', 'same')]);
    fs.appendFileSync(path.join(dir, 'raw.json'), ' ');
    expect(problemsOf(() => evaluateSubmission(dir))).toContain('it was changed');
    fs.rmSync(path.join(dir, 'raw.json'));
    expect(problemsOf(() => evaluateSubmission(dir))).toContain('the raw file is missing');
  });

  it('tc291 results need an evaluator, a date, a tool and the pinned commit', () => {
    const rows = [row('HLM-07', 'same')];
    const bare = { evaluator: null, executedAt: null, tool: null };
    expect(problemsOf(() => evaluateRows(rows, bare))).toMatch(
      /evaluator is missing[\s\S]*executedAt is missing[\s\S]*tool is missing/,
    );
    const subject = { repository: 'https://example.com/other', commit: 'a'.repeat(40) };
    expect(problemsOf(() => evaluateRows(rows, { subject }))).toContain('must be about');
  });

  it('tc292 a raw file outside its folder, an empty one and another version are problems', () => {
    const raw = { file: '../secret.json', sha256: 'a'.repeat(64) };
    expect(problemsOf(() => evaluateRows([], { raw }))).toContain('/raw/file');
    expect(problemsOf(() => evaluateRows([]))).toContain('has no results');
    const verdicts = { healguard_version: '9.9.9', rows: [{ id: 'HLM-07', healguard_verdict: 'same' }] };
    expect(problemsOf(() => evaluateSubmission(folderWith(verdicts)))).toContain(
      'different HealGuard versions',
    );
  });

  it('tc293 details of an evaluation without a raw file are refused, so the tracked example stays empty', () => {
    const dir = folderWith([], { raw: null });
    expect(problemsOf(() => evaluateSubmission(dir))).toContain('no raw file');
  });
});

describe('private imports', () => {
  /** Invented private texts, one for every place a submission can hold text. */
  const SECRET = {
    evaluator: 'Erika Beispiel <erika.beispiel@evaluator.test>',
    id: 'erika-run',
    file: 'erika-results.json',
    os: 'ErikaOS 7',
    node: 'v99.erika',
    browser: 'ErikaBrowser 1',
    reason: 'erika saw another colour',
    nativeId: 'erika-row-login',
    left: 'erika-extra',
    why: 'erika tested her own page',
    basis: 'erika showed a recording',
  };
  const commit = 'e'.repeat(12);

  /** The raw file is clean: names and addresses are only in submission.json. */
  function secretFolder(rows: Row[], over: Partial<Submission> = {}): string {
    const dir = folderWith([...rows, { id: SECRET.left, verdict: 'same' }], {
      id: SECRET.id,
      evaluator: SECRET.evaluator,
      tool: { name: 'HealGuard', version: '1.0.0', commit },
      environment: { os: SECRET.os, node: SECRET.node, browser: SECRET.browser },
      outOfScope: [{ externalId: SECRET.left, reason: SECRET.why }],
      confirmed: [{ scenarioId: 'HLM-08', basis: SECRET.basis }],
      ...over,
    });
    const submission = readJson<Submission>(path.join(dir, 'submission.json'));
    fs.renameSync(path.join(dir, 'raw.json'), path.join(dir, SECRET.file));
    writeJson(path.join(dir, 'submission.json'), {
      ...submission,
      raw: submission.raw && { ...submission.raw, file: SECRET.file },
    });
    return dir;
  }
  const rows = (): Row[] => [
    row('HLM-11', 'same', { id: SECRET.nativeId, reasons: [SECRET.reason] }),
    row('HLM-07', 'same'),
    { id: 'HLM-08', verdict: 'same' },
  ];
  const targets = (): Targets => {
    const dir = fs.mkdtempSync(path.join(temp, 'published-'));
    const files = { json: path.join(dir, 'summary.json'), markdown: path.join(dir, 'summary.md') };
    fs.writeFileSync(files.json, '{"status":"earlier"}');
    fs.writeFileSync(files.markdown, 'earlier');
    return files;
  };
  const output = (): string => path.join(temp, 'output');
  const compare = (submission: string, over: object = {}): CompareResult =>
    runCompare({ submission, output: output(), accept: false, reviewed: null, ...over });
  const checksumIn = (text: string): string => /public summary: ([0-9a-f]{64})/.exec(text)?.[1] ?? '';
  const read = (t: Targets): string => fs.readFileSync(t.json, 'utf8') + fs.readFileSync(t.markdown, 'utf8');

  function expectNothingPrivate(text: string, dir: string): void {
    const plain = text.toLowerCase();
    expect(plain).not.toContain('erika');
    expect(plain).not.toContain(commit);
    expect(plain).not.toContain(path.basename(dir).toLowerCase());
    expect(plain).not.toContain(sha256Bytes(fs.readFileSync(path.join(dir, SECRET.file))));
  }

  it('tc294 the console shows counts and a checksum, and the comparison stays beside the submission', () => {
    const dir = secretFolder(rows());
    const { code, output: text, errors } = compare(dir);
    expect([code, errors]).toEqual([0, []]);
    expect(text).toContain('Coverage: 16.7 % (3/18)');
    expect(text).toContain('Agreement: 66.7 % (2/3)');
    expectNothingPrivate(text, dir);
    expect(fs.existsSync(output())).toBe(false);
    expect(fs.readdirSync(path.join(dir, 'comparison')).sort()).toEqual([
      'comparison.json',
      'comparison.md',
      'public-summary.json',
      'public-summary.md',
    ]);
    // The private report does keep everything
    const full = fs.readFileSync(path.join(dir, 'comparison', 'comparison.md'), 'utf8');
    for (const text of [SECRET.reason, SECRET.nativeId, SECRET.basis]) expect(full).toContain(text);
    for (const file of ['json', 'md']) {
      expectNothingPrivate(
        fs.readFileSync(path.join(dir, 'comparison', `public-summary.${file}`), 'utf8'),
        dir,
      );
    }
  });

  it('tc295 errors name the row and the kind of problem, never the text', () => {
    const dir = secretFolder([row('HLM-04', 'same', { caller: SECRET.nativeId }), ...rows()]);
    const { code, output: text, errors } = compare(dir);
    expect([code, text]).toEqual([1, '']);
    expect(errors).toEqual(['row 1: the caller fits no scenario']);
    const details = fs.readFileSync(path.join(dir, 'comparison', 'problems.json'), 'utf8');
    expect(details).toContain(SECRET.nativeId);
  });

  it('tc296 a broken or missing file gives a fixed text without path or content', () => {
    const dir = secretFolder(rows());
    fs.writeFileSync(path.join(dir, 'submission.json'), `{ "evaluator": "${SECRET.evaluator}" oops`);
    for (const folder of [dir, path.join(temp, 'erika-is-not-here')]) {
      const { code, errors } = compare(folder);
      expect([code, errors]).toEqual([
        1,
        ['the submission could not be read or its comparison not be written'],
      ]);
    }
  });

  it('tc297 a failed import removes the comparison of an earlier one', () => {
    const dir = secretFolder(rows());
    compare(dir);
    fs.appendFileSync(path.join(dir, SECRET.file), ' ');
    expect(compare(dir).code).toBe(1);
    expect(fs.readdirSync(path.join(dir, 'comparison'))).toEqual(['problems.json']);
  });

  it('tc298 publishing needs the checksum of the summary a person has read', () => {
    const dir = secretFolder(rows());
    const to = targets();
    for (const reviewed of [null, 'f'.repeat(64)]) {
      const refused = compare(dir, { accept: true, reviewed, targets: to });
      expect(refused.code).toBe(1);
      expect(refused.errors.join()).toContain('needs --reviewed');
      expect(read(to)).toBe('{"status":"earlier"}earlier');
    }
    const reviewed = checksumIn(compare(dir).output);
    expect(compare(dir, { accept: true, reviewed, targets: to }).errors).toEqual([]);
    expectNothingPrivate(read(to), dir);
    const published = readJson<PublicSummary>(to.json);
    expect(published).toMatchObject({ status: STATUS.compared, externalVersion: '1.0.0', rowsOutOfScope: 1 });
    // An invented address in submission.json with a clean raw file: nothing of it is published
    expect(read(to)).not.toMatch(/[\w.]+@\w/);
  });

  it('tc313 when the second file cannot be written, the first one is restored', () => {
    const dir = secretFolder(rows());
    const reviewed = checksumIn(compare(dir).output);
    const to = targets();
    // A folder in the place of the Markdown file makes writing fail on every system
    fs.rmSync(to.markdown);
    fs.mkdirSync(to.markdown);
    expect(compare(dir, { accept: true, reviewed, targets: to }).code).toBe(1);
    expect(fs.readFileSync(to.json, 'utf8')).toBe('{"status":"earlier"}');
    fs.rmSync(to.json);
    expect(compare(dir, { accept: true, reviewed, targets: to }).code).toBe(1);
    expect(fs.existsSync(to.json)).toBe(false);
  });

  it('tc299 the waiting state cannot replace published results', () => {
    const dir = secretFolder(rows());
    const to = targets();
    compare(dir, { accept: true, reviewed: checksumIn(compare(dir).output), targets: to });
    const before = read(to);
    const refused = runCompare({
      submission: null,
      output: output(),
      accept: true,
      reviewed: null,
      targets: to,
    });
    expect(refused.errors.join()).toContain('published results exist');
    expect(read(to)).toBe(before);
  });

  it('tc300 no comparable verdict: incomplete, n/a, a reason for all 18 and nothing published', () => {
    const none = [
      row('HLM-01', 'same', { status: 'execution-error' }),
      row('HLM-02', null, { status: 'unresolved' }),
      row('HLM-03', 'same', { recorded: true }),
      { id: 'HLM-04', verdict: 'same' },
    ];
    const dir = secretFolder(none);
    const first = compare(dir);
    expect(first.code).toBe(0);
    expect(first.output).toContain(STATUS.incomplete);
    expect(first.output).toContain('Coverage: 0.0 % (0/18)');
    expect(first.output).toContain('Agreement: n/a (0 cases)');
    const c = evaluateSubmission(dir);
    expect(c.common).toBeNull();
    expect(c.scenarios.every((s) => s.exclusions.length === 1)).toBe(true);
    expect(['HLM-01', 'HLM-02', 'HLM-03', 'HLM-04', 'HLM-05'].map((id) => exclusionOf(c, id)[0])).toEqual([
      'execution-error',
      'unresolved',
      'recorded-only',
      'proposal-unverified',
      'missing',
    ]);
    expect(publicFiles(c).markdown).toMatch(/Opposite verdicts \| n\/a/);
    const to = targets();
    const refused = compare(dir, { accept: true, reviewed: checksumIn(first.output), targets: to });
    expect(refused.errors).toEqual(['nothing could be compared, so there is no result to publish']);
    expect(read(to)).toBe('{"status":"earlier"}earlier');
  });

  it('tc301 disagreements are visible and do not fail a valid comparison', () => {
    const dir = secretFolder([row('HLM-11', 'same'), row('HLM-07', 'different')]);
    const { code, output: text } = compare(dir);
    expect(code).toBe(0);
    expect(text).toContain('Agreement: 0.0 % (0/2)');
    expect(publicFiles(evaluateSubmission(dir)).markdown).toContain(
      '| HLM-11 | incorrect | different | same |',
    );
  });

  it('tc302 synthetic data is never published, with or without a review', () => {
    const to = targets();
    const { output: text } = compare(folderWith([row('HLM-07', 'same')], { origin: 'synthetic' }));
    for (const folder of [DEMO, folderWith([row('HLM-07', 'same')], { origin: 'synthetic' })]) {
      const refused = compare(folder, { accept: true, reviewed: checksumIn(text), targets: to });
      expect(refused.errors.join()).toContain('synthetic data is never published');
    }
    expect(read(to)).toBe('{"status":"earlier"}earlier');
  });

  it('tc303 inside the repository, only private/ is accepted and nothing is written elsewhere', () => {
    const wrong = compare(fromRoot('docs'));
    expect(wrong.errors).toEqual(['inside this repository, external files belong in private/']);
    expect(fs.existsSync(fromRoot('docs', 'comparison'))).toBe(false);
  });
});

describe('publication check', () => {
  const waiting = publicFiles(evaluateSubmission(DEFAULT_SUBMISSION));
  /** The waiting summary with one text changed, in both files. */
  const withText = (text: string) => {
    const summary = JSON.parse(waiting.json) as PublicSummary;
    const [first] = summary.scenarios;
    if (first) first.title = text;
    return { json: JSON.stringify(summary), markdown: publicMarkdown(summary) };
  };

  it.each([
    ['an email address', 'ask erika@evaluator.test'],
    ['a home folder', '/home/erika/run'],
    ['a home folder', 'C:\\Users\\erika\\run'],
    ['an absolute Windows path', 'D:\\work\\results.json'],
    ['a file URL', 'file:///tmp/results.json'],
  ])('tc304 %s is found in both files: %s', (what, text) => {
    const found = publicationProblems(withText(text), [], waiting).map((p) => p.message);
    expect(found).toContain(`the JSON summary contains ${what}`);
    expect(found).toContain(`the Markdown summary contains ${what}`);
  });

  it('tc305 private text is found whatever its case; text the benchmark publishes anyway is no secret', () => {
    expect(publicationProblems(withText('by ERIKA  B.'), ['Erika B.'], waiting)).toHaveLength(2);
    expect(publicationProblems(waiting, ['accessible name changed', 'x'], waiting)).toEqual([]);
  });

  it('tc306 a field that is not on the list stops the publication, also inside the metadata', () => {
    const summary = JSON.parse(waiting.json) as PublicSummary & { benchmark: { run: object } };
    Object.assign(summary.benchmark.run, { evaluator: 'someone' });
    const files = { json: JSON.stringify(summary), markdown: waiting.markdown };
    expect(publicationProblems(files, [], waiting)[0]?.message).toContain(
      'must NOT have additional properties',
    );
  });
});

describe('published state', () => {
  const awaiting = evaluateSubmission(DEFAULT_SUBMISSION);

  it('tc307 the tracked example claims no external result', () => {
    const submission = readJson<Submission>(path.join(DEFAULT_SUBMISSION, 'submission.json'));
    expect(submission).toMatchObject({ origin: 'external', raw: null, evaluator: null, tool: null });
    expect(awaiting.status).toBe('Awaiting external evaluation results');
    expect(awaiting).toMatchObject({ external: null, agreement: null, common: null });
    expect(awaiting.scenarios.every((s) => s.external === null && !s.exclusions.length)).toBe(true);
  });

  it('tc308 the published files belong together, pass the check and are the waiting state until results exist', () => {
    const published = {
      json: fs.readFileSync(PUBLISHED.json, 'utf8'),
      markdown: fs.readFileSync(PUBLISHED.markdown, 'utf8'),
    };
    const summary = JSON.parse(published.json) as PublicSummary;
    const waiting = publicFiles(awaiting);
    expect(published.markdown).toBe(publicMarkdown(summary));
    expect(publicationProblems(published, [], waiting)).toEqual([]);
    if (summary.status === STATUS.awaiting) expect(published.json).toBe(waiting.json);
  });

  it('tc309 the synthetic demonstration says that it is invented and keeps its table', () => {
    const demo = evaluateSubmission(DEMO);
    expect(demo.status).toBe(STATUS.synthetic);
    expect(demo.agreement?.table).toEqual({
      same: { same: 4, uncertain: 0, different: 0 },
      uncertain: { same: 0, uncertain: 5, different: 2 },
      different: { same: 1, uncertain: 1, different: 2 },
    });
    const text = detailedMarkdown(demo);
    for (const part of ['is invented', '## Disagreements', '## Not compared']) expect(text).toContain(part);
  });

  it('tc310 text of an external file cannot become markup', () => {
    const reason = '`</td> @someone [link](https://example.com) | x\ny';
    const c = evaluateRows([row('HLM-11', 'same', { reasons: [reason] })]);
    expect(detailedMarkdown(c)).toContain("`'</td> @someone [link](https://example.com) \\| x y`");
  });

  it('tc311 git tracks nothing private, and no workflow reads or uploads it', () => {
    const git = (...args: string[]): string[] =>
      execFileSync('git', args, { cwd: fromRoot(), encoding: 'utf8' }).split('\n').filter(Boolean);
    expect(git('ls-files', 'private')).toEqual([]);
    expect(git('ls-files', 'evaluations').sort()).toEqual([
      'evaluations/healguard-original-18/reference.json',
      'evaluations/healguard-original-18/submission.json',
    ]);
    // Throws when a path is not ignored
    const ignored = ['private/external/raw.json', 'evaluations/healguard-original-18/raw.json'];
    expect(git('check-ignore', ...ignored)).toEqual(ignored);
    for (const file of listFiles(fromRoot('.github', 'workflows'))) {
      expect(fs.readFileSync(file, 'utf8')).not.toMatch(/private\/|--submission|compare:private/);
    }
  });
});

describe('preserved run', () => {
  /** A zip archive with one stored and any number of compressed files. */
  function zip(files: Record<string, string>): Buffer {
    const local: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    Object.entries(files).forEach(([name, text], i) => {
      const data = Buffer.from(text);
      const packed = i === 0 ? data : deflateRawSync(data);
      const head = Buffer.alloc(30);
      head.writeUInt16LE(name.length, 26);
      const entry = Buffer.alloc(46);
      entry.writeUInt32LE(0x02014b50, 0);
      entry.writeUInt16LE(i === 0 ? 0 : 8, 10);
      entry.writeUInt32LE(packed.length, 20);
      entry.writeUInt32LE(data.length, 24);
      entry.writeUInt16LE(name.length, 28);
      entry.writeUInt32LE(offset, 42);
      local.push(head, Buffer.from(name), packed);
      central.push(entry, Buffer.from(name));
      offset += 30 + name.length + packed.length;
    });
    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...local, directory, end]);
  }

  it('tc245 stored and compressed files are read; damage is found', () => {
    const archive = zip({ 'a.txt': 'plain', 'b/c.txt': 'packed '.repeat(50) });
    const files = readZip(archive);
    expect(files.get('a.txt')?.().toString()).toBe('plain');
    expect(files.get('b/c.txt')?.().toString()).toBe('packed '.repeat(50));
    expect(() => readZip(Buffer.from('no archive at all, just some text'))).toThrow('Not a zip');
    const broken = Buffer.from(archive);
    broken.writeUInt32LE(0, archive.readUInt32LE(archive.length - 6));
    expect(() => readZip(broken)).toThrow('damaged');
  });

  const expecting = (archive: Buffer): typeof PRESERVED_RUN => ({
    ...PRESERVED_RUN,
    artifact: { ...PRESERVED_RUN.artifact, sha256: sha256Bytes(archive) },
  });

  it('tc246 another file, another commit or a missing result is refused', () => {
    const other = zip({ 'x.txt': 'x' });
    expect(() => extractReference(other)).toThrow('checksum');
    expect(() => extractReference(other, expecting(other))).toThrow('has no results/');
    const commit = zip({ 'results/recorded-chromium.json': '{"manifest":{"commit":"0000000"}}' });
    expect(() => extractReference(commit, expecting(commit))).toThrow('made at 0000000');
  });

  /** An archive like the real artifact, made of the stored extract. */
  function artifact(
    change: (run: { truths: object[]; executions: { repeat: number; identity: object }[] }) => void,
  ) {
    const { scenarios, run, dataset } = loadReference();
    const content = {
      manifest: { ...run, repeats: 2, datasets: [{ name: 'original', sha256: dataset.cases }] },
      truths: structuredClone(loadTruths('original', cases)) as object[],
      executions: scenarios.flatMap(({ scenarioId, effect, ...identity }) =>
        [1, 2].map((repeat) => ({ caseId: scenarioId, repeat, effect, identity: { ...identity } as object })),
      ),
    };
    change(content);
    const archive = zip({
      'raw/recorded-chromium.jsonl': '{}',
      'results/recorded-chromium.json': JSON.stringify(content),
    });
    return () => extractReference(archive, expecting(archive));
  }

  it('tc249 an intact artifact gives the extract; changed labels and unstable or missing verdicts are refused', () => {
    expect(artifact(() => undefined)().scenarios).toEqual(loadReference().scenarios);
    expect(artifact((run) => Object.assign(run.truths[10] ?? {}, { classification: 'correct' }))).toThrow(
      'ground truth has changed',
    );
    expect(artifact((run) => Object.assign(run.executions[1]?.identity ?? {}, { verdict: 'same' }))).toThrow(
      'HLM-01: the repeats of the run do not agree',
    );
    expect(artifact((run) => run.executions.pop())).toThrow('HLM-18: the run has no complete result');
  });

  it('tc247 the extract has all 18 scenarios of the run and the labels have not changed since', () => {
    const reference = loadReference();
    expect(reference.run.commit).toBe(PRESERVED_RUN.commit);
    expect(reference.artifact).toEqual(PRESERVED_RUN.artifact);
    expect(reference.scenarios.map((s) => s.scenarioId)).toEqual(cases.map((c) => c.id));
    expect(datasetProblems(reference)).toEqual([]);
    const changed = { ...reference, dataset: { ...reference.dataset, groundTruth: 'x' } };
    expect(datasetProblems(changed)).toEqual(['the original ground truth changed after the preserved run']);
  });

  it('tc248 healguard gives the same verdicts again from the stored fingerprints', () => {
    for (const s of loadReference().scenarios) {
      const { verdict, reasons } = healguardCompare(s.baseline, s.actual);
      expect([s.scenarioId, verdict, reasons]).toEqual([s.scenarioId, s.verdict, s.reasons]);
    }
  });
});
