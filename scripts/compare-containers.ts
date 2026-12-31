import { parseArgs } from 'node:util';
import { availableBuilds } from '../src/adapters/healguard/releases.ts';
import { log } from '../src/utilities/logger.ts';
import { compareContainers } from '../src/versions/containers.ts';

/** Asks HealGuard about a button whose row or form is gone. Also asks the versions of the unreleased fix whose folder is set. */
const { values } = parseArgs({
  options: {
    output: { type: 'string', default: 'output' },
    write: { type: 'boolean', default: false },
  },
});
const builds = availableBuilds();
const { results, problems } = await compareContainers({ ...values, builds });
for (const problem of problems) log.error(problem);
if (!problems.length)
  log.info('the container results are what was reviewed', {
    scenarios: results.length,
    builds: builds.join(', '),
  });
process.exitCode = problems.length ? 1 : 0;
