import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BrowserName, DatasetName } from '../models/types.ts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const fromRoot = (...parts: string[]): string => path.join(ROOT, ...parts);

/** The exact upstream revisions this benchmark was built on. */
export const UPSTREAM = {
  healenium: {
    repository: 'https://github.com/niranjankagri/healenium-self-healing-tests',
    commit: '3eb32e3e96f61ebe0d763969094b148210be61f2',
    recordedRun: 'https://github.com/niranjankagri/healenium-self-healing-tests/actions/runs/51890140092',
  },
  healguard: {
    repository: 'https://github.com/SuneetMalhotra/healguard',
    /** Tag v1.0.0, the revision published to npm as healguard 1.0.0. */
    commit: 'f600445',
  },
} as const;

/** The successful run on main whose verdicts an external evaluation is compared with. */
export const PRESERVED_RUN = {
  url: 'https://github.com/niranjankagri/self-healing-locator-benchmark/actions/runs/52470985613',
  commit: '9d516f21c2fcb70f32a13f57494173af29213d54',
  /** Name, size and checksum as GitHub recorded them at the upload. GitHub deletes the file on the last date. */
  artifact: {
    name: 'output-chromium',
    id: 18124091146,
    bytes: 7723593,
    sha256: 'c56e5e7e703ded9f64fb9fd961ce081c616ac13d836c571051cee5a183ab21aa',
    expiresAt: '2027-01-28T07:18:46Z',
  },
};

/** Strategy B, exactly as the upstream project configures it (healenium.properties and HealingPolicy). */
export const CONFIDENCE_THRESHOLD = 0.5;
export const MIN_MARGIN = 0.05;

/** Upstream's window size: element positions are part of what the tools compare. */
export const VIEWPORT = { width: 1280, height: 900 };
/** Generous on purpose: a slow machine must not turn into a failed check. */
export const ACTION_TIMEOUT_MS = 5_000;

/**
 * Contexts of one Firefox process slow each other down: with four workers the same scenarios took as long in total
 * as with one, but every single action took five times longer and some ran into the time limit.
 */
export const maxWorkers = (browser: BrowserName, wanted: number): number =>
  browser === 'firefox' ? 1 : wanted;
export const NAVIGATION_TIMEOUT_MS = 10_000;

export const DATASET_DIRS: Record<Exclude<DatasetName, 'healenium-extended'>, string> = {
  original: 'datasets/healenium',
  extended: 'datasets/extended',
  holdout: 'datasets/holdout',
};
export const LIVE_PROPOSALS = 'datasets/healenium/extended-proposals.json';
export const RECORDED_DATASETS: DatasetName[] = ['original', 'extended', 'holdout', 'healenium-extended'];

export interface Settings {
  browser: BrowserName;
  workers: number;
  output: string;
  headless: boolean;
  healeniumUrl: string;
  imitatorUrl: string;
}

/** Defaults from the environment; command-line options override them. */
export function settingsFromEnv(env: NodeJS.ProcessEnv = process.env): Settings {
  return {
    browser: (env.BENCH_BROWSER ?? 'chromium') as BrowserName,
    workers: Number(env.BENCH_WORKERS ?? 4),
    output: env.BENCH_OUTPUT ?? 'output',
    headless: env.BENCH_HEADLESS !== 'false',
    healeniumUrl: env.HEALENIUM_SERVER_URL ?? 'http://localhost:7878',
    imitatorUrl: env.HEALENIUM_IMITATOR_URL ?? 'http://localhost:18000',
  };
}
