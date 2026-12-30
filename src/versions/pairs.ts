import { isDeepStrictEqual } from 'node:util';
import {
  RELEASES,
  type Answer,
  type CaseKey,
  type Changes,
  type PairedCase,
  type PerRelease,
  type ReleaseCheck,
  type ReleaseId,
} from './types.ts';

const keyOf = (c: Pick<CaseKey, 'dataset' | 'caseId'>, repeat: number, release: ReleaseId): string =>
  JSON.stringify([c.dataset, c.caseId, repeat, release]);

const answerOf = ({ identity }: ReleaseCheck): Answer | null =>
  identity && {
    verdict: identity.verdict,
    kind: identity.kind,
    reasons: identity.reasons,
    score: identity.score,
  };

const changesOf = (a: Answer, b: Answer): Changes => ({
  verdict: a.verdict !== b.verdict,
  reasons: !isDeepStrictEqual(a.reasons, b.reasons),
  kind: a.kind !== b.kind,
  score: a.score !== b.score,
});

/** Why the two checks of one repeat cannot be compared. */
function pairProblems(name: string, checks: PerRelease<ReleaseCheck>): string[] {
  const problems: string[] = [];
  for (const release of RELEASES) {
    const { status, error, path } = checks[release];
    if (status !== 'completed') problems.push(`${name}, ${release}: ${error ?? status}`);
    else if (!path || path.before !== path.after) problems.push(`${name}, ${release}: the element moved`);
  }
  if (problems.length) return problems;
  const [a, b] = [checks['1.0.0'], checks['1.1.0']];
  if (a.path?.before !== b.path?.before) problems.push(`${name}: the releases checked different elements`);
  for (const side of ['baseline', 'actual'] as const) {
    if (!isDeepStrictEqual(a.identity?.[side], b.identity?.[side])) {
      problems.push(`${name}: the releases saw another ${side} fingerprint`);
    }
  }
  if (a.lookupId !== b.lookupId) problems.push(`${name}: the releases used different lookups`);
  return problems;
}

/**
 * Joins the checks by dataset, case and repeat and reduces them to one row per case. Every repeat has to say the
 * same: a case that does not is a problem, and no repeat is ever chosen over another.
 */
export function pairChecks(
  checks: ReleaseCheck[],
  expected: CaseKey[],
  repeats: number,
): { rows: PairedCase[]; problems: string[] } {
  const problems: string[] = [];
  const found = new Map<string, ReleaseCheck>();
  const wanted = new Set(
    expected.flatMap((c) =>
      Array.from({ length: repeats }, (_, r) => RELEASES.map((release) => keyOf(c, r + 1, release))).flat(),
    ),
  );
  for (const check of checks) {
    const key = keyOf(check, check.repeat, check.release);
    const name = `${check.caseId} (repeat ${check.repeat}), ${check.release}`;
    if (!wanted.has(key)) problems.push(`${name}: not expected`);
    else if (found.has(key)) problems.push(`${name}: checked twice`);
    else found.set(key, check);
  }

  const rows = expected.flatMap((c): PairedCase[] => {
    const before = problems.length;
    const pairs = Array.from({ length: repeats }, (_, i) => {
      const name = `${c.caseId} (repeat ${i + 1})`;
      const [a, b] = RELEASES.map((release) => found.get(keyOf(c, i + 1, release)));
      if (!a || !b) {
        problems.push(`${name}: a check is missing`);
        return null;
      }
      const pair = { '1.0.0': a, '1.1.0': b };
      if (a.lookupId !== c.lookupId) problems.push(`${name}: another lookup than the case`);
      problems.push(...pairProblems(name, pair));
      return pair;
    }).filter((p) => p !== null);
    const [first] = pairs;
    if (!first || problems.length > before) return [];
    for (const release of RELEASES) {
      const own = first[release];
      const facts = (check: ReleaseCheck) => [answerOf(check), check.path, check.controls];
      if (!pairs.every((p) => isDeepStrictEqual(facts(p[release]), facts(own)))) {
        problems.push(`${c.caseId}, ${release}: the repeats do not agree`);
      }
    }
    const [a, b] = [answerOf(first['1.0.0']), answerOf(first['1.1.0'])];
    const { identity, path, controls } = first['1.1.0'];
    if (problems.length > before || !a || !b || !identity || !path) return [];
    return [
      {
        dataset: c.dataset,
        caseId: c.caseId,
        lookupId: c.lookupId,
        path: path.before,
        answers: { '1.0.0': a, '1.1.0': b },
        changed: changesOf(a, b),
        baseline: identity.baseline,
        actual: identity.actual,
        controls,
      },
    ];
  });
  return { rows, problems };
}

/** The reviewed identity verdicts of 1.0.0 have to come out again, for exactly these cases. */
export function reviewedProblems(
  rows: PairedCase[],
  reviewed: Record<string, string>,
  otherCases: Set<string>,
): string[] {
  const problems: string[] = [];
  const ids = new Set(rows.map((r) => r.caseId));
  for (const { caseId, answers } of rows) {
    const verdict = /^identity (\w[\w-]*),/.exec(reviewed[caseId] ?? '')?.[1];
    const now = answers['1.0.0'].verdict;
    if (!verdict) problems.push(`${caseId}: no reviewed verdict`);
    else if (verdict !== now) problems.push(`${caseId}: 1.0.0 says ${now}, but ${verdict} was reviewed`);
  }
  for (const id of Object.keys(reviewed)) {
    if (!ids.has(id) && !otherCases.has(id)) problems.push(`${id}: reviewed, but not compared`);
  }
  return problems;
}
