import { isDeepStrictEqual, parseArgs } from 'node:util';
import { CANDIDATE, MERGED } from '../src/adapters/healguard/releases.ts';
import { gateProblems } from '../src/benchmark/gates.ts';
import { BROWSERS, type RunResults } from '../src/models/types.ts';
import { readJson } from '../src/utilities/files.ts';
import { runFile } from '../src/versions/benchmark-command.ts';
import { caseAnswer, healAnswer } from '../src/versions/benchmark.ts';

/**
 * Lists every answer the unreleased fix changes in complete benchmark runs, against HealGuard 1.1.0 with the baselines of
 * 1.0.0. With --own-baseline the fix also recorded its baselines, and --merged takes the fix as it was merged.
 */
const { values } = parseArgs({
  options: {
    browser: { type: 'string', multiple: true, default: ['chromium'] },
    output: { type: 'string', default: 'output' },
    'own-baseline': { type: 'boolean', default: false },
    merged: { type: 'boolean', default: false },
  },
});
const fix = values.merged ? MERGED.id : CANDIDATE.id;
const print = (line: string): void => void process.stdout.write(`${line}\n`);
for (const name of values.browser) {
  const browser = BROWSERS.find((b) => b === name);
  if (!browser) throw new Error(`Unknown browser "${name}"`);
  const [before, after] = (['1.1.0', fix] as const).map((build) => {
    const own = values['own-baseline'] && build === fix;
    const run = readJson<RunResults>(runFile(values.output, build, browser, own));
    if (run.manifest.dependencies.healguard !== build) throw new Error(`${build} did not make this run`);
    if (run.manifest.baselineBy !== (own ? build : undefined)) throw new Error(`${build}: wrong baseline`);
    const problems = gateProblems(run, values.output, false);
    if (problems.length) throw new Error(`${build}: ${problems.join('; ')}`);
    return run;
  }) as [RunResults, RunResults];
  const caseKey = (e: { caseId: string; repeat: number }): string => `${e.caseId} #${e.repeat}`;
  const healKey = (h: { dataset: string; lookupId: string; repeat: number }): string =>
    `${h.dataset}/${h.lookupId} #${h.repeat}`;
  if (
    !isDeepStrictEqual(before.executions.map(caseKey), after.executions.map(caseKey)) ||
    !isDeepStrictEqual(before.heals.map(healKey), after.heals.map(healKey))
  ) {
    throw new Error(`${browser}: the runs have other cases or lookups`);
  }
  let verdicts = 0;
  const report = (id: string, a: object, b: object, decides: string[]): void => {
    const changed = Object.keys(a).filter(
      (k) => !isDeepStrictEqual(a[k as keyof typeof a], b[k as keyof typeof b]),
    );
    if (changed.some((k) => decides.includes(k))) verdicts++;
    if (changed.length) print(`${browser} ${id}: ${changed.join(', ')}`);
  };
  before.executions.forEach((e, i) => {
    const other = after.executions[i];
    if (other) report(caseKey(e), caseAnswer(e), caseAnswer(other), ['identity', 'effect', 'payload']);
  });
  before.heals.forEach((h, i) => {
    const other = after.heals[i];
    if (other) report(`heal ${healKey(h)}`, healAnswer(h), healAnswer(other), ['status', 'element']);
  });
  print(
    `${browser}: ${before.executions.length} cases and ${before.heals.length} own heals, ${verdicts} decisions changed`,
  );
}
