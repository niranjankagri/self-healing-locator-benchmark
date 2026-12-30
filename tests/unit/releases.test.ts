import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { HealDecision } from 'healguard';
import { afterAll, describe, expect, it } from 'vitest';
import type { PerRelease, ReleaseId } from '../../src/adapters/healguard/releases.ts';
import { reviewProblems } from '../../src/benchmark/gates.ts';
import { parseCli } from '../../src/cli-options.ts';
import { fromRoot } from '../../src/configuration/config.ts';
import type { BrowserName, Execution, HealExecution, RunResults, Verdict } from '../../src/models/types.ts';
import { loadCases, loadTruths } from '../../src/scenarios/loader.ts';
import { readJson, writeJson } from '../../src/utilities/files.ts';
import { compareReleases, REVIEWED_BENCHMARK, runFile } from '../../src/versions/benchmark-command.ts';
import { benchmarkMarkdown } from '../../src/versions/benchmark-report.ts';
import {
  browserDifferences,
  compareRuns,
  runProblems,
  type BenchmarkComparison,
} from '../../src/versions/benchmark.ts';
import { REVIEWED } from '../../src/versions/command.ts';
import type { VersionSummary } from '../../src/versions/summary.ts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-releases-'));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

const cases = loadCases('extended').cases.filter((c) => ['EXT-076', 'EXT-129'].includes(c.id));
const print = { tag: 'button', role: 'button', name: 'plus', box: { x: 1, y: 1, w: 1, h: 1 } };

function execution(caseId: string, verdict: Verdict, repeat = 1): Execution {
  return {
    caseId,
    lookupId: cases.find((c) => c.id === caseId)?.lookupId ?? '',
    dataset: 'extended',
    browser: 'chromium',
    repeat,
    status: 'completed',
    matchCount: 1,
    proposedPath: `html > ${caseId}`,
    identity: {
      verdict,
      kind: null,
      reasons: [`invented ${verdict}`],
      score: 1,
      threw: false,
      baseline: print,
      actual: print,
    } as unknown as Execution['identity'],
    effect: { status: 'compared', verdict: 'same', reasons: [], baseline: null, actual: null, error: null },
    observation: null,
    payload: { verdict: 'same', reasons: [] },
    timings: { stateMs: 1, identityMs: 1, effectMs: 1, totalMs: 1 },
    error: null,
  };
}
const heal = (
  lookupId: string,
  status: HealDecision['status'],
  acceptedPath: string | null,
): HealExecution => ({
  lookupId,
  dataset: 'extended',
  browser: 'chromium',
  repeat: 1,
  status: 'completed',
  decision: {
    key: lookupId,
    status,
    candidates: [],
    explanation: `invented ${status}`,
  } as unknown as HealDecision,
  acceptedPath,
  healMs: 1,
  error: null,
});

function run(release: ReleaseId, first: Verdict, second: Verdict): RunResults {
  return {
    manifest: {
      mode: 'recorded',
      browser: { name: 'chromium', version: '1' },
      platform: 'linux-x64',
      dependencies: { healguard: release },
      datasets: [{ name: 'extended', version: '1', cases: 2, sha256: 'x' }],
    } as unknown as RunResults['manifest'],
    cases,
    truths: loadTruths('extended', cases),
    executions: [execution('EXT-076', first), execution('EXT-129', second)],
    heals: [heal(cases[0]?.lookupId ?? '', 'accepted', 'html > target')],
    audits: cases.map((c) => ({
      caseId: c.id,
      expectedPath: 'html > target',
      problems: [],
      screenshots: { original: null, modified: null },
    })) as unknown as RunResults['audits'],
  };
}
const pair = (): PerRelease<RunResults> => ({
  '1.0.0': run('1.0.0', 'uncertain', 'different'),
  '1.1.0': run('1.1.0', 'different', 'uncertain'),
});
const mutate = (change: (later: RunResults) => void): PerRelease<RunResults> => {
  const runs = pair();
  change(runs['1.1.0']);
  return runs;
};
const at = <T>(items: T[], index = 0): T => {
  const item = items[index];
  if (item === undefined) throw new Error('nothing there');
  return item;
};

describe('two releases on the complete benchmark', () => {
  it('tc383 verdicts are counted per release, and both changes are named', () => {
    const c = compareRuns(pair());
    expect(c.strategies.D.all['1.0.0']).toEqual({ correct: { reject: 1 }, incorrect: { uncertain: 1 } });
    expect(c.strategies.D.all['1.1.0']).toEqual({ correct: { uncertain: 1 }, incorrect: { reject: 1 } });
    expect(c.strategies.D.healenium['1.1.0']).toEqual({ correct: {}, incorrect: {} });
    expect(c.caseChanges.map((x) => [x.caseId, x.fields])).toEqual([
      ['EXT-076', ['identity', 'identity reasons']],
      ['EXT-129', ['identity', 'identity reasons']],
    ]);
    expect(c.healChanges).toEqual([]);
  });

  it('tc384 effects, payloads and heals are compared on their own', () => {
    const runs = mutate((r) => {
      r.executions = pair()['1.0.0'].executions;
      const e = at(r.executions);
      e.effect = { ...(e.effect as NonNullable<Execution['effect']>), verdict: 'different' };
      at(r.executions, 1).payload = { verdict: 'different', reasons: [] };
      at(r.heals).acceptedPath = 'html > other';
    });
    const c = compareRuns(runs);
    expect(c.caseChanges.map((x) => x.fields)).toEqual([['effect'], ['payload']]);
    expect(c.effects['1.1.0']).toEqual({ different: 1, same: 1 });
    expect(c.healChanges).toMatchObject([
      { before: 'accepted-right', after: 'accepted-wrong', fields: ['element'] },
    ]);
  });

  it.each<[string, (r: RunResults) => void, string]>([
    ['another release', (r) => (r.manifest.dependencies.healguard = '1.0.0'), 'the run used HealGuard 1.0.0'],
    ['another browser version', (r) => (r.manifest.browser.version = '2'), 'two browser versions'],
    ['another platform', (r) => (r.manifest.platform = 'win32-x64'), 'linux-x64 and win32-x64'],
    ['another dataset', (r) => (at(r.manifest.datasets).sha256 = 'y'), 'other datasets'],
    ['a missing lookup', (r) => (r.heals = []), 'other cases or lookups'],
    ['another element', (r) => (at(r.executions).proposedPath = 'x'), 'same baseline in both runs: EXT-076'],
    ['a failed step', (r) => (at(r.executions).status = 'execution-error'), 'EXT-076 (repeat 1)'],
    [
      'an unstable repeat',
      (r) => r.executions.push(execution('EXT-076', 'same', 2)),
      'EXT-076 does not give the same answer in every repeat',
    ],
  ])('tc385 runs with %s are not compared', (_, change, message) => {
    expect(runProblems('chromium', pair(), temp)).toEqual([]);
    expect(runProblems('chromium', mutate(change), temp).join('\n')).toContain(message);
  });

  it('tc386 a text position may differ between two runs, a name may not', () => {
    const withActual = (over: object) =>
      mutate((r) => {
        const e = at(r.executions);
        e.identity = { ...e.identity, actual: { ...print, ...over } } as unknown as Execution['identity'];
      });
    expect(runProblems('chromium', withActual({ box: { x: 2 } }), temp)).toEqual([]);
    expect(runProblems('chromium', withActual({ name: 'minus' }), temp)).toHaveLength(1);
  });

  it('tc387 a verdict that depends on the browser is listed', () => {
    const chromium = compareRuns(pair());
    const webkit = structuredClone(chromium);
    expect(browserDifferences({ chromium, webkit })).toEqual([]);
    webkit.verdicts.cases['EXT-076'] = 'something else';
    expect(browserDifferences({ chromium, webkit }).map((d) => d.id)).toEqual(['EXT-076']);
    expect(benchmarkMarkdown({ chromium, webkit })).toContain('something else');
  });

  it('tc388 missing runs, drift and edits by hand are problems', () => {
    const reviewed = { json: path.join(temp, 'r.json'), markdown: path.join(temp, 'r.md') };
    const compare = (write = false, browsers: BrowserName[] = ['chromium']): string[] =>
      compareReleases({ output: temp, browsers, write, reviewed }).problems;
    expect(compare()).toHaveLength(2);
    const store = (runs: PerRelease<RunResults>): void => {
      for (const r of ['1.0.0', '1.1.0'] as const) writeJson(runFile(temp, r, 'chromium'), runs[r]);
    };
    store(pair());
    expect(compare().join()).toContain('no reviewed comparison yet');
    expect(compare(true)).toEqual([]);
    store(mutate((r) => (at(r.heals).decision = null)));
    expect(compare()).toContain('chromium: "healChanges" is not what was reviewed');
    store(pair());
    fs.appendFileSync(reviewed.markdown, 'more');
    expect(compare()).toEqual(['the reviewed report does not belong to the reviewed numbers']);
    expect(compare(false, ['webkit'])).toHaveLength(2);
  });

  it('tc389 another release keeps its results apart and cannot replace reviewed verdicts', () => {
    const options = parseCli(['benchmark', '--healguard', '1.1.0'], {});
    expect(options).toMatchObject({ healguard: '1.1.0', screenshots: false });
    expect(options.output).toBe(path.join('output', 'healguard-1.1.0'));
    expect(parseCli(['benchmark'], {})).toMatchObject({ healguard: '1.0.0', output: 'output' });
    for (const args of [
      ['benchmark', '--healguard', '1.1.0', '--accept'],
      ['record', '--healguard', '1.1.0'],
      ['benchmark', '--healguard', '1.1.0', '--mode', 'live'],
      ['benchmark', '--healguard', '2.0.0'],
    ]) {
      expect(() => parseCli(args, {})).toThrow('--healguard');
    }
    // 1.1.0 is not measured against the verdicts of 1.0.0, which these two invented cases do not match
    expect(reviewProblems(run('1.1.0', 'same', 'same'))).toEqual([]);
    expect(reviewProblems(run('1.0.0', 'same', 'same'))).toHaveLength(2);
  });

  it('tc390 the reviewed report belongs to its numbers, and Chromium agrees with the identity comparison', () => {
    const stored = readJson<BenchmarkComparison>(REVIEWED_BENCHMARK.json);
    const text = fs.readFileSync(REVIEWED_BENCHMARK.markdown, 'utf8').replaceAll('\r\n', '\n');
    expect(text).toBe(benchmarkMarkdown(stored));
    expect(Object.keys(stored)).toEqual(['chromium', 'firefox', 'webkit']);
    const { verdicts } = readJson<VersionSummary>(REVIEWED.json);
    for (const [id, both] of Object.entries(verdicts)) {
      const now = both.split(' -> ')[1];
      expect(stored.chromium?.verdicts.cases[id], id).toMatch(new RegExp(`^identity ${now},`));
    }
  });

  it('tc391 the effect check is the same code in both packages, as the report says', () => {
    const code = (name: string): string =>
      fs.readFileSync(fromRoot('node_modules', name, 'dist', 'effects.js'), 'utf8');
    expect(code('healguard')).toBe(code('healguard-v110'));
  });
});

describe('version report', () => {
  const html = fs.readFileSync(fromRoot('docs', 'version-report.html'), 'utf8').replace(/\s+/g, ' ');
  const markdown = fs.readFileSync(fromRoot('docs', 'VERSION_REPORT.md'), 'utf8').replace(/ +/g, ' ');
  const plain = (text: string) =>
    text
      .replace(/<[^>]+>/g, ' ')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/&amp;/g, '&')
      .replace(/[\s`]+/g, '');

  it('tc392 both editions show the stored results of both releases', () => {
    const { chromium } = readJson<BenchmarkComparison>(REVIEWED_BENCHMARK.json);
    if (!chromium) throw new Error('No Chromium results');
    const counts = (release: ReleaseId) => {
      const { incorrect, correct } = chromium.strategies.E.all[release];
      return [
        ['Wrong repairs rejected', `${incorrect.reject}/110`],
        ['Wrong repairs uncertain', `${incorrect.uncertain}/110`],
        ['Wrong repairs accepted', `${incorrect.accept}/110`],
        ['Correct repairs rejected', `${correct.reject}/148`],
        ['Correct repairs uncertain', `${correct.uncertain}/148`],
        ['Correct repairs accepted', `${correct.accept}/148`],
      ];
    };
    const after = counts('1.1.0');
    counts('1.0.0').forEach(([label, before], i) => {
      expect(markdown).toContain(`| ${label} | ${before} | ${after[i]?.[1]} |`);
      expect(html.replace(/> </g, '><')).toContain(
        `<th scope="row">${label}</th><td>${before}</td><td>${after[i]?.[1]}</td>`,
      );
    });
  });

  it('tc393 both editions list the same issues with the same status and reason', () => {
    const fromHtml = [...html.matchAll(/<article id="f-\d+">.*?<\/article>/g)].map(([a]) =>
      plain(a.replace(/<dt>.*?<\/dt>/g, '')),
    );
    const fromMarkdown = markdown
      .split('\n')
      .filter((line) => /^\| F-\d+ \|/.test(line))
      .map((line) => plain(line.replace(/\|/g, ' ')));
    expect(fromHtml.length).toBe(20);
    expect(fromHtml).toEqual(fromMarkdown);
    const section = (text: string, title: string) => text.indexOf(title);
    for (const text of [
      html.slice(html.indexOf('id="issues"')),
      markdown.slice(markdown.indexOf('## All issues')),
    ]) {
      const order = [
        'Resolved in 1.1.0',
        'Partly resolved',
        'Pending',
        'Works as designed',
        'Outside HealGuard',
      ].map((t) => section(text, t));
      expect(order).toEqual([...order].sort((a, b) => a - b));
    }
  });
});
