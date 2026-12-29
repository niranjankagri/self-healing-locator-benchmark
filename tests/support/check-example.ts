import path from 'node:path';
import type { Page } from '@playwright/test';
import { HealGuardVerifier } from '../../src/adapters/healguard/verifier.ts';
import type { IdentityResult } from '../../src/models/types.ts';
import type { Example } from './healguard-examples.ts';

/** Records the element on the first page and checks the healed one on the second, as a release would change it. */
export async function checkExample(page: Page, example: Example, folder: string): Promise<IdentityResult> {
  const files = {
    baselineFile: path.join(folder, `${example.id}.baseline.json`),
    reportFile: path.join(folder, `${example.id}.report.json`),
  };
  const target = page.locator('.x');
  await page.setContent(example.before);
  const recorder = new HealGuardVerifier({ ...files, mode: 'record' });
  await recorder.record(example.id, target);
  recorder.save();
  await page.setContent(example.after);
  return new HealGuardVerifier({ ...files, mode: 'verify' }).check(example.id, target);
}
