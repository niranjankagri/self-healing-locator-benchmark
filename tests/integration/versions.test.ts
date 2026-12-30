import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser } from '@playwright/test';
import { FalseHealError } from 'healguard';
import { FalseHealError as FalseHealError110 } from 'healguard-v110';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HealGuardVerifier } from '../../src/adapters/healguard/verifier.ts';
import { launch } from '../../src/benchmark/runner.ts';
import { collectChecks, countOriginalControls, selectedCases } from '../../src/versions/collect.ts';
import { CONTROL_SELECTOR, visibleControls } from '../../src/versions/controls.ts';
import { MessageBench, messageManifest, messageTruths } from '../../src/versions/messages.ts';
import { pairChecks } from '../../src/versions/pairs.ts';
import { RELEASES, type MessageResult, type ReleaseCheck } from '../../src/versions/types.ts';

let browser: Browser;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-versions-browser-'));

beforeAll(async () => {
  browser = await launch('chromium', true);
});
afterAll(async () => {
  await browser.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

describe('two HealGuard releases in Chromium', () => {
  it('tc370 the form and the message in it are two cases of one lookup, and only the message changes', async () => {
    const cases = selectedCases().filter((c) => ['HLM-06', 'EXT-129'].includes(c.key.caseId));
    expect(cases.map((c) => c.key.lookupId)).toEqual(['login-error', 'login-error']);
    const kept: ReleaseCheck[] = [];
    const { checks } = await collectChecks(browser, cases, { repeats: 2, workers: 2, output: temp }, (c) =>
      kept.push(c),
    );
    expect(kept).toHaveLength(8);
    const { rows, problems } = pairChecks(
      checks,
      cases.map((c) => c.key),
      2,
    );
    expect(problems).toEqual([]);
    const [form, message] = rows;
    expect(message?.path.startsWith(`${form?.path} > `)).toBe(true);
    expect(rows.map((r) => RELEASES.map((v) => r.answers[v].verdict))).toEqual([
      ['uncertain', 'uncertain'],
      ['different', 'uncertain'],
    ]);
    expect(form?.answers['1.1.0'].reasons.join()).toContain('possibly a container around the element');
    const controls = await countOriginalControls(browser, cases, 2);
    expect([...controls.values()]).toEqual([0, 0]);
    expect(form?.controls).toBeGreaterThan(0);
  });

  it('tc371 a proposal that matches nothing is unresolved for both releases', async () => {
    const [first] = selectedCases();
    if (!first) throw new Error('no case');
    const scenario = { ...first.scenario, proposedLocator: { by: 'css' as const, value: '.not-there' } };
    const { checks } = await collectChecks(
      browser,
      [{ ...first, scenario }],
      { repeats: 1, workers: 1, output: temp },
      () => undefined,
    );
    expect(checks.map((c) => [c.release, c.status, c.identity])).toEqual([
      ['1.0.0', 'unresolved', null],
      ['1.1.0', 'unresolved', null],
    ]);
  });

  it('tc372 each release throws its own error, and both arrive as an answer', async () => {
    expect(FalseHealError).not.toBe(FalseHealError110);
    const page = await browser.newPage();
    const baselineFile = path.join(temp, 'own-error.json');
    const options = { baselineFile, reportFile: path.join(temp, 'own-error-report.json') };
    await page.setContent('<button>Save</button>');
    const recorder = new HealGuardVerifier({ ...options, mode: 'record' });
    await recorder.record('save', page.locator('button'));
    recorder.save();
    await page.setContent('<button>Delete</button>');
    for (const release of RELEASES) {
      const guard = new HealGuardVerifier({ ...options, mode: 'verify' }, release);
      expect(await guard.check('save', page.locator('button'))).toMatchObject({
        verdict: 'different',
        threw: true,
      });
      await expect(guard.check('unknown', page.locator('button'))).rejects.toThrow('no baseline');
    }
    await page.close();
  });

  it('tc373 hidden controls and the element itself do not count, disabled ones do', async () => {
    const page = await browser.newPage();
    await page.setContent(`<button id="x"><i>a</i></button><div id="y"><a>no link</a><a href="#">link</a>
      <button disabled>b</button><button hidden>c</button><input type="hidden"><input>
      <span style="visibility:hidden"><button>d</button></span><b role="button">e</b></div>`);
    const count = (id: string): Promise<number> =>
      page.locator(id).evaluate(visibleControls, CONTROL_SELECTOR);
    expect([await count('#x'), await count('#y')]).toEqual([0, 4]);
    await page.close();
  });
});

describe('message and panel pages', () => {
  let bench: MessageBench;
  beforeAll(async () => {
    bench = await MessageBench.open(browser, temp);
  });
  afterAll(() => bench.close());

  it.each(messageManifest().pairs.map((p, i) => ({ ...p, test: `tc${374 + i}` })))(
    '$test $id: $change; the page proves both labels',
    async (pair) => {
      const { results, problems } = await bench.run(pair);
      expect(problems).toEqual([]);
      const [message, panel] = results as [MessageResult, MessageResult];
      expect([message.containsMessage, panel.containsMessage]).toEqual([false, true]);
      expect(message.input.before.controls).toBe(0);
      expect(message.input.after.controls).toBe(pair.dismiss === 'inside' ? 1 : 0);
      expect(panel.input.after.controls).toBe(pair.dismiss ? 2 : 1);
      expect(panel.input.after.name).toContain(message.input.after.name);
    },
  );

  it('tc380 only the alert role is new: 1.1.0 says same', async () => {
    const answers = await bench.alertOnly();
    expect(answers['1.0.0'].verdict).toBe('different');
    expect(answers['1.1.0'].verdict).toBe('same');
  });

  it('tc381 a wrong label is found on the page', async () => {
    const [pair] = messageManifest().pairs;
    if (!pair) throw new Error('no pair');
    const [message, panel] = pair.proposals;
    if (!message || !panel) throw new Error('no proposals');
    const swapped = { ...pair, proposals: [{ ...message, locator: panel.locator }, panel] };
    expect((await bench.run(swapped)).problems.join()).toContain('WR-01-message is labelled correct');
  });
});

describe.each(['panels-without-controls', 'dismiss-layouts'] as const)('%s', (set) => {
  it.each(messageManifest(set).pairs)('tc402 $id: $change; the page proves both labels', async (pair) => {
    const folder = fs.mkdtempSync(path.join(temp, `${set}-`));
    const bench = await MessageBench.open(browser, folder, { set });
    const { results, problems } = await bench.run(pair);
    await bench.close();
    expect(problems).toEqual([]);
    const controls = results.map((r) => r.input.after.controls);
    expect(controls).toEqual(set === 'panels-without-controls' ? [0, 0] : [1, 2]);
  });

  it('tc403 strict mode stops the uncertain answers, and the verdicts stay the same', async () => {
    const [pair] = messageManifest(set).pairs;
    if (!pair) throw new Error('no pair');
    const panel = messageTruths(set).truths.find((t) => t.classification === 'incorrect')?.caseId ?? '';
    const run = async (strict: boolean) => {
      const folder = fs.mkdtempSync(path.join(temp, `${set}-mode-`));
      const bench = await MessageBench.open(browser, folder, { set, strict });
      const answer = await bench.run(pair);
      await bench.close();
      return answer;
    };
    const [normal, strict] = [await run(false), await run(true)];
    expect(strict.results).toEqual(normal.results);
    expect(normal.results.find((r) => r.caseId === panel)?.answers['1.1.0'].verdict).toBe('uncertain');
    expect(normal.stopped.get(panel)).toEqual({ '1.0.0': false, '1.1.0': false });
    expect(strict.stopped.get(panel)).toEqual({ '1.0.0': true, '1.1.0': true });
  });
});
