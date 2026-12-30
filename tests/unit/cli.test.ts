import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { parseCli, UsageError } from '../../src/cli-options.ts';
import { readJson, sha256, writeText } from '../../src/utilities/files.ts';
import { runPool } from '../../src/utilities/pool.ts';
import { run } from '../../src/utilities/process.ts';

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-cli-'));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

describe('command-line options', () => {
  it('tc130 defaults run every dataset once in Chromium and count as complete', () => {
    expect(parseCli(['benchmark'], {})).toMatchObject({
      command: 'benchmark',
      browser: 'chromium',
      repeats: 1,
      workers: 4,
      headless: true,
      output: 'output',
      complete: true,
      datasets: ['original', 'extended', 'holdout', 'healenium-extended'],
      freshBaseline: false,
      screenshots: true,
      mode: 'recorded',
    });
  });

  it('tc131 every filter is read and makes the run partial', () => {
    const args =
      '--scenario HLM-11 --dataset original --category x --strategy E --browser webkit --mode live --repeat 3 --workers 2 --output out --headed --no-screenshots';
    expect(parseCli(['benchmark', ...args.split(' ')], {})).toMatchObject({
      scenario: 'HLM-11',
      datasets: ['original'],
      category: 'x',
      strategy: 'E',
      browser: 'webkit',
      mode: 'live',
      repeats: 3,
      workers: 2,
      output: 'out',
      headless: false,
      screenshots: false,
      complete: false,
      freshBaseline: true,
    });
  });

  it('tc351 compare: the published report is shown alone, and a pair of folders is read', () => {
    expect(parseCli(['compare', '--submission', 'a', '--against', 'b'], {})).toMatchObject({
      submission: 'a',
      against: 'b',
      published: false,
    });
    expect(parseCli(['compare', '--published'], {}).published).toBe(true);
    expect(() => parseCli(['compare', '--published', '--accept'], {})).toThrow(UsageError);
  });

  it('tc132 options win over the environment', () => {
    const env = { BENCH_BROWSER: 'firefox', BENCH_WORKERS: '2', BENCH_HEADLESS: 'false' };
    expect(parseCli(['benchmark'], env)).toMatchObject({ browser: 'firefox', workers: 1, headless: false });
    expect(parseCli(['benchmark', '--browser', 'chromium', '--headless', 'true'], env)).toMatchObject({
      browser: 'chromium',
      headless: true,
    });
  });

  it.each([
    ['tc133', [], 'exactly one command'],
    ['tc134', ['fly'], '--command must be one of'],
    ['tc135', ['benchmark', '--dataset', 'other'], '--dataset must be one of'],
    ['tc136', ['benchmark', '--repeat', '0'], 'whole number above 0'],
    ['tc137', ['benchmark', '--colour'], '--colour'],
    ['tc138', ['benchmark', '--strategy', 'Z'], '--strategy must be one of'],
    ['tc139', ['benchmark', '--accept', '--scenario', 'HLM-01'], '--accept needs a complete run'],
  ])('%s wrong input is refused: %j', (_id, args, message) => {
    expect(() => parseCli(args, {})).toThrow(UsageError);
    expect(() => parseCli(args, {})).toThrow(message);
  });

  it('tc140 a wrong browser in the environment is refused too', () => {
    expect(() => parseCli(['benchmark'], { BENCH_BROWSER: 'opera' })).toThrow('--browser must be one of');
  });

  it('tc141 performance repeats ten times unless told otherwise', () => {
    expect(parseCli(['performance'], {}).repeats).toBe(10);
    expect(parseCli(['performance', '--repeat', '2'], {}).repeats).toBe(2);
  });
});

describe('worker pool', () => {
  const counting = () => {
    const state = { opened: 0, closed: 0 };
    return {
      state,
      open: () => Promise.resolve(++state.opened),
      close: () => Promise.resolve(void state.closed++),
    };
  };

  it('tc142 keeps the order of the results and closes every worker', async () => {
    const pool = counting();
    const result = await runPool([3, 1, 2], 2, pool, async (n) => {
      for (let i = 0; i < n; i++) await Promise.resolve();
      return n * 10;
    });
    expect(result).toEqual([30, 10, 20]);
    expect(pool.state).toEqual({ opened: 2, closed: 2 });
  });

  it('tc143 closes its worker after an error and passes the error on', async () => {
    const pool = counting();
    await expect(runPool([1], 4, pool, () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(pool.state).toEqual({ opened: 1, closed: 1 });
  });
});

describe('files and processes', () => {
  it('tc144 a checksum does not depend on line endings', () => {
    writeText(path.join(temp, 'a', 'lf.txt'), 'x\ny\n');
    writeText(path.join(temp, 'a', 'crlf.txt'), 'x\r\ny\r\n');
    expect(sha256(path.join(temp, 'a', 'lf.txt'))).toBe(sha256(path.join(temp, 'a', 'crlf.txt')));
  });

  it('tc145 broken JSON names the file', () => {
    writeText(path.join(temp, 'broken.json'), '{');
    expect(() => readJson(path.join(temp, 'broken.json'))).toThrow('broken.json');
  });

  it('tc146 a failing or missing program is an error, and its output is kept', async () => {
    const logFile = path.join(temp, 'run.log');
    await run(process.execPath, ['-e', 'console.log("hello")'], { cwd: temp, logFile });
    expect(fs.readFileSync(logFile, 'utf8')).toContain('hello');
    await expect(run(process.execPath, ['-e', 'process.exit(3)'], { cwd: temp, logFile })).rejects.toThrow(
      'exit code 3',
    );
    await expect(run('no-such-program', [], { cwd: temp, logFile })).rejects.toThrow('Could not start');
  });

  it('tc191 regression: a path with shell characters reaches the program unchanged, also through cmd.exe', async () => {
    const logFile = path.join(temp, 'env.log');
    const folder = path.join(temp, 'R&D files');
    const print = path.join(temp, 'print.cjs');
    fs.writeFileSync(print, 'console.log(process.env.BENCH_OUTPUT)');
    const [command, args] =
      process.platform === 'win32'
        ? ['cmd.exe', ['/d', '/s', '/c', 'node', 'print.cjs']]
        : ['node', ['print.cjs']];
    await run(command, args, { cwd: temp, logFile, env: { BENCH_OUTPUT: folder } });
    expect(fs.readFileSync(logFile, 'utf8').trim()).toBe(folder);
  });
});
