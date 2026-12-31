import fs from 'node:fs';
import path from 'node:path';
import { RELEASES, type BuildId, type PerRelease } from '../adapters/healguard/releases.ts';
import { fromRoot } from '../configuration/config.ts';
import type { BrowserName, RunResults } from '../models/types.ts';
import { readJson, writeJson, writeText } from '../utilities/files.ts';
import { benchmarkMarkdown } from './benchmark-report.ts';
import { compareRuns, runProblems, type BenchmarkComparison, type BrowserComparison } from './benchmark.ts';

export const REVIEWED_BENCHMARK = {
  json: fromRoot('reports', 'comparison', 'healguard-1.1.0-benchmark.json'),
  markdown: fromRoot('docs', 'HEALGUARD_1.1.0_BENCHMARK.md'),
};

/** Where `npm run benchmark` leaves the results of a release. */
export const runFile = (output: string, release: BuildId, browser: BrowserName, own = false): string => {
  const folder = release === '1.0.0' ? '' : `healguard-${release}${own ? '-own-baseline' : ''}`;
  return path.join(output, folder, 'results', `recorded-${browser}.json`);
};

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Compares the runs of the given browsers and checks them against the reviewed report. */
export function compareReleases(options: {
  output: string;
  browsers: BrowserName[];
  write: boolean;
  reviewed?: typeof REVIEWED_BENCHMARK;
}): { comparison: BenchmarkComparison; problems: string[] } {
  const { output, browsers, write, reviewed = REVIEWED_BENCHMARK } = options;
  const comparison: BenchmarkComparison = {};
  const problems: string[] = [];
  for (const browser of browsers) {
    const missing = RELEASES.filter((r) => !fs.existsSync(runFile(output, r, browser)));
    if (missing.length) {
      problems.push(...missing.map((r) => `${browser}: there is no complete run with HealGuard ${r}`));
      continue;
    }
    const runs = Object.fromEntries(
      RELEASES.map((r) => [r, readJson<RunResults>(runFile(output, r, browser))]),
    ) as PerRelease<RunResults>;
    const found = runProblems(browser, runs, output);
    problems.push(...found);
    if (!found.length) comparison[browser] = compareRuns(runs);
  }
  writeJson(path.join(output, 'release-comparison.json'), comparison);
  if (problems.length) return { comparison, problems };

  if (write) {
    writeJson(reviewed.json, comparison);
    writeText(reviewed.markdown, benchmarkMarkdown(comparison));
  }
  if (!fs.existsSync(reviewed.json) || !fs.existsSync(reviewed.markdown)) {
    return { comparison, problems: ['there is no reviewed comparison yet: run with --write and review it'] };
  }
  const stored = readJson<BenchmarkComparison>(reviewed.json);
  for (const browser of browsers) {
    const [now, before] = [comparison[browser], stored[browser]];
    const parts = Object.keys(now ?? {}) as (keyof BrowserComparison)[];
    const changed = parts.filter((p) => p !== 'platform' && !same(now?.[p], before?.[p]));
    const where =
      before && now && before.platform !== now.platform
        ? ` (reviewed on ${before.platform}, this run is from ${now.platform})`
        : '';
    problems.push(...changed.map((p) => `${browser}: "${p}" is not what was reviewed${where}`));
  }
  if (fs.readFileSync(reviewed.markdown, 'utf8').replaceAll('\r\n', '\n') !== benchmarkMarkdown(stored)) {
    problems.push('the reviewed report does not belong to the reviewed numbers');
  }
  return { comparison, problems };
}
