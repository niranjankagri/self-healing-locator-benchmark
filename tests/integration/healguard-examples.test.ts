import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Browser, Page } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { launch } from '../../src/benchmark/runner.ts';
import { checkExample } from '../support/check-example.ts';
import { EXAMPLES, type Example } from '../support/healguard-examples.ts';

// These pin the answers of healguard 1.0.0. A failure after an update means docs/HEALGUARD_INVESTIGATION.md is outdated
let browser: Browser;
let page: Page;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-examples-'));

beforeAll(async () => {
  browser = await launch('chromium', true);
  page = await browser.newPage();
});
afterAll(async () => {
  await browser.close();
  fs.rmSync(temp, { recursive: true, force: true });
});

const example = (id: string): Example => {
  const found = EXAMPLES.find((e) => e.id === id);
  if (!found) throw new Error(`no example ${id}`);
  return found;
};

describe('minimal HealGuard examples', () => {
  it.each(EXAMPLES.map((e, i) => ({ ...e, test: `tc${250 + i}` })))('$test $about', async (e) => {
    const { verdict, reasons } = await checkExample(page, e, temp);
    expect(verdict).toBe(e.verdict);
    expect(reasons.join('; ')).toContain(e.reason);
  });

  it('tc270 both card buttons are rejected, although only one is under the recorded heading', async () => {
    const wrong = await checkExample(page, example('other-card'), temp);
    const right = await checkExample(page, example('same-card'), temp);
    expect(wrong.actual.heading).not.toBe(wrong.baseline.heading);
    expect(right.actual.heading).toBe(right.baseline.heading);
    expect([wrong, right].flatMap((r) => r.reasons).join()).not.toContain('heading');
  });

  it('tc271 the wrapper has neither the heading nor the container of the message', async () => {
    const { baseline, actual } = await checkExample(page, example('wrapper'), temp);
    expect([baseline.heading, baseline.container]).toEqual(['sign in', 'form']);
    expect([actual.heading, actual.container]).toEqual(['', '']);
  });
});
