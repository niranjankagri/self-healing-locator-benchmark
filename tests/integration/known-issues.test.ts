import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { healGuardApi, RELEASES } from '../../src/adapters/healguard/releases.ts';
import { launch } from '../../src/benchmark/runner.ts';

// Issues F-19 and F-20 of docs/VERSION_REPORT.md. None of the 258 cases covers them. These pages also test strict mode.
// A failure with a new release means the report is outdated
let browser: Browser;
let page: Page;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-known-issues-'));

beforeAll(async () => {
  browser = await launch('chromium', true);
  page = await browser.newPage();
});
afterAll(async () => {
  await browser.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

const row = (user: string, id = '') =>
  `<tr><td>${user}</td><td><button ${id && `id="${id}"`}>Delete</button></td></tr>`;
const users = (rows: string, after = '') => `<h1>Users</h1><table>${rows}</table>${after}`;
const message = (html: string) => `<h2>Settings</h2>${html}`;

const form = (user: string, id = '') =>
  `<form aria-label="${user}"><input aria-label="Role"><button type="button" ${id && `id="${id}"`}>Delete</button></form>`;
const forms = (all: string, after = '') => `<h1>Users</h1>${all}${after}`;

const SETUPS = RELEASES.flatMap((release) => [false, true].map((strict) => ({ release, strict })));

describe.each(SETUPS)('known issues of HealGuard $release, strict mode: $strict', ({ release, strict }) => {
  const { HealGuard, FalseHealError } = healGuardApi(release);
  type Guard = InstanceType<typeof HealGuard>;

  /** The verdict on `#healed`. HealGuard throws `different`, and in strict mode `uncertain` too. */
  async function verdictOf(guard: Guard, key: string) {
    try {
      return (await guard.check(key, page.locator('#healed'), true)).verdict;
    } catch (error) {
      if (error instanceof FalseHealError) return error.result.verdict;
      throw error;
    }
  }

  /** Records `#target` on the first page and returns a guard that verifies against it. */
  async function recorded(key: string, before: string) {
    const folder = fs.mkdtempSync(path.join(temp, 'run-'));
    const files = {
      baselineFile: path.join(folder, 'baseline.json'),
      reportFile: path.join(folder, 'report.json'),
    };
    await page.setContent(before);
    const recorder = new HealGuard({ ...files, mode: 'record' });
    await recorder.check(key, page.locator('#target'));
    recorder.flush();
    return new HealGuard({ ...files, mode: 'verify', failOnUncertain: strict });
  }

  describe.each([
    { container: 'row', part: row, whole: users },
    { container: 'form', part: form, whole: forms },
  ])('$container', ({ part, whole }) => {
    const before = whole(part('Alice') + part('Bob', 'target'));

    it('tc394 a button outside the container is verified as the one inside', async () => {
      const guard = await recorded('delete-bob', before);

      await page.setContent(whole(part('Alice') + part('Bob'), '<button id="healed">Delete</button>'));
      expect(await verdictOf(guard, 'delete-bob')).toBe('same');

      // The control: the same button in the container of another user is noticed
      await page.setContent(whole(part('Alice', 'healed') + part('Bob')));
      expect(await verdictOf(guard, 'delete-bob')).toBe('different');
    });

    it('tc395 own healing accepts a button outside when the container is gone', async () => {
      const guard = await recorded('delete-bob', before);
      await page.setContent(whole(part('Alice'), '<button id="other">Delete</button>'));
      const decision = await guard.heal(page, 'delete-bob', { ledgerFile: null });
      expect(decision.status).toBe('accepted');
      expect(await page.locator(decision.selector ?? 'none').getAttribute('id')).toBe('other');
    });
  });

  it.each([
    ['text next to the button', '<div id="healed">Changes saved <button>Dismiss</button></div>', 'uncertain'],
    ['text in a div', '<div id="healed"><div>Changes saved</div><button>Dismiss</button></div>', 'uncertain'],
    [
      'text in a span',
      '<div id="healed"><span>Changes saved</span><button>Dismiss</button></div>',
      'different',
    ],
    [
      'a new alert role',
      '<div id="healed" role="alert">Changes saved <button>Dismiss</button></div>',
      'different',
    ],
  ])('tc396 the same message with a Dismiss button, %s', async (_layout, after, verdict) => {
    const guard = await recorded('saved', message('<div id="target">Changes saved</div>'));
    await page.setContent(message(after));
    expect(await verdictOf(guard, 'saved')).toBe(verdict);
  });
});
