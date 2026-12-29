import fs from 'node:fs';
import path from 'node:path';
import { fromRoot } from '../configuration/config.ts';
import { writeJson, writeText } from '../utilities/files.ts';
import { problem, SubmissionError } from './importer.ts';
import type { Comparison, Problem } from './model.ts';
import { publicFiles, publish, type Targets } from './publish.ts';
import { detailedMarkdown, shortSummary } from './report.ts';
import { DEFAULT_SUBMISSION, evaluateSubmission, isPrivatePlace, isPublicFolder } from './submission.ts';
import { PUBLIC_ID } from './summary.ts';

export const PUBLISHED: Targets = {
  json: fromRoot('reports', 'comparison', `${PUBLIC_ID}.json`),
  markdown: fromRoot('docs', 'EXTERNAL_COMPARISON.md'),
};

export interface CompareOptions {
  submission: string | null;
  output: string;
  accept: boolean;
  reviewed: string | null;
  targets?: Targets;
}
export interface CompareResult {
  code: number;
  /** Lines for the console. For a private folder they never quote the submission. */
  output: string;
  errors: string[];
}

/** Files a private comparison leaves beside the submission. */
const LOCAL = [
  'comparison.json',
  'comparison.md',
  'public-summary.json',
  'public-summary.md',
  'problems.json',
];

const line = (p: Problem, text: string): string => (p.row === null ? text : `row ${p.row}: ${text}`);

/** Unexpected errors can quote a path or a piece of the file, so a private folder gets a fixed text. */
const problemsOf = (error: unknown): Problem[] =>
  error instanceof SubmissionError
    ? error.problems
    : [
        problem(
          'the submission could not be read or its comparison not be written',
          (error as Error).message,
        ),
      ];

/** Compares and writes everything that belongs to one import. Problems are thrown. */
function compareFolder(folder: string, target: string, open: boolean, options: CompareOptions): string {
  const comparison: Comparison = evaluateSubmission(folder);
  const files = publicFiles(comparison);
  const text = detailedMarkdown(comparison);
  const name = open ? comparison.id : 'comparison';
  writeJson(path.join(target, `${name}.json`), comparison);
  writeText(path.join(target, `${name}.md`), text);
  if (!open) {
    writeText(path.join(target, 'public-summary.json'), files.json);
    writeText(path.join(target, 'public-summary.md'), files.markdown);
  }
  if (options.accept) {
    const problems = publish(comparison, evaluateSubmission(DEFAULT_SUBMISSION), {
      folder,
      reviewed: options.reviewed,
      targets: options.targets ?? PUBLISHED,
    });
    if (problems.length) throw new SubmissionError(problems);
  }
  return open ? text : shortSummary(comparison, files.checksum);
}

export function runCompare(options: CompareOptions): CompareResult {
  const folder = path.resolve(options.submission ?? DEFAULT_SUBMISSION);
  const open = isPublicFolder(folder);
  // Never the output folder for private data: CI uploads that one
  const target = open ? path.join(options.output, 'comparison') : path.join(folder, 'comparison');
  const local = !open && fs.existsSync(folder) && isPrivatePlace(folder);
  try {
    // Results of an earlier import must not be taken for those of a failed one
    if (local) for (const file of LOCAL) fs.rmSync(path.join(target, file), { force: true });
    return { code: 0, output: compareFolder(folder, target, open, options), errors: [] };
  } catch (error) {
    const problems = problemsOf(error);
    const errors = problems.map((p) => line(p, open ? p.detail : p.message));
    try {
      if (local) writeJson(path.join(target, 'problems.json'), problems);
    } catch {
      errors.push('the details could not be written beside the submission');
    }
    return { code: 1, output: '', errors };
  }
}
