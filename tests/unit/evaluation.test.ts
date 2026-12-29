import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { changedProposals, compareOriginal } from '../../src/adapters/healenium/live.ts';
import { toSeleniumBy } from '../../src/adapters/healenium/locators.ts';
import { gateProblems, reviewProblems, verdictChanges, verdictsOf } from '../../src/benchmark/gates.ts';
import { toCsv } from '../../src/reporting/build.ts';
import { consistencyOf, evaluate, healOutcome } from '../../src/reporting/evaluate.ts';
import { findings, rootCause, rootCauses } from '../../src/reporting/findings.ts';
import { interval, number, share, table } from '../../src/reporting/format.ts';
import { consoleSummary, resultsMarkdown } from '../../src/reporting/markdown.ts';
import { ratio } from '../../src/metrics/metrics.ts';
import { loadCases, type LiveProposal } from '../../src/scenarios/loader.ts';
import {
  aCase,
  aHeal,
  anAudit,
  anEffect,
  anExecution,
  anIdentity,
  aRun,
  aRunOf,
} from '../support/factory.ts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-unit-'));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

const metric = (run: ReturnType<typeof aRun>, strategy: 'D' | 'E') =>
  evaluate(run).metrics.find((m) => m.dataset === 'extended' && m.strategy === strategy)?.metrics.counts;

describe('evaluation', () => {
  it('tc100 joins verdicts and labels into the confusion matrix', () => {
    const run = aRunOf([
      { truth: 'incorrect', execution: { identity: anIdentity('different') } },
      { truth: 'incorrect', execution: { effect: anEffect('different') } },
      { truth: 'correct', execution: { identity: anIdentity('different') } },
      { truth: 'correct', execution: {} },
      { truth: 'correct', execution: { identity: anIdentity('uncertain') } },
    ]);
    expect(metric(run, 'D')).toMatchObject({ tp: 1, fn: 1, fp: 1, tn: 1, uncertainCorrect: 1 });
    expect(metric(run, 'E')).toMatchObject({ tp: 2, fn: 0, fp: 1, tn: 1, uncertainCorrect: 1 });
  });

  it('tc101 repeats measure stability and never add cases', () => {
    const run = aRun({
      executions: [1, 2, 3].map((repeat) =>
        anExecution({ repeat, identity: anIdentity(repeat === 3 ? 'uncertain' : 'same') }),
      ),
    });
    expect(metric(run, 'D')?.total).toBe(1);
    expect(evaluate(run).consistency).toEqual({
      repeats: 3,
      cases: 1,
      consistent: 0,
      changed: [{ caseId: 'EXT-001', verdicts: ['same/same', 'same/same', 'uncertain/same'] }],
    });
    expect(consistencyOf([])).toEqual({ repeats: 0, cases: 0, consistent: 0, changed: [] });
  });

  it('tc102 a case without a label stops the evaluation', () => {
    expect(() => evaluate(aRun({ truths: [] }))).toThrow('EXT-001: no ground truth');
  });

  it('tc103 a case that was not executed is failed, not dropped', () => {
    expect(evaluate(aRun({ executions: [] })).rows.find((r) => r.strategy === 'D')).toMatchObject({
      decision: 'failed',
    });
  });

  it.each([
    ['tc104', aHeal('accepted', 'a'), 'a', 'accepted-right'],
    ['tc105', aHeal('accepted', 'b'), 'a', 'accepted-wrong'],
    ['tc106', aHeal('accepted', 'b'), null, 'accepted-wrong'],
    ['tc107', aHeal('abstained'), 'a', 'abstained'],
    ['tc108', aHeal('rejected'), 'a', 'rejected-target-present'],
    ['tc109', aHeal('rejected'), null, 'rejected-target-gone'],
    ['tc110', { ...aHeal('accepted'), status: 'execution-error' as const, decision: null }, 'a', 'failed'],
  ])('%s HealGuard healing outcome', (_id, heal, expected, outcome) => {
    expect(healOutcome(heal, expected)).toBe(outcome);
  });

  it('tc111 the threshold table is calculated only where real scores exist', () => {
    expect(evaluate(aRun()).sweep).toEqual([]);
    const scored = aRun({ cases: [aCase({ healenium: { score: 0.9, runnerUp: 0.88, candidates: [] } })] });
    const at = (margin: number) =>
      evaluate(scored).sweep.find((s) => s.threshold === 0.5 && s.margin === margin)?.metrics.counts;
    expect(at(0)?.tn).toBe(1);
    expect(at(0.05)?.uncertainCorrect).toBe(1);
  });
});

describe('quality gates', () => {
  it('tc112 a missed wrong repair is a result, not a problem', () => {
    const run = aRunOf([{ truth: 'incorrect', execution: {} }]);
    expect(metric(run, 'D')?.fn).toBe(1);
    expect(gateProblems(run, temp, false)).toEqual([]);
  });

  it('tc113 errors, wrong labels, skipped cases and missing evidence are problems', () => {
    const run = aRun({
      cases: [aCase(), aCase({ id: 'EXT-002' })],
      executions: [anExecution({ status: 'execution-error', error: 'crashed' })],
      heals: [{ ...aHeal('accepted'), status: 'execution-error', error: 'crashed too' }],
      audits: [anAudit({ problems: ['labelled correct, but it is not'] })],
    });
    expect(gateProblems(run, temp, true)).toEqual([
      'EXT-001: labelled correct, but it is not',
      'EXT-001 (repeat 1): crashed',
      'heal save (repeat 1): crashed too',
      'EXT-002: selected but not executed',
      'EXT-001: a screenshot is missing',
      'EXT-001: a screenshot is missing',
    ]);
  });

  it('tc114 a verdict that changed since the review is named', () => {
    const before = verdictsOf(aRun({ heals: [aHeal('abstained')] }));
    const after = verdictsOf(
      aRun({ executions: [anExecution({ identity: anIdentity('uncertain') })], heals: [aHeal('abstained')] }),
    );
    expect(verdictChanges(before, before)).toEqual([]);
    expect(verdictChanges(before, after)).toEqual([
      'EXT-001: reviewed "identity same, effect same, payload same", now "identity uncertain, effect same, payload same"',
    ]);
    expect(verdictChanges({ cases: {}, heals: {} }, before)[1]).toContain('reviewed "nothing"');
  });

  it('tc115 only the recorded Chromium run is compared with the reviewed verdicts', () => {
    const run = aRun();
    expect(reviewProblems(run)[0]).toBeUndefined();
    run.manifest.browser.name = 'firefox';
    expect(reviewProblems(run)).toEqual([]);
  });
});

describe('live Healenium comparison', () => {
  const recorded = loadCases('original').cases;
  const journal = recorded.map((c) => ({
    test: c.healenium?.upstreamTest ?? '',
    pageObject: c.pageObjectMethod,
    locator: toSeleniumBy(c.originalLocator),
    healedTo: toSeleniumBy(c.proposedLocator),
    score: c.healenium?.score ?? 0,
    runnerUp: c.healenium?.runnerUp ?? null,
    decision: 'HEALED',
    candidates: [],
  }));

  it('tc116 an identical live run matches all 18 heals and is marked as live', () => {
    const { cases, comparison } = compareOriginal(recorded, journal);
    expect(comparison.original.every((o) => o.sameElement && o.sameScores)).toBe(true);
    expect(comparison.unreviewed).toEqual([]);
    expect(cases.every((c) => c.proposalSource === 'healenium-live')).toBe(true);
  });

  it('tc117 a changed, a missing and a new heal are reported, not merged', () => {
    const [first, , ...rest] = journal;
    if (!first) throw new Error('no journal');
    const changed = [{ ...first, healedTo: 'By.id: other', score: 0.6 }, ...rest];
    const { comparison } = compareOriginal(recorded, changed);
    expect(comparison.original[0]).toMatchObject({ sameElement: false, sameScores: false });
    expect(comparison.original[1]).toMatchObject({ live: null, sameElement: false });
    expect(comparison.unreviewed).toEqual([
      { method: first.pageObject, locator: first.locator, healedTo: 'By.id: other', score: 0.6 },
    ]);
  });

  it('tc118 changed proposals are listed, and no recording means no comparison', () => {
    const p = (lookupId: string, score: number): LiveProposal => ({
      lookupId,
      status: 'healed',
      healedTo: 'By.id: a',
      score,
      runnerUp: null,
      candidates: [],
      elementPath: null,
      error: null,
    });
    expect(changedProposals([p('a', 1), p('b', 0.8)], [p('a', 1), p('b', 0.9)])).toEqual(['b']);
    expect(changedProposals([p('a', 1)], null)).toBeNull();
  });
});

describe('reports', () => {
  const run = aRunOf([
    {
      truth: 'incorrect',
      execution: { identity: anIdentity('uncertain', ['accessible name changed but overlaps']) },
    },
    {
      truth: 'correct',
      execution: { identity: anIdentity('different', ['role changed']) },
      case: { title: '=cmd, "quoted"' },
    },
  ]);

  it('tc119 the CSV has one line per case and strategy, quotes text and disarms formulas', () => {
    const lines = toCsv(run, evaluate(run)).trim().split('\n');
    expect(lines).toHaveLength(1 + 2 * 5);
    expect(lines[6]).toContain(`"'=cmd, ""quoted"""`);
  });

  it('tc120 shares always show their counts, and no share exists without cases', () => {
    expect(share(ratio(1, 4))).toBe('25.0 % (1/4)');
    expect(share(ratio(0, 0))).toBe('n/a (0 cases)');
    expect(interval(ratio(0, 0))).toBe('n/a');
    expect(number(null)).toBe('n/a');
    expect(table(['a|b'], [['x\ny']])).toBe('| a\\|b |\n| --- |\n| x y |');
  });

  it('tc121 root causes come from the rule HealGuard names', () => {
    expect(rootCauses(run)).toEqual([
      {
        truth: 'incorrect',
        verdict: 'uncertain',
        cause: 'Names share words, so a different control passes for a copy edit',
        cases: ['EXT-001'],
      },
      {
        truth: 'correct',
        verdict: 'different',
        cause: 'Element type or ARIA role changed',
        cases: ['EXT-002'],
      },
    ]);
    expect(rootCause(anExecution({ identity: null }), 'correct')).toContain('could not be checked');
    expect(rootCause(anExecution({ effect: anEffect('different') }), 'incorrect')).toBe(
      'Same identity, changed behaviour',
    );
    expect(rootCause(anExecution({ identity: anIdentity('different', ['something new']) }), 'correct')).toBe(
      'Other rule',
    );
  });

  it('tc122 findings disappear with the results they rest on', () => {
    const titles = findings(run, evaluate(run)).map((f) => f.title);
    expect(titles.some((t) => t.startsWith('Torque wrench'))).toBe(false);
    expect(titles).toContain('Uncertain is common and is not a warning sign by itself');
  });

  it('tc123 the Markdown report and the console show the open cases', () => {
    const summary = evaluate(run);
    expect(resultsMarkdown(run, summary, null)).toContain(
      '| extended | D HealGuard identity check | 2 | 0 | 0 | 1 | 0 | 1 / 0 |',
    );
    expect(consoleSummary(summary, 'D')).not.toContain('E HealGuard identity and effect');
    const repeated = aRun({
      executions: [anExecution(), anExecution({ repeat: 2 })],
      heals: [aHeal('accepted', 'x')],
    });
    expect(consoleSummary(evaluate(repeated), null)).toContain(
      '1 of 1 cases gave the same verdicts in all 2 repeats',
    );
    expect(consoleSummary(evaluate(repeated), 'F')).toContain('strategy F');
  });
});
