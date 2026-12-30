import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { healGuardApi, RELEASES } from '../../src/adapters/healguard/releases.ts';
import { launch } from '../../src/benchmark/runner.ts';

// Issues F-19 and F-20 of docs/VERSION_REPORT.md. No benchmark case covers them, so these pages are the evidence.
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

describe.each(RELEASES)('known issues of HealGuard %s', (release) => {
  const { HealGuard, FalseHealError } = healGuardApi(release);
  type Guard = InstanceType<typeof HealGuard>;

  /** The verdict on `#healed`. A `different` element is thrown, every other verdict is returned. */
  async function verdictOf(guard: Guard, key: string) {
    try {
      return (await guard.check(key, page.locator('#healed'), true)).verdict;
    } catch (error) {
      if (error instanceof FalseHealError) return 'different';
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
    return new HealGuard({ ...files, mode: 'verify' });
  }

  const before = users(row('Alice') + row('Bob', 'target'));

  it('tc394 a button outside the row is verified as the one in the row', async () => {
    const guard = await recorded('delete-bob', before);

    await page.setContent(users(row('Alice') + row('Bob'), '<button id="healed">Delete</button>'));
    expect(await verdictOf(guard, 'delete-bob')).toBe('same');

    // The control: the same button in the row of another user is noticed
    await page.setContent(users(row('Alice', 'healed') + row('Bob')));
    expect(await verdictOf(guard, 'delete-bob')).toBe('different');
  });

  it('tc395 own healing accepts a button outside the table when the row is gone', async () => {
    const guard = await recorded('delete-bob', before);
    await page.setContent(users(row('Alice'), '<button id="other">Delete</button>'));
    const decision = await guard.heal(page, 'delete-bob', { ledgerFile: null });
    expect(decision.status).toBe('accepted');
    expect(await page.locator(decision.selector ?? 'none').getAttribute('id')).toBe('other');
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
