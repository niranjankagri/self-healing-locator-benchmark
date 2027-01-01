import { parseArgs } from 'node:util';
import { availableBuilds, FALLBACK_BUILDS } from '../src/adapters/healguard/releases.ts';
import { log } from '../src/utilities/logger.ts';
import { compareFallbacks } from '../src/versions/fallbacks.ts';

/** Asks whose button strict `resolve()` returns after rows changed. Also asks the merged fix if its folder is set. */
const { values } = parseArgs({
  options: {
    output: { type: 'string', default: 'output' },
    write: { type: 'boolean', default: false },
  },
});
const builds = availableBuilds(FALLBACK_BUILDS);
const { results, problems } = await compareFallbacks({ ...values, builds });
for (const problem of problems) log.error(problem);
if (!problems.length)
  log.info('the fallback results are what was reviewed', {
    attempts: results.attempts.length,
    heals: results.heals.length,
    builds: builds.join(', '),
  });
process.exitCode = problems.length ? 1 : 0;
