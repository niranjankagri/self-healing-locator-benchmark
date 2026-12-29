import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { collectLiveProposals } from './adapters/healenium/live.ts';
import { baselineDifferences, baselineFiles, recordBaseline } from './baseline/recorder.ts';
import { acceptVerdicts, gateProblems, reviewProblems } from './benchmark/gates.ts';
import { runPerformance } from './benchmark/performance.ts';
import { launch, runBenchmark, type RunOptions } from './benchmark/runner.ts';
import { COMMANDS, parseCli, USAGE, UsageError, type CliOptions, type Command } from './cli-options.ts';
import { STATUS } from './comparison/model.ts';
import { extractReference, loadReference, REFERENCE_FILE } from './comparison/reference.ts';
import { comparisonMarkdown } from './comparison/report.ts';
import { DEFAULT_SUBMISSION, evaluateSubmission, SubmissionError } from './comparison/submission.ts';
import { DATASET_DIRS, fromRoot, LIVE_PROPOSALS } from './configuration/config.ts';
import type { DatasetName, RunResults } from './models/types.ts';
import { buildSite, publishResults } from './reporting/build.ts';
import { evaluate } from './reporting/evaluate.ts';
import { consoleSummary } from './reporting/markdown.ts';
import { serveSite } from './reporting/serve.ts';
import { loadCases } from './scenarios/loader.ts';
import { validateDatasets } from './scenarios/validator.ts';
import { writeJson, writeText } from './utilities/files.ts';
import { log } from './utilities/logger.ts';

/** Prints every problem and returns the exit code. */
function report(problems: string[], ok: string): number {
  for (const problem of problems) log.error(problem);
  if (problems.length) log.error(`${problems.length} problem(s) found`);
  else log.info(ok);
  return problems.length ? 1 : 0;
}

function validate(): number {
  const { problems, counts } = validateDatasets();
  return report(
    problems,
    `datasets are valid: ${Object.entries(counts)
      .map(([k, v]) => `${k} ${v}`)
      .join(', ')}`,
  );
}

async function record(options: CliOptions): Promise<number> {
  const names = (Object.keys(DATASET_DIRS) as DatasetName[]).filter((d) => options.datasets.includes(d));
  const browser = await launch(options.browser, options.headless);
  const problems: string[] = [];
  try {
    for (const name of names) {
      const target = options.check
        ? baselineFiles(name, path.join(options.output, 'baseline-check'))
        : baselineFiles(name);
      const { lookups } = await recordBaseline(browser, loadCases(name).cases, target, options.workers);
      log.info('baseline recorded', { dataset: name, lookups });
      if (options.check) problems.push(...baselineDifferences(baselineFiles(name), target));
    }
  } finally {
    await browser.close();
  }
  return report(
    problems,
    options.check ? 'the committed baselines match the original release' : 'baselines written',
  );
}

/** Stores, prints and gates one run. Partial runs get their own file, so they never pass for a complete one. */
function finish(run: RunResults, options: CliOptions): number {
  const { mode, browser } = run.manifest;
  const name = options.complete ? `${mode}-${browser.name}` : `partial-${mode}-${browser.name}`;
  writeJson(path.join(options.output, 'results', `${name}.json`), run);
  process.stdout.write(`${consoleSummary(evaluate(run), options.strategy)}\n`);
  if (options.accept && mode === 'recorded') acceptVerdicts(run);
  const problems = gateProblems(run, options.output, options.screenshots);
  if (options.complete) problems.push(...reviewProblems(run));
  return report(problems, 'the run is valid');
}

const runOptions = (options: CliOptions): RunOptions => ({
  datasets: options.datasets,
  browser: options.browser,
  repeats: options.repeats,
  workers: options.workers,
  headless: options.headless,
  output: options.output,
  scenario: options.scenario,
  category: options.category,
  freshBaseline: options.freshBaseline,
  screenshots: options.screenshots,
  heal: options.strategy === null || options.strategy === 'F',
  mode: 'recorded',
});

async function live(options: CliOptions): Promise<number> {
  const outcome = await collectLiveProposals(options.output, options, options.keepBackend);
  writeJson(path.join(options.output, 'results', 'live-comparison.json'), {
    provenance: outcome.proposals.provenance,
    ...outcome.comparison,
  });
  if (options.accept) {
    writeJson(fromRoot(LIVE_PROPOSALS), {
      $schema: '../schemas/healenium-proposals.schema.json',
      ...outcome.proposals,
    });
  }
  const run = await runBenchmark({
    ...runOptions(options),
    datasets: ['original', 'healenium-extended'],
    mode: 'live',
    heal: false,
    screenshots: false,
    liveCases: outcome.cases,
  });
  const code = finish(run, { ...options, screenshots: false });
  const missing = outcome.comparison.original.filter((o) => !o.live).map((o) => `${o.caseId}: no live heal`);
  const errors = outcome.comparison.extended.errors;
  if (errors) missing.push(`${errors} lookups failed in the Healenium harness`);
  return Math.max(code, report(missing, 'every recorded heal has a live counterpart'));
}

/** Verifies the artifact of the preserved run and that the committed extract is what it contains. */
function evidence(options: CliOptions): number {
  const extract = extractReference(fs.readFileSync(options.artifact ?? ''));
  if (options.accept) writeJson(REFERENCE_FILE, extract);
  const same = isDeepStrictEqual(loadReference(), JSON.parse(JSON.stringify(extract)));
  return report(
    same ? [] : ['the committed extract is not what the artifact contains'],
    'the artifact has the published checksum, and the committed extract matches it',
  );
}

function compare(options: CliOptions): number {
  let comparison;
  try {
    comparison = evaluateSubmission(options.submission ?? DEFAULT_SUBMISSION);
  } catch (error) {
    if (error instanceof SubmissionError) return report(error.problems, '');
    throw error;
  }
  const text = comparisonMarkdown(comparison);
  const folder = path.join(options.output, 'comparison');
  writeJson(path.join(folder, `${comparison.id}.json`), comparison);
  writeText(path.join(folder, `${comparison.id}.md`), text);
  if (options.accept) {
    if (comparison.status === STATUS.synthetic) {
      return report(['synthetic data is never published as a result'], '');
    }
    writeJson(fromRoot('reports', 'comparison', `${comparison.id}.json`), comparison);
    writeText(fromRoot('docs', 'EXTERNAL_COMPARISON.md'), text);
  }
  process.stdout.write(text);
  log.info(comparison.status, { scenarios: comparison.scenarios.length });
  return 0;
}

const HANDLERS: Record<Command, (options: CliOptions) => number | Promise<number>> = {
  validate,
  record,
  benchmark: async (options) =>
    options.mode === 'live' ? live(options) : finish(await runBenchmark(runOptions(options)), options),
  live,
  performance: async (options) => {
    const dataset = options.datasets.length === 1 ? (options.datasets[0] ?? 'original') : 'original';
    const results = await runPerformance({ ...options, dataset });
    writeJson(path.join(options.output, 'results', `performance-${options.browser}.json`), results);
    for (const [stage, d] of Object.entries(results.stages)) {
      if (d)
        process.stdout.write(
          `${stage}: median ${d.median.toFixed(0)} ms, p95 ${d.p95.toFixed(0)} ms, n ${d.samples}\n`,
        );
    }
    return 0;
  },
  report: (options) => {
    buildSite(options.output, fromRoot('site'));
    if (options.accept) publishResults(fromRoot('site'));
    return 0;
  },
  evidence,
  compare,
  serve: (options) => serveSite(fromRoot('site'), options.port),
  clean: (options) => {
    for (const dir of [path.resolve(options.output), fromRoot('site'), fromRoot('coverage')]) {
      // Only ever delete inside this repository
      const inside = path.relative(fromRoot(), dir);
      if (inside === '' || inside.startsWith('..') || path.isAbsolute(inside)) {
        throw new UsageError(`Refusing to delete ${dir}: it is not a folder of this project`);
      }
      fs.rmSync(dir, { recursive: true, force: true });
    }
    return 0;
  },
};

async function main(): Promise<number> {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || !argv.length) {
    process.stdout.write(USAGE);
    return argv.length ? 0 : 2;
  }
  const options = parseCli(argv);
  return HANDLERS[options.command](options);
}

try {
  process.exitCode = await main();
} catch (error) {
  if (error instanceof UsageError) {
    process.stderr.write(`${error.message}\n\nCommands: ${COMMANDS.join(', ')}. See --help.\n`);
    process.exitCode = 2;
  } else {
    log.error((error as Error).message, { stack: (error as Error).stack });
    process.exitCode = 1;
  }
}
