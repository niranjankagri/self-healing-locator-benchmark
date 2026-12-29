import fs from 'node:fs';
import path from 'node:path';
import { ApplicationServer } from '../../application/server.ts';
import { fromRoot, LIVE_PROPOSALS, type Settings } from '../../configuration/config.ts';
import type { CaseInput, HealeniumCandidate } from '../../models/types.ts';
import {
  casesFromProposals,
  depotLookups,
  loadCases,
  type LiveProposal,
  type LiveProposalFile,
} from '../../scenarios/loader.ts';
import { readJson, writeJson } from '../../utilities/files.ts';
import { log } from '../../utilities/logger.ts';
import { maven, run } from '../../utilities/process.ts';
import { parseSeleniumBy, toSeleniumBy } from './locators.ts';
import { checkoutUpstream, copyProblems } from './upstream.ts';

const COMPOSE = ['compose', '-f', 'infrastructure/docker-compose.yml'];

const SAVED_REFERENCES =
  "select substring(class_name from '[^.]+$') as page_object, method_name, locator from healenium.selector order by create_date";

interface UpstreamHeal {
  test: string;
  pageObject: string;
  locator: string;
  healedTo: string;
  score: number;
  runnerUp: number | null;
  decision: string;
  candidates: HealeniumCandidate[];
}

export interface LiveComparison {
  /** The 18 reviewed heals, recorded against live. */
  original: {
    caseId: string;
    method: string;
    recorded: { healedTo: string; score: number; runnerUp: number | null };
    live: { healedTo: string; score: number; runnerUp: number | null } | null;
    sameElement: boolean;
    sameScores: boolean;
  }[];
  /** Heals the live run made that nobody has reviewed: they have no ground truth and are only listed. */
  unreviewed: { method: string; locator: string; healedTo: string; score: number }[];
  extended: {
    lookups: number;
    healed: number;
    notHealed: number;
    errors: number;
    changedSinceRecording: string[] | null;
  };
}

export interface LiveOutcome {
  cases: { original: CaseInput[]; 'healenium-extended': CaseInput[] };
  comparison: LiveComparison;
  proposals: LiveProposalFile;
}

const heal = (h: UpstreamHeal) => ({ healedTo: h.healedTo, score: h.score, runnerUp: h.runnerUp });

/** Finds the live counterpart of each recorded heal and lists what changed. */
export function compareOriginal(
  recorded: CaseInput[],
  journal: UpstreamHeal[],
): { cases: CaseInput[]; comparison: Pick<LiveComparison, 'original' | 'unreviewed'> } {
  const cases: CaseInput[] = [];
  const original = recorded.map((c) => {
    const live = journal.find(
      (h) =>
        h.test === c.healenium?.upstreamTest &&
        h.pageObject === c.pageObjectMethod &&
        h.locator === toSeleniumBy(c.originalLocator),
    );
    const before = {
      healedTo: toSeleniumBy(c.proposedLocator),
      score: c.healenium?.score ?? 0,
      runnerUp: c.healenium?.runnerUp ?? null,
    };
    if (live) {
      cases.push({
        ...c,
        proposedLocator: parseSeleniumBy(live.healedTo),
        proposalSource: 'healenium-live',
        healenium: {
          score: live.score,
          runnerUp: live.runnerUp,
          candidates: live.candidates,
          upstreamDecision: live.decision,
          upstreamTest: live.test,
        },
      });
    }
    return {
      caseId: c.id,
      method: c.pageObjectMethod,
      recorded: before,
      live: live ? heal(live) : null,
      sameElement: live?.healedTo === before.healedTo,
      sameScores: live?.score === before.score && live.runnerUp === before.runnerUp,
    };
  });
  const known = new Set(
    recorded.map((c) =>
      [c.pageObjectMethod, toSeleniumBy(c.originalLocator), toSeleniumBy(c.proposedLocator)].join('|'),
    ),
  );
  const unreviewed = new Map<string, LiveComparison['unreviewed'][number]>();
  for (const h of journal) {
    const key = [h.pageObject, h.locator, h.healedTo].join('|');
    if (!known.has(key)) {
      unreviewed.set(key, { method: h.pageObject, locator: h.locator, healedTo: h.healedTo, score: h.score });
    }
  }
  return { cases, comparison: { original, unreviewed: [...unreviewed.values()] } };
}

/** Lookups whose live proposal is not the recorded one, or null when nothing was recorded yet. */
export function changedProposals(live: LiveProposal[], recorded: LiveProposal[] | null): string[] | null {
  if (!recorded) return null;
  const before = new Map(recorded.map((p) => [p.lookupId, p]));
  return live
    .filter(
      (p) => before.get(p.lookupId)?.healedTo !== p.healedTo || before.get(p.lookupId)?.score !== p.score,
    )
    .map((p) => p.lookupId);
}

/** Runs the upstream project's own suite, unchanged, and returns its heal journal. */
async function runUpstreamSuite(output: string): Promise<UpstreamHeal[]> {
  const dir = checkoutUpstream();
  const problems = copyProblems();
  if (problems.length) throw new Error(problems.join('; '));
  log.info('running the upstream Selenium and Healenium suite');
  const [command, args] = maven(['-B', '-ntp', 'verify']);
  await run(command, args, { cwd: dir, logFile: path.join(output, 'live', 'upstream-suite.log') });
  const journal = path.join(dir, 'target', 'healing', 'heals.json');
  fs.copyFileSync(journal, path.join(output, 'live', 'upstream-heals.json'));
  return readJson<UpstreamHeal[]>(journal);
}

/** Runs the Java harness on this benchmark's own pages and returns what Healenium proposed. */
async function runHarness(output: string, settings: Settings): Promise<LiveProposalFile> {
  const app = await ApplicationServer.start('depot');
  try {
    const lookups = path.resolve(output, 'live', 'lookups.json');
    const result = path.resolve(output, 'live', 'harness-result.json');
    fs.rmSync(result, { force: true });
    writeJson(
      lookups,
      depotLookups().map(({ lookupId, page, setup, ready, originalLocator }) => ({
        lookupId,
        page,
        setup,
        ready: ready ?? null,
        originalLocator,
      })),
    );
    log.info('running the Healenium harness', { lookups: depotLookups().length });
    const [command, args] = maven([
      '-B',
      '-ntp',
      'verify',
      `-Dbench.baseUrl=${app.baseUrl}`,
      `-Dbench.lookups=${lookups}`,
      `-Dbench.output=${result}`,
      `-Dheadless=${settings.headless}`,
      `-Dhlm.server.url=${settings.healeniumUrl}`,
      `-Dhlm.imitator.url=${settings.imitatorUrl}`,
    ]);
    await run(command, args, {
      cwd: fromRoot('live', 'harness'),
      logFile: path.join(output, 'live', 'harness.log'),
    });
    const { browser, proposals } = readJson<{ browser: string; proposals: LiveProposal[] }>(result);
    return {
      version: '1.0.0',
      provenance: {
        recordedAt: new Date().toISOString(),
        healeniumWeb: '3.7.0',
        hlmBackend: '4.0.0',
        selectorImitator: '1.6',
        browser,
        scoreCap: 0.5,
        recoveryTries: 1,
      },
      proposals,
    };
  } finally {
    await app.stop();
  }
}

/** Starts the backend with an empty database, collects fresh proposals from both suites and stops the backend again. */
export async function collectLiveProposals(
  output: string,
  settings: Settings,
  keepBackend: boolean,
): Promise<LiveOutcome> {
  const docker = (name: string, ...args: string[]): Promise<void> =>
    run('docker', [...COMPOSE, ...args], {
      cwd: fromRoot(),
      logFile: path.join(output, 'live', `backend-${name}.log`),
    });
  // Learned locators of an earlier run would change the answers
  await docker('reset', 'down', '-v');
  try {
    log.info('starting the Healenium backend');
    await docker('up', 'up', '-d', '--wait', '--wait-timeout', '180');
    const journal = await runUpstreamSuite(output);
    // Which references Healenium saved per calling method: the evidence behind the torque wrench analysis
    await docker(
      'references',
      'exec',
      '-T',
      'postgres-db',
      'psql',
      '-U',
      'healenium_user',
      '-d',
      'healenium',
      '-c',
      SAVED_REFERENCES,
    );
    const proposals = await runHarness(output, settings);
    const original = compareOriginal(loadCases('original').cases, journal);
    const recordedFile = fromRoot(LIVE_PROPOSALS);
    const recorded = fs.existsSync(recordedFile) ? readJson<LiveProposalFile>(recordedFile).proposals : null;
    const count = (status: LiveProposal['status']): number =>
      proposals.proposals.filter((p) => p.status === status).length;
    return {
      cases: {
        original: original.cases,
        'healenium-extended': casesFromProposals(proposals.proposals, 'healenium-live'),
      },
      proposals,
      comparison: {
        ...original.comparison,
        extended: {
          lookups: proposals.proposals.length,
          healed: count('healed'),
          notHealed: count('not-healed'),
          errors: count('error'),
          changedSinceRecording: changedProposals(proposals.proposals, recorded),
        },
      },
    };
  } finally {
    await docker('logs', 'logs', '--no-color', '--tail', '200').catch((error: Error) =>
      log.warn(error.message),
    );
    if (!keepBackend) await docker('down', 'down', '-v');
  }
}
