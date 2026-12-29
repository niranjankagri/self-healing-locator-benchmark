import fs from 'node:fs';
import { Ajv, type ValidateFunction } from 'ajv';
import { DATASET_DIRS, fromRoot, LIVE_PROPOSALS } from '../configuration/config.ts';
import { parseSeleniumBy } from '../adapters/healenium/locators.ts';
import type { CaseInput, GroundTruth } from '../models/types.ts';
import { listFiles, readJson, sha256 } from '../utilities/files.ts';
import { depotLookups, type CaseFile, type LiveProposalFile, type TruthFile } from './loader.ts';

interface UpstreamReview {
  reviewed: { pageObject: string; locator: string; healedTo: string; verdict: string }[];
}
interface UpstreamHeal {
  test: string;
  pageObject: string;
  locator: string;
  healedTo: string;
  score: number;
  runnerUp: number | null;
}
interface Checksums {
  frozenAt?: string;
  files: Record<string, string>;
}

function schema(name: string): ValidateFunction {
  const ajv = new Ajv({ allErrors: true, strict: false });
  return ajv.compile(readJson<object>(fromRoot('datasets', 'schemas', name)));
}

function schemaProblems(file: string, validate: ValidateFunction): string[] {
  if (validate(readJson(fromRoot(file)))) return [];
  return (validate.errors ?? []).map((e) => `${file}${e.instancePath}: ${e.message ?? 'invalid'}`);
}

/** Rules a schema cannot express: unique ids, one truth per case, and lookups that mean one thing only. */
export function consistencyProblems(cases: CaseInput[], truths: GroundTruth[]): string[] {
  const problems: string[] = [];
  const truthById = new Map(truths.map((t) => [t.caseId, t]));
  if (new Set(cases.map((c) => c.id)).size !== cases.length) problems.push('case ids are not unique');
  if (truthById.size !== truths.length) problems.push('two truths for one case');
  for (const c of cases) if (!truthById.has(c.id)) problems.push(`${c.id}: no ground truth`);
  for (const t of truths) {
    if (!cases.some((c) => c.id === t.caseId)) problems.push(`${t.caseId}: ground truth without a case`);
    if ((t.classification === 'correct') !== (t.expectedOutcome === 'accept')) {
      problems.push(`${t.caseId}: classification and expected outcome disagree`);
    }
    if (t.classification === 'correct' && !t.expectedTarget) {
      problems.push(`${t.caseId}: a correct repair needs an expected target`);
    }
  }
  const state = (c: CaseInput): string =>
    JSON.stringify([
      c.application,
      c.page,
      c.originalLocator,
      c.setup,
      c.ready,
      c.action,
      c.value,
      c.followUp,
    ]);
  const target = (c: CaseInput): string => JSON.stringify(truthById.get(c.id)?.expectedTarget);
  const first = new Map<string, CaseInput>();
  for (const c of cases) {
    const known = first.get(c.lookupId);
    if (!known) first.set(c.lookupId, c);
    else if (state(known) !== state(c) || target(known) !== target(c)) {
      problems.push(`${c.id}: lookup "${c.lookupId}" differs from ${known.id}`);
    }
  }
  return problems;
}

/** The 18 original cases must repeat the upstream recording and review exactly. */
export function upstreamProblems(cases: CaseInput[], truths: GroundTruth[]): string[] {
  const upstream = (file: string): string => fromRoot('datasets', 'healenium', 'upstream', file);
  const reviews = readJson<UpstreamReview>(upstream('approved-heals.json')).reviewed;
  const heals = readJson<UpstreamHeal[]>(upstream('heals-run-51890140092.json'));
  const same = (text: string, c: CaseInput['originalLocator']): boolean => {
    const parsed = parseSeleniumBy(text);
    return parsed.by === c.by && parsed.value === c.value;
  };
  const problems: string[] = [];
  if (cases.length !== reviews.length) {
    problems.push(`${cases.length} original cases for ${reviews.length} reviewed heals`);
  }
  for (const r of reviews) {
    const c = cases.find(
      (x) =>
        x.pageObjectMethod === r.pageObject &&
        same(r.locator, x.originalLocator) &&
        same(r.healedTo, x.proposedLocator),
    );
    if (!c) {
      problems.push(`No case for the reviewed heal ${r.pageObject} ${r.locator}`);
      continue;
    }
    const expected = r.verdict === 'approved' ? 'correct' : 'incorrect';
    if (truths.find((t) => t.caseId === c.id)?.classification !== expected) {
      problems.push(`${c.id}: the label differs from the upstream review`);
    }
    const recorded = heals.some(
      (h) =>
        h.test === c.healenium?.upstreamTest &&
        h.pageObject === r.pageObject &&
        h.healedTo === r.healedTo &&
        h.score === c.healenium.score &&
        h.runnerUp === c.healenium.runnerUp,
    );
    if (!recorded) problems.push(`${c.id}: score or runner-up is not in the upstream recording`);
  }
  return problems;
}

/** Compares files with the checksums written when they were frozen or copied. */
export function checksumProblems(manifest: string): string[] {
  const { files } = readJson<Checksums>(fromRoot(manifest));
  return Object.entries(files).flatMap(([file, expected]) => {
    if (!fs.existsSync(fromRoot(file))) return [`${file}: missing, but listed in ${manifest}`];
    return sha256(fromRoot(file)) === expected ? [] : [`${file}: changed since ${manifest} was written`];
  });
}

function fixtureProblems(cases: CaseInput[]): string[] {
  const pages = readJson<Record<string, string>>(fromRoot('fixtures', 'depot', 'pages.json'));
  const used = new Set(cases.filter((c) => c.application === 'depot').map((c) => c.page));
  const missing = [...used].filter(
    (p) =>
      !pages[p] || !['v1', 'v2'].every((r) => fs.existsSync(fromRoot('fixtures', 'depot', p, `${r}.html`))),
  );
  const unused = Object.keys(pages).filter((p) => !used.has(p));
  return [
    ...missing.map((p) => `page "${p}" has no fixtures`),
    ...unused.map((p) => `page "${p}" is not used`),
  ];
}

export interface ValidationReport {
  problems: string[];
  counts: Record<string, number>;
}

/** Everything that can be checked without a browser. The benchmark's audit checks the labels on the running pages. */
export function validateDatasets(): ValidationReport {
  const problems: string[] = [];
  const counts: Record<string, number> = {};
  const checkCases = schema('cases.schema.json');
  const checkTruths = schema('ground-truth.schema.json');
  const all: CaseInput[] = [];
  for (const [name, dir] of Object.entries(DATASET_DIRS)) {
    const broken = [
      ...schemaProblems(`${dir}/cases.json`, checkCases),
      ...schemaProblems(`${dir}/ground-truth.json`, checkTruths),
    ];
    problems.push(...broken);
    if (broken.length) continue;
    const { cases } = readJson<CaseFile>(fromRoot(dir, 'cases.json'));
    const { truths } = readJson<TruthFile>(fromRoot(dir, 'ground-truth.json'));
    counts[name] = cases.length;
    all.push(...cases);
    problems.push(...consistencyProblems(cases, truths).map((p) => `${name}: ${p}`));
    if (name === 'original') problems.push(...upstreamProblems(cases, truths));
  }
  if ((counts.extended ?? 0) < 100) problems.push('the extended dataset needs at least 100 cases');
  problems.push(...fixtureProblems(all));
  problems.push(...checksumProblems('datasets/holdout/FROZEN.json'));
  problems.push(...checksumProblems('datasets/healenium/upstream/SOURCE.json'));
  if (fs.existsSync(fromRoot(LIVE_PROPOSALS))) {
    problems.push(...schemaProblems(LIVE_PROPOSALS, schema('healenium-proposals.schema.json')));
    const { proposals } = readJson<LiveProposalFile>(fromRoot(LIVE_PROPOSALS));
    const known = new Set(depotLookups().map((c) => c.lookupId));
    if (proposals.length !== known.size || proposals.some((p) => !known.has(p.lookupId))) {
      problems.push(`${LIVE_PROPOSALS}: must hold exactly one entry per lookup of the Depot console`);
    }
    counts['healenium-extended'] = proposals.filter((p) => p.status === 'healed').length;
  }
  return { problems, counts };
}

/** The files the holdout freeze covers: its cases, its labels and its pages. */
export function holdoutFiles(): string[] {
  const { cases } = readJson<CaseFile>(fromRoot(DATASET_DIRS.holdout, 'cases.json'));
  const pages = [...new Set(cases.map((c) => c.page))].flatMap((p) =>
    listFiles(fromRoot('fixtures', 'depot', p)),
  );
  return [
    fromRoot(DATASET_DIRS.holdout, 'cases.json'),
    fromRoot(DATASET_DIRS.holdout, 'ground-truth.json'),
    ...pages,
  ];
}
