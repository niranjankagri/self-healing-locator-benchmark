import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  availableBuilds,
  BUILDS,
  CANDIDATE,
  CANDIDATES,
  FIRST_CANDIDATE,
  healGuardApi,
  RELEASES,
} from '../../src/adapters/healguard/releases.ts';
import { readJson } from '../../src/utilities/files.ts';
import { containerCounts, containerMarkdown } from '../../src/versions/containers-report.ts';
import {
  BASELINES,
  compareContainers,
  CONTAINERS,
  FIRST_COMPARISON,
  QUESTIONS,
  REVIEWED_CONTAINERS,
  type ContainerSummary,
} from '../../src/versions/containers.ts';

const stored = readJson<ContainerSummary>(REVIEWED_CONTAINERS.json);
afterEach(() => vi.unstubAllEnvs());

describe('a lost row or form', () => {
  it('tc405 the reviewed report has every answer once and belongs to its numbers', () => {
    expect(stored.results.map((r) => `${r.baseline}/${r.container}/${r.question}`)).toEqual(
      Object.keys(BASELINES).flatMap((b) =>
        CONTAINERS.flatMap((c) => QUESTIONS.map((q) => `${b}/${c.id}/${q.id}`)),
      ),
    );
    for (const { answers } of stored.results) expect(Object.keys(answers)).toEqual([...BUILDS]);
    expect(stored.candidates).toEqual(CANDIDATES.map(({ id, commit, url }) => ({ id, commit, url })));
    const text = fs.readFileSync(REVIEWED_CONTAINERS.markdown, 'utf8').replaceAll('\r\n', '\n');
    expect(text).toBe(containerMarkdown(stored));
  });

  it('tc409 the first comparison is kept, and its 176 scenarios still give the same answers', () => {
    const first = readJson<{ results: ContainerSummary['results'] }>(FIRST_COMPARISON).results;
    expect(first).toHaveLength(176);
    const again = stored.results
      .filter((r) => r.baseline === 'older' && !QUESTIONS.find((q) => q.id === r.question)?.added)
      .map(({ container, question, answers }) => ({
        container,
        question,
        answers: Object.fromEntries(Object.entries(answers).filter(([build]) => build !== CANDIDATE.id)),
      }));
    expect(again).toEqual(first);
  });

  it('tc406 the counts tell right from wrong, and an accepted wrong button is never a right heal', () => {
    expect(containerCounts(stored, '1.1.0', 'named').wrongHeals).toEqual({ n: 21, of: 42 });
    expect(containerCounts(stored, CANDIDATE.id, 'named').wrongHeals).toEqual({ n: 0, of: 42 });
    expect(containerCounts(stored, FIRST_CANDIDATE.id, 'all').wrongHeals).toEqual({ n: 20, of: 96 });
    expect(containerCounts(stored, CANDIDATE.id, 'all').wrongHeals).toEqual({ n: 4, of: 96 });
    const changed = structuredClone(stored);
    const kept = changed.results.find((r) => r.container === 'row' && r.question === 'heal-kept');
    if (!kept) throw new Error('no answer');
    kept.answers['1.1.0'] = { status: 'accepted', accepted: 'Alice' };
    expect(containerCounts(changed, '1.1.0', 'named')).toMatchObject({
      wrongHeals: { n: 22, of: 42 },
      rightHeals: { n: 6, of: 14 },
    });
  });

  it('tc407 each version of the fix needs its own folder and its exact commit', async () => {
    for (const { id, commit, folder } of CANDIDATES) {
      vi.stubEnv(folder, '');
      expect(() => healGuardApi(id)).toThrow(`Set ${folder} to`);
      vi.stubEnv(folder, process.cwd());
      expect(() => healGuardApi(id)).toThrow(`${id} is ${commit}, not`);
      vi.stubEnv(folder, '');
    }
    expect(availableBuilds(BUILDS)).toEqual([...RELEASES]);
    const output = path.join(os.tmpdir(), 'bench-containers-unused');
    await expect(compareContainers({ output, write: true, builds: RELEASES })).rejects.toThrow(
      '--write needs',
    );
  });
});
