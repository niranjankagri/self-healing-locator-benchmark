import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { RELEASES } from '../../src/adapters/healguard/releases.ts';
import { launch } from '../../src/benchmark/runner.ts';
import { readJson } from '../../src/utilities/files.ts';
import {
  askContainers,
  CONTAINERS,
  QUESTIONS,
  REVIEWED_CONTAINERS,
  type ContainerSummary,
} from '../../src/versions/containers.ts';

// One container per group. CI asks about all of them in three browsers with `npm run compare:containers`
it('tc408 both releases answer as reviewed when a row or form is gone', async () => {
  const chosen = CONTAINERS.filter((c) => ['row', 'icon-row', 'form-in-row', 'article'].includes(c.id));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-containers-'));
  const browser = await launch('chromium', true);
  try {
    const results = await askContainers(browser, temp, RELEASES, chosen);
    const stored = readJson<ContainerSummary>(REVIEWED_CONTAINERS.json).results.filter((r) =>
      chosen.some((c) => c.id === r.container),
    );
    expect(results).toHaveLength(2 * 4 * QUESTIONS.length);
    for (const [i, { answers, ...key }] of results.entries())
      expect(stored[i]).toMatchObject({ ...key, answers });
  } finally {
    await browser.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
