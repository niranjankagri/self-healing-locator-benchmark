import { parseArgs } from 'node:util';
import { compareVersions } from '../src/versions/command.ts';
import { log } from '../src/utilities/logger.ts';

/** Compares HealGuard 1.0.0 and 1.1.0 on the recorded repairs and checks the reviewed report. */
const { values } = parseArgs({
  options: {
    repeat: { type: 'string', default: '5' },
    workers: { type: 'string', default: '4' },
    output: { type: 'string', default: 'output' },
    write: { type: 'boolean', default: false },
  },
});
const whole = (name: 'repeat' | 'workers'): number => {
  const n = Number(values[name]);
  if (Number.isInteger(n) && n > 0) return n;
  throw new Error(`--${name} must be a whole number above 0`);
};
const { summary, problems } = await compareVersions({
  repeats: whole('repeat'),
  workers: whole('workers'),
  output: values.output,
  write: values.write,
});
for (const { caseId, truth, answers } of summary?.verdictChanges ?? []) {
  process.stdout.write(`${caseId} (${truth}): ${answers['1.0.0'].verdict} -> ${answers['1.1.0'].verdict}\n`);
}
for (const problem of problems) log.error(problem);
if (summary && !problems.length)
  log.info('the comparison is what was reviewed', { cases: Object.keys(summary.verdicts).length });
process.exitCode = problems.length ? 1 : 0;
