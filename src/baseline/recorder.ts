import fs from 'node:fs';
import path from 'node:path';
import type { Browser } from '@playwright/test';
import type { Effect, Fingerprint } from 'healguard';
import { HealGuardVerifier, recordEffect } from '../adapters/healguard/verifier.ts';
import { BENCHMARK_RELEASE, type BuildId } from '../adapters/healguard/releases.ts';
import { workerPool } from '../benchmark/worker.ts';
import { fromRoot } from '../configuration/config.ts';
import type { CaseInput, DatasetName, LookupBaseline } from '../models/types.ts';
import { readJson, sha256, writeJson } from '../utilities/files.ts';
import { runPool } from '../utilities/pool.ts';

export interface BaselineFiles {
  fingerprints: string;
  behaviour: string;
}

/** Healenium's own heals reuse the lookups, and so the baselines, of the pages they were made on. */
export function baselineFiles(dataset: DatasetName, dir = fromRoot('baselines')): BaselineFiles {
  return {
    fingerprints: path.join(dir, `${dataset}.healguard.json`),
    behaviour: path.join(dir, `${dataset}.behaviour.json`),
  };
}

export const uniqueLookups = (cases: CaseInput[]): CaseInput[] =>
  [...new Map(cases.map((c) => [c.lookupId, c] as const).reverse()).values()].reverse();

/** Records, on the original release, what HealGuard and the behaviour checks later compare with. */
export async function recordBaseline(
  browser: Browser,
  cases: CaseInput[],
  files: BaselineFiles,
  workers: number,
  build: BuildId = BENCHMARK_RELEASE,
): Promise<{ lookups: number }> {
  // HealGuard merges into an existing file, which would keep lookups that no longer exist
  fs.rmSync(files.fingerprints, { force: true });
  const guard = new HealGuardVerifier(
    {
      baselineFile: files.fingerprints,
      reportFile: fromRoot('output', 'healguard-record-report.json'),
      mode: 'record',
    },
    build,
  );
  const behaviour: Record<string, LookupBaseline> = {};
  const lookups = uniqueLookups(cases);
  await runPool(lookups, workers, workerPool(browser), async (scenario, worker) => {
    await worker.with(scenario, scenario.releases.original, async (opened) => {
      const original = opened.locate(scenario.originalLocator);
      const count = await original.count();
      if (count !== 1) {
        throw new Error(
          `${scenario.lookupId}: the original locator matches ${count} elements on the original release`,
        );
      }
      await guard.record(scenario.lookupId, original);
      let effect: Effect | null = null;
      const observation = await opened.observe(original, async () => {
        if (scenario.action !== 'read') {
          effect = await recordEffect(opened.page, () => opened.act(original), build);
        }
      });
      if (observation.failure) throw new Error(`${scenario.lookupId}: ${observation.failure}`);
      behaviour[scenario.lookupId] = { effect, observation };
    });
  });
  guard.save();
  writeJson(
    files.behaviour,
    Object.fromEntries(Object.entries(behaviour).sort(([a], [b]) => a.localeCompare(b))),
  );
  return { lookups: lookups.length };
}

/** Pixel positions depend on fonts, and HealGuard only uses them to word one reason; everything else must match. */
const withoutBox = (all: Record<string, Fingerprint>): string =>
  JSON.stringify(
    Object.fromEntries(Object.entries(all).map(([key, value]) => [key, { ...value, box: undefined }])),
  );

/** Compares freshly recorded baselines with the committed ones. */
export function baselineDifferences(committed: BaselineFiles, fresh: BaselineFiles): string[] {
  const differences: string[] = [];
  const load = (file: string): Record<string, Fingerprint> => readJson(file);
  if (withoutBox(load(committed.fingerprints)) !== withoutBox(load(fresh.fingerprints))) {
    differences.push(`${path.basename(committed.fingerprints)} no longer matches the original release`);
  }
  if (sha256(committed.behaviour) !== sha256(fresh.behaviour)) {
    differences.push(`${path.basename(committed.behaviour)} no longer matches the original release`);
  }
  return differences;
}
