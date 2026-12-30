import fs from 'node:fs';
import path from 'node:path';
import { BENCHMARK_RELEASE } from '../adapters/healguard/releases.ts';
import { fromRoot } from '../configuration/config.ts';
import type { RunResults } from '../models/types.ts';
import { healOutcome } from '../reporting/evaluate.ts';
import { readJson, writeJson } from '../utilities/files.ts';

export const REVIEWED_VERDICTS = fromRoot('reports', 'reviewed', 'verdicts.json');

/** One line per case and per HealGuard heal: small enough to review in a pull request. */
export interface ReviewedVerdicts {
  cases: Record<string, string>;
  heals: Record<string, string>;
}

export function verdictsOf(run: RunResults): ReviewedVerdicts {
  const cases = run.executions
    .filter((e) => e.repeat === 1)
    .map((e) => {
      const effect = e.effect?.verdict ?? e.effect?.status ?? 'none';
      return [
        e.caseId,
        `identity ${e.identity?.verdict ?? e.status}, effect ${effect}, payload ${e.payload.verdict}`,
      ];
    });
  const heals = run.heals
    .filter((h) => h.repeat === 1)
    .map((h) => {
      const ids = new Set(
        run.cases.filter((c) => c.lookupId === h.lookupId && c.dataset === h.dataset).map((c) => c.id),
      );
      const expected = run.audits.find((a) => ids.has(a.caseId))?.expectedPath ?? null;
      return [h.lookupId, healOutcome(h, expected)];
    });
  return { cases: Object.fromEntries(cases), heals: Object.fromEntries(heals) };
}

export function verdictChanges(reviewed: ReviewedVerdicts, now: ReviewedVerdicts): string[] {
  return (['cases', 'heals'] as const).flatMap((kind) =>
    Object.entries(now[kind])
      .filter(([id, verdict]) => reviewed[kind][id] !== verdict)
      .map(([id, verdict]) => `${id}: reviewed "${reviewed[kind][id] ?? 'nothing'}", now "${verdict}"`),
  );
}

export function acceptVerdicts(run: RunResults): void {
  writeJson(REVIEWED_VERDICTS, verdictsOf(run));
}

/**
 * What makes a run invalid. A tool that misses a wrong repair is a result, not a problem; a wrong label, a step
 * that could not run, missing evidence or a verdict that changed without review is.
 */
export function gateProblems(run: RunResults, output: string, screenshots: boolean): string[] {
  const problems: string[] = [];
  for (const a of run.audits) for (const p of a.problems) problems.push(`${a.caseId}: ${p}`);
  for (const e of run.executions) {
    if (e.status === 'execution-error') problems.push(`${e.caseId} (repeat ${e.repeat}): ${e.error}`);
  }
  for (const h of run.heals) {
    if (h.status === 'execution-error') problems.push(`heal ${h.lookupId} (repeat ${h.repeat}): ${h.error}`);
  }
  const executed = new Set(run.executions.map((e) => e.caseId));
  for (const c of run.cases) if (!executed.has(c.id)) problems.push(`${c.id}: selected but not executed`);
  if (screenshots) {
    for (const { caseId, screenshots: s } of run.audits) {
      for (const file of [s.original, s.modified]) {
        if (!file || !fs.existsSync(path.join(output, 'screenshots', file))) {
          problems.push(`${caseId}: a screenshot is missing`);
        }
      }
    }
  }
  return problems;
}

/** The reviewed verdicts belong to Chromium, the recorded proposals and one release; other runs are compared in reports. */
export function reviewProblems(run: RunResults): string[] {
  const { mode, browser, dependencies } = run.manifest;
  if (mode !== 'recorded' || browser.name !== 'chromium') return [];
  if (dependencies.healguard !== BENCHMARK_RELEASE) return [];
  if (!fs.existsSync(REVIEWED_VERDICTS)) return ['reports/reviewed/verdicts.json is missing'];
  return verdictChanges(readJson<ReviewedVerdicts>(REVIEWED_VERDICTS), verdictsOf(run));
}
