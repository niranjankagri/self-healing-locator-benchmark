import { toPlaywright } from '../adapters/healenium/locators.ts';
import {
  firstLine,
  notApplicable,
  verifyEffect,
  type HealGuardVerifier,
} from '../adapters/healguard/verifier.ts';
import type {
  BrowserName,
  CaseInput,
  EffectResult,
  Execution,
  HealExecution,
  LookupBaseline,
} from '../models/types.ts';
import { comparePayloads } from '../verification/payload.ts';
import { structuralPath } from './scenario-page.ts';
import type { Worker } from './worker.ts';

export interface ExecutionContext {
  guard: HealGuardVerifier;
  baselines: Record<string, LookupBaseline>;
  browser: BrowserName;
}

/**
 * Runs one proposed repair on the modified release. The order matters: the identity check is read-only and comes
 * first; then the action runs once, under HealGuard's effect capture. Nothing here knows the expected result.
 */
export async function executeCase(
  scenario: CaseInput,
  repeat: number,
  worker: Worker,
  { guard, baselines, browser }: ExecutionContext,
): Promise<Execution> {
  const started = performance.now();
  const result: Execution = {
    caseId: scenario.id,
    lookupId: scenario.lookupId,
    dataset: scenario.dataset,
    browser,
    repeat,
    status: 'completed',
    matchCount: 0,
    proposedPath: null,
    identity: null,
    effect: null,
    observation: null,
    payload: { verdict: 'not-applicable', reasons: [] },
    timings: { stateMs: 0, identityMs: 0, effectMs: 0, totalMs: 0 },
    error: null,
  };
  try {
    const baseline = baselines[scenario.lookupId];
    if (!baseline) throw new Error(`no recorded behaviour for lookup "${scenario.lookupId}"`);
    await worker.with(scenario, scenario.releases.modified, async (opened) => {
      result.timings.stateMs = performance.now() - started;
      const matches = opened.locate(scenario.proposedLocator);
      result.matchCount = await matches.count();
      if (result.matchCount === 0) {
        result.status = 'unresolved';
        return;
      }
      // findElement returns the first match, so an ambiguous proposal means the first element
      const proposed = matches.first();
      result.proposedPath = await proposed.evaluate(structuralPath);
      const identityStart = performance.now();
      result.identity = await guard.check(scenario.lookupId, proposed);
      result.timings.identityMs = performance.now() - identityStart;

      let effect: EffectResult = notApplicable();
      result.observation = await opened.observe(proposed, async () => {
        const effectStart = performance.now();
        effect = await verifyEffect(opened.page, baseline.effect, () => opened.act(proposed), guard.release);
        result.timings.effectMs = baseline.effect ? performance.now() - effectStart : 0;
        if (effect.status === 'action-failed') throw new Error(effect.error ?? 'action failed');
      });
      result.effect = effect;
      result.payload = comparePayloads(baseline.observation, result.observation, scenario.action);
    });
  } catch (error) {
    result.status = 'execution-error';
    result.error = firstLine(error);
  }
  result.timings.totalMs = performance.now() - started;
  return result;
}

/** Strategy F: HealGuard looks for the element itself, from its own recorded fingerprint. */
export async function executeHeal(
  scenario: CaseInput,
  repeat: number,
  worker: Worker,
  { guard, browser }: ExecutionContext,
): Promise<HealExecution> {
  const result: HealExecution = {
    lookupId: scenario.lookupId,
    dataset: scenario.dataset,
    browser,
    repeat,
    status: 'completed',
    decision: null,
    acceptedPath: null,
    healMs: 0,
    error: null,
  };
  try {
    await worker.with(scenario, scenario.releases.modified, async (opened) => {
      const start = performance.now();
      const decision = await guard.heal(
        opened.page,
        scenario.lookupId,
        toPlaywright(scenario.originalLocator),
      );
      result.healMs = performance.now() - start;
      result.decision = decision;
      if (decision.selector) {
        result.acceptedPath = await opened.page.locator(decision.selector).evaluate(structuralPath);
      }
    });
  } catch (error) {
    result.status = 'execution-error';
    result.error = firstLine(error);
  }
  return result;
}
