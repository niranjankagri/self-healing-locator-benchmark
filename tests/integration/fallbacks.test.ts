import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { launch } from '../../src/benchmark/runner.ts';
import { readJson } from '../../src/utilities/files.ts';
import { ATTEMPTS, FALLBACK_CONTAINERS, PAGES } from '../../src/versions/fallback-cases.ts';
import { askFallbacks, REVIEWED_FALLBACKS, type FallbackSummary } from '../../src/versions/fallbacks.ts';

// One layout per kind. CI asks about all of them in three browsers with `npm run compare:fallbacks`.
// These are the known answers of 1.1.0, not the wanted ones: the goals are in `criteria`
it('tc416 check(), resolve() and heal() of 1.1.0 answer as reviewed after the rows changed', async () => {
  const chosen = FALLBACK_CONTAINERS.filter((c) => ['form-in-row', 'article', 'row'].includes(c.id));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-fallbacks-'));
  const browser = await launch('chromium', true);
  try {
    const { attempts, heals, twoRows } = await askFallbacks(browser, temp, ['1.1.0'], chosen);
    const stored = readJson<FallbackSummary>(REVIEWED_FALLBACKS.json);
    const mine = <T extends { container: string }>(rows: T[]): T[] =>
      rows.filter((r) => chosen.some((c) => c.id === r.container));
    expect(attempts).toHaveLength(2 * 3 * ATTEMPTS.length);
    expect(heals).toHaveLength(2 * 3 * Object.keys(PAGES).length);
    for (const [i, r] of attempts.entries()) expect(mine(stored.attempts)[i]).toMatchObject(r);
    for (const [i, r] of heals.entries()) expect(mine(stored.heals)[i]).toMatchObject(r);
    expect(twoRows).toHaveLength(2);
    for (const [i, r] of twoRows.entries()) expect(stored.twoRows[i]).toMatchObject(r);
  } finally {
    await browser.close();
    fs.rmSync(temp, { recursive: true, force: true });
  }
});
