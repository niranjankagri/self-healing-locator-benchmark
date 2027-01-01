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

const url = 'https://github.com/SuneetMalhotra/healguard/pull/12';
/** The first version of an unreleased fix. Kept, so the comparison made with it can be repeated. */
export const FIRST_CANDIDATE = {
  id: '1.1.0+pr12',
  commit: '3515969d7fe5c607e104291c788450f75ffa5759',
  url,
  folder: 'HEALGUARD_CANDIDATE_1',
} as const;
/** The current version of that fix. Both have their own names, because their package.json still says 1.1.0. */
export const CANDIDATE = {
  id: '1.1.0+pr12.2',
  commit: '6af1e40a7f205496eb01eda5687cac47d37724c1',
  url,
  folder: 'HEALGUARD_CANDIDATE',
} as const;
export const CANDIDATES = [FIRST_CANDIDATE, CANDIDATE] as const;
/** That fix on the main branch of HealGuard, not released yet. Its files are the same as in the second version. */
export const MERGED = {
  id: '1.1.0+main.4769342',
  commit: '4769342b208bcaf3811e86436ccd365b19fe0bde',
  url,
  folder: 'HEALGUARD_MERGED',
} as const;
const UNRELEASED = [...CANDIDATES, MERGED] as const;
export type Candidate = (typeof UNRELEASED)[number];
export type BuildId = ReleaseId | Candidate['id'];
/** The builds of the container comparison. The merged fix is not one of them, so its stored answers stay as they are. */
export const BUILDS: readonly BuildId[] = [...RELEASES, ...CANDIDATES.map((c) => c.id)];
/** The builds of the fallback comparison. */
export const FALLBACK_BUILDS = ['1.1.0', MERGED.id] as const satisfies readonly BuildId[];
export const ALL_BUILDS: readonly BuildId[] = [...BUILDS, MERGED.id];
const candidateOf = (build: BuildId): Candidate | undefined => UNRELEASED.find((c) => c.id === build);

/** The releases, and the unreleased builds whose folder is set. CI has only the releases. */
export const availableBuilds = <B extends BuildId>(builds: readonly B[]): B[] =>
  builds.filter((b) => {
    const candidate = candidateOf(b);
    return !candidate || Boolean(process.env[candidate.folder]);
  });

/** The release all committed baselines and reviewed verdicts were made with. */
export const BENCHMARK_RELEASE: ReleaseId = '1.0.0';

type Api = Pick<typeof v100, 'captureEffect' | 'compareEffects' | 'FalseHealError' | 'HealGuard'>;
const PACKAGES: PerRelease<{ folder: string; api: Api }> = {
  '1.0.0': { folder: 'healguard', api: v100 },
  // The classes have private fields, so TypeScript never takes one release for the other. The API is the same.
  '1.1.0': { folder: 'healguard-v110', api: v110 as unknown as Api },
};

const loaded = new Map<BuildId, Api>();

/** Loads a candidate from its folder, and only if that is a clean checkout of the named commit. */
function candidateApi(candidate: Candidate): Api {
  const folder = process.env[candidate.folder];
  if (!folder) throw new Error(`Set ${candidate.folder} to a built checkout of ${candidate.url}`);
  const git = (...args: string[]): string =>
    execFileSync('git', ['-C', folder, ...args], { encoding: 'utf8' }).trim();
  const commit = git('rev-parse', 'HEAD');
  if (commit !== candidate.commit) throw new Error(`${candidate.id} is ${candidate.commit}, not ${commit}`);
  if (git('status', '--porcelain')) throw new Error(`${folder} has local changes`);
  const api = createRequire(import.meta.url)(path.resolve(folder)) as Api;
  loaded.set(candidate.id, api);
  return api;
}

/** The version npm installed, so a report never names a release that was not the one that ran. */
export const installedVersion = (release: ReleaseId): string =>
  readJson<{ version: string }>(fromRoot('node_modules', PACKAGES[release].folder, 'package.json')).version;

/** What a run used: a release npm installed, or the checked commit of the candidate. */
export function buildVersion(build: BuildId): string {
  const candidate = candidateOf(build);
  if (!candidate) return installedVersion(build as ReleaseId);
  candidateApi(candidate);
  return candidate.id;
}

export function healGuardApi(build: BuildId): Api {
  const candidate = candidateOf(build);
  if (candidate) return loaded.get(build) ?? candidateApi(candidate);
  const release = build as ReleaseId;
  const version = installedVersion(release);
  if (version !== release) throw new Error(`HealGuard ${release} was expected, but ${version} is installed`);
  return PACKAGES[release].api;
}
