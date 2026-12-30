import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Fingerprint } from 'healguard';
import { afterAll, describe, expect, it } from 'vitest';
import { installedVersion } from '../../src/adapters/healguard/releases.ts';
import { fromRoot } from '../../src/configuration/config.ts';
import type { CaseInput, Classification, IdentityResult, Verdict } from '../../src/models/types.ts';
import { loadCases } from '../../src/scenarios/loader.ts';
import { readJson } from '../../src/utilities/files.ts';
import { selectedCases } from '../../src/versions/collect.ts';
import { driftProblems, REVIEWED } from '../../src/versions/command.ts';
import { messageManifest, messageTruths } from '../../src/versions/messages.ts';
import { pairChecks, reviewedProblems } from '../../src/versions/pairs.ts';
import { versionMarkdown } from '../../src/versions/report.ts';
import { holdsOldTextAndMore, ruleEffect, wouldReject } from '../../src/versions/rules.ts';
import { outcomesOf, summarise, type VersionSummary } from '../../src/versions/summary.ts';
import {
  RELEASES,
  type CaseKey,
  type PairedCase,
  type ReleaseCheck,
  type ReleaseId,
  type RuleInput,
} from '../../src/versions/types.ts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-versions-'));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

const print = (over: Partial<Fingerprint> = {}): Fingerprint =>
  ({ tag: 'div', role: '', name: 'saved', heading: 'settings', container: '', ...over }) as Fingerprint;
const identity = (verdict: Verdict, over: Partial<IdentityResult> = {}): IdentityResult => ({
  verdict,
  kind: null,
  reasons: [`invented ${verdict}`],
  score: 1,
  threw: verdict === 'different',
  baseline: print(),
  actual: print(),
  ...over,
});
const key = (caseId: string, lookupId = 'lookup', dataset: CaseKey['dataset'] = 'extended'): CaseKey => ({
  dataset,
  caseId,
  lookupId,
});
const check = (
  k: CaseKey,
  release: ReleaseId,
  repeat: number,
  verdict: Verdict,
  over: Partial<ReleaseCheck> = {},
): ReleaseCheck => ({
  ...k,
  release,
  repeat,
  status: 'completed',
  matchCount: 1,
  path: { before: `html > ${k.caseId}`, after: `html > ${k.caseId}` },
  identity: identity(verdict),
  controls: 0,
  error: null,
  ...over,
});
/** Both releases on one case, `repeats` times. */
const both = (k: CaseKey, a: Verdict, b: Verdict, repeats = 2): ReleaseCheck[] =>
  Array.from({ length: repeats }, (_, i) => [
    check(k, '1.0.0', i + 1, a),
    check(k, '1.1.0', i + 1, b),
  ]).flat();

describe('pairing two releases', () => {
  const one = key('EXT-001');

  it('tc352 repeats become one row, whatever order the checks arrive in', () => {
    const { rows, problems } = pairChecks(both(one, 'same', 'uncertain').toReversed(), [one], 2);
    expect(problems).toEqual([]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      caseId: 'EXT-001',
      answers: { '1.0.0': { verdict: 'same' }, '1.1.0': { verdict: 'uncertain' } },
      changed: { verdict: true, reasons: true, kind: false, score: false },
    });
  });

  it('tc353 a missing, doubled or unexpected check is named, and the case has no row', () => {
    const checks = both(one, 'same', 'same');
    const missing = pairChecks(checks.slice(1), [one], 2);
    expect(missing).toEqual({ rows: [], problems: ['EXT-001 (repeat 1): a check is missing'] });
    const [first] = checks;
    if (!first) throw new Error('no check');
    expect(pairChecks([...checks, first], [one], 2).problems).toEqual([
      'EXT-001 (repeat 1), 1.0.0: checked twice',
    ]);
    expect(pairChecks([...checks, ...both(key('EXT-002'), 'same', 'same', 1)], [one], 2).problems).toEqual([
      'EXT-002 (repeat 1), 1.0.0: not expected',
      'EXT-002 (repeat 1), 1.1.0: not expected',
    ]);
    expect(pairChecks([], [one], 1).problems).toEqual(['EXT-001 (repeat 1): a check is missing']);
  });

  it('tc354 two proposals for one lookup stay two rows, also across datasets', () => {
    const wrapper = key('HLM-06', 'login-error', 'original');
    const message = key('EXT-129', 'login-error');
    const { rows, problems } = pairChecks(
      [...both(message, 'different', 'uncertain'), ...both(wrapper, 'uncertain', 'uncertain')],
      [wrapper, message],
      2,
    );
    expect(problems).toEqual([]);
    expect(rows.map((r) => [r.caseId, r.answers['1.1.0'].verdict, r.changed.verdict])).toEqual([
      ['HLM-06', 'uncertain', false],
      ['EXT-129', 'uncertain', true],
    ]);
  });

  it.each<[string, Partial<ReleaseCheck>, string]>([
    ['another answer', { identity: identity('different') }, 'the repeats do not agree'],
    ['another reason', { identity: identity('same', { reasons: ['x'] }) }, 'the repeats do not agree'],
    ['another element', { path: { before: 'x', after: 'x' } }, 'the releases checked different elements'],
    ['a moved element', { path: { before: 'x', after: 'y' } }, 'the element moved'],
    [
      'another page',
      { identity: identity('same', { actual: print({ name: 'other' }) }) },
      'the releases saw another actual fingerprint',
    ],
    [
      'another baseline',
      { identity: identity('same', { baseline: print({ name: 'other' }) }) },
      'the releases saw another baseline fingerprint',
    ],
    ['an error', { status: 'execution-error', error: 'broken' }, 'broken'],
    ['no element', { status: 'unresolved' }, 'unresolved'],
    ['another lookup', { lookupId: 'other' }, 'the releases used different lookups'],
  ])('tc355 one repeat with %s stops the case', (_, over, message) => {
    const checks = [...both(one, 'same', 'same', 2), check(one, '1.0.0', 3, 'same')];
    checks.push(check(one, '1.1.0', 3, 'same', over));
    const { rows, problems } = pairChecks(checks, [one], 3);
    expect(rows).toEqual([]);
    expect(problems.join()).toContain(message);
  });

  it('tc356 reasons, kind and score are compared apart from the verdict', () => {
    const with110 = (over: Partial<IdentityResult>): PairedCase['changed'] | undefined =>
      pairChecks(
        [
          check(one, '1.0.0', 1, 'same'),
          check(one, '1.1.0', 1, 'same', { identity: identity('same', over) }),
        ],
        [one],
        1,
      ).rows[0]?.changed;
    const none = { verdict: false, reasons: false, kind: false, score: false };
    expect(with110({})).toEqual(none);
    expect(with110({ reasons: ['invented same', 'more'] })).toEqual({ ...none, reasons: true });
    expect(with110({ kind: 'x' })).toEqual({ ...none, kind: true });
    expect(with110({ score: 0.9 })).toEqual({ ...none, score: true });
  });

  it('tc357 the reviewed verdicts of 1.0.0 have to match in both directions', () => {
    const { rows } = pairChecks(both(one, 'same', 'different'), [one], 2);
    const line = (verdict: string): string => `identity ${verdict}, effect same, payload same`;
    expect(
      reviewedProblems(rows, { 'EXT-001': line('same'), 'HEX-a': line('same') }, new Set(['HEX-a'])),
    ).toEqual([]);
    expect(reviewedProblems(rows, { 'EXT-001': line('different') }, new Set())).toEqual([
      'EXT-001: 1.0.0 says same, but different was reviewed',
    ]);
    expect(reviewedProblems(rows, { 'EXT-002': line('same') }, new Set())).toEqual([
      'EXT-001: no reviewed verdict',
      'EXT-002: reviewed, but not compared',
    ]);
  });

  it('tc358 exactly the 186 cases of three datasets are selected, and both versions are installed', () => {
    const keys = selectedCases().map((c) => c.key);
    const count = (d: string): number => keys.filter((k) => k.dataset === d).length;
    expect([keys.length, count('original'), count('extended'), count('holdout')]).toEqual([186, 18, 134, 34]);
    expect(new Set(keys.map((k) => k.caseId)).size).toBe(186);
    expect(keys.some((k) => k.caseId.startsWith('HEX-'))).toBe(false);
    expect(RELEASES.map(installedVersion)).toEqual([...RELEASES]);
  });
});

describe('simulated rules', () => {
  const input = (before: Partial<RuleInput['before']>, after: Partial<RuleInput['after']>): RuleInput => ({
    verdict: 'uncertain',
    before: { name: 'changes saved', heading: 'settings', container: '', controls: 0, ...before },
    after: { name: 'changes saved email', heading: 'settings', container: '', controls: 0, ...after },
  });

  it.each([
    ['changes saved', 'changes saved successfully', true],
    ['changes saved', 'saved: all changes!', true],
    ['changes saved', 'changes saved', false],
    ['changes saved', 'changes kept today', false],
    ['+', '+ more', false],
    ['', 'anything', false],
    ['3 lines', '3 lines, 3 lines', false],
  ])('tc359 "%s" to "%s": old text plus more is %s', (before, after, expected) => {
    expect(holdsOldTextAndMore(before, after)).toBe(expected);
  });

  it('tc360 rule A needs a heading or container that was there and is gone', () => {
    expect(wouldReject('A', input({}, { heading: '' }))).toBe(true);
    expect(wouldReject('A', input({ container: 'form' }, {}))).toBe(true);
    expect(wouldReject('A', input({}, {}))).toBe(false);
    expect(wouldReject('A', input({}, { heading: 'other' }))).toBe(false);
    expect(wouldReject('A', input({ heading: '' }, { heading: '' }))).toBe(false);
    expect(wouldReject('A', input({}, { heading: '', name: 'changes saved' }))).toBe(false);
  });

  it('tc361 rule B needs controls where there were none', () => {
    expect(wouldReject('B', input({}, { controls: 1 }))).toBe(true);
    expect(wouldReject('B', input({ controls: 1 }, { controls: 2 }))).toBe(false);
    expect(wouldReject('B', input({}, {}))).toBe(false);
  });

  it('tc362 a fact nobody recorded is unknown, never zero or empty', () => {
    expect(wouldReject('B', input({ controls: null }, { controls: 1 }))).toBeNull();
    expect(wouldReject('B', input({}, { controls: null }))).toBeNull();
    expect(wouldReject('A', input({ heading: undefined }, { heading: '' }))).toBeNull();
    expect(wouldReject('A', input({ name: undefined }, {}))).toBeNull();
    // One known loss is enough
    expect(wouldReject('A', input({ container: undefined }, { heading: '' }))).toBe(true);
  });

  it('tc363 only uncertain answers can change, and the labels are read after the rule', () => {
    const caught = input({}, { heading: '', controls: 1 });
    const cases = [
      { caseId: 'wrong', input: caught },
      { caseId: 'right', input: caught },
      { caseId: 'open', input: input({ controls: null }, { controls: 1 }) },
      { caseId: 'decided', input: { ...caught, verdict: 'same' as const } },
    ];
    const truths = new Map<string, Classification>([
      ['wrong', 'incorrect'],
      ['right', 'correct'],
      ['open', 'incorrect'],
      ['decided', 'incorrect'],
    ]);
    expect(ruleEffect('B', cases, truths)).toEqual({
      uncertain: 3,
      decidable: 2,
      unknown: ['open'],
      grown: { correct: ['right'], incorrect: ['wrong', 'open'] },
      wrongCaught: ['wrong'],
      rightRejected: ['right'],
    });
  });
});

describe('summary of two releases', () => {
  const scenarios = loadCases('extended').cases.slice(0, 5);
  const [c1, c2, c3, c4, c5] = scenarios as [CaseInput, CaseInput, CaseInput, CaseInput, CaseInput];
  const truths = new Map<string, Classification>([
    [c1.id, 'incorrect'],
    [c2.id, 'correct'],
    [c3.id, 'incorrect'],
    [c4.id, 'correct'],
    [c5.id, 'incorrect'],
  ]);

  function summaryOf(verdicts: [CaseInput, Verdict, Verdict][]): VersionSummary {
    const expected = verdicts.map(([c]) => key(c.id, c.lookupId));
    const checks = verdicts.flatMap(([, a, b], i) => both(expected[i] as CaseKey, a, b, 1));
    const answer = { verdict: 'same' as const, kind: null, reasons: ['invented'], score: 1 };
    return summarise({
      rows: pairChecks(checks, expected, 1).rows,
      cases: new Map(scenarios.map((c) => [c.id, c])),
      truths,
      controlsBefore: () => null,
      messages: [],
      messageTruths: new Map(),
      alertOnly: { '1.0.0': answer, '1.1.0': answer },
      facts: { browser: 'chromium', repeats: 1, datasets: [], messages: { proposals: 0, sha256: 'x' } },
    });
  }

  it('tc364 two changes in opposite directions cancel in the totals and stay visible case by case', () => {
    const s = summaryOf([
      [c1, 'uncertain', 'different'],
      [c2, 'different', 'uncertain'],
      [c3, 'same', 'same'],
    ]);
    expect(s.outcomes.all['1.0.0'].verdicts).toEqual(s.outcomes.all['1.1.0'].verdicts);
    expect(s.transitions).toEqual({
      'different -> uncertain': 1,
      'same -> same': 1,
      'uncertain -> different': 1,
    });
    expect(s.verdictChanges.map((c) => c.caseId)).toEqual([c1.id, c2.id]);
  });

  it('tc365 default mode lets uncertain repairs pass and strict mode stops them', () => {
    const rows = (['same', 'uncertain', 'different'] as const).flatMap((verdict) =>
      (['correct', 'incorrect'] as const).map((truth) => ({
        scenario: c1,
        truth,
        answer: { verdict, kind: null, reasons: [], score: 1 },
      })),
    );
    expect(outcomesOf(rows)).toEqual({
      cases: 6,
      verdicts: { same: 2, uncertain: 2, different: 2 },
      wrong: { total: 3, rejected: 1, uncertain: 1, accepted: 1 },
      right: { total: 3, rejected: 1, uncertain: 1, accepted: 1 },
      policy: { default: { wrongAllowed: 2, rightStopped: 1 }, strict: { wrongAllowed: 1, rightStopped: 2 } },
    });
  });

  const files = (s: VersionSummary, name: string): typeof REVIEWED => {
    const target = { json: path.join(temp, `${name}.json`), markdown: path.join(temp, `${name}.md`) };
    fs.writeFileSync(target.json, `${JSON.stringify(s, null, 2)}\n`);
    fs.writeFileSync(target.markdown, versionMarkdown(s));
    return target;
  };

  it('tc366 an unexpected further change is drift; another number of repeats is not', () => {
    const known: [CaseInput, Verdict, Verdict][] = [
      [c1, 'uncertain', 'different'],
      [c2, 'different', 'uncertain'],
    ];
    const reviewed = files(summaryOf([...known, [c4, 'same', 'same']]), 'reviewed');
    expect(driftProblems({ ...summaryOf([...known, [c4, 'same', 'same']]), repeats: 9 }, reviewed)).toEqual(
      [],
    );
    const third = driftProblems(summaryOf([...known, [c4, 'same', 'different']]), reviewed);
    expect(third).toEqual(
      expect.arrayContaining([
        '"verdictChanges" is not what was reviewed',
        '"outcomes" is not what was reviewed',
        'the reviewed report does not belong to this run',
      ]),
    );
  });

  it('tc367 missing files and edits by hand are found', () => {
    const s = summaryOf([[c5, 'same', 'same']]);
    const none = { json: path.join(temp, 'no.json'), markdown: path.join(temp, 'no.md') };
    expect(driftProblems(s, none).join()).toContain('no reviewed comparison yet');
    const edited = files(s, 'edited');
    fs.appendFileSync(edited.markdown, 'and more\n');
    expect(driftProblems(s, edited)).toEqual(['the reviewed report does not belong to this run']);
    fs.writeFileSync(edited.json, JSON.stringify(s));
    expect(driftProblems(s, edited)).toContain('the reviewed JSON was changed by hand');
  });

  it('tc368 the reviewed report is made from the reviewed JSON and names no machine or date', () => {
    const text = fs.readFileSync(REVIEWED.markdown, 'utf8').replaceAll('\r\n', '\n');
    const stored = readJson<VersionSummary>(REVIEWED.json);
    expect(text).toBe(versionMarkdown(stored));
    expect(JSON.stringify(stored) + text).not.toMatch(/\d{4}-\d{2}-\d{2}T|win32|linux|"node"/);
    expect(Object.keys(stored.verdicts)).toHaveLength(186);
  });

  it('tc369 the synthetic proposals are labelled one by one and stay out of the datasets', () => {
    const ids = messageManifest().pairs.flatMap((p) => p.proposals.map((x) => x.id));
    expect(ids).toHaveLength(12);
    expect(messageTruths().truths.map((t) => t.caseId)).toEqual(ids);
    expect(messageTruths().truths.filter((t) => t.classification === 'correct')).toHaveLength(6);
    const datasets = fs.readFileSync(fromRoot('datasets', 'extended', 'cases.json'), 'utf8');
    expect(datasets).not.toContain('WR-0');
  });
});
