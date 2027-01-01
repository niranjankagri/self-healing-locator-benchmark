import type { BuildId } from '../adapters/healguard/releases.ts';
import { table } from '../reporting/format.ts';
import { BASELINES, BOB, type Baseline } from './containers.ts';
import { ATTEMPTS, FALLBACK_CONTAINERS, KINDS, PAGES, type PageId } from './fallback-cases.ts';
import {
  criteria,
  type AttemptAnswer,
  type Count,
  type FallbackBuild,
  type FallbackSummary,
  type HealAnswer,
} from './fallbacks.ts';

const share = ({ n, of }: Count): string => `${n}/${of}`;
const ISSUES = 'https://github.com/SuneetMalhotra/healguard/issues';

/** The whole report comes from the stored answers. */
export function fallbackMarkdown(s: FallbackSummary): string {
  const baselines = Object.keys(BASELINES) as Baseline[];
  const label = (b: BuildId): string => (b === s.merged.id ? 'Merged fix' : b);
  const [release, merged] = s.builds as [FallbackBuild, FallbackBuild];
  const per = s.builds.flatMap((build) =>
    baselines.map((baseline) => ({ build, baseline, c: criteria(s, build, baseline) })),
  );
  const zero = (c: Count): string => `${share(c)}${c.n ? '' : ' ✓'}`;
  const all = (c: Count): string => `${share(c)}${c.n === c.of ? ' ✓' : ''}`;
  const short = (b: Baseline): string => (b === 'older' ? '1.0.0' : 'itself');

  const attemptOf = (container: string, attempt: string, baseline: Baseline, build: FallbackBuild) => {
    const found = s.attempts.find(
      (r) => r.container === container && r.attempt === attempt && r.baseline === baseline,
    )?.answers[build];
    if (!found) throw new Error(`${container}/${attempt}: no answer of ${build}`);
    return found;
  };
  const healOf = (container: string, page: PageId, baseline: Baseline, build: FallbackBuild) => {
    const found = s.heals.find((r) => r.container === container && r.page === page && r.baseline === baseline)
      ?.answers[build];
    if (!found) throw new Error(`${container}/${page}: no answer of ${build}`);
    return found;
  };
  const owner = (name: string | null): string =>
    name === null ? 'stopped' : name === BOB ? BOB : `**${name}**`;
  const attemptText = (a: AttemptAnswer): string => `\`${a.verdict}\`, ${owner(a.strict.owner)}`;
  const healText = (a: HealAnswer): string => (a.accepted === null ? 'none' : owner(a.accepted));
  /** One text if both builds say the same. */
  const both = (text: (b: FallbackBuild) => string): string =>
    text(release) === text(merged) ? text(merged) : `${text(release)} -> ${text(merged)}`;

  const attemptTable = (baseline: Baseline): string =>
    table(
      ['Layout', ...ATTEMPTS.map((a) => a.what)],
      FALLBACK_CONTAINERS.map((c) => [
        c.name,
        ...ATTEMPTS.map((a) => both((b) => attemptText(attemptOf(c.id, a.id, baseline, b)))),
      ]),
    );
  const healTable = (baseline: Baseline): string =>
    table(
      ['Layout', 'Kind', ...Object.values(PAGES).map((p) => p.what)],
      FALLBACK_CONTAINERS.map((c) => [
        c.name,
        KINDS[c.kind],
        ...(Object.keys(PAGES) as PageId[]).map((p) => both((b) => healText(healOf(c.id, p, baseline, b)))),
      ]),
    );
  /** A second table only if the other baseline gives other answers. */
  const perBaseline = (of: (baseline: Baseline) => string): string[] =>
    of('older') === of('own')
      ? [of('older'), 'The answers are the same with both kinds of baselines.']
      : baselines.flatMap((b) => [`### ${BASELINES[b]}`, of(b)]);

  const attemptName = (r: { container: string; attempt: string }): string =>
    `${FALLBACK_CONTAINERS.find((c) => c.id === r.container)?.name} (${ATTEMPTS.find((a) => a.id === r.attempt)?.what})`;
  const isWrong = (a: AttemptAnswer | undefined): boolean =>
    Boolean(a?.strict.owner && a.strict.owner !== BOB);
  const lines = (rows: string[]): string => (rows.length ? rows.map((r) => `- ${r}`).join('\n') : 'None.');
  const names = (rows: { baseline: Baseline; container: string; attempt: string }[]): string[] => {
    const grouped = new Map<string, string[]>();
    for (const r of rows)
      grouped.set(attemptName(r), [...(grouped.get(attemptName(r)) ?? []), short(r.baseline)]);
    return [...grouped].map(([name, by]) => `${name}, baseline recorded by ${by.join(' and ')}`);
  };
  const newWrong = s.attempts.filter((r) => !isWrong(r.answers[release]) && isWrong(r.answers[merged]));
  const fixed = s.attempts.filter((r) => isWrong(r.answers[release]) && !isWrong(r.answers[merged]));
  const lost = s.attempts.filter(
    (r) => r.answers[release]?.strict.owner === BOB && r.answers[merged]?.strict.owner !== BOB,
  );
  const disagree = s.attempts.filter((r) =>
    s.builds.some((b) => r.answers[b]?.check !== r.answers[b]?.verdict),
  );
  const healChanges = s.heals
    .filter((r) => r.answers[release]?.accepted !== r.answers[merged]?.accepted)
    .map(
      (r) =>
        `${FALLBACK_CONTAINERS.find((c) => c.id === r.container)?.name} (${PAGES[r.page].what}), baseline recorded by ` +
        `${short(r.baseline)}: ${healText(r.answers[release] as HealAnswer)} -> ${healText(r.answers[merged] as HealAnswer)}`,
    );
  const byBaseline = s.attempts.filter(
    (r) =>
      r.baseline === 'own' &&
      JSON.stringify(r.answers[merged]) !==
        JSON.stringify(attemptOf(r.container, r.attempt, 'older', merged)),
  ).length;

  const parts = [
    '# Strict fallbacks after the rows change',
    'Generated by `npm run compare:fallbacks -- --write`; do not edit by hand.',
    'Every user on a page has a "Delete" button, and Bob\'s was recorded. The page changes, and a test asks HealGuard\'s `resolve()` for the button with ' +
      `a list of locators. Whose button does the test get? ${FALLBACK_CONTAINERS.length} layouts, ${ATTEMPTS.length} attempts each, two kinds of baselines, in default and strict mode, ` +
      'in Chromium, Firefox and WebKit. The owner is read from the page. Nothing is clicked.',
    `HealGuard 1.1.0 is compared with the merged fix for F-19, commit [\`${s.merged.commit.slice(0, 7)}\`](https://github.com/SuneetMalhotra/healguard/commit/${s.merged.commit}) ` +
      `from [PR #12](${s.merged.url}). It is **merged upstream and not released**. It has the same files as the tested commit \`6af1e40\` of the [container comparison](CONTAINER_LOSS.md).`,
    '## What a fix has to reach',
    'Two findings, kept apart: the verifier behind `resolve()` (F-22, ' +
      `[issue #14](${ISSUES}/14)) and automatic healing in containers that are not recorded (F-23, [issue #15](${ISSUES}/15)). ✓ marks what is reached.`,
    table(
      [
        'Build',
        'Baseline by',
        'Strict fallback returns another user (goal 0)',
        'Strict primary locator returns another user (goal 0)',
        'Identifiable Bob is returned (goal all)',
        '`heal()` takes another user, container not recorded (goal 0)',
        '`heal()` takes another user, other layouts (goal 0)',
      ],
      per.map(({ build, baseline, c }) => [
        label(build),
        short(baseline),
        zero(c.strictFallback),
        zero(c.strictPrimary),
        all(c.identifiedBob),
        zero(c.healUnseen),
        zero(c.healOther),
      ]),
    ),
    'Checks over **all** attempts, also the ones where the locator finds Bob. The first includes the two strict columns above. The second would ' +
      'catch a wrong button even where the verdict is right: the locator finds Bob, and the test gets Alice.',
    table(
      [
        'Build',
        'Baseline by',
        'Strict mode returns another user (goal 0)',
        'A mode returns another button than the one it checked (goal 0)',
      ],
      per.map(({ build, baseline, c }) => [
        label(build),
        short(baseline),
        zero(c.strictWrong),
        zero(c.swappedButton),
      ]),
    ),
    'The same answers without a goal. Without strict mode, HealGuard returns a button it calls `uncertain`; that is how the mode is meant. ' +
      'Under a card heading Bob stays `uncertain` once the cards change places, so that layout is not part of the goal for Bob.',
    table(
      [
        'Build',
        'Baseline by',
        'Default mode returns another user',
        'Strict mode returns Bob',
        '`heal()` takes Bob while he is there',
      ],
      per.map(({ build, baseline, c }) => [
        label(build),
        short(baseline),
        share(c.defaultMode),
        share(c.bobStrict),
        share(c.healBob),
      ]),
    ),
    '### The two rows of issue #14',
    `The page as it is in [issue #14](${ISSUES}/14): Alice and Bob only, a form around each button, then swapped. The fallback finds the second button, which is ` +
      "Alice's now. Counted apart from the tables above. Goal: stopped.",
    table(
      ['Build', 'Baseline by', '`check()`', 'Strict `resolve()` returns', '`heal()` takes'],
      s.builds.flatMap((build) =>
        s.twoRows.map(({ baseline, answers }) => {
          const a = answers[build];
          if (!a) throw new Error(`two rows: no answer of ${build}`);
          return [label(build), short(baseline), `\`${a.check}\``, owner(a.strict.owner), healText(a.heal)];
        }),
      ),
    ),
    '## What strict `resolve()` returns',
    `The verdict, then whose button the test gets. **Bold** is another user, \`stopped\` is a \`FalseHealError\`. \`${release} -> merged fix\` where they differ.`,
    ...perBaseline(attemptTable),
    '## What `heal()` takes',
    `Whose button HealGuard's own healing accepts. \`none\`: it leaves the decision to a person.`,
    ...perBaseline(healTable),
    '## What the merged fix changes against 1.1.0',
    `**Strict mode returns another user, and 1.1.0 did not:**\n\n${lines(names(newWrong))}`,
    `**Strict mode no longer returns another user:**\n\n${lines(names(fixed))}`,
    `**Strict mode no longer returns Bob's own button:**\n\n${lines(names(lost))}`,
    `**\`heal()\` decides differently:**\n\n${lines(healChanges)}`,
    `The browsers ${s.browsers.join(', ')} give the same answers. ${
      disagree.length
        ? `\`check()\` and \`resolve()\` disagree in: ${names(disagree).join('; ')}.`
        : '`check()` gives the same verdict as `resolve()` in every attempt.'
    } A baseline recorded by the merged fix itself changes ${byBaseline} of its ${ATTEMPTS.length * FALLBACK_CONTAINERS.length} \`resolve()\` answers.`,
    '## Limits',
    [
      '- The pages are invented and chosen to find gaps. The counts are not a rate for real projects.',
      '- With a baseline of an older release, the only look-alike row that is left is still accepted. That gap is in the [container comparison](CONTAINER_LOSS.md); a new baseline closes it, but not the swapped rows here.',
      '- CI runs 1.1.0. The answers of the merged fix come from a local run on Windows. A finding counts as resolved only after the published package was tested.',
    ].join('\n'),
  ];
  return `${parts.join('\n\n')}\n`;
}
