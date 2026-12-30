import { parseArgs } from 'node:util';
import { BROWSERS, type BrowserName } from '../src/models/types.ts';
import { log } from '../src/utilities/logger.ts';
import { compareReleases } from '../src/versions/benchmark-command.ts';

/** Compares complete benchmark runs with HealGuard 1.0.0 and 1.1.0 and checks the reviewed report. */
const { values } = parseArgs({
  options: {
    browser: { type: 'string', multiple: true },
    output: { type: 'string', default: 'output' },
    write: { type: 'boolean', default: false },
  },
});
const browsers = (values.browser ?? [...BROWSERS]).map((name): BrowserName => {
  const known = BROWSERS.find((b) => b === name);
  if (!known) throw new Error(`--browser must be one of ${BROWSERS.join(', ')}, not "${name}"`);
  return known;
});
if (values.write && browsers.length !== BROWSERS.length) throw new Error('--write needs all browsers');

const { comparison, problems } = compareReleases({ output: values.output, browsers, write: values.write });
for (const [browser, { caseChanges, healChanges }] of Object.entries(comparison)) {
  for (const c of caseChanges) {
    const words =
      c.before === c.after ? `${c.before} (only ${c.fields.join(', ')})` : `${c.before} -> ${c.after}`;
    process.stdout.write(`${browser} ${c.caseId} (${c.truth}): ${words}\n`);
  }
  for (const h of healChanges) {
    process.stdout.write(
      `${browser} heal ${h.lookupId}: ${h.before} -> ${h.after} (${h.fields.join(', ')})\n`,
    );
  }
}
for (const problem of problems) log.error(problem);
if (!problems.length) log.info('the comparison is what was reviewed', { browsers });
process.exitCode = problems.length ? 1 : 0;
