import fs from 'node:fs';
import path from 'node:path';
import * as playwright from '@playwright/test';
import type { Browser } from '@playwright/test';
import { BENCHMARK_RELEASE, buildVersion, type BuildId } from '../adapters/healguard/releases.ts';
import { HealGuardVerifier } from '../adapters/healguard/verifier.ts';
import { baselineFiles, recordBaseline, uniqueLookups } from '../baseline/recorder.ts';
import { datasetFacts, environmentFacts } from '../evidence/manifest.ts';
import type {
  BrowserName,
  CaseInput,
  DatasetName,
  Execution,
  GroundTruth,
  HealExecution,
  LookupBaseline,
  Manifest,
  RunResults,
} from '../models/types.ts';
import { deriveTruth, loadCases, loadTruths } from '../scenarios/loader.ts';
import { readJson, sha256 } from '../utilities/files.ts';
import { log } from '../utilities/logger.ts';
import { runPool } from '../utilities/pool.ts';
import { auditCase } from './audit.ts';
import { executeCase, executeHeal, type ExecutionContext } from './execute.ts';
import { workerPool } from './worker.ts';

export interface RunOptions {
  datasets: DatasetName[];
  browser: BrowserName;
  repeats: number;
  workers: number;
  headless: boolean;
  output: string;
  scenario: string | null;
  category: string | null;
  /** Record new baselines in the output folder instead of reading the committed ones. */
  freshBaseline: boolean;
  screenshots: boolean;
  /** Also run HealGuard's own healing (strategy F). */
  heal: boolean;
  mode: 'recorded' | 'live';
  /** The build that checks and heals. */
  healguard?: BuildId;
  /** The build that records a fresh baseline. The committed ones always come from the benchmark release. */
  recordedBy?: BuildId;
  /** Cases from another source than the dataset files, used by live mode. */
  liveCases?: Partial<Record<DatasetName, CaseInput[]>>;
}

export const launch = (browser: BrowserName, headless: boolean): Promise<Browser> =>
  playwright[browser].launch({ headless });

const selected = (cases: CaseInput[], options: RunOptions): CaseInput[] =>
  cases.filter(
    (c) =>
      (options.scenario === null || c.id === options.scenario) &&
      (options.category === null || c.category === options.category),
  );

/** Healenium's own heals were made on the extended and holdout pages, so they use those baselines. */
const baselineSources = (dataset: DatasetName): DatasetName[] =>
  dataset === 'healenium-extended' ? ['extended', 'holdout'] : [dataset];

export async function runBenchmark(options: RunOptions): Promise<RunResults> {
  const startedAt = new Date();
  // Every answer is written here as it arrives, before anything is compared or summarised
  const raw = path.join(options.output, 'raw', `${options.mode}-${options.browser}.jsonl`);
  fs.mkdirSync(path.dirname(raw), { recursive: true });
  fs.writeFileSync(raw, '');
  const keep = <T>(record: T): T => {
    fs.appendFileSync(raw, `${JSON.stringify(record)}\n`);
    return record;
  };
  const browser = await launch(options.browser, options.headless);
  try {
    const cases: CaseInput[] = [];
    const truths: GroundTruth[] = [];
    const executions: Execution[] = [];
    const heals: HealExecution[] = [];
    const audits: RunResults['audits'] = [];

    for (const dataset of options.datasets) {
      const chosen = selected(options.liveCases?.[dataset] ?? loadCases(dataset).cases, options);
      if (!chosen.length) continue;
      log.info('dataset started', { dataset, cases: chosen.length, browser: options.browser });
      const context = await openContext(browser, dataset, options);

      const runs = Array.from({ length: options.repeats }, (_, r) =>
        chosen.map((c) => ({ c, repeat: r + 1 })),
      ).flat();
      const done = await runPool(runs, options.workers, workerPool(browser), ({ c, repeat }, worker) =>
        executeCase(c, repeat, worker, context.forLookup(c.lookupId)).then(keep),
      );
      executions.push(...done);

      // The original shop also appears in the extended set; its lookups are healed once, in the original dataset
      const healable =
        options.heal && dataset !== 'healenium-extended'
          ? uniqueLookups(chosen).filter((c) => dataset === 'original' || c.application !== 'toolbox-shop')
          : [];
      const healRuns = Array.from({ length: options.repeats }, (_, r) =>
        healable.map((c) => ({ c, repeat: r + 1 })),
      ).flat();
      heals.push(
        ...(await runPool(healRuns, options.workers, workerPool(browser), ({ c, repeat }, worker) =>
          executeHeal(c, repeat, worker, context.forLookup(c.lookupId)).then(keep),
        )),
      );

      // The expected results are loaded only now, when every verdict of this dataset exists
      context.assertUnchanged();
      const labels = new Map(loadTruths(dataset, chosen).map((t) => [t.caseId, t]));
      const checked = await runPool(chosen, options.workers, workerPool(browser), (c, worker) => {
        const label = labels.get(c.id);
        if (!label) throw new Error(`${c.id}: no ground truth`);
        const first = done.find((e) => e.caseId === c.id && e.repeat === 1);
        const shots = options.screenshots ? path.join(options.output, 'screenshots') : null;
        return auditCase(c, label, first?.observation ?? null, worker, shots);
      });
      audits.push(...checked);
      cases.push(...chosen);
      for (const c of chosen) {
        const label = labels.get(c.id);
        const audit = checked.find((a) => a.caseId === c.id);
        if (!label || !audit) continue;
        truths.push(
          label.basis === 'derived' ? deriveTruth(label, audit.classification === 'correct') : label,
        );
      }
    }
    if (!cases.length) throw new Error('No scenario matches the given filters');

    const environment = environmentFacts();
    const release = options.healguard ?? BENCHMARK_RELEASE;
    const manifest: Manifest = {
      runId: `${startedAt.toISOString().replace(/[:.]/g, '-')}-${options.browser}`,
      startedAt: startedAt.toISOString(),
      finishedAt: new Date().toISOString(),
      mode: options.mode,
      browser: { name: options.browser, version: browser.version() },
      baseline: options.freshBaseline ? 'fresh' : 'committed',
      ...(options.recordedBy ? { baselineBy: buildVersion(options.recordedBy) } : {}),
      repeats: options.repeats,
      workers: options.workers,
      ...environment,
      dependencies: { ...environment.dependencies, healguard: buildVersion(release) },
      datasets: options.datasets
        .filter((d) => cases.some((c) => c.dataset === d))
        .map((d) => datasetFacts(d)),
      filters: { scenario: options.scenario, category: options.category },
    };
    return { manifest, cases, truths, executions, heals, audits };
  } finally {
    await browser.close();
  }
}

interface DatasetContext {
  forLookup: (lookupId: string) => ExecutionContext;
  assertUnchanged: () => void;
}

/** Opens the baselines read-only and remembers their checksums, to prove the evaluation did not change them. */
async function openContext(
  browser: Browser,
  dataset: DatasetName,
  options: RunOptions,
): Promise<DatasetContext> {
  const contexts: ExecutionContext[] = [];
  const files: string[] = [];
  for (const source of baselineSources(dataset)) {
    const dir = options.freshBaseline ? path.join(options.output, 'baselines', options.browser) : undefined;
    const baseline = baselineFiles(source, dir);
    if (options.freshBaseline) {
      await recordBaseline(browser, loadCases(source).cases, baseline, options.workers, options.recordedBy);
    }
    files.push(baseline.fingerprints, baseline.behaviour);
    contexts.push({
      guard: new HealGuardVerifier(
        {
          baselineFile: baseline.fingerprints,
          reportFile: path.join(options.output, 'healguard-report.json'),
          mode: 'verify',
        },
        options.healguard,
      ),
      baselines: readJson<Record<string, LookupBaseline>>(baseline.behaviour),
      browser: options.browser,
    });
  }
  const before = files.map(sha256);
  return {
    forLookup: (lookupId) => {
      const context = contexts.find((c) => lookupId in c.baselines);
      if (!context) throw new Error(`No baseline for lookup "${lookupId}": run npm run record`);
      return context;
    },
    assertUnchanged: () => {
      if (files.map(sha256).join() !== before.join())
        throw new Error('A baseline changed during the evaluation');
    },
  };
}
