import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { BROWSERS } from '../src/models/types.ts';
import { log } from '../src/utilities/logger.ts';
import { validateDatasets } from '../src/scenarios/validator.ts';

/**
 * Prepares a fresh checkout: installs the browsers of the pinned Playwright and checks the datasets.
 * Usage: npm run setup [-- chromium firefox webkit] (default: chromium). Set CI to install Linux system packages too.
 */
const wanted = process.argv.slice(2);
const unknown = wanted.filter((b) => !(BROWSERS as readonly string[]).includes(b));
if (unknown.length) {
  log.error(`Unknown browser: ${unknown.join(', ')}. Use ${BROWSERS.join(', ')}`);
  process.exit(2);
}
const browsers = wanted.length ? wanted : ['chromium'];
const playwright = createRequire(import.meta.url).resolve('@playwright/test/cli');
const dependencies = process.env.CI && process.platform === 'linux' ? ['--with-deps'] : [];
execFileSync(process.execPath, [playwright, 'install', ...dependencies, ...browsers], { stdio: 'inherit' });

const { problems, counts } = validateDatasets();
for (const problem of problems) log.error(problem);
log.info('setup finished', { browsers, datasets: counts });

/** Live mode needs more, but the recorded benchmark does not, so a missing tool is only mentioned. */
for (const [tool, args] of [
  ['docker', ['--version']],
  ['java', ['-version']],
] as const) {
  try {
    execFileSync(tool, args, { stdio: 'ignore' });
  } catch {
    log.warn(`${tool} was not found; it is only needed for npm run benchmark:live`);
  }
}
process.exitCode = problems.length ? 1 : 0;
