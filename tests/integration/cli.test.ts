import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { Submission } from '../../src/comparison/model.ts';
import { fromRoot } from '../../src/configuration/config.ts';
import type { RunResults } from '../../src/models/types.ts';
import { readJson, writeJson } from '../../src/utilities/files.ts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-command-'));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

const cli = (...args: string[]) =>
  spawnSync(process.execPath, [fromRoot('src', 'cli.ts'), ...args], { encoding: 'utf8', cwd: fromRoot() });

describe('command line', () => {
  it('tc180 validate passes on the committed datasets', () => {
    const result = cli('validate');
    expect(result.status, result.stderr).toBe(0);
  });

  it('tc181 help succeeds; no command and wrong options exit with 2', () => {
    expect(cli('--help').stdout).toContain('Usage: node src/cli.ts');
    expect(cli().status).toBe(2);
    const wrong = cli('benchmark', '--browser', 'opera');
    expect(wrong.status).toBe(2);
    expect(wrong.stderr).toContain('--browser must be one of');
  });

  it('tc182 one scenario runs on its own and cannot pass for a complete run', () => {
    const result = cli('benchmark', '--scenario', 'HLM-11', '--output', temp);
    expect(result.status, result.stderr).toBe(0);
    expect(fs.readdirSync(path.join(temp, 'results'))).toEqual(['partial-recorded-chromium.json']);
    const run = readJson<RunResults>(path.join(temp, 'results', 'partial-recorded-chromium.json'));
    expect(run.cases.map((c) => c.id)).toEqual(['HLM-11']);
    expect(run.manifest.filters.scenario).toBe('HLM-11');
    expect(fs.existsSync(path.join(temp, 'screenshots', 'HLM-11-modified.png'))).toBe(true);
  });

  it('tc183 an unknown scenario fails', () => {
    expect(cli('benchmark', '--scenario', 'HLM-99', '--output', temp).status).toBe(1);
  });

  it('tc184 clean refuses folders outside the project', () => {
    const keep = path.join(temp, 'keep.txt');
    fs.writeFileSync(keep, 'x');
    const result = cli('clean', '--output', temp);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('Refusing to delete');
    expect(fs.existsSync(keep)).toBe(true);
  });

  it('tc185 compare writes the waiting report and refuses to publish synthetic data', () => {
    const waiting = cli('compare', '--output', temp);
    expect(waiting.status, waiting.stderr).toBe(0);
    expect(waiting.stdout).toContain('Status: Awaiting external evaluation results');
    expect(fs.readdirSync(path.join(temp, 'comparison'))).toEqual([
      'healguard-original-18.json',
      'healguard-original-18.md',
    ]);
    const demo = path.join('tests', 'fixtures', 'external', 'synthetic-demo');
    const published = fs.readFileSync(fromRoot('docs', 'EXTERNAL_COMPARISON.md'), 'utf8');
    const refused = cli('compare', '--submission', demo, '--accept', '--output', temp);
    expect(refused.status).toBe(1);
    expect(refused.stderr + refused.stdout).toContain('synthetic data is never published');
    expect(fs.readFileSync(fromRoot('docs', 'EXTERNAL_COMPARISON.md'), 'utf8')).toBe(published);
  });

  it('tc350 compare --published checks and prints the tracked report', () => {
    const shown = cli('compare', '--published');
    expect(shown.status, shown.stderr).toBe(0);
    expect(shown.stdout).toBe(fs.readFileSync(fromRoot('docs', 'EXTERNAL_COMPARISON.md'), 'utf8'));
  });

  it('tc312 a private import leaves nothing in the console, the output folder or any file git can see', () => {
    // A new marker on every run: whatever contains it can only come from this submission
    const marker = `evaluator${randomBytes(6).toString('hex')}`;
    fs.mkdirSync(fromRoot('private'), { recursive: true });
    const folder = fs.mkdtempSync(fromRoot('private', 'test-'));
    const output = path.join(temp, 'private-output');
    try {
      const demo = fromRoot('tests', 'fixtures', 'external', 'synthetic-demo');
      const submission = readJson<Submission>(path.join(demo, 'submission.json'));
      fs.copyFileSync(path.join(demo, 'invented-results.json'), path.join(folder, 'invented-results.json'));
      const file = path.join(folder, 'submission.json');
      writeJson(file, { ...submission, id: marker, evaluator: `${marker}@evaluator.test` });
      const good = cli('compare', '--submission', folder, '--output', output);
      expect(good.status, good.stderr).toBe(0);
      expect(good.stdout).toContain('Coverage: 83.3 % (15/18)');
      const full = path.join(folder, 'comparison', 'comparison.md');
      expect(fs.readFileSync(full, 'utf8')).toContain(marker);

      writeJson(file, { ...submission, id: marker, mapping: [{ externalId: marker, scenarioId: 'HLM-06' }] });
      const bad = cli('compare', '--submission', folder, '--output', output);
      expect(bad.status).toBe(1);
      expect(bad.stderr).toContain('mapping entry 1 fits no row');

      const console = [good, bad].map((r) => r.stdout + r.stderr).join('');
      expect(console).not.toContain(marker);
      expect(console).not.toContain(path.basename(folder));
      expect(fs.existsSync(output)).toBe(false);
      // Tracked files and new ones that are not ignored. Status 1: nothing found
      const search = ['grep', '--untracked', '-l', '-e', marker, '-e', path.basename(folder)];
      expect(spawnSync('git', search, { cwd: fromRoot() }).status).toBe(1);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it('tc186 evidence needs a file and refuses one with another checksum', () => {
    expect(cli('evidence').status).toBe(2);
    const wrong = path.join(temp, 'wrong.zip');
    fs.writeFileSync(wrong, 'x');
    const result = cli('evidence', '--artifact', wrong);
    expect(result.status).toBe(1);
    expect(result.stderr + result.stdout).toContain('checksum');
  });
});
