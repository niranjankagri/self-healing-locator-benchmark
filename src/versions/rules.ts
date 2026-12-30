import type { Classification } from '../models/types.ts';
import type { PairedCase, RuleInput } from './types.ts';

/** HealGuard 1.1.0 splits names in the same way. */
const words = (name: string): Set<string> => new Set(name.split(/[^\p{L}\p{N}]+/u).filter(Boolean));

/** Every word of the old text and at least one more. An old name without words has no text to hold. */
export function holdsOldTextAndMore(before: string, after: string): boolean {
  const [old, now] = [words(before), words(after)];
  return old.size > 0 && now.size > old.size && [...old].every((w) => now.has(w));
}

export const RULES = ['A', 'B'] as const;
export type RuleId = (typeof RULES)[number];
/** `null`: a fact the rule needs was never recorded. That is unknown, not "no". */
export type RuleAnswer = boolean | null;

/** Whether the rule would turn this answer of 1.1.0 into `different`. It only looks at uncertain answers. */
export function wouldReject(rule: RuleId, { verdict, before, after }: RuleInput): RuleAnswer {
  if (verdict !== 'uncertain') return false;
  if (before.name === undefined || after.name === undefined) return null;
  if (!holdsOldTextAndMore(before.name, after.name)) return false;
  if (rule === 'B') {
    if (before.controls === null || after.controls === null) return null;
    return before.controls === 0 && after.controls > 0;
  }
  const lost = (['heading', 'container'] as const).map((field) => {
    const [had, has] = [before[field], after[field]];
    return had === undefined || has === undefined ? null : had !== '' && has === '';
  });
  if (lost.includes(true)) return true;
  return lost.includes(null) ? null : false;
}

/** The facts of a recorded case. The original page adds the number of controls, which no baseline has. */
export const inputOf = (row: PairedCase, controlsBefore: number | null): RuleInput => {
  const facts = ({ name, heading, container }: PairedCase['baseline']) => ({ name, heading, container });
  return {
    verdict: row.answers['1.1.0'].verdict,
    before: { ...facts(row.baseline), controls: controlsBefore },
    after: { ...facts(row.actual), controls: row.controls },
  };
};

export interface RuleEffect {
  /** Uncertain answers of 1.1.0: the only ones a rule could change. */
  uncertain: number;
  /** Of these, the ones with every fact the rule needs. */
  decidable: number;
  unknown: string[];
  /** Uncertain answers whose text holds the old one and more. Both rules need that, so only these can be rejected. */
  grown: Record<Classification, string[]>;
  wrongCaught: string[];
  rightRejected: string[];
}

/** Applies a rule first and reads the labels afterwards. */
export function ruleEffect(
  rule: RuleId,
  cases: { caseId: string; input: RuleInput }[],
  truths: Map<string, Classification>,
): RuleEffect {
  const answers = cases.map(({ caseId, input }) => ({ caseId, answer: wouldReject(rule, input) }));
  const uncertain = cases.filter((c) => c.input.verdict === 'uncertain').length;
  const unknown = answers.filter((a) => a.answer === null).map((a) => a.caseId);
  const rejected = (truth: Classification): string[] =>
    answers.filter((a) => a.answer === true && truths.get(a.caseId) === truth).map((a) => a.caseId);
  const grown = (truth: Classification): string[] =>
    cases
      .filter(({ caseId, input: { verdict, before, after } }) => {
        const more = holdsOldTextAndMore(before.name ?? '', after.name ?? '');
        return verdict === 'uncertain' && more && truths.get(caseId) === truth;
      })
      .map((c) => c.caseId);
  return {
    uncertain,
    decidable: uncertain - unknown.length,
    unknown,
    grown: { correct: grown('correct'), incorrect: grown('incorrect') },
    wrongCaught: rejected('incorrect'),
    rightRejected: rejected('correct'),
  };
}
