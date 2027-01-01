import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  availableBuilds,
  CANDIDATE,
  FALLBACK_BUILDS,
  healGuardApi,
  MERGED,
} from '../../src/adapters/healguard/releases.ts';
import { readJson } from '../../src/utilities/files.ts';
import { BASELINES, BOB, owners, pageOf } from '../../src/versions/containers.ts';
import {
  ATTEMPTS,
  FALLBACK_CONTAINERS,
  PAGES,
  positionOf,
  TWO_ROWS,
} from '../../src/versions/fallback-cases.ts';
import { fallbackMarkdown } from '../../src/versions/fallbacks-report.ts';
import {
  compareFallbacks,
  criteria,
  REVIEWED_FALLBACKS,
  type FallbackSummary,
} from '../../src/versions/fallbacks.ts';

const stored = readJson<FallbackSummary>(REVIEWED_FALLBACKS.json);
afterEach(() => vi.unstubAllEnvs());

describe('strict fallbacks', () => {
  it('tc410 every page has the buttons and owners the attempts name', () => {
    for (const container of FALLBACK_CONTAINERS) {
      for (const { page } of Object.values(PAGES)) {
        const html = pageOf(container, page);
        expect(html.match(/<button/g), container.id).toHaveLength(owners(page).length);
        for (const user of page.users) expect(html).toContain(user);
      }
    }
    // The second button belongs to whoever took Bob's place, in every attempt that names the place
    for (const a of ATTEMPTS.filter((x) => x.id.endsWith('-place')))
      expect(positionOf(PAGES[a.page].page, a.owner), a.id).toBe(1);
    expect(() => positionOf(PAGES.removed.page, BOB)).toThrow('Bob has no button here');
  });

  it('tc411 the reviewed report has every answer once and belongs to its numbers', () => {
    const keys = Object.keys(BASELINES).flatMap((b) => FALLBACK_CONTAINERS.map((c) => `${b}/${c.id}`));
    expect(stored.attempts.map((r) => `${r.baseline}/${r.container}/${r.attempt}`)).toEqual(
      keys.flatMap((k) => ATTEMPTS.map((a) => `${k}/${a.id}`)),
    );
    expect(stored.heals.map((r) => `${r.baseline}/${r.container}/${r.page}`)).toEqual(
      keys.flatMap((k) => Object.keys(PAGES).map((p) => `${k}/${p}`)),
    );
    expect(stored.twoRows.map((r) => r.baseline)).toEqual(Object.keys(BASELINES));
    for (const { answers } of [...stored.attempts, ...stored.heals, ...stored.twoRows])
      expect(Object.keys(answers)).toEqual([...FALLBACK_BUILDS]);
    const { id, commit, url } = MERGED;
    expect(stored.merged).toEqual({ id, commit, url });
    const text = fs.readFileSync(REVIEWED_FALLBACKS.markdown, 'utf8').replaceAll('\r\n', '\n');
    expect(text).toBe(fallbackMarkdown(stored));
  });

  it('tc412 a returned button and an error never come together, and only a doubt or a rejection stops', () => {
    for (const { answers, ...key } of stored.attempts) {
      for (const a of Object.values(answers)) {
        for (const { owner, error } of [a.default, a.strict])
          expect(owner === null, JSON.stringify(key)).toBe(error === 'FalseHealError');
        expect(a.strict.owner !== null).toBe(a.verdict === 'same');
        expect(a.default.owner !== null).toBe(a.verdict !== 'different');
      }
    }
  });

  it('tc413 the goals count another user, keep both findings apart and notice a fix', () => {
    const now = criteria(stored, MERGED.id, 'own');
    expect(now.strictFallback).toEqual({ n: 21, of: 40 });
    expect(now.strictPrimary).toEqual({ n: 7, of: 10 });
    expect(now.strictWrong).toEqual({ n: 28, of: 90 });
    expect(now.swappedButton).toEqual({ n: 0, of: 180 });
    expect(now.healUnseen).toEqual({ n: 12, of: 20 });
    expect(now.identifiedBob).toEqual({ n: 8, of: 8 });

    // A fix of the verifier alone: every wrong button is uncertain now, and healing stays as it is
    const fixed = structuredClone(stored);
    for (const { attempt, answers } of fixed.attempts) {
      const a = answers[MERGED.id];
      if (a?.verdict !== 'same' || ATTEMPTS.find((x) => x.id === attempt)?.owner === BOB) continue;
      answers[MERGED.id] = {
        ...a,
        check: 'uncertain',
        verdict: 'uncertain',
        strict: { owner: null, error: 'FalseHealError' },
      };
    }
    const after = criteria(fixed, MERGED.id, 'own');
    expect(after).toEqual({
      ...now,
      strictWrong: { n: 0, of: 90 },
      strictFallback: { n: 0, of: 40 },
      strictPrimary: { n: 0, of: 10 },
    });
    expect(fallbackMarkdown(fixed)).toContain(
      '| Merged fix | itself | 0/40 ✓ | 0/10 ✓ | 8/8 ✓ | 12/20 | 0/30 ✓ |',
    );
  });

  it('tc414 a new wrong answer and a lost right one are named in the report', () => {
    expect(fallbackMarkdown(stored)).toContain(
      '**Strict mode returns another user, and 1.1.0 did not:**\n\nNone.',
    );
    const changed = structuredClone(stored);
    const answer = (attempt: string) => {
      const found = changed.attempts.find(
        (r) => r.baseline === 'own' && r.container === 'row' && r.attempt === attempt,
      )?.answers[MERGED.id];
      if (!found) throw new Error('no answer');
      return found;
    };
    answer('swapped-place').strict = { owner: 'Alice', error: null };
    answer('swapped-bob').strict = { owner: null, error: 'FalseHealError' };
    answer('swapped-bob').check = 'different';
    const text = fallbackMarkdown(changed);
    expect(text).toContain(
      '1.1.0 did not:**\n\n- Table row (Alice and Bob swapped, second button), baseline',
    );
    expect(text).toContain("- Table row (Alice and Bob swapped, Bob's button), baseline recorded by itself");
    expect(text).toContain('`check()` and `resolve()` disagree in: Table row');
    expect(criteria(changed, MERGED.id, 'own').identifiedBob).toEqual({ n: 7, of: 8 });
  });

  it.each(FALLBACK_CONTAINERS.map((c) => c.id))(
    "tc417 another user's button is counted in %s, also when the primary locator finds Bob",
    (container) => {
      const before = criteria(stored, MERGED.id, 'own');
      for (const mode of ['strict', 'default'] as const) {
        const changed = structuredClone(stored);
        const a = changed.attempts.find(
          (r) => r.baseline === 'own' && r.container === container && r.attempt === 'unchanged-primary',
        )?.answers[MERGED.id];
        if (!a) throw new Error('no answer');
        expect(a[mode]).toEqual({ owner: BOB, error: null });
        a[mode] = { owner: 'Alice', error: null };
        const after = criteria(changed, MERGED.id, 'own');
        expect(after.swappedButton).toEqual({ n: 1, of: 180 });
        expect(after.strictWrong.n - before.strictWrong.n).toBe(mode === 'strict' ? 1 : 0);
        expect(fallbackMarkdown(changed)).toMatch(/\| Merged fix \| itself \| \d+\/90 \| 1\/180 \|/);
      }
    },
  );

  it('tc418 the two rows of HealGuard issue #14 are the page of the report, and still fail', () => {
    const container = FALLBACK_CONTAINERS.find((c) => c.id === TWO_ROWS.container);
    if (!container) throw new Error('no container');
    const line = (user: string) =>
      `<tr><td>${user}</td><td><form><button type="button">Delete</button></form></td></tr>`;
    expect(pageOf(container, { users: TWO_ROWS.recorded })).toContain(
      `<table>${line('Alice')}${line('Bob')}</table>`,
    );
    expect(pageOf(container, TWO_ROWS.page)).toContain(`<table>${line('Bob')}${line('Alice')}</table>`);
    // A known answer, not a wanted one. A build that stops here changes the reviewed report
    for (const { answers } of stored.twoRows)
      for (const a of Object.values(answers)) {
        expect(a).toMatchObject({ check: 'same', strict: { owner: 'Alice', error: null } });
        expect(a.heal.accepted).toBeNull();
      }
  });

  it('tc415 the merged fix needs its own folder and its exact commit', async () => {
    expect(MERGED.commit).not.toBe(CANDIDATE.commit);
    vi.stubEnv(MERGED.folder, '');
    expect(() => healGuardApi(MERGED.id)).toThrow(`Set ${MERGED.folder} to`);
    expect(availableBuilds(FALLBACK_BUILDS)).toEqual(['1.1.0']);
    vi.stubEnv(MERGED.folder, process.cwd());
    expect(() => healGuardApi(MERGED.id)).toThrow(`${MERGED.id} is ${MERGED.commit}, not`);
    const output = path.join(os.tmpdir(), 'bench-fallbacks-unused');
    await expect(compareFallbacks({ output, write: true, builds: ['1.1.0'] })).rejects.toThrow(
      `--write needs ${MERGED.folder}`,
    );
  });
});
