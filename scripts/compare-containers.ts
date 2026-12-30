import { parseArgs } from 'node:util';
import { log } from '../src/utilities/logger.ts';
import { compareContainers } from '../src/versions/containers.ts';

/** Asks HealGuard about a button whose row or form is gone. With HEALGUARD_CANDIDATE also the unreleased fix. */
const { values } = parseArgs({
  options: {
    output: { type: 'string', default: 'output' },
    write: { type: 'boolean', default: false },
  },
});
const candidate = Boolean(process.env.HEALGUARD_CANDIDATE);
const { results, problems } = await compareContainers({ ...values, candidate });
for (const problem of problems) log.error(problem);
if (!problems.length)
  log.info('the container results are what was reviewed', { answers: results.length, candidate });
process.exitCode = problems.length ? 1 : 0;
