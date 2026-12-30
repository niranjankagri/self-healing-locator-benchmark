import { judge } from '../classification/strategies.ts';
import { computeMetrics, type Metrics } from '../metrics/metrics.ts';
import type { CaseInput, Classification, Execution, Verdict } from '../models/types.ts';
import { inputOf, ruleEffect, RULES, type RuleEffect, type RuleId } from './rules.ts';
import {
  COMPARED_DATASETS,
  RELEASES,
  type Answer,
  type ComparedDataset,
  type MessageResult,
  type PairedCase,
  type PerRelease,
  type ReleaseId,
} from './types.ts';

export interface Outcomes {
  cases: number;
  verdicts: Record<Verdict, number>;
  wrong: { total: number; rejected: number; uncertain: number; accepted: number };
  right: { total: number; rejected: number; uncertain: number; accepted: number };
  /** Default mode lets uncertain repairs pass, strict mode stops them. */
  policy: Record<'default' | 'strict', { wrongAllowed: number; rightStopped: number }>;
}

export interface ChangedCase {
  caseId: string;
  dataset: ComparedDataset;
  title: string;
  truth: Classification;
  answers: PerRelease<Answer>;
}

export interface VersionSummary {
  schemaVersion: string;
  releases: ReleaseId[];
  browser: string;
  repeats: number;
  datasets: {
    name: ComparedDataset;
    cases: number;
    casesSha256: string;
    labelsSha256: string;
    baselineSha256: string;
  }[];
  messages: { proposals: number; sha256: string };
  outcomes: Record<'all' | ComparedDataset, PerRelease<Outcomes>>;
  /** Counted per case: the verdict of 1.0.0, then the one of 1.1.0. */
  transitions: Record<string, number>;
  verdictChanges: ChangedCase[];
  /** Same verdict, but another reason, kind or score. */
  otherChanges: (ChangedCase & { fields: string[] })[];
  /** Two proposals for one lookup on one page: the form, and the message inside it. */
  sharedLookup: { wrapper: string; message: string; distinct: boolean };
  verdicts: Record<string, string>;
  synthetic: {
    alertOnly: PerRelease<Answer>;
    results: (Omit<MessageResult, 'input'> & {
      truth: Classification;
      controls: { before: number | null; after: number | null };
      rules: Record<RuleId, boolean>;
    })[];
  };
  rules: Record<RuleId, { recorded: RuleEffect; synthetic: RuleEffect }>;
}

/** The identity strategy of the benchmark only reads the status and the verdict of an execution. */
const decide = (scenario: CaseInput, truth: Classification, answer: Answer) =>
  judge('D', scenario, { status: 'completed', identity: answer } as Execution, truth).decision;

export function outcomesOf(rows: { scenario: CaseInput; truth: Classification; answer: Answer }[]): Outcomes {
  const metrics: Metrics = computeMetrics(
    rows.map(({ scenario, truth, answer }) => ({ truth, decision: decide(scenario, truth, answer) })),
  );
  const { counts: n, operating } = metrics;
  const verdicts = (v: Verdict): number => rows.filter((r) => r.answer.verdict === v).length;
  const policy = ({ wrongRepairsUsed, rightRepairsStopped }: (typeof operating)['strict']) => ({
    wrongAllowed: wrongRepairsUsed.numerator,
    rightStopped: rightRepairsStopped.numerator,
  });
  return {
    cases: rows.length,
    verdicts: { same: verdicts('same'), uncertain: verdicts('uncertain'), different: verdicts('different') },
    wrong: { total: n.incorrect, rejected: n.tp, uncertain: n.uncertainIncorrect, accepted: n.fn },
    right: { total: n.correct, rejected: n.fp, uncertain: n.uncertainCorrect, accepted: n.tn },
    policy: { default: policy(operating.lenient), strict: policy(operating.strict) },
  };
}

export interface SummaryInput {
  rows: PairedCase[];
  cases: Map<string, CaseInput>;
  truths: Map<string, Classification>;
  controlsBefore: (row: PairedCase) => number | null;
  messages: MessageResult[];
  messageTruths: Map<string, Classification>;
  alertOnly: PerRelease<Answer>;
  facts: Pick<VersionSummary, 'browser' | 'repeats' | 'datasets' | 'messages'>;
}

/** Case whose proposal is the box around the message, and the case whose proposal is that message. */
export const SHARED_LOOKUP = { wrapper: 'HLM-06', message: 'EXT-129' };

export function summarise(input: SummaryInput): VersionSummary {
  const { rows, cases, truths, messages, messageTruths, facts } = input;
  const known = rows.map((row) => {
    const scenario = cases.get(row.caseId);
    const truth = truths.get(row.caseId);
    if (!scenario || !truth) throw new Error(`${row.caseId}: no case or no label`);
    return { row, scenario, truth };
  });
  const outcomes = (dataset: ComparedDataset | 'all'): PerRelease<Outcomes> => {
    const own = known.filter((k) => dataset === 'all' || k.row.dataset === dataset);
    return Object.fromEntries(
      RELEASES.map((r) => [
        r,
        outcomesOf(own.map(({ row, scenario, truth }) => ({ scenario, truth, answer: row.answers[r] }))),
      ]),
    ) as PerRelease<Outcomes>;
  };
  const describe = ({ row, scenario, truth }: (typeof known)[number]): ChangedCase => ({
    caseId: row.caseId,
    dataset: row.dataset,
    title: scenario.title,
    truth,
    answers: row.answers,
  });
  const transition = ({ answers }: PairedCase): string =>
    RELEASES.map((r) => answers[r].verdict).join(' -> ');
  const transitions: Record<string, number> = {};
  for (const row of rows) transitions[transition(row)] = (transitions[transition(row)] ?? 0) + 1;

  const recorded = rows.map((row) => ({
    caseId: row.caseId,
    input: inputOf(row, input.controlsBefore(row)),
  }));
  const rules = Object.fromEntries(
    RULES.map((rule) => [
      rule,
      {
        recorded: ruleEffect(rule, recorded, truths),
        synthetic: ruleEffect(rule, messages, messageTruths),
      },
    ]),
  ) as VersionSummary['rules'];
  const pathOf = (id: string): string => rows.find((r) => r.caseId === id)?.path ?? '';
  const [wrapper, message] = [pathOf(SHARED_LOOKUP.wrapper), pathOf(SHARED_LOOKUP.message)];
  return {
    schemaVersion: '1.0.0',
    releases: [...RELEASES],
    ...facts,
    outcomes: {
      all: outcomes('all'),
      ...(Object.fromEntries(COMPARED_DATASETS.map((d) => [d, outcomes(d)])) as Record<
        ComparedDataset,
        PerRelease<Outcomes>
      >),
    },
    transitions: Object.fromEntries(Object.entries(transitions).sort(([a], [b]) => a.localeCompare(b))),
    verdictChanges: known.filter((k) => k.row.changed.verdict).map(describe),
    otherChanges: known.flatMap((k) => {
      const { verdict, ...rest } = k.row.changed;
      const fields = Object.entries(rest).flatMap(([field, changed]) => (changed ? [field] : []));
      return verdict || !fields.length ? [] : [{ ...describe(k), fields }];
    }),
    sharedLookup: { ...SHARED_LOOKUP, distinct: wrapper !== '' && message.startsWith(`${wrapper} > `) },
    verdicts: Object.fromEntries(rows.map((r) => [r.caseId, transition(r)])),
    synthetic: {
      alertOnly: input.alertOnly,
      results: messages.map(({ input: facts, ...m }) => {
        const truth = messageTruths.get(m.caseId);
        if (!truth) throw new Error(`${m.caseId}: no label`);
        const rejects = (rule: RuleId): boolean =>
          [...rules[rule].synthetic.wrongCaught, ...rules[rule].synthetic.rightRejected].includes(m.caseId);
        return {
          ...m,
          truth,
          controls: { before: facts.before.controls, after: facts.after.controls },
          rules: { A: rejects('A'), B: rejects('B') },
        };
      }),
    },
    rules,
  };
}
