import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import type { Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HealGuardVerifier } from '../../src/adapters/healguard/verifier.ts';
import { structuralPath, type ScenarioPage } from '../../src/benchmark/scenario-page.ts';
import { launch } from '../../src/benchmark/runner.ts';
import { Worker } from '../../src/benchmark/worker.ts';
import { CONTROL_TARGETS } from '../../src/comparison/controls.ts';
import { fromRoot } from '../../src/configuration/config.ts';
import type { CaseInput, LocatorSpec, Release } from '../../src/models/types.ts';
import { loadCases, loadTruths } from '../../src/scenarios/loader.ts';
import { readJson } from '../../src/utilities/files.ts';

interface Control {
  id: string;
  title: string;
  page: string;
  locator: LocatorSpec;
  afterFailedLogin: boolean;
  expected: Record<Release, string>;
}
const { controls } = readJson<{ controls: Control[] }>(fromRoot('datasets', 'healenium', 'controls.json'));

/** The page state comes from an original case of the same page, so controls and cases cannot drift apart. */
function scenarioOf(control: Control): CaseInput {
  const id = control.page === 'confirmation.html' ? 'HLM-18' : 'HLM-06';
  const source = loadCases('original').cases.find((c) => c.id === id);
  if (!source) throw new Error(`${id} is missing`);
  return { ...source, setup: id === 'HLM-06' && !control.afterFailedLogin ? [] : source.setup };
}

const state = async (page: ScenarioPage, locator: LocatorSpec): Promise<string> => {
  const target = page.locate(locator);
  if ((await target.count()) === 0) return 'no element';
  return (await target.first().isVisible()) ? 'visible' : 'present but hidden';
};

describe('control scenarios, outside the 18 heals', () => {
  let browser: Browser;
  let worker: Worker;
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-controls-'));
  beforeAll(async () => {
    browser = await launch('chromium', true);
    worker = await Worker.start(browser);
  });
  afterAll(async () => {
    await worker.stop();
    await browser.close();
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it.each(controls.map((c, i) => [`tc${170 + i}`, `${c.id} ${c.title}`, c] as const))(
    '%s %s',
    async (_id, _title, control) => {
      const scenario = scenarioOf(control);
      for (const release of ['v1', 'v2'] as const) {
        expect(await worker.with(scenario, release, (page) => state(page, control.locator)), release).toBe(
          control.expected[release],
        );
      }
    },
  );

  it('tc187 every locator an external control may use finds the element the ground truth names', async () => {
    const { cases } = loadCases('original');
    const truths = loadTruths('original', cases);
    for (const [id, targets] of Object.entries(CONTROL_TARGETS)) {
      const scenario = cases.find((c) => c.id === id);
      const expected = truths.find((t) => t.caseId === id)?.expectedTarget;
      if (!scenario || !expected) throw new Error(`${id} has no expected element`);
      const paths = await worker.with(scenario, 'v2', (page) =>
        Promise.all(
          [expected, scenario.proposedLocator, ...targets].map((l) =>
            page.locate(l).evaluate(structuralPath),
          ),
        ),
      );
      const [right, proposed, ...others] = paths;
      expect(proposed, id).not.toBe(right);
      expect(others, id).toEqual(targets.map(() => right));
    }
  });

  it('tc179 an element the release did not change is the same for HealGuard', async () => {
    const control = controls.find((c) => c.id === 'CTL-03');
    if (!control) throw new Error('CTL-03 is missing');
    const files = {
      baselineFile: path.join(temp, 'control.json'),
      reportFile: path.join(temp, 'report.json'),
    };
    const recorder = new HealGuardVerifier({ ...files, mode: 'record' });
    await worker.with(scenarioOf(control), 'v1', (page) =>
      recorder.record(control.id, page.locate(control.locator)),
    );
    recorder.save();
    const verifier = new HealGuardVerifier({ ...files, mode: 'verify' });
    const result = await worker.with(scenarioOf(control), 'v2', (page) =>
      verifier.check(control.id, page.locate(control.locator)),
    );
    expect(result).toMatchObject({ verdict: 'same', threw: false });
  });
});
