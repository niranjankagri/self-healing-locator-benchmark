import { DATASET_DIRS, fromRoot, LIVE_PROPOSALS } from '../configuration/config.ts';
import { parseSeleniumBy } from '../adapters/healenium/locators.ts';
import type { CaseInput, DatasetName, GroundTruth, HealeniumCandidate } from '../models/types.ts';
import { readJson } from '../utilities/files.ts';

export interface CaseFile {
  dataset: DatasetName;
  version: string;
  description: string;
  cases: CaseInput[];
}
export interface TruthFile {
  dataset: DatasetName;
  version: string;
  truths: GroundTruth[];
}

/** One line of the live harness: what Healenium proposed for one lookup. */
export interface LiveProposal {
  lookupId: string;
  status: 'healed' | 'not-healed' | 'error';
  healedTo: string | null;
  score: number | null;
  runnerUp: number | null;
  candidates: HealeniumCandidate[];
  elementPath: string | null;
  error: string | null;
}
export interface LiveProposalFile {
  version: string;
  provenance: Record<string, string | number>;
  proposals: LiveProposal[];
}

type FileDataset = Exclude<DatasetName, 'healenium-extended'>;

/** Files a dataset is read from; their checksums go into the manifest. */
export function datasetFiles(name: DatasetName): string[] {
  if (name === 'healenium-extended') {
    return [fromRoot(LIVE_PROPOSALS), ...datasetFiles('extended'), ...datasetFiles('holdout')];
  }
  return [fromRoot(DATASET_DIRS[name], 'cases.json'), fromRoot(DATASET_DIRS[name], 'ground-truth.json')];
}

const caseFile = (name: FileDataset): CaseFile =>
  readJson<CaseFile>(fromRoot(DATASET_DIRS[name], 'cases.json'));
const truthFile = (name: FileDataset): TruthFile =>
  readJson<TruthFile>(fromRoot(DATASET_DIRS[name], 'ground-truth.json'));

/** The first case of every lookup of the extended and holdout pages: the steps real Healenium is run on. */
export function depotLookups(): CaseInput[] {
  const seen = new Map<string, CaseInput>();
  for (const c of [...caseFile('extended').cases, ...caseFile('holdout').cases]) {
    if (c.application === 'depot' && !seen.has(c.lookupId)) seen.set(c.lookupId, c);
  }
  return [...seen.values()];
}

/** Turns real proposals into cases that differ from the synthetic ones only in who proposed the element. */
export function casesFromProposals(
  proposals: LiveProposal[],
  source: 'healenium-recorded' | 'healenium-live' = 'healenium-recorded',
): CaseInput[] {
  const lookups = new Map(depotLookups().map((c) => [c.lookupId, c]));
  return proposals.flatMap((p) => {
    const base = lookups.get(p.lookupId);
    if (!base) throw new Error(`Healenium proposal for unknown lookup "${p.lookupId}"`);
    if (p.status !== 'healed' || p.healedTo === null || p.score === null) return [];
    return [
      {
        ...base,
        id: `HEX-${p.lookupId}`,
        dataset: 'healenium-extended' as const,
        title: `Healenium's own heal: ${base.pageObjectMethod}`,
        proposedLocator: parseSeleniumBy(p.healedTo),
        proposalSource: source,
        healenium: { score: p.score, runnerUp: p.runnerUp, candidates: p.candidates },
      },
    ];
  });
}

/** Loads cases without their expected results. */
export function loadCases(name: DatasetName): CaseFile {
  if (name !== 'healenium-extended') return caseFile(name);
  const file = readJson<LiveProposalFile>(fromRoot(LIVE_PROPOSALS));
  return {
    dataset: name,
    version: file.version,
    description: 'Real Healenium proposals on the extended and holdout pages',
    cases: casesFromProposals(file.proposals),
  };
}

/**
 * Loads the expected results. For Healenium's own heals there is no hand-written label: the audit derives it by
 * comparing the healed element with the expected target of the same lookup, so the classification here is a
 * placeholder that {@link deriveTruth} always replaces.
 */
export function loadTruths(name: DatasetName, cases: CaseInput[]): GroundTruth[] {
  if (name !== 'healenium-extended') {
    const { truths } = truthFile(name);
    // A live heal may point at an element nobody reviewed, so its label is derived like the ones below
    const live = new Set(cases.filter((c) => c.proposalSource === 'healenium-live').map((c) => c.id));
    return truths.map((t) => (live.has(t.caseId) ? deriveTruth(t, false) : t));
  }
  const labelled = [...caseFile('extended').cases, ...caseFile('holdout').cases];
  const truths = new Map(
    [...truthFile('extended').truths, ...truthFile('holdout').truths].map((t) => [t.caseId, t]),
  );
  return cases.map((c) => {
    const twin = labelled.find((l) => l.lookupId === c.lookupId);
    const truth = twin && truths.get(twin.id);
    if (!truth) throw new Error(`No ground truth for lookup "${c.lookupId}"`);
    return deriveTruth({ ...truth, caseId: c.id }, false);
  });
}

/** The label of a real heal: correct exactly when the healed element is the expected element. */
export function deriveTruth(truth: GroundTruth, matchesExpected: boolean): GroundTruth {
  return {
    ...truth,
    classification: matchesExpected ? 'correct' : 'incorrect',
    expectedOutcome: matchesExpected ? 'accept' : 'reject',
    basis: 'derived',
    justification: matchesExpected
      ? 'The healed element is the expected element of this lookup.'
      : 'The healed element is not the expected element of this lookup.',
    source: 'Derived: the healed element compared with the expected target written before the run',
  };
}
