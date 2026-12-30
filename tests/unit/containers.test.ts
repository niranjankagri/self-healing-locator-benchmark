import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BUILDS, CANDIDATE, healGuardApi } from '../../src/adapters/healguard/releases.ts';
import { readJson } from '../../src/utilities/files.ts';
import { containerCounts, containerMarkdown } from '../../src/versions/containers-report.ts';
import {
  compareContainers,
  CONTAINERS,
  QUESTIONS,
  REVIEWED_CONTAINERS,
  type ContainerSummary,
} from '../../src/versions/containers.ts';

const stored = readJson<ContainerSummary>(REVIEWED_CONTAINERS.json);
afterEach(() => vi.unstubAllEnvs());

describe('a lost row or form', () => {
  it('tc405 the reviewed report has every answer once and belongs to its numbers', () => {
    expect(stored.results.map((r) => `${r.container}/${r.question}`)).toEqual(
      CONTAINERS.flatMap((c) => QUESTIONS.map((q) => `${c.id}/${q.id}`)),
    );
    for (const { answers } of stored.results) expect(Object.keys(answers)).toEqual([...BUILDS]);
    expect(stored.candidate).toEqual(CANDIDATE);
    const text = fs.readFileSync(REVIEWED_CONTAINERS.markdown, 'utf8').replaceAll('\r\n', '\n');
    expect(text).toBe(containerMarkdown(stored));
  });

  it('tc406 the counts tell right from wrong, and an accepted wrong button is never a right heal', () => {
    expect(containerCounts(stored, '1.1.0', 'named').wrongHeals).toEqual({ n: 21, of: 42 });
    expect(containerCounts(stored, CANDIDATE.id, 'named').wrongHeals).toEqual({ n: 0, of: 42 });
    const changed = structuredClone(stored);
    const kept = changed.results.find((r) => r.container === 'row' && r.question === 'heal-kept');
    if (!kept) throw new Error('no answer');
    kept.answers['1.1.0'] = { status: 'accepted', accepted: 'Alice' };
    expect(containerCounts(changed, '1.1.0', 'named')).toMatchObject({
      wrongHeals: { n: 22, of: 42 },
      rightHeals: { n: 6, of: 14 },
    });
  });

  it('tc407 the unreleased fix needs its folder and its exact commit', async () => {
    vi.stubEnv('HEALGUARD_CANDIDATE', '');
    expect(() => healGuardApi(CANDIDATE.id)).toThrow('Set HEALGUARD_CANDIDATE');
    vi.stubEnv('HEALGUARD_CANDIDATE', process.cwd());
    expect(() => healGuardApi(CANDIDATE.id)).toThrow(`${CANDIDATE.id} is ${CANDIDATE.commit}, not`);
    const output = path.join(os.tmpdir(), 'bench-containers-unused');
    await expect(compareContainers({ output, write: true, candidate: false })).rejects.toThrow(
      '--write needs',
    );
  });
});
