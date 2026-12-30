import fs from 'node:fs';
import { sha256Bytes, writeText } from '../utilities/files.ts';
import { isControl } from './controls.ts';
import { problem, schemaProblems } from './importer.ts';
import { STATUS, type Comparison, type Problem, type PublicSummary } from './model.ts';
import { publicMarkdown } from './report.ts';
import { publicSummary } from './summary.ts';

/** The exact files a publication would write, and one checksum for both, which the reviewer passes on. */
export interface PublicFiles {
  json: string;
  markdown: string;
  checksum: string;
}

export function publicFiles(c: Comparison): PublicFiles {
  const summary = publicSummary(c);
  const json = `${JSON.stringify(summary, null, 2)}\n`;
  const markdown = publicMarkdown(summary);
  return { json, markdown, checksum: sha256Bytes(Buffer.from(json + markdown)) };
}

const PERSONAL: [string, RegExp][] = [
  ['an email address', /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/],
  ['a home folder', /(?:\/home\/|\/Users\/|[A-Za-z]:[\\/]+Users[\\/]+)[^\s"\\/]+/i],
  ['an absolute Windows path', /(?<![A-Za-z])[A-Za-z]:[\\/](?!\/)/],
  ['a file URL', /file:\/\//i],
];

/** Every text in a JSON value, keys included, without JSON's escaping. */
function texts(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, v]) => [key, ...texts(v)]);
}

/** Everything the external side contributed as text, with the folder it came from. */
function privateTexts(c: Comparison, folder: string): string[] {
  if (!c.external) return [];
  const { submission: s, rows, controls } = c.external;
  const ofPlan = [...s.mapping, ...s.outOfScope, ...s.confirmed].map((entry) => ({
    reason: '',
    basis: '',
    ...entry,
  }));
  const ofRows = [...rows, ...controls].flatMap(({ entry: e }) => [
    e.step?.journey,
    isControl(e) ? e.step?.review : null,
    e.nativeId,
    e.caller,
    e.originalLocator,
    e.proposedLocator,
    e.recorded?.name,
    e.checked?.name,
    ...e.reasons,
  ]);
  return [
    folder,
    s.id,
    s.evaluator,
    s.executedAt,
    s.receivedAt,
    s.baseline,
    s.tool?.name,
    s.tool?.commit,
    ...Object.values(s.environment ?? {}),
    s.raw?.file,
    s.raw?.sha256,
    ...ofPlan.flatMap((p) => ['externalId' in p ? p.externalId : null, p.reason, p.basis]),
    ...ofRows,
  ].filter((v) => typeof v === 'string');
}

const plain = (text: string): string => text.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Looks for anything private in the final texts. The summary is built from allowed fields only; this is the second,
 * independent check. Text that the benchmark publishes anyway is no secret, so `known` is left out.
 */
export function publicationProblems(
  files: Pick<PublicFiles, 'json' | 'markdown'>,
  secrets: string[],
  known: Pick<PublicFiles, 'json' | 'markdown'>,
): Problem[] {
  const parsed: unknown = JSON.parse(files.json);
  const problems = schemaProblems(parsed, 'public-summary.schema.json');
  const outputs = { 'the JSON summary': texts(parsed).join('\n'), 'the Markdown summary': files.markdown };
  const open = plain([...texts(JSON.parse(known.json)), known.markdown].join('\n'));
  // Shorter texts occur everywhere; the allowed fields keep them out
  const hidden = secrets.map(plain).filter((s) => s.length > 2 && !open.includes(s));
  for (const [name, text] of Object.entries(outputs)) {
    for (const [what, pattern] of PERSONAL) {
      if (pattern.test(text)) problems.push(problem(`${name} contains ${what}`));
    }
    const searched = plain(text);
    if (hidden.some((s) => searched.includes(s))) {
      problems.push(problem(`${name} contains text of the external submission`));
    }
  }
  return problems;
}

/** The published files belong together, hold only allowed fields and are the waiting state until a result exists. */
export function publishedProblems(
  files: Pick<PublicFiles, 'json' | 'markdown'>,
  waiting: Comparison,
): Problem[] {
  const expected = publicFiles(waiting);
  const problems = publicationProblems(files, [], expected);
  if (problems.length) return problems;
  const summary = JSON.parse(files.json) as PublicSummary;
  if (files.markdown !== publicMarkdown(summary)) {
    problems.push(problem('the published Markdown is not made from the published JSON'));
  }
  if (summary.synthetic) problems.push(problem('the published summary is synthetic'));
  if (summary.status === STATUS.awaiting && files.json !== expected.json) {
    problems.push(problem('the published waiting state is not the one of the tracked example'));
  }
  return problems;
}

export interface Targets {
  json: string;
  markdown: string;
}

/**
 * Writes the public summary, or nothing. Real results need the checksum of the files the reviewer has read, so what is
 * published is exactly what was reviewed.
 */
export function publish(
  c: Comparison,
  waiting: Comparison,
  options: { folder: string; reviewed: string | null; targets: Targets },
): Problem[] {
  if (c.synthetic) return [problem('synthetic data is never published as a result')];
  if (c.external?.submission.baseline === 'last-recorded') {
    return [problem('the last-recorded baseline explains a difference and is never published as the result')];
  }
  if (c.status === STATUS.incomplete)
    return [problem('nothing could be compared, so there is no result to publish')];
  const files = publicFiles(c);
  const problems = publicationProblems(files, privateTexts(c, options.folder), publicFiles(waiting));
  if (c.external && options.reviewed !== files.checksum) {
    problems.push(
      problem('publishing needs --reviewed with the checksum of the public summary that a person has read'),
    );
  }
  if (problems.length) return problems;
  const { targets } = options;
  const before = fs.existsSync(targets.json) ? fs.readFileSync(targets.json, 'utf8') : null;
  if (!c.external && before !== null && (JSON.parse(before) as PublicSummary).status === STATUS.compared) {
    return [problem('published results exist: the waiting state cannot replace them')];
  }
  writeText(targets.json, files.json);
  try {
    writeText(targets.markdown, files.markdown);
  } catch (error) {
    // Both files or none
    if (before === null) fs.rmSync(targets.json, { force: true });
    else writeText(targets.json, before);
    throw error;
  }
  return [];
}
