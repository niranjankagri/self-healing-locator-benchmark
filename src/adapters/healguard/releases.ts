import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as v100 from 'healguard';
import * as v110 from 'healguard-v110';
import { fromRoot } from '../../configuration/config.ts';
import { readJson } from '../../utilities/files.ts';

export const RELEASES = ['1.0.0', '1.1.0'] as const;
export type ReleaseId = (typeof RELEASES)[number];
export type PerRelease<T> = Record<ReleaseId, T>;

/** An unreleased fix. It has its own name, because its package.json still says 1.1.0. */
export const CANDIDATE = {
  id: '1.1.0+pr12',
  commit: '3515969d7fe5c607e104291c788450f75ffa5759',
  url: 'https://github.com/SuneetMalhotra/healguard/pull/12',
} as const;
export type BuildId = ReleaseId | typeof CANDIDATE.id;
export const BUILDS: readonly BuildId[] = [...RELEASES, CANDIDATE.id];

/** The release all committed baselines and reviewed verdicts were made with. */
export const BENCHMARK_RELEASE: ReleaseId = '1.0.0';

type Api = Pick<typeof v100, 'captureEffect' | 'compareEffects' | 'FalseHealError' | 'HealGuard'>;
const PACKAGES: PerRelease<{ folder: string; api: Api }> = {
  '1.0.0': { folder: 'healguard', api: v100 },
  // The classes have private fields, so TypeScript never takes one release for the other. The API is the same.
  '1.1.0': { folder: 'healguard-v110', api: v110 as unknown as Api },
};

let candidate: Api | undefined;

/** Loads the build in HEALGUARD_CANDIDATE, and only if it is a clean checkout of the named commit. */
function candidateApi(folder = process.env.HEALGUARD_CANDIDATE): Api {
  if (!folder) throw new Error(`Set HEALGUARD_CANDIDATE to a built checkout of ${CANDIDATE.url}`);
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim();
  const commit = git('rev-parse', 'HEAD');
  if (commit !== CANDIDATE.commit) throw new Error(`${CANDIDATE.id} is ${CANDIDATE.commit}, not ${commit}`);
  if (git('status', '--porcelain')) throw new Error(`${folder} has local changes`);
  return (candidate ??= createRequire(import.meta.url)(path.resolve(folder)) as Api);
}

/** The version npm installed, so a report never names a release that was not the one that ran. */
export const installedVersion = (release: ReleaseId): string =>
  readJson<{ version: string }>(fromRoot('node_modules', PACKAGES[release].folder, 'package.json')).version;

/** What a run used: a release npm installed, or the checked commit of the candidate. */
export function buildVersion(build: BuildId): string {
  if (build !== CANDIDATE.id) return installedVersion(build);
  candidateApi();
  return CANDIDATE.id;
}

export function healGuardApi(release: BuildId): Api {
  if (release === CANDIDATE.id) return (candidate ??= candidateApi());
  const version = installedVersion(release);
  if (version !== release) throw new Error(`HealGuard ${release} was expected, but ${version} is installed`);
  return PACKAGES[release].api;
}
