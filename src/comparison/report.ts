import type { Metrics } from '../metrics/metrics.ts';
import type { Verdict } from '../models/types.ts';
import { number, share, table } from '../reporting/format.ts';
import { changedPairs, type BaselineEffect } from './baselines.ts';
import {
  STATUS,
  type Comparison,
  type ElementState,
  type ErrorLists,
  type Exclusion,
  type ExternalEntry,
  type PublicSummary,
  type Relation,
  type RowSelector,
} from './model.ts';
import { publicSummary } from './summary.ts';

const RELATION: Record<Relation, string> = {
  agree: 'agree',
  opposite: 'opposite verdicts',
  certainty: 'one side is uncertain',
  'not-compared': 'not compared',
};

const EXCLUSION: Record<Exclusion, string> = {
  missing: 'not in the external results',
  'recorded-only': 'the element was only recorded, not checked',
  unresolved: 'the locator matched nothing',
  'execution-error': 'the external check failed with an error',
  'not-checked': 'the external evaluation gave no verdict',
  'different-proposal': 'the verdict is about another proposed element',
  'proposal-unverified': 'the results do not show which element was proposed',
  'different-page-state': 'the page was in another state',
  'page-state-unverified': 'the results do not show the state of the page',
};

/** Text from another person's file as plain code: no markup, link or mention in it can take effect. */
const quoted = (text: string): string => `\`${text.replaceAll('`', "'").replace(/\s+/g, ' ')}\``;
const list = (ids: string[]): string => (ids.length ? ids.join(', ') : 'none');
const excluded = (codes: Exclusion[]): string => codes.map((c) => EXCLUSION[c]).join('; ');

function metricsTable(columns: [string, Metrics][]): string {
  const row = (label: string, value: (m: Metrics) => string | number): (string | number)[] => [
    label,
    ...columns.map(([, m]) => value(m)),
  ];
  return table(
    ['Against the ground truth', ...columns.map(([name]) => name)],
    [
      row('Scenarios', (m) => m.counts.total),
      row('Wrong repairs rejected', (m) => share(m.overall.detectionRate)),
      row('Wrong repairs accepted (missed)', (m) => share(m.overall.escapeRate)),
      row('Correct repairs accepted', (m) => share(m.overall.verifiedRepairRate)),
      row('Correct repairs rejected (false positive)', (m) => share(m.overall.blockedRepairRate)),
      row('Uncertain', (m) => share(m.overall.uncertainRate)),
      row('Precision', (m) => number(m.decisive.precision.value)),
      row('Recall', (m) => number(m.decisive.recall.value)),
    ],
  );
}

const errorTable = (columns: [string, ErrorLists][]): string =>
  table(
    ['Errors', ...columns.map(([name]) => name)],
    [
      ['False positives: correct repair rejected', ...columns.map(([, e]) => list(e.falsePositives))],
      ['Missed: wrong repair accepted', ...columns.map(([, e]) => list(e.missed))],
      ['Wrong repair left uncertain', ...columns.map(([, e]) => list(e.undecidedWrong))],
    ],
  );

function agreementSection(s: PublicSummary): string[] {
  const { agreement: a, metrics, errors } = s;
  if (!a) return [];
  const verdicts: Verdict[] = ['same', 'uncertain', 'different'];
  const apart = s.scenarios.filter((x) => x.relation === 'opposite' || x.relation === 'certainty');
  const open = s.scenarios.filter((x) => x.relation === 'not-compared');
  const confirmed = s.scenarios.filter((x) => x.confirmedByPerson).map((x) => x.scenarioId);
  return [
    '## Agreement',
    table(
      ['', ''],
      [
        ['Coverage: scenarios with a comparable verdict', share(a.coverage)],
        ['Agreement: equal verdicts in the compared scenarios', share(a.equal)],
        ['Opposite verdicts', a.coverage.numerator ? a.opposite : 'n/a'],
        ['One side is uncertain', a.coverage.numerator ? a.certainty : 'n/a'],
      ],
    ),
    ...(metrics.common
      ? [
          table(
            ['Benchmark verdict', ...verdicts.map((v) => `External: ${v}`)],
            verdicts.map((ours) => [ours, ...verdicts.map((theirs) => a.table[ours][theirs])]),
          ),
          '## Disagreements',
          apart.length
            ? table(
                ['Scenario', 'Label', 'Benchmark', 'External', 'Kind', 'Label supports'],
                apart.map((x) => [
                  x.scenarioId,
                  x.truth,
                  x.benchmark.verdict,
                  x.external?.verdict ?? '-',
                  RELATION[x.relation],
                  x.supportedByLabel ?? 'neither alone',
                ]),
              )
            : 'None.',
        ]
      : []),
    ...(confirmed.length
      ? [`Proposal or page state confirmed by a person, not by the file: ${list(confirmed)}.`]
      : []),
    ...(open.length
      ? [
          '## Not compared',
          table(
            ['Scenario', 'Why'],
            open.map((x) => [x.scenarioId, excluded(x.exclusions)]),
          ),
        ]
      : []),
    ...(metrics.common && errors.external
      ? [
          '## Both sides against the ground truth',
          'Only scenarios that both sides evaluated.',
          metricsTable([
            ['Benchmark', metrics.common.benchmark],
            ['External', metrics.common.external],
          ]),
          errorTable([['External', errors.external]]),
        ]
      : []),
  ];
}

/** Real results passed the check of the tool. Invented ones are HealGuard's only if the submission says so. */
const externalTool = (s: PublicSummary): string =>
  s.synthetic && !s.externalVersion
    ? 'invented data, not from HealGuard'
    : `HealGuard ${s.externalVersion ?? '(version not stated)'}`;

/** The public report. It has no date of its own, so the same input always gives the same text. */
export function publicMarkdown(s: PublicSummary): string {
  const { run, artifact, dataset } = s.benchmark;
  const submitted = s.agreement !== null;
  const parts = [
    '# External HealGuard evaluation',
    'Generated by `npm run compare`; do not edit by hand.',
    `**Status: ${s.status}**`,
    ...(s.synthetic
      ? [
          '> The external side of this report is invented. It shows how the comparison works and says nothing about HealGuard.',
        ]
      : []),
    ...(s.status === STATUS.awaiting
      ? [
          'No external result has been received, so this report has the benchmark side only. How the comparison works: [External evaluation](EXTERNAL_EVALUATION.md).',
        ]
      : []),
    ...(s.status === STATUS.incomplete
      ? ['Results were received, but none of them can be compared. The reasons are listed below.']
      : []),
    table(
      ['Source', ''],
      [
        ['Heals under test', `${s.subject.repository} at \`${s.subject.commit}\``],
        ['Benchmark run', `${run.url} at \`${run.commit}\``],
        [
          'Benchmark conditions',
          `HealGuard ${run.dependencies.healguard}, ${run.browser.name} ${run.browser.version}, ${run.platform}, ${run.repeats} repeats with the same verdicts`,
        ],
        ['Benchmark artifact', `${artifact.name}, SHA-256 \`${artifact.sha256}\``],
        ['Ground truth', `SHA-256 \`${dataset.groundTruth}\`, unchanged since the run`],
        ['External results', submitted ? externalTool(s) : 'none yet'],
        ...(s.rowsOutOfScope ? [['Rows about something else, left out', s.rowsOutOfScope]] : []),
      ],
    ),
    '## Scenarios',
    table(
      [
        'Scenario',
        'Heal',
        'Label',
        'Benchmark',
        ...(submitted ? ['External', 'Result'] : []),
        'Benchmark reason',
      ],
      s.scenarios.map((x) => [
        x.scenarioId,
        x.title,
        x.truth,
        `${x.benchmark.verdict} (${x.benchmark.outcome})`,
        ...(submitted
          ? [x.external ? `${x.external.verdict} (${x.external.outcome})` : '-', RELATION[x.relation]]
          : []),
        quoted(x.benchmark.reasons.join('; ')),
      ]),
    ),
    'TP: wrong repair rejected. FN: wrong repair accepted. FP: correct repair rejected. TN: correct repair accepted.',
    ...agreementSection(s),
    '## Benchmark side on all scenarios',
    metricsTable([['Benchmark', s.metrics.benchmark]]),
    errorTable([['Benchmark', s.errors.benchmark]]),
    'The scenarios come from one small shop and only 2 of the 18 heals are wrong. The shares describe these scenarios and are not failure rates.',
  ];
  return `${parts.join('\n\n')}\n`;
}

const rowsOf = (s: RowSelector): string => [s.row && `row ${s.row}`, s.externalId].filter(Boolean).join(', ');

const stateOf = (from: ElementState | null, to: ElementState | null): string => {
  const one = (s: ElementState | null): string => (s ? `${s.role || '(no role)'} "${s.name}"` : 'not shown');
  return quoted(`${one(from)} -> ${one(to)}`);
};
const stepOf = ({ step }: ExternalEntry): string =>
  step ? quoted(`${step.journey} #${step.occurrence}, ${step.review}`) : '-';

/** Every number is counted from the rows, so it can be reconciled with the file. */
export function observationCounts(c: Comparison): Record<string, number> {
  const { rows = [], controls = [] } = c.external ?? {};
  const label = (review: string): number => rows.filter((r) => r.entry.step?.review === review).length;
  const compared = c.scenarios.filter((s) => s.external).length;
  const comparable = rows.filter((r) => r.scenarioId !== null && r.exclusion === null).length;
  const otherReasons = c.scenarios.flatMap((s) => s.otherReasons).length;
  return {
    'Rows in the file': rows.length + controls.length,
    'Marked approved': label('approved'),
    'Marked rejected': label('rejected'),
    'Controls, never scored': controls.length,
    'Out of scope': rows.filter((r) => r.scenarioId === null).length,
    'Not comparable': rows.filter((r) => r.exclusion !== null).length,
    Comparable: comparable,
    'Repeats beyond the first per scenario': comparable - compared,
    'Comparable with the reasons of the benchmark': comparable - otherReasons,
    'Comparable with other reasons': otherReasons,
  };
}

function rowDetails(c: Comparison): string[] {
  const { rows = [], controls = [], labelDifferences = [] } = c.external ?? {};
  const own = new Map(c.reference.scenarios.map((s) => [s.scenarioId, s]));
  const left = rows.flatMap(({ entry, scenarioId, exclusion }) => {
    const reference = own.get(scenarioId ?? '');
    if (!exclusion || !reference) return [];
    const { baseline, actual } = reference;
    const states = [stateOf(entry.recorded, entry.checked), stateOf(baseline, actual)];
    return [[entry.row, reference.scenarioId, EXCLUSION[exclusion], ...states]];
  });
  return [
    '## Observations',
    table(['Counted from the rows', ''], Object.entries(observationCounts(c))),
    ...(left.length
      ? [
          '## Rows not compared',
          table(['Row', 'Scenario', 'Why', 'State in the file', 'State in the preserved run'], left),
        ]
      : []),
    ...(controls.length
      ? [
          '## Controls',
          'Checks of the right element for a heal that chose a wrong one. They add no scored case.',
          table(
            [
              'Row',
              'Step',
              'Scenario',
              'Locator',
              'State',
              'Right element',
              'Wrong element',
              'Reason',
              'Same state',
            ],
            controls.map(({ entry: e, scenarioId, pairedRow, pairedVerdict, sameState }) => [
              e.row,
              stepOf(e),
              scenarioId,
              quoted(e.proposedLocator ?? '-'),
              stateOf(e.recorded, e.checked),
              e.verdict ?? '-',
              `${pairedVerdict ?? '-'} (row ${pairedRow})`,
              quoted(e.reasons.join('; ')),
              sameState ? 'yes' : 'no',
            ]),
          ),
        ]
      : []),
    `Review labels that differ from the ground truth: ${list(
      labelDifferences.map((d) => `row ${d.row} (${d.scenarioId}: ${d.review}, ground truth ${d.truth})`),
    )}.`,
  ];
}

/** What the choice of baseline changed between two private replays. Private like both of them. */
export function baselineMarkdown(effect: BaselineEffect): string {
  const { pairs, unpaired, coverage } = effect;
  const lost = coverage.matched.filter((id) => !coverage.last.includes(id));
  const gained = coverage.last.filter((id) => !coverage.matched.includes(id));
  const changed = changedPairs(effect);
  const parts = [
    '# Effect of the baseline',
    '**Private: do not publish this file.** The two files are compared pair by pair. Their numbers are never added up.',
    table(
      ['', ''],
      [
        ['Paired checks', pairs.length],
        ['Pairs with any change', changed.length],
        ['Pairs with another verdict', pairs.filter((p) => p.verdictChanged).length],
        ['Checks without a certain pair', unpaired.length],
        ['Scenarios covered, matched state', coverage.matched.length],
        ['Scenarios covered, last recorded', coverage.last.length],
        ['Covered only with the matched state', list(lost)],
        ['Covered only with the last recording', list(gained)],
      ],
    ),
    '## Changed checks',
    changed.length
      ? table(
          ['Rows', 'Step', 'Scenario', 'Matched state', 'Verdict', 'Last recorded', 'Verdict', 'Reason'],
          changed.map(({ matched: a, last: b, scenarioId }) => [
            `${a.row} / ${b.row}`,
            stepOf(a),
            scenarioId ?? '-',
            stateOf(a.recorded, a.checked),
            a.verdict ?? '-',
            stateOf(b.recorded, b.checked),
            b.verdict ?? '-',
            quoted(b.reasons.join('; ')),
          ]),
        )
      : 'None.',
    ...(unpaired.length
      ? [
          '## Checks without a certain pair',
          table(
            ['Kind', 'Rows, matched state', 'Rows, last recorded'],
            unpaired.map((u) => [u.kind, u.matchedRows.join(', ') || '-', u.lastRows.join(', ') || '-']),
          ),
        ]
      : []),
    'A changed check is about another page state. It is not a disagreement on equal states.',
  ];
  return `${parts.join('\n\n')}\n`;
}

/** The public report plus everything the external file says. Private, unless the data is invented. */
export function detailedMarkdown(c: Comparison): string {
  if (!c.external) return publicMarkdown(publicSummary(c));
  const { submission: s, format, rows } = c.external;
  const reasons = c.scenarios.filter((x) => x.relation === 'agree' && x.sameReasons === false);
  const parts = [
    publicMarkdown(publicSummary(c)).trimEnd(),
    '# Details of the submission',
    c.synthetic ? 'Invented data.' : '**Private: do not publish this part.**',
    table(
      ['Source', ''],
      [
        ['Evaluator', quoted(s.evaluator ?? 'not given')],
        ['Executed', quoted(s.executedAt ?? 'not given')],
        ...(s.receivedAt ? [['Received, not the run date', quoted(s.receivedAt)]] : []),
        ...(s.baseline ? [['Baseline', quoted(s.baseline)]] : []),
        ['Tool', quoted(s.tool ? `${s.tool.name} ${s.tool.version}` : 'not given')],
        ['Raw file', quoted(`${format} format, SHA-256 ${s.raw?.sha256}`)],
        ['Differences in conditions', c.conditions.length ? quoted(c.conditions.join('; ')) : 'none known'],
        ...s.outOfScope.map((o) => ['Left out', quoted(`${rowsOf(o)}: ${o.reason}`)]),
        ...s.confirmed.map((o) => ['Confirmed', quoted(`${o.scenarioId}: ${o.basis}`)]),
      ],
    ),
    `Same verdict for another reason: ${list(reasons.map((x) => `${x.scenarioId} (row ${x.otherReasons.join(', ')})`))}.`,
    ...rowDetails(c),
    '## All rows',
    table(
      [
        'Row',
        'Native id',
        'Step',
        'Caller',
        'Old locator',
        'Proposed locator',
        'Scenario',
        'Verdict',
        'Reason',
      ],
      rows.map(({ entry: e, scenarioId, exclusion }) => [
        e.row,
        quoted(e.nativeId ?? '-'),
        stepOf(e),
        quoted(e.caller ?? '-'),
        quoted(e.originalLocator ?? '-'),
        quoted(e.proposedLocator ?? '-'),
        scenarioId ?? 'out of scope',
        exclusion ? `not compared: ${EXCLUSION[exclusion]}` : (e.verdict ?? '-'),
        quoted(e.reasons.join('; ')),
      ]),
    ),
  ];
  return `${parts.join('\n\n')}\n`;
}

/** What the console shows for a private import: a status, counts and a checksum. */
export function shortSummary(c: Comparison, checksum: string): string {
  const a = c.agreement;
  if (!a) return `${c.status}\n`;
  const counts = observationCounts(c);
  const controls = c.external?.controls.length ?? 0;
  const why = new Map<Exclusion, number>();
  for (const code of c.scenarios.flatMap((s) => s.exclusions)) why.set(code, (why.get(code) ?? 0) + 1);
  return [
    c.status,
    `Coverage: ${share(a.coverage)}`,
    `Agreement: ${share(a.equal)}`,
    `Not compared: ${[...why].map(([code, n]) => `${code} ${n}`).join(', ') || 'none'}`,
    `Observations: ${counts.Comparable} comparable, ${counts['Not comparable']} not, ${controls} controls kept apart`,
    `Checksum of the public summary: ${checksum}`,
    'The full comparison is beside the submission. Keep it private.',
    '',
  ].join('\n');
}
