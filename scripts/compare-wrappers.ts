import { parseArgs } from 'node:util';
import { log } from '../src/utilities/logger.ts';
import { compareWrappers } from '../src/versions/wrappers.ts';

/** Checks a message and the panel around it with both HealGuard releases, in both modes and three browsers. */
const { values } = parseArgs({
  options: {
    repeat: { type: 'string', default: '3' },
    output: { type: 'string', default: 'output' },
    write: { type: 'boolean', default: false },
  },
});
const repeats = Number(values.repeat);
if (!Number.isInteger(repeats) || repeats < 1) throw new Error('--repeat must be a whole number above 0');
const { summary, problems } = await compareWrappers({ repeats, output: values.output, write: values.write });
for (const problem of problems) log.error(problem);
if (!problems.length)
  log.info('the wrapper results are what was reviewed', { repairs: summary.results.length });
process.exitCode = problems.length ? 1 : 0;
