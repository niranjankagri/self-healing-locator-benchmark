import type { Locator } from '@playwright/test';
import * as v100 from 'healguard';
import type { CheckResult, Fingerprint } from 'healguard';
import * as v110 from 'healguard-v110';
import { fromRoot } from '../configuration/config.ts';
import type { IdentityResult } from '../models/types.ts';
import { readJson } from '../utilities/files.ts';
import type { PerRelease, ReleaseId } from './types.ts';

interface GuardOptions {
  baselineFile: string;
  reportFile: string;
  mode: 'record' | 'verify';
}
/** The part of the public API that both releases share. */
interface HealGuardPackage {
  HealGuard: new (options: GuardOptions & { failOnUncertain: boolean }) => {
    check(key: string, locator: Locator, healed?: boolean): Promise<CheckResult>;
    flush(): void;
  };
  FalseHealError: new (result: never) => Error & { result: CheckResult };
}

const PACKAGES: PerRelease<{ folder: string; api: HealGuardPackage }> = {
  '1.0.0': { folder: 'healguard', api: v100 },
  '1.1.0': { folder: 'healguard-v110', api: v110 },
};

/** The version npm installed, so a report never names a release that was not the one that ran. */
export const installedVersion = (release: ReleaseId): string =>
  readJson<{ version: string }>(fromRoot('node_modules', PACKAGES[release].folder, 'package.json')).version;

/** check() of one release. Each package throws its own FalseHealError, and only that one is an answer. */
export class ReleaseGuard {
  readonly release: ReleaseId;
  private readonly api: HealGuardPackage;
  private readonly guard: InstanceType<HealGuardPackage['HealGuard']>;

  constructor(release: ReleaseId, options: GuardOptions) {
    const version = installedVersion(release);
    if (version !== release)
      throw new Error(`HealGuard ${release} was expected, but ${version} is installed`);
    this.release = release;
    this.api = PACKAGES[release].api;
    this.guard = new this.api.HealGuard({ ...options, failOnUncertain: false });
  }

  /** What 1.0.0, which recorded the baselines, sees now. */
  static fingerprint(locator: Locator): Promise<Fingerprint> {
    return v100.HealGuard.fingerprint(locator);
  }

  async record(key: string, locator: Locator): Promise<void> {
    await this.guard.check(key, locator);
    this.guard.flush();
  }

  async check(key: string, locator: Locator): Promise<IdentityResult> {
    let result: CheckResult;
    let threw = false;
    try {
      result = await this.guard.check(key, locator, true);
    } catch (error) {
      if (!(error instanceof this.api.FalseHealError)) throw error;
      result = error.result;
      threw = true;
    }
    if (!result.baseline) throw new Error(`HealGuard compared "${key}" without a baseline`);
    const { verdict, kind = null, reasons, score, baseline, actual } = result;
    return { verdict, kind, reasons, score, threw, baseline, actual };
  }
}
