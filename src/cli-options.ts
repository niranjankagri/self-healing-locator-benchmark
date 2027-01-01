import { parseArgs } from 'node:util';
import path from 'node:path';
import { ALL_BUILDS, BENCHMARK_RELEASE, type BuildId } from './adapters/healguard/releases.ts';
import { maxWorkers, RECORDED_DATASETS, settingsFromEnv, type Settings } from './configuration/config.ts';
import {
  BROWSERS,
  DATASETS,
  STRATEGIES,
  type BrowserName,
  type DatasetName,
  type StrategyId,
} from './models/types.ts';

export const COMMANDS = [
  'validate',
  'record',
  'benchmark',
  'live',
  'performance',
  'report',
  'evidence',
  'compare',
  'serve',
  'clean',
] as const;
export type Command = (typeof COMMANDS)[number];

export const USAGE = `Usage: node src/cli.ts <command> [options]

Commands
  validate      check datasets, ground truth, checksums and fixtures (no browser)
  record        record HealGuard fingerprints and behaviour on the original release
  benchmark     evaluate the recorded proposals
  live          start Healenium, collect fresh proposals and evaluate them (needs Docker, Java 21+ and Chrome)
  performance   measure how long each stage takes, one lookup at a time
  report        build the dashboard and the exports from the results in the output folder
  evidence      check the downloaded artifact of the preserved run against its checksum (needs --artifact)
  compare       compare external HealGuard results with the preserved run
  serve         serve the built dashboard on http://localhost:5190
  clean         delete the generated folders (output, site, coverage)

Options
  --scenario <id>        one case, for example HLM-11
  --dataset <name>       original | extended | holdout | healenium-extended (default: all)
  --category <name>      for example business-functionality
  --strategy <A-F>       print and run only what this strategy needs
  --browser <name>       chromium | firefox | webkit
  --healguard <version>  1.0.0 | 1.1.0 (benchmark only; 1.1.0 writes to its own folder, output/healguard-1.1.0)
  --own-baseline         that version also records the baseline (its folder ends in -own-baseline)
  --mode <name>          recorded | live (benchmark only)
  --repeat <n>           run every case n times
  --workers <n>          parallel workers (Firefox always uses one)
  --output <folder>      where results go (default: output)
  --headed               show the browser
  --headless <bool>      true | false
  --no-screenshots       skip the annotated screenshots (Chromium only)
  --fresh-baseline       record new baselines for this run (always on for Firefox and WebKit)
  --check                record: compare with the committed baselines instead of replacing them
  --accept               benchmark: store the verdicts as reviewed; live: store the proposals as recorded;
                         report: also write docs/BENCHMARK_RESULTS.md; evidence: store the extract;
                         compare: publish the reviewed summary
  --reviewed <sha256>    compare --accept: checksum of the public summary a person has read
  --artifact <zip>       evidence: the downloaded output-chromium.zip
  --submission <folder>  compare: folder with submission.json (default: evaluations/healguard-original-18)
  --against <folder>     compare: folder with the matched-state replay a last-recorded one is paired with
  --published            compare: check and show the published summary instead of comparing anything
  --port <n>             serve: port of the dashboard (default 5190)
  --keep-backend         live: leave the Healenium containers running
`;

export interface CliOptions extends Settings {
  command: Command;
  scenario: string | null;
  datasets: DatasetName[];
  /** True when every recorded dataset runs unfiltered, so the results may be published and gated. */
  complete: boolean;
  category: string | null;
  strategy: StrategyId | null;
  mode: 'recorded' | 'live';
  healguard: BuildId;
  repeats: number;
  screenshots: boolean;
  freshBaseline: boolean;
  /** Set when the baseline is recorded by the build that checks, and not by the benchmark release. */
  recordedBy?: BuildId;
  check: boolean;
  accept: boolean;
  keepBackend: boolean;
  port: number;
  artifact: string | null;
  submission: string | null;
  against: string | null;
  published: boolean;
  reviewed: string | null;
}

export class UsageError extends Error {}

function oneOf<T extends string>(name: string, value: string, allowed: readonly T[]): T {
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new UsageError(`--${name} must be one of ${allowed.join(', ')}, not "${value}"`);
}

function positive(name: string, value: string): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1)
    throw new UsageError(`--${name} must be a whole number above 0, not "${value}"`);
  return n;
}

export function parseCli(argv: string[], env: NodeJS.ProcessEnv = process.env): CliOptions {
  const defaults = settingsFromEnv(env);
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      strict: true,
      options: {
        scenario: { type: 'string' },
        dataset: { type: 'string' },
        category: { type: 'string' },
        strategy: { type: 'string' },
        browser: { type: 'string', default: defaults.browser },
        mode: { type: 'string', default: 'recorded' },
        healguard: { type: 'string', default: BENCHMARK_RELEASE },
        repeat: { type: 'string' },
        workers: { type: 'string', default: String(defaults.workers) },
        output: { type: 'string', default: defaults.output },
        port: { type: 'string', default: '5190' },
        headed: { type: 'boolean', default: false },
        headless: { type: 'string', default: String(defaults.headless) },
        'no-screenshots': { type: 'boolean', default: false },
        'fresh-baseline': { type: 'boolean', default: false },
        'own-baseline': { type: 'boolean', default: false },
        check: { type: 'boolean', default: false },
        accept: { type: 'boolean', default: false },
        'keep-backend': { type: 'boolean', default: false },
        artifact: { type: 'string' },
        submission: { type: 'string' },
        against: { type: 'string' },
        published: { type: 'boolean', default: false },
        reviewed: { type: 'string' },
      },
    });
  } catch (error) {
    throw new UsageError((error as Error).message, { cause: error });
  }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) throw new UsageError('Give exactly one command');
  const command = oneOf('command', positionals[0] ?? '', COMMANDS);
  const browser: BrowserName = oneOf('browser', values.browser, BROWSERS);
  const dataset = values.dataset === undefined ? null : oneOf('dataset', values.dataset, DATASETS);
  const strategy = values.strategy === undefined ? null : oneOf('strategy', values.strategy, STRATEGIES);
  const complete = !dataset && !values.scenario && !values.category && !strategy;
  if (values.accept && command === 'benchmark' && !complete) {
    throw new UsageError('--accept needs a complete run: leave out scenario, dataset, category and strategy');
  }
  const healguard = oneOf('healguard', values.healguard, ALL_BUILDS);
  const other = healguard !== BENCHMARK_RELEASE;
  if (other && (command !== 'benchmark' || values.mode !== 'recorded' || values.accept)) {
    throw new UsageError(`--healguard ${healguard} only works with a recorded benchmark, without --accept`);
  }
  const own = values['own-baseline'];
  if (own && !other) throw new UsageError('--own-baseline needs --healguard with another version than 1.0.0');
  if (command === 'evidence' && !values.artifact) throw new UsageError('evidence needs --artifact <zip>');
  if (values.published && (values.submission || values.against || values.accept)) {
    throw new UsageError('--published only shows what is there: leave out submission, against and accept');
  }
  return {
    ...defaults,
    command,
    browser,
    scenario: values.scenario ?? null,
    datasets: dataset ? [dataset] : RECORDED_DATASETS,
    complete,
    category: values.category ?? null,
    strategy,
    mode: oneOf('mode', values.mode, ['recorded', 'live'] as const),
    healguard,
    repeats:
      values.repeat === undefined ? (command === 'performance' ? 10 : 1) : positive('repeat', values.repeat),
    workers: maxWorkers(browser, positive('workers', values.workers)),
    // The dashboard is built from the output folder, so another release must not leave results there
    output: other
      ? path.join(values.output, `healguard-${healguard}${own ? '-own-baseline' : ''}`)
      : values.output,
    headless: !values.headed && oneOf('headless', values.headless, ['true', 'false'] as const) === 'true',
    // The evidence pictures come from Chromium; another browser would overwrite them
    screenshots: !values['no-screenshots'] && browser === 'chromium' && !other,
    freshBaseline: values['fresh-baseline'] || own || browser !== 'chromium',
    ...(own ? { recordedBy: healguard } : {}),
    check: values.check,
    accept: values.accept,
    keepBackend: values['keep-backend'],
    port: positive('port', values.port),
    artifact: values.artifact ?? null,
    submission: values.submission ?? null,
    against: values.against ?? null,
    published: values.published,
    reviewed: values.reviewed ?? null,
  };
}
