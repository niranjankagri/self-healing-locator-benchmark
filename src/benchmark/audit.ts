import fs from 'node:fs';
import path from 'node:path';
import { annotatedScreenshot, MARKS, type Mark } from '../evidence/annotate.ts';
import type { AuditRecord, CaseInput, GroundTruth, Observation } from '../models/types.ts';
import { deriveTruth } from '../scenarios/loader.ts';
import { assertBusinessResult } from '../verification/assertions.ts';
import { structuralPath, type ScenarioPage } from './scenario-page.ts';
import type { Worker } from './worker.ts';

/**
 * Checks the dataset itself on the running application, after the verdicts are written: the original locator is
 * really broken, the business assertion holds for the original element and for the expected one, and the label
 * agrees with both the element and the business result. A wrong label would make every metric wrong, so any
 * problem found here fails the run.
 */
export async function auditCase(
  scenario: CaseInput,
  label: GroundTruth,
  proposedObservation: Observation | null,
  worker: Worker,
  screenshots: string | null,
): Promise<AuditRecord> {
  const { original, modified } = scenario.releases;
  const act = (page: ScenarioPage, target: ReturnType<ScenarioPage['locate']>): Promise<Observation> =>
    page.observe(
      target,
      () => page.act(target),
      label.assertion.type === 'url' ? label.assertion.path : null,
    );
  const shoot = async (page: ScenarioPage, marks: Mark[], suffix: string): Promise<string | null> => {
    if (!screenshots) return null;
    fs.mkdirSync(screenshots, { recursive: true });
    return annotatedScreenshot(page.page, marks, path.join(screenshots, `${scenario.id}-${suffix}.png`));
  };

  const before = await worker.with(scenario, original, async (page) => {
    const target = page.locate(scenario.originalLocator);
    const shot = await shoot(page, [{ target, label: 'original target', color: MARKS.original }], 'original');
    return { shot, passed: assertBusinessResult(label.assertion, await act(page, target)).passed };
  });

  const after = await worker.with(scenario, modified, async (page) => {
    const originalMatches = await page.locate(scenario.originalLocator).count();
    const proposed = page.locate(scenario.proposedLocator);
    const expected = label.expectedTarget ? page.locate(label.expectedTarget) : null;
    const expectedCount = expected ? await expected.count() : 0;
    const proposedPath = (await proposed.count()) ? await proposed.first().evaluate(structuralPath) : null;
    const expectedPath = expected && expectedCount === 1 ? await expected.evaluate(structuralPath) : null;
    const same = proposedPath !== null && proposedPath === expectedPath;
    const marks: Mark[] = [];
    if (proposedPath) {
      marks.push({
        target: proposed.first(),
        label: same ? 'proposed = expected' : 'proposed',
        color: same ? MARKS.expected : MARKS.proposed,
      });
    }
    if (expected && expectedPath && !same) {
      marks.push({ target: expected, label: 'expected', color: MARKS.expected });
    }
    const shot = await shoot(page, marks, 'modified');
    const result =
      expected && expectedPath
        ? assertBusinessResult(label.assertion, await act(page, expected)).passed
        : null;
    return { originalMatches, proposedPath, expectedPath, expectedCount, shot, passed: result };
  });

  const matchesExpected = after.proposedPath !== null && after.proposedPath === after.expectedPath;
  const truth = label.basis === 'derived' ? deriveTruth(label, matchesExpected) : label;
  const proposedPassed = proposedObservation
    ? assertBusinessResult(truth.assertion, proposedObservation).passed
    : null;

  const problems: string[] = [];
  if (after.originalMatches > 0) problems.push('the original locator still matches on the modified release');
  if (!before.passed) problems.push('the business assertion fails on the original release');
  if (truth.expectedTarget && after.expectedCount !== 1) {
    problems.push(`the expected target matches ${after.expectedCount} elements`);
  }
  if (after.passed === false) problems.push('the business assertion fails on the expected target');
  if ((truth.classification === 'correct') !== matchesExpected) {
    problems.push(
      `labelled ${truth.classification}, but the proposal ${matchesExpected ? 'is' : 'is not'} the expected element`,
    );
  }
  if (
    truth.basis === 'executable' &&
    proposedPassed !== null &&
    proposedPassed !== (truth.classification === 'correct')
  ) {
    problems.push(
      `labelled ${truth.classification}, but the business result of the proposal is ${proposedPassed ? 'right' : 'wrong'}`,
    );
  }
  return {
    caseId: scenario.id,
    expectedPath: after.expectedPath,
    proposedPath: after.proposedPath,
    originalMatchesOnModified: after.originalMatches,
    originalAssertionPassed: before.passed,
    expectedAssertionPassed: after.passed,
    proposedAssertionPassed: proposedPassed,
    classification: truth.classification,
    problems,
    screenshots: { original: before.shot, modified: after.shot },
  };
}
