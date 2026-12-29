import fs from 'node:fs';
import path from 'node:path';
import { fromRoot, UPSTREAM } from '../configuration/config.ts';
import type { CaseInput } from '../models/types.ts';
import { loadCases, loadTruths } from '../scenarios/loader.ts';
import { readJson, sha256Bytes } from '../utilities/files.ts';
import { compareResults, type ComparisonInput } from './compare.ts';
import { mapEntries, parseExternal, schemaProblems } from './importer.ts';
import type { Comparison, Submission } from './model.ts';
import { datasetProblems, loadReference } from './reference.ts';

export const DEFAULT_SUBMISSION = fromRoot('evaluations', 'healguard-original-18');

/** A submission that cannot be used, with every problem found. */
export class SubmissionError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(problems.join('; '));
    this.problems = problems;
  }
}

/** Things a published file must not contain. The evaluator sends a clean file; this project never edits it. */
const PRIVATE: [string, RegExp][] = [
  ['a home folder', /(?:\/home\/|\/Users\/|[A-Za-z]:\\+Users\\+)[^\s"\\/]+/],
  ['an email address', /[\w.+-]+@(?!example\.)[\w-]+\.[A-Za-z]{2,}/],
];

function provenanceProblems(submission: Submission): string[] {
  const problems: string[] = [];
  const { repository, commit } = UPSTREAM.healenium;
  if (submission.subject.repository !== repository || submission.subject.commit !== commit) {
    problems.push(`the evaluation must be about ${repository} at ${commit}`);
  }
  if (submission.raw) {
    for (const field of ['evaluator', 'executedAt', 'tool'] as const) {
      if (!submission[field]) problems.push(`${field} is missing: a result needs its origin`);
    }
  } else if (submission.mapping.length || submission.outOfScope.length) {
    problems.push('mapping and outOfScope need a raw file');
  }
  return problems;
}

function readExternal(
  folder: string,
  submission: Submission,
  cases: CaseInput[],
): ComparisonInput['external'] {
  if (!submission.raw) return null;
  const { file, sha256: expected } = submission.raw;
  const full = path.join(folder, file);
  // The schema allows a plain file name only, so the raw file is always inside the submission folder
  if (!fs.existsSync(full)) throw new SubmissionError([`${file} is missing`]);
  const data = fs.readFileSync(full);
  const actual = sha256Bytes(data);
  if (actual !== expected) {
    throw new SubmissionError([`${file} has checksum ${actual}, expected ${expected}: it was changed`]);
  }
  const text = data.toString('utf8');
  const problems = PRIVATE.filter(([, pattern]) => pattern.test(text)).map(
    ([what]) => `${file} contains ${what}: ask for a file without it`,
  );
  const { format, toolVersion, entries } = parseExternal(readJson(full));
  if (toolVersion !== null && toolVersion !== submission.tool?.version) {
    problems.push(`${file} names HealGuard ${toolVersion}, the submission ${submission.tool?.version}`);
  }
  if (!entries.length) problems.push(`${file} has no results`);
  const mapped = mapEntries(entries, cases, submission);
  problems.push(...mapped.problems);
  if (problems.length) throw new SubmissionError(problems);
  return { format, byScenario: mapped.byScenario };
}

/** Validates a submission folder and compares it with the preserved run. */
export function evaluateSubmission(folder: string): Comparison {
  const value = readJson<Submission>(path.join(folder, 'submission.json'));
  const invalid = schemaProblems(value, 'submission.schema.json');
  if (invalid.length) throw new SubmissionError(invalid.map((p) => `submission.json: ${p}`));
  const reference = loadReference();
  const problems = [...provenanceProblems(value), ...datasetProblems(reference)];
  if (problems.length) throw new SubmissionError(problems);
  const { cases } = loadCases('original');
  return compareResults({
    submission: value,
    reference,
    cases,
    truths: loadTruths('original', cases),
    external: readExternal(folder, value, cases),
  });
}
