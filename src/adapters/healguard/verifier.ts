import type { Locator, Page } from '@playwright/test';
import type { CheckResult, Effect, Fingerprint, HealDecision, HealGuard } from 'healguard';
import type { EffectResult, IdentityResult, Verdict } from '../../models/types.ts';
import { BENCHMARK_RELEASE, healGuardApi, type BuildId } from './releases.ts';

/** The locator `resolve()` gave back, or the error that stopped it. */
export interface ResolveResult {
  returned: Locator | null;
  verdict: Verdict;
  error: string | null;
}

/**
 * Thin wrapper around the published healguard package. It only calls the public API and copies the answers; no
 * verdict is changed, retried or interpreted here.
 */
export class HealGuardVerifier {
  readonly release: BuildId;
  private readonly guard: HealGuard;

  /**
   * Modes are passed explicitly, so HEALGUARD_MODE and HEALGUARD_STRICT in the environment cannot change a run.
   * `strict` only decides whether `uncertain` throws. The benchmark runs without it.
   */
  constructor(
    {
      strict = false,
      ...options
    }: { baselineFile: string; reportFile: string; mode: 'record' | 'verify'; strict?: boolean },
    release: BuildId = BENCHMARK_RELEASE,
  ) {
    this.release = release;
    this.guard = new (healGuardApi(release).HealGuard)({ ...options, failOnUncertain: strict });
  }

  /** What the release that recorded the baselines sees now. */
  static fingerprint(locator: Locator): Promise<Fingerprint> {
    return healGuardApi(BENCHMARK_RELEASE).HealGuard.fingerprint(locator);
  }

  async record(key: string, locator: Locator): Promise<void> {
    await this.guard.check(key, locator);
  }

  /** Writes the recorded fingerprints. Never called in verify mode, so an evaluation cannot touch its baseline. */
  save(): void {
    this.guard.flush();
  }

  /** HealGuard's check of an element some other tool proposed. */
  async check(key: string, locator: Locator): Promise<IdentityResult> {
    try {
      return this.toIdentity(await this.guard.check(key, locator, true), false);
    } catch (error) {
      if (error instanceof healGuardApi(this.release).FalseHealError)
        return this.toIdentity(error.result, true);
      throw error;
    }
  }

  /** HealGuard's `resolve()`: it takes the first locator that finds something and checks it. Returns what a test would get. */
  async resolve(key: string, locators: Locator[], primaryTimeout: number): Promise<ResolveResult> {
    try {
      const returned = await this.guard.resolve(key, locators, { primaryTimeout });
      const last = this.guard.results.at(-1);
      if (!last) throw new Error(`HealGuard returned "${key}" without a check`);
      return { returned, verdict: last.verdict, error: null };
    } catch (error) {
      if (error instanceof healGuardApi(this.release).FalseHealError)
        return { returned: null, verdict: error.result.verdict, error: error.name };
      throw error;
    }
  }

  /** HealGuard's own healing: its default proposers, its verification, no LLM. */
  async heal(page: Page, key: string, oldSelector: string): Promise<HealDecision> {
    return this.guard.heal(page, key, { oldSelector, ledgerFile: null });
  }

  private toIdentity(result: CheckResult, threw: boolean): IdentityResult {
    if (!result.baseline) throw new Error(`HealGuard compared "${result.key}" without a baseline`);
    return {
      verdict: result.verdict,
      kind: result.kind ?? null,
      reasons: result.reasons,
      score: result.score,
      threw,
      baseline: result.baseline,
      actual: result.actual,
    };
  }
}

/** Runs an action under HealGuard's effect capture and compares it with the recorded effect. */
export async function verifyEffect(
  page: Page,
  baseline: Effect | null,
  action: () => Promise<void>,
  release: BuildId = BENCHMARK_RELEASE,
): Promise<EffectResult> {
  if (!baseline) return notApplicable();
  const { captureEffect, compareEffects } = healGuardApi(release);
  try {
    const actual = await captureEffect(page, action);
    const { verdict, reasons } = compareEffects(baseline, actual);
    return { status: 'compared', verdict, reasons, baseline, actual, error: null };
  } catch (error) {
    const message = firstLine(error);
    return {
      status: 'action-failed',
      verdict: null,
      reasons: [message],
      baseline,
      actual: null,
      error: message,
    };
  }
}

export const recordEffect = (
  page: Page,
  action: () => Promise<void>,
  build: BuildId = BENCHMARK_RELEASE,
): Promise<Effect> => healGuardApi(build).captureEffect(page, action);

export const notApplicable = (): EffectResult => ({
  status: 'not-applicable',
  verdict: null,
  reasons: ['the lookup only reads text, so there is no action to compare'],
  baseline: null,
  actual: null,
  error: null,
});

export const firstLine = (error: unknown): string =>
  String((error as Error)?.message ?? error).split('\n')[0] ?? 'unknown error';
