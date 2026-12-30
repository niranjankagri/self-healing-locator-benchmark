import path from 'node:path';
import type { Browser } from '@playwright/test';
import type { Fingerprint } from 'healguard';
import { firstLine, HealGuardVerifier } from '../adapters/healguard/verifier.ts';
import { baselineFiles, uniqueLookups } from '../baseline/recorder.ts';
import { structuralPath } from '../benchmark/scenario-page.ts';
import { workerPool, type Worker } from '../benchmark/worker.ts';
import type { CaseInput } from '../models/types.ts';
import { loadCases } from '../scenarios/loader.ts';
import { readJson, sha256 } from '../utilities/files.ts';
import { runPool } from '../utilities/pool.ts';
import { CONTROL_SELECTOR, visibleControls } from './controls.ts';
import {
  COMPARED_DATASETS,
  RELEASES,
  type CaseKey,
  type ComparedDataset,
  type ReleaseCheck,
  type ReleaseId,
} from './types.ts';

export interface CollectOptions {
  repeats: number;
  workers: number;
  output: string;
}
export interface SelectedCase {
  key: CaseKey;
  scenario: CaseInput;
}

/** The cases of the three datasets, without their labels. */
export const selectedCases = (): SelectedCase[] =>
  COMPARED_DATASETS.flatMap((dataset) =>
    loadCases(dataset).cases.map((scenario) => ({
      key: { dataset, caseId: scenario.id, lookupId: scenario.lookupId },
      scenario,
    })),
  );

/** Asks both releases about the same element of the same opened page, before anything touches it. */
async function checkCase(
  { key, scenario }: SelectedCase,
  repeat: number,
  worker: Worker,
  guards: HealGuardVerifier[],
): Promise<ReleaseCheck[]> {
  // The order alternates, so an influence of the first check on the second would show as unstable repeats
  const order = repeat % 2 ? guards : guards.toReversed();
  const blank = (guard: HealGuardVerifier): ReleaseCheck => ({
    ...key,
    // Only the two releases are opened here, never the candidate
    release: guard.release as ReleaseId,
    repeat,
    status: 'completed',
    matchCount: 0,
    path: null,
    identity: null,
    controls: null,
    error: null,
  });
  const done: ReleaseCheck[] = [];
  try {
    await worker.with(scenario, scenario.releases.modified, async (opened) => {
      const matches = opened.locate(scenario.proposedLocator);
      const matchCount = await matches.count();
      for (const guard of order) {
        const check: ReleaseCheck = { ...blank(guard), matchCount };
        done.push(check);
        if (matchCount === 0) {
          check.status = 'unresolved';
          continue;
        }
        // The first match, as findElement and the benchmark take it
        const proposed = matches.first();
        try {
          const before = await proposed.evaluate(structuralPath);
          check.identity = await guard.check(key.lookupId, proposed);
          check.path = { before, after: await proposed.evaluate(structuralPath) };
          check.controls = await proposed.evaluate(visibleControls, CONTROL_SELECTOR);
        } catch (error) {
          check.status = 'execution-error';
          check.error = firstLine(error);
        }
      }
    });
  } catch (error) {
    // The page itself could not be reached, so neither release has an answer
    return order.map((g) => ({ ...blank(g), status: 'execution-error', error: firstLine(error) }));
  }
  return done;
}

/** Every answer of both releases, with the checksums that show the baselines were only read. */
export async function collectChecks(
  browser: Browser,
  cases: SelectedCase[],
  { repeats, workers, output }: CollectOptions,
  keep: (check: ReleaseCheck) => void,
): Promise<{ checks: ReleaseCheck[]; baselines: Record<ComparedDataset, string> }> {
  const files = Object.fromEntries(
    COMPARED_DATASETS.map((d) => [d, baselineFiles(d).fingerprints]),
  ) as Record<ComparedDataset, string>;
  const guards = Object.fromEntries(
    COMPARED_DATASETS.map((d) => [
      d,
      RELEASES.map(
        (release) =>
          new HealGuardVerifier(
            {
              baselineFile: files[d],
              reportFile: path.join(output, `report-${release}.json`),
              mode: 'verify',
            },
            release,
          ),
      ),
    ]),
  ) as Record<ComparedDataset, HealGuardVerifier[]>;
  const checksums = (): Record<ComparedDataset, string> =>
    Object.fromEntries(COMPARED_DATASETS.map((d) => [d, sha256(files[d])])) as Record<
      ComparedDataset,
      string
    >;

  const baselines = checksums();
  const runs = Array.from({ length: repeats }, (_, r) => cases.map((c) => ({ c, repeat: r + 1 }))).flat();
  const checks = await runPool(runs, workers, workerPool(browser), async ({ c, repeat }, worker) => {
    const pair = await checkCase(c, repeat, worker, guards[c.key.dataset]);
    pair.forEach(keep);
    return pair;
  });
  if (JSON.stringify(checksums()) !== JSON.stringify(baselines)) {
    throw new Error('A baseline changed during the comparison');
  }
  return { checks: checks.flat(), baselines };
}

export const lookupKey = (c: Pick<CaseKey, 'dataset' | 'lookupId'>): string => `${c.dataset}/${c.lookupId}`;

/**
 * Controls inside the recorded elements, counted on the original pages. No baseline has them, so this is evidence of
 * its own. A lookup whose element is not the recorded one any more stays unknown.
 */
export async function countOriginalControls(
  browser: Browser,
  cases: SelectedCase[],
  workers: number,
): Promise<Map<string, number | null>> {
  const lookups = COMPARED_DATASETS.flatMap((dataset) => {
    const own = cases.filter((c) => c.key.dataset === dataset).map((c) => c.scenario);
    const recorded = readJson<Record<string, Fingerprint>>(baselineFiles(dataset).fingerprints);
    return uniqueLookups(own).map((scenario) => ({
      scenario,
      key: lookupKey({ dataset, lookupId: scenario.lookupId }),
      recorded: recorded[scenario.lookupId],
    }));
  });
  const counts = await runPool(lookups, workers, workerPool(browser), ({ scenario, recorded }, worker) =>
    worker.with(scenario, scenario.releases.original, async (opened) => {
      const element = opened.locate(scenario.originalLocator);
      if ((await element.count()) !== 1) return null;
      const now = await HealGuardVerifier.fingerprint(element);
      const isRecorded = (['tag', 'role', 'name', 'heading', 'container'] as const).every(
        (field) => now[field] === recorded?.[field],
      );
      return isRecorded ? element.evaluate(visibleControls, CONTROL_SELECTOR) : null;
    }),
  );
  return new Map(lookups.map(({ key }, i) => [key, counts[i] ?? null]));
}
