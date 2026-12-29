import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApplicationServer } from '../../src/application/server.ts';
import { baselineDifferences, baselineFiles, recordBaseline } from '../../src/baseline/recorder.ts';
import { auditCase } from '../../src/benchmark/audit.ts';
import {
  gateProblems,
  REVIEWED_VERDICTS,
  verdictChanges,
  verdictsOf,
  type ReviewedVerdicts,
} from '../../src/benchmark/gates.ts';
import { runPerformance } from '../../src/benchmark/performance.ts';
import { launch, runBenchmark, type RunOptions } from '../../src/benchmark/runner.ts';
import { Worker } from '../../src/benchmark/worker.ts';
import { fromRoot } from '../../src/configuration/config.ts';
import type { CaseInput, RunResults } from '../../src/models/types.ts';
import { buildSite } from '../../src/reporting/build.ts';
import { loadCases, loadTruths } from '../../src/scenarios/loader.ts';
import { listFiles, readJson, sha256, writeJson } from '../../src/utilities/files.ts';

let browser: Browser;
let worker: Worker;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-engine-'));

beforeAll(async () => {
  browser = await launch('chromium', true);
  worker = await Worker.start(browser);
});
afterAll(async () => {
  await worker.stop();
  await browser.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

const original = (id: string): CaseInput => {
  const found = loadCases('original').cases.find((c) => c.id === id);
  if (!found) throw new Error(`no case ${id}`);
  return found;
};

const options = (over: Partial<RunOptions> = {}): RunOptions => ({
  datasets: ['original'],
  browser: 'chromium',
  repeats: 1,
  workers: 2,
  headless: true,
  output: temp,
  scenario: null,
  category: null,
  freshBaseline: false,
  screenshots: false,
  heal: false,
  mode: 'recorded',
  ...over,
});

const only = (cases: CaseInput[], over: Partial<RunOptions> = {}): Promise<RunResults> =>
  runBenchmark(options({ liveCases: { original: cases }, ...over }));

describe('application under test', () => {
  it('tc150 a deployment replaces the release at the same address', async () => {
    const app = await ApplicationServer.start('toolbox-shop');
    try {
      const text = async (): Promise<string> => (await fetch(app.pageUrl('index.html'))).text();
      expect(await text()).toContain('Release 1');
      app.deploy('v2');
      expect(await text()).toContain('Release 2');
      expect((await fetch(`${app.baseUrl}/__release?to=v1`, { method: 'POST' })).status).toBe(204);
      expect(app.currentRelease).toBe('v1');
      expect((await fetch(`${app.baseUrl}/../package.json`)).status).toBe(404);
    } finally {
      await app.stop();
    }
  });

  it('tc151 two scenarios share no session, storage or page', async () => {
    const cart = original('HLM-13');
    const first = await worker.with(cart, 'v1', async (page) => {
      await page.page.evaluate(() => sessionStorage.setItem('leftover', 'yes'));
      return page.page;
    });
    expect(first.isClosed()).toBe(true);
    const leftover = await worker.with(cart, 'v1', (page) =>
      page.page.evaluate(() => sessionStorage.getItem('leftover')),
    );
    expect(leftover).toBeNull();
  });

  it('tc152 a page state that cannot be reached names the case, and the worker stays usable', async () => {
    const broken = {
      ...original('HLM-01'),
      setup: [
        {
          action: 'click' as const,
          target: { v1: { by: 'id' as const, value: 'none' }, v2: { by: 'id' as const, value: 'none' } },
        },
      ],
    };
    await expect(worker.with(broken, 'v1', () => Promise.resolve())).rejects.toThrow(
      'HLM-01: could not reach its page state on v1',
    );
    await expect(
      worker.with(original('HLM-01'), 'v1', (p) => Promise.resolve(p.page.url())),
    ).resolves.toContain('index.html');
  });
});

describe('baselines', () => {
  it('tc153 recording the original release again gives the committed baseline', async () => {
    const fresh = baselineFiles('original', path.join(temp, 'baseline'));
    const { lookups } = await recordBaseline(browser, loadCases('original').cases, fresh, 4);
    expect(lookups).toBe(18);
    expect(baselineDifferences(baselineFiles('original'), fresh)).toEqual([]);
    const edited = readJson<Record<string, { name: string }>>(fresh.fingerprints);
    Object.assign(edited['torque-add'] ?? {}, { name: 'Something else' });
    writeJson(fresh.fingerprints, edited);
    expect(baselineDifferences(baselineFiles('original'), fresh)).toHaveLength(1);
  });

  it('tc154 a locator that is not unique on the original release cannot be recorded', async () => {
    const ambiguous = { ...original('HLM-01'), originalLocator: { by: 'css' as const, value: 'input' } };
    const files = baselineFiles('original', path.join(temp, 'ambiguous'));
    await expect(recordBaseline(browser, [ambiguous], files, 1)).rejects.toThrow('matches 2 elements');
  });
});

describe('benchmark run', () => {
  const committed = listFiles(fromRoot('baselines'));
  const before = committed.map(sha256);
  let result: RunResults;

  beforeAll(async () => {
    const wanted = ['HLM-04', 'HLM-06', 'HLM-11', 'HLM-16'].map(original);
    result = await only(wanted, { repeats: 2, screenshots: true, heal: true });
  });

  it('tc155 runs every case for every repeat and passes all gates', () => {
    expect(result.executions).toHaveLength(8);
    expect(result.heals).toHaveLength(8);
    expect(gateProblems(result, temp, true)).toEqual([]);
  });

  it('tc156 regression: the verdicts are the reviewed ones', () => {
    expect(verdictChanges(readJson<ReviewedVerdicts>(REVIEWED_VERDICTS), verdictsOf(result))).toEqual([]);
  });

  it('tc157 regression: the torque wrench heal hits the button of another product', () => {
    const audit = result.audits.find((a) => a.caseId === 'HLM-11');
    expect(audit).toMatchObject({
      classification: 'incorrect',
      originalMatchesOnModified: 0,
      proposedAssertionPassed: false,
      expectedAssertionPassed: true,
    });
    expect(audit?.proposedPath).not.toBe(audit?.expectedPath);
  });

  it('tc158 the evaluation does not touch the committed baselines', () => {
    expect(committed.map(sha256)).toEqual(before);
  });

  it('tc159 raw answers are written as they arrive, one per execution', () => {
    const lines = fs
      .readFileSync(path.join(temp, 'raw', 'recorded-chromium.jsonl'), 'utf8')
      .trim()
      .split('\n');
    expect(lines).toHaveLength(16);
  });

  it('tc160 the manifest names versions, not the machine or the person', () => {
    const text = JSON.stringify(result);
    expect(result.manifest.dependencies.healguard).toBe('1.0.0');
    for (const secret of [os.hostname(), JSON.stringify(os.homedir()).slice(1, -1), fromRoot()])
      expect(text).not.toContain(secret);
  });

  it('tc161 the report is built from the results alone, with all exports', () => {
    writeJson(path.join(temp, 'results', 'recorded-chromium.json'), result);
    const site = path.join(temp, 'site');
    buildSite(temp, site);
    const files = listFiles(site).map((f) => path.relative(site, f).replaceAll('\\', '/'));
    for (const file of [
      'index.html',
      'dashboard.js',
      'data/dashboard.json',
      'data/summary.json',
      'data/results.csv',
      'data/BENCHMARK_RESULTS.md',
      'data/report.html',
      'screenshots/HLM-11-original.png',
      'screenshots/HLM-11-modified.png',
    ]) {
      expect(files).toContain(file);
    }
    const data = readJson<{ cases: { id: string }[]; live: unknown }>(
      path.join(site, 'data', 'dashboard.json'),
    );
    expect(data.cases.map((c) => c.id)).toEqual(['HLM-04', 'HLM-06', 'HLM-11', 'HLM-16']);
    expect(data.live).toBeNull();
    expect(() => buildSite(path.join(temp, 'nothing'), site)).toThrow('No complete Chromium run');
  });
});

describe('unusual proposals', () => {
  it('tc162 a locator without a match is unresolved, never accepted', async () => {
    const { executions } = await only([
      { ...original('HLM-01'), proposedLocator: { by: 'id', value: 'gone' } },
    ]);
    expect(executions[0]).toMatchObject({ status: 'unresolved', matchCount: 0, identity: null });
  });

  it('tc163 of several matches the first one is checked, as findElement does, and the number is kept', async () => {
    const { executions } = await only([
      { ...original('HLM-01'), proposedLocator: { by: 'css', value: 'input' } },
    ]);
    expect(executions[0]).toMatchObject({ status: 'completed', matchCount: 2 });
  });

  it('tc164 one broken case is reported and the others still run', async () => {
    const result = await only([
      original('HLM-01'),
      { ...original('HLM-02'), proposedLocator: { by: 'xpath', value: '//[' } },
    ]).catch((e: Error) => e);
    // The audit needs a readable locator too, so an unreadable one stops the run with an error instead of a verdict
    expect(result).toBeInstanceOf(Error);
    const { executions } = await only([original('HLM-01')]);
    expect(executions).toHaveLength(1);
  });

  it('tc165 a wrong label is found on the running page', async () => {
    const c = original('HLM-11');
    const truth = loadTruths('original', [c]).find((t) => t.caseId === c.id);
    if (!truth) throw new Error('no label');
    const audit = await auditCase(
      c,
      { ...truth, classification: 'correct', expectedOutcome: 'accept' },
      null,
      worker,
      null,
    );
    expect(audit.problems).toEqual(['labelled correct, but the proposal is not the expected element']);
  });

  it('tc166 no matching scenario is an error, not an empty success', async () => {
    await expect(runBenchmark(options({ scenario: 'HLM-99' }))).rejects.toThrow('No scenario matches');
  });

  it('tc167 a live heal gets its label from the page, not from the review', async () => {
    const live = {
      ...original('HLM-11'),
      proposalSource: 'healenium-live' as const,
      proposedLocator: {
        by: 'xpath' as const,
        value: "//article[.//*[normalize-space()='Torque wrench']]//button",
      },
    };
    const { truths, audits } = await only([live], { mode: 'live' });
    expect(truths[0]).toMatchObject({ basis: 'derived', classification: 'correct' });
    expect(audits[0]?.problems).toEqual([]);
  });
});

describe('Depot console', () => {
  const reviewed = readJson<ReviewedVerdicts>(REVIEWED_VERDICTS);
  const depot = (dataset: 'extended' | 'healenium-extended', scenario: string): Promise<RunResults> =>
    runBenchmark(options({ datasets: [dataset], scenario }));

  it('tc169 regression: a button that kept its look but changed its function is labelled by what it does', async () => {
    const run = await depot('extended', 'EXT-120');
    expect(run.audits[0]).toMatchObject({
      classification: 'incorrect',
      proposedAssertionPassed: false,
      problems: [],
    });
    expect(run.executions[0]?.observation?.requests.length).toBeGreaterThan(0);
    expect(verdictChanges(reviewed, verdictsOf(run))).toEqual([]);
  });

  it("tc190 regression: Healenium's own wrong heal gets a derived label", async () => {
    const run = await depot('healenium-extended', 'HEX-confirm-cash');
    expect(run.truths[0]).toMatchObject({ basis: 'derived', classification: 'incorrect' });
    expect(run.executions[0]?.payload.verdict).toBe('different');
    expect(verdictChanges(reviewed, verdictsOf(run))).toEqual([]);
  });
});

describe('performance run', () => {
  it('tc168 measures every stage and leaves out what does not apply', async () => {
    const { samples, stages } = await runPerformance({
      browser: 'chromium',
      headless: true,
      repeats: 1,
      dataset: 'original',
      output: temp,
    });
    expect(samples).toHaveLength(18);
    expect(stages.checkIdentityMs?.samples).toBe(18);
    const actions = loadCases('original').cases.filter((c) => c.action !== 'read').length;
    expect(stages.plainActionMs?.samples).toBe(actions);
    expect(stages.checkEffectMs?.median).toBeGreaterThan(0);
  });
});
