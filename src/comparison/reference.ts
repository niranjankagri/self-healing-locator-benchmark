import { isDeepStrictEqual } from 'node:util';
import { fromRoot, PRESERVED_RUN } from '../configuration/config.ts';
import type { IdentityResult, RunResults } from '../models/types.ts';
import { datasetFiles, loadCases, loadTruths } from '../scenarios/loader.ts';
import { readJson, sha256, sha256Bytes } from '../utilities/files.ts';
import { readZip } from '../utilities/zip.ts';
import type { Reference, ReferenceScenario } from './model.ts';

export const REFERENCE_FILE = fromRoot('evaluations', 'healguard-original-18', 'reference.json');
const RESULTS = 'results/recorded-chromium.json';
const RAW = 'raw/recorded-chromium.jsonl';

const datasetChecksums = (): Reference['dataset'] => {
  const [cases = '', groundTruth = ''] = datasetFiles('original');
  return { cases: sha256(cases), groundTruth: sha256(groundTruth) };
};

function scenario(run: RunResults, id: string): ReferenceScenario {
  const executions = run.executions.filter((e) => e.caseId === id);
  const [first] = executions;
  if (!first?.identity || !first.effect || executions.length !== run.manifest.repeats) {
    throw new Error(`${id}: the run has no complete result`);
  }
  const answer = (i: IdentityResult | null): unknown => i && [i.verdict, i.kind, i.reasons, i.score];
  if (!executions.every((e) => isDeepStrictEqual(answer(e.identity), answer(first.identity)))) {
    throw new Error(`${id}: the repeats of the run do not agree`);
  }
  const { verdict, kind, reasons, score, baseline, actual } = first.identity;
  const { status, verdict: effect, reasons: effectReasons } = first.effect;
  return {
    scenarioId: id,
    verdict,
    kind,
    reasons,
    score,
    effect: { status, verdict: effect, reasons: effectReasons },
    baseline,
    actual,
  };
}

/** Checks the downloaded artifact against its published checksum and extracts the original scenarios. */
export function extractReference(archive: Buffer, expected: typeof PRESERVED_RUN = PRESERVED_RUN): Reference {
  const actual = sha256Bytes(archive);
  if (actual !== expected.artifact.sha256) {
    throw new Error(`The artifact has checksum ${actual}, expected ${expected.artifact.sha256}`);
  }
  const files = readZip(archive);
  const read = (name: string): Buffer => {
    const file = files.get(name);
    if (!file) throw new Error(`The artifact has no ${name}`);
    return file();
  };
  const results = read(RESULTS);
  const run = JSON.parse(results.toString('utf8')) as RunResults;
  const { manifest } = run;
  if (manifest.commit !== expected.commit) {
    throw new Error(`The artifact was made at ${manifest.commit}, expected ${expected.commit}`);
  }
  const dataset = datasetChecksums();
  if (manifest.datasets.find((d) => d.name === 'original')?.sha256 !== dataset.cases) {
    throw new Error('The original cases have changed since the run');
  }
  const { cases } = loadCases('original');
  const ids = new Set(cases.map((c) => c.id));
  // The audit works on copies, so the labels in the artifact are the ones that were in the dataset
  const used = run.truths.filter((t) => ids.has(t.caseId));
  if (!isDeepStrictEqual(used, loadTruths('original', cases))) {
    throw new Error('The original ground truth has changed since the run');
  }
  return {
    schemaVersion: '1.0.0',
    run: {
      url: expected.url,
      commit: expected.commit,
      startedAt: manifest.startedAt,
      finishedAt: manifest.finishedAt,
      browser: manifest.browser,
      repeats: manifest.repeats,
      node: manifest.node,
      platform: manifest.platform,
      dependencies: manifest.dependencies,
    },
    artifact: expected.artifact,
    files: [RESULTS, RAW].map((path) => {
      const data = read(path);
      return { path, bytes: data.length, sha256: sha256Bytes(data) };
    }),
    dataset,
    scenarios: cases.map((c) => scenario(run, c.id)),
  };
}

export const loadReference = (): Reference => readJson<Reference>(REFERENCE_FILE);

/** Labels or cases that changed after the preserved run. The comparison stops, whatever the reason was. */
export function datasetProblems(reference: Reference): string[] {
  const now = datasetChecksums();
  return (['cases', 'groundTruth'] as const)
    .filter((k) => now[k] !== reference.dataset[k])
    .map((k) => `the original ${k === 'cases' ? 'cases' : 'ground truth'} changed after the preserved run`);
}
