import { CANDIDATE, FIRST_CANDIDATE, type BuildId } from '../adapters/healguard/releases.ts';
import { table } from '../reporting/format.ts';
import {
  BASELINES,
  CONTAINERS,
  GROUPS,
  healResult,
  QUESTIONS,
  truthOf,
  type Baseline,
  type ContainerAnswer,
  type ContainerSummary,
  type Group,
} from './containers.ts';

const WORDS = { right: 'right button', wrong: '**wrong button**', review: 'left to a person' };
const isWrong = (a: ContainerAnswer): boolean =>
  'verdict' in a ? a.verdict === 'same' : healResult(a.accepted) === 'wrong';

/** The questions of the first comparison, or the ones added since. */
export type QuestionSet = 'first' | 'added';
const inSet = (id: string, set: QuestionSet): boolean =>
  Boolean(QUESTIONS.find((q) => q.id === id)?.added) === (set === 'added');

/** Counted from the answers, never typed in. */
export function containerCounts(
  s: ContainerSummary,
  build: BuildId,
  group: Group | 'all',
  baseline: Baseline = 'older',
  set: QuestionSet = 'first',
) {
  const ids = CONTAINERS.filter((c) => group === 'all' || c.group === group).map((c) => c.id);
  const pick = (heals: boolean, right: boolean): ContainerAnswer[] =>
    s.results.flatMap((r) => {
      if (r.baseline !== baseline || !inSet(r.question, set)) return [];
      const q = QUESTIONS.find((x) => x.id === r.question);
      const answer = r.answers[build];
      if (!q || !answer) throw new Error(`${r.container}/${r.question}: no answer of ${build}`);
      const isRight = heals ? q.page.users.includes('Bob') : truthOf(q) === 'correct';
      return ids.includes(r.container) && !q.proposed === heals && isRight === right ? [answer] : [];
    });
  const count = (answers: ContainerAnswer[], test: (a: ContainerAnswer) => boolean) => ({
    n: answers.filter(test).length,
    of: answers.length,
  });
  return {
    wrongSame: count(pick(false, false), isWrong),
    rightSame: count(pick(false, true), (a) => 'verdict' in a && a.verdict === 'same'),
    wrongHeals: count([...pick(true, false), ...pick(true, true)], isWrong),
    rightHeals: count(pick(true, true), (a) => 'accepted' in a && healResult(a.accepted) === 'right'),
  };
}

const LABELS: Partial<Record<BuildId, string>> = {
  [FIRST_CANDIDATE.id]: 'PR #12, first version',
  [CANDIDATE.id]: 'PR #12, second version',
};
const label = (b: BuildId): string => LABELS[b] ?? b;
const share = ({ n, of }: { n: number; of: number }): string => `${n}/${of}`;

/** The whole report comes from the stored answers. */
export function containerMarkdown(s: ContainerSummary): string {
  const groups = [...(Object.keys(GROUPS) as Group[]), 'all' as const];
  const [release, first, second] = ['1.1.0', FIRST_CANDIDATE.id, CANDIDATE.id] as const;
  const commit = (id: string): string => s.candidates.find((c) => c.id === id)?.commit.slice(0, 7) ?? '';
  const find = (container: string, question: string, baseline: Baseline, build: BuildId): ContainerAnswer => {
    const found = s.results.find(
      (r) => r.container === container && r.question === question && r.baseline === baseline,
    )?.answers[build];
    if (!found) throw new Error(`${container}/${question}: no answer of ${build}`);
    return found;
  };
  const words = (a: ContainerAnswer): string =>
    'verdict' in a ? `\`${a.verdict}\`` : WORDS[healResult(a.accepted)];
  const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);
  const names = (r: { container: string; question: string }): string =>
    `${CONTAINERS.find((c) => c.id === r.container)?.name} (${QUESTIONS.find((q) => q.id === r.question)?.what})`;
  const newWrong = (build: BuildId) =>
    s.results.filter((r) => {
      const [old, now] = [r.answers[release], r.answers[build]];
      return old && now && !isWrong(old) && isWrong(now);
    });

  const counts = (builds: BuildId[], baseline: Baseline, set: QuestionSet, by: (Group | 'all')[]): string =>
    table(
      [
        'Containers',
        'Build',
        'Wrong button is `same`',
        'Right button is `same`',
        '`heal()` takes a wrong button',
        '`heal()` takes the right button',
      ],
      by.flatMap((g) =>
        builds.map((b) => {
          const c = containerCounts(s, b, g, baseline, set);
          return [
            g === 'all' ? 'All' : GROUPS[g],
            label(b),
            share(c.wrongSame),
            share(c.rightSame),
            share(c.wrongHeals),
            share(c.rightHeals),
          ];
        }),
      ),
    );
  const matrix = (heals: boolean, set: QuestionSet): string => {
    const questions = QUESTIONS.filter((q) => !q.proposed === heals && inSet(q.id, set));
    return table(
      ['Container', ...questions.map((q) => q.what)],
      CONTAINERS.map((c) => [
        c.name,
        ...questions.map((q) => {
          const [old, now] = [release, second].map((b) => words(find(c.id, q.id, 'older', b)));
          return old === now ? String(old) : `${old} -> ${now}`;
        }),
      ]),
    );
  };

  const byBaseline = s.results.filter(
    (r) => r.baseline === 'own' && !same(r.answers[second], find(r.container, r.question, 'older', second)),
  );
  const releasesDiffer = s.results.some((r) => !same(r.answers['1.0.0'], r.answers['1.1.0']));
  const lost = s.results.filter((r) => {
    const q = QUESTIONS.find((x) => x.id === r.question);
    const [old, now] = [r.answers[release], r.answers[second]];
    if (!q || !old || !now || !('verdict' in old) || !('verdict' in now)) return false;
    return r.baseline === 'older' && q.proposed === 'Bob' && old.verdict === 'same' && now.verdict !== 'same';
  });
  const all = (b: BuildId, set: QuestionSet) => containerCounts(s, b, 'all', 'older', set);
  const list = (rows: { container: string; question: string }[]): string => rows.map(names).join('; ');

  const parts = [
    '# When the row or form of a button is gone',
    'Generated by `npm run compare:containers -- --write`; do not edit by hand.',
    'Every user on a page has a "Delete" button, and the one in Bob\'s row was recorded. What does HealGuard say about the other ' +
      `buttons, and which one does \`heal()\` take? ${CONTAINERS.length} kinds of containers, in default and strict mode, in Chromium, Firefox and WebKit.`,
    `This follows finding F-19. The fix is [HealGuard PR #12](${s.candidates[0]?.url}), tested at commit \`${commit(second)}\`, its second version. ` +
      `The first one, \`${commit(first)}\`, is kept for comparison. The second version is merged upstream as \`4769342\` with the same files, **awaiting release**, so these answers can change before a release has it.`,
    '## Result',
    `The ${CONTAINERS.length * QUESTIONS.filter((q) => !q.added).length} scenarios of the first comparison, with a baseline recorded by 1.0.0.`,
    counts([release, first, second], 'older', 'first', groups),
    `${releasesDiffer ? '1.0.0 and 1.1.0 differ in some answers.' : '1.0.0 gives the same answers as 1.1.0.'} All browsers agree. \`same\` passes in strict mode too. ` +
      'The answers of 1.0.0, 1.1.0 and the first version are the same as in the [first comparison](../reports/comparison/container-loss-3515969.json).',
    '## New order, replaced users and older baselines',
    `${CONTAINERS.length * QUESTIONS.filter((q) => q.added).length} more scenarios: the rows are sorted differently, Dave replaced Bob, or only Alice is left. ` +
      'They were written after reading the second version, and look for what it leaves open.',
    ...(Object.keys(BASELINES) as Baseline[]).flatMap((b) => [
      `### ${BASELINES[b]}`,
      counts([release, second], b, 'added', groups),
    ]),
    byBaseline.length
      ? `**A new baseline changes ${byBaseline.length} answers of the second version**, in all ${QUESTIONS.length * CONTAINERS.length} scenarios: ${list(byBaseline)}. ` +
        'The fix then knows how many containers looked alike when the button was recorded.'
      : 'The second version gives the same answers with both baselines.',
    '## What the second version still leaves open',
    [
      '- **Containers that are not recorded.** For an article, a group, a `role="listitem"` or a section with `aria-labelledby`, only the position among the buttons is left. ' +
        "`heal()` takes another user's button when the users have a new order, when Dave replaced Bob, and when Bob is gone and a button outside keeps the number of buttons the same. A heading in the card prevents this.",
      "- **Containers that look the same.** `heal()` abstains now. A button another tool proposes is still `same` when it is in Bob's old place and the number of buttons is unchanged. Strict `resolve()` then returns it, see [strict fallbacks](STRICT_FALLBACKS.md).",
      '- **Older baselines.** If only one of the look-alike containers is left, its button is still accepted. The maintainer names this gap in the changelog, and a new baseline closes it.',
    ].join('\n'),
    newWrong(second).length
      ? `**New wrong answers against 1.1.0:** ${list(newWrong(second))}.`
      : `The second version gives no wrong answer that 1.1.0 did not give. The first version had ${newWrong(first).filter((r) => r.baseline === 'older').length}: ${list(newWrong(first).filter((r) => r.baseline === 'older'))}.`,
    '## What the fix costs',
    `Bob's own button is \`same\` in ${share(all(second, 'first').rightSame)} checks of the first comparison, and was in ${share(all(release, 'first').rightSame)}. ` +
      `In the new scenarios it is ${share(all(second, 'added').rightSame)}, and was ${share(all(release, 'added').rightSame)}. It becomes \`uncertain\` here: ${list(lost)}. ` +
      `\`heal()\` takes the right button as often as before: ${share(all(second, 'first').rightHeals)} and ${share(all(second, 'added').rightHeals)}. ` +
      '`uncertain` stops a test only in strict mode; `heal()` abstains in both modes.',
    '## Checks of a proposed button',
    `With a baseline of 1.0.0. The first two columns are the right button. \`${release} -> second version\` where the fix changes the answer.`,
    matrix(false, 'first'),
    'The scenarios added later. Only the first column is the right button.',
    matrix(false, 'added'),
    "## HealGuard's own healing",
    'Bob is on the page in the first two columns. In the others the only right answer is to leave it to a person.',
    matrix(true, 'first'),
    'The scenarios added later. Bob is on the page only in the first column.',
    matrix(true, 'added'),
    '## Limits',
    [
      '- The pages are invented and small. They show which containers are covered, not how often this happens in real projects.',
      '- The containers and scenarios were chosen after reading the code of the fix, to look for gaps. The counts are therefore not a rate.',
      '- CI runs the two releases. The answers of the unreleased fix come from a local run on Windows.',
    ].join('\n'),
  ];
  return `${parts.join('\n\n')}\n`;
}
