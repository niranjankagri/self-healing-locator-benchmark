import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launch } from '../src/benchmark/runner.ts';
import { EXAMPLES } from '../tests/support/healguard-examples.ts';
import { checkExample } from '../tests/support/check-example.ts';

/** Prints what the installed healguard answers for each minimal example. */
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'healguard-examples-'));
const browser = await launch('chromium', true);
try {
  const page = await browser.newPage();
  for (const example of EXAMPLES) {
    const { verdict, reasons } = await checkExample(page, example, folder);
    process.stdout.write(`${example.about}\n  ${verdict}: ${reasons.join('; ')}\n`);
  }
} finally {
  await browser.close();
  fs.rmSync(folder, { recursive: true, force: true });
}
