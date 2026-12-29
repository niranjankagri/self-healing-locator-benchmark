import fs from 'node:fs';
import path from 'node:path';
import { fromRoot, ROOT, UPSTREAM } from '../configuration/config.ts';
import { loadCases, loadTruths } from '../scenarios/loader.ts';
import { readJson, sha256Bytes } from '../utilities/files.ts';
import { compareResults, type ComparisonInput } from './compare.ts';
import { parseExternal, problem, schemaProblems, SubmissionError } from './importer.ts';
import { isHealGuard, type Comparison, type Problem, type Reference, type Submission } from './model.ts';
import { datasetProblems, loadReference } from './reference.ts';
import { resolveRows } from './resolve.ts';

/** The tracked example. It describes the evaluation and never holds results. */
export const DEFAULT_SUBMISSION = fromRoot('evaluations', 'healguard-original-18');
const FIXTURES = fromRoot('tests', 'fixtures', 'external');
const PRIVATE = fromRoot('private');

/** True for `dir` itself and everything below it. Links are followed, so they cannot hide the real place. */
function isInside(dir: string, target: string): boolean {
  const real = (p: string): string => (fs.existsSync(p) ? fs.realpathSync.native(p) : path.resolve(p));
  const relative = path.relative(real(dir), real(target));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Tracked folders hold only text that is public already. Everything else is treated as private. */
export const isPublicFolder = (folder: string): boolean =>
  isInside(DEFAULT_SUBMISSION, folder) || isInside(FIXTURES, folder);

/** Inside this repository, only the ignored folder may hold external files or anything made from them. */
export const isPrivatePlace = (folder: string): boolean =>
  isInside(PRIVATE, folder) || !isInside(ROOT, folder);

function provenanceProblems(submission: Submission, folder: string): Problem[] {
  const problems: Problem[] = [];
  const { repository, commit } = UPSTREAM.healenium;
  const about = ['evaluator', 'executedAt', 'tool'] as const;
  if (submission.subject.repository !== repository || submission.subject.commit !== commit) {
    problems.push(problem(`the evaluation must be about ${repository} at ${commit}`));
  }
  if (isPublicFolder(folder) && submission.origin === 'external' && submission.raw) {
    problems.push(problem('external results do not belong in a tracked folder: move them to private/'));
  }
  if (submission.raw) {
    for (const field of about) {
      if (!submission[field]) problems.push(problem(`${field} is missing: a result needs its origin`));
    }
    // Invented data may name anything; the reports then do not call it HealGuard
    const { origin, tool } = submission;
    if (origin === 'external' && tool && !isHealGuard(tool.name)) {
      const message = 'the tool of the submission is not HealGuard';
      problems.push(problem(message, `${message}: ${tool.name}`));
    }
  } else if (
    [...about, 'environment' as const].some((field) => submission[field]) ||
    [submission.mapping, submission.outOfScope, submission.confirmed].some((list) => list.length)
  ) {
    problems.push(problem('the submission has details of an evaluation, but no raw file'));
  }
  return problems;
}

function readExternal(
  folder: string,
  submission: Submission,
  reference: Reference,
  cases: ComparisonInput['cases'],
): ComparisonInput['external'] {
  if (!submission.raw) return null;
  // The schema allows a plain file name only, so the raw file is always inside the submission folder
  const full = path.join(folder, submission.raw.file);
  if (!fs.existsSync(full)) throw new SubmissionError([problem('the raw file is missing')]);
  const actual = sha256Bytes(fs.readFileSync(full));
  if (actual !== submission.raw.sha256) {
    const message = 'the raw file does not have the checksum of the submission: it was changed';
    throw new SubmissionError([problem(message, `${message}. Its checksum is ${actual}`)]);
  }
  const { format, toolName, toolVersion, entries } = parseExternal(readJson(full));
  const problems: Problem[] = [];
  if (toolName !== null && submission.origin === 'external' && !isHealGuard(toolName)) {
    const message = 'the raw file names a tool that is not HealGuard';
    problems.push(problem(message, `${message}: ${toolName}`));
  }
  if (toolVersion !== null && toolVersion !== submission.tool?.version) {
    problems.push(problem('the raw file and the submission name different HealGuard versions'));
  }
  if (!entries.length) problems.push(problem('the raw file has no results'));
  const resolved = resolveRows(entries, cases, reference.scenarios, submission);
  problems.push(...resolved.problems);
  if (problems.length) throw new SubmissionError(problems);
  return { format, rows: resolved.rows };
}

/** Validates a submission folder and compares it with the preserved run. */
export function evaluateSubmission(folder: string): Comparison {
  if (!isPrivatePlace(folder) && !isPublicFolder(folder)) {
    throw new SubmissionError([problem('inside this repository, external files belong in private/')]);
  }
  const value = readJson<Submission>(path.join(folder, 'submission.json'));
  const invalid = schemaProblems(value, 'submission.schema.json');
  if (invalid.length) throw new SubmissionError(invalid);
  const reference = loadReference();
  const problems = [
    ...provenanceProblems(value, folder),
    ...datasetProblems(reference).map((p) => problem(p)),
  ];
  if (problems.length) throw new SubmissionError(problems);
  const { cases } = loadCases('original');
  return compareResults({
    submission: value,
    reference,
    cases,
    truths: loadTruths('original', cases),
    external: readExternal(folder, value, reference, cases),
  });
}
