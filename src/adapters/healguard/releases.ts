import * as v100 from 'healguard';
import * as v110 from 'healguard-v110';
import { fromRoot } from '../../configuration/config.ts';
import { readJson } from '../../utilities/files.ts';

export const RELEASES = ['1.0.0', '1.1.0'] as const;
export type ReleaseId = (typeof RELEASES)[number];
export type PerRelease<T> = Record<ReleaseId, T>;

/** The release all committed baselines and reviewed verdicts were made with. */
export const BENCHMARK_RELEASE: ReleaseId = '1.0.0';

type Api = Pick<typeof v100, 'captureEffect' | 'compareEffects' | 'FalseHealError' | 'HealGuard'>;
const PACKAGES: PerRelease<{ folder: string; api: Api }> = {
  '1.0.0': { folder: 'healguard', api: v100 },
  // The classes have private fields, so TypeScript never takes one release for the other. The API is the same.
  '1.1.0': { folder: 'healguard-v110', api: v110 as unknown as Api },
};

/** The version npm installed, so a report never names a release that was not the one that ran. */
export const installedVersion = (release: ReleaseId): string =>
  readJson<{ version: string }>(fromRoot('node_modules', PACKAGES[release].folder, 'package.json')).version;

export function healGuardApi(release: ReleaseId): Api {
  const version = installedVersion(release);
  if (version !== release) throw new Error(`HealGuard ${release} was expected, but ${version} is installed`);
  return PACKAGES[release].api;
}
