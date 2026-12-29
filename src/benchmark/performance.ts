import path from 'node:path';
import { HealGuardVerifier, recordEffect, verifyEffect } from '../adapters/healguard/verifier.ts';
import { toPlaywright } from '../adapters/healenium/locators.ts';
import { uniqueLookups } from '../baseline/recorder.ts';
import { environmentFacts } from '../evidence/manifest.ts';
import { distribution, type Distribution } from '../metrics/metrics.ts';
import type { BrowserName, CaseInput, DatasetName, Manifest } from '../models/types.ts';
import { loadCases } from '../scenarios/loader.ts';
import { log } from '../utilities/logger.ts';
import { launch } from './runner.ts';
import { Worker } from './worker.ts';

export interface PerformanceOptions {
  browser: BrowserName;
  headless: boolean;
  repeats: number;
  dataset: DatasetName;
  output: string;
}

/** Milliseconds of each stage for one lookup in one repeat. Stages that do not apply are null. */
export interface PerformanceSample {
  lookupId: string;
  repeat: number;
  pageStateMs: number;
  recordFingerprintMs: number;
  recordEffectMs: number | null;
  checkIdentityMs: number;
  plainActionMs: number | null;
  checkEffectMs: number | null;
  healMs: number;
}

export type Stage = Exclude<keyof PerformanceSample, 'lookupId' | 'repeat'>;
export const STAGES: Stage[] = [
  'pageStateMs',
  'recordFingerprintMs',
  'recordEffectMs',
  'checkIdentityMs',
  'plainActionMs',
  'checkEffectMs',
  'healMs',
];

export interface PerformanceResults {
  manifest: Pick<
    Manifest,
    'node' | 'platform' | 'dependencies' | 'commit' | 'startedAt' | 'browser' | 'repeats'
  > & {
    dataset: DatasetName;
    lookups: number;
  };
  samples: PerformanceSample[];
  stages: Record<Stage, Distribution | null>;
}

async function timed<T>(work: () => Promise<T>): Promise<[T, number]> {
  const start = performance.now();
  const value = await work();
  return [value, performance.now() - start];
}

/** One lookup, once: recording on the original release, then every kind of check on the modified one. */
async function measure(
  scenario: CaseInput,
  repeat: number,
  worker: Worker,
  output: string,
): Promise<PerformanceSample> {
  const guard = (mode: 'record' | 'verify'): HealGuardVerifier =>
    new HealGuardVerifier({
      baselineFile: path.join(output, 'performance', `${scenario.lookupId}.json`),
      reportFile: path.join(output, 'performance', 'healguard-report.json'),
      mode,
    });
  const { original, modified } = scenario.releases;
  const acts = scenario.action !== 'read';

  const recorded = await worker.with(scenario, original, async (page) => {
    const target = page.locate(scenario.originalLocator);
    const recorder = guard('record');
    const [, recordFingerprintMs] = await timed(() => recorder.record(scenario.lookupId, target));
    recorder.save();
    if (!acts) return { recordFingerprintMs, effect: null, recordEffectMs: null };
    const [effect, recordEffectMs] = await timed(() => recordEffect(page.page, () => page.act(target)));
    return { recordFingerprintMs, effect, recordEffectMs };
  });

  const opened = performance.now();
  const checked = await worker.with(scenario, modified, async (page) => {
    const pageStateMs = performance.now() - opened;
    const proposed = page.locate(scenario.proposedLocator).first();
    const verifier = guard('verify');
    const [, checkIdentityMs] = await timed(() => verifier.check(scenario.lookupId, proposed));
    const checkEffectMs = acts
      ? (await timed(() => verifyEffect(page.page, recorded.effect, () => page.act(proposed))))[1]
      : null;
    return { pageStateMs, checkIdentityMs, checkEffectMs };
  });

  // The same action without HealGuard, on its own page: the difference is what the effect check costs
  const plainActionMs = acts
    ? await worker.with(scenario, modified, async (page) => {
        const proposed = page.locate(scenario.proposedLocator).first();
        return (
          await timed(async () => {
            await page.act(proposed);
            await page.page.waitForLoadState('load');
          })
        )[1];
      })
    : null;

  const healMs = await worker.with(scenario, modified, async (page) => {
    const verifier = guard('verify');
    return (
      await timed(() => verifier.heal(page.page, scenario.lookupId, toPlaywright(scenario.originalLocator)))
    )[1];
  });

  return {
    lookupId: scenario.lookupId,
    repeat,
    pageStateMs: checked.pageStateMs,
    recordFingerprintMs: recorded.recordFingerprintMs,
    recordEffectMs: recorded.recordEffectMs,
    checkIdentityMs: checked.checkIdentityMs,
    plainActionMs,
    checkEffectMs: checked.checkEffectMs,
    healMs,
  };
}

/** One lookup at a time, so parallel work cannot distort the durations. */
export async function runPerformance(options: PerformanceOptions): Promise<PerformanceResults> {
  const startedAt = new Date().toISOString();
  const browser = await launch(options.browser, options.headless);
  const worker = await Worker.start(browser);
  try {
    const lookups = uniqueLookups(loadCases(options.dataset).cases);
    const samples: PerformanceSample[] = [];
    for (let repeat = 1; repeat <= options.repeats; repeat++) {
      for (const scenario of lookups) samples.push(await measure(scenario, repeat, worker, options.output));
      log.info('performance repeat finished', { repeat, of: options.repeats });
    }
    const values = (stage: Stage): number[] =>
      samples.map((s) => s[stage]).filter((v): v is number => v !== null);
    const { node, platform, dependencies, commit } = environmentFacts();
    return {
      manifest: {
        startedAt,
        node,
        platform,
        dependencies,
        commit,
        browser: { name: options.browser, version: browser.version() },
        repeats: options.repeats,
        dataset: options.dataset,
        lookups: lookups.length,
      },
      samples,
      stages: Object.fromEntries(STAGES.map((s) => [s, distribution(values(s))])) as Record<
        Stage,
        Distribution | null
      >,
    };
  } finally {
    await worker.stop();
    await browser.close();
  }
}
