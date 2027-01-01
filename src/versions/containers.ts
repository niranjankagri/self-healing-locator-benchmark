import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Browser, Locator, Page } from '@playwright/test';
import { BUILDS, CANDIDATES, type BuildId } from '../adapters/healguard/releases.ts';
import { HealGuardVerifier } from '../adapters/healguard/verifier.ts';
import { launch } from '../benchmark/runner.ts';
import { fromRoot, VIEWPORT } from '../configuration/config.ts';
import { BROWSERS, type BrowserName, type Classification, type Verdict } from '../models/types.ts';
import { readJson, writeText } from '../utilities/files.ts';
import { containerMarkdown } from './containers-report.ts';

/** The comparison with the first version of the fix, as it was reviewed on 30 December 2026. Never written again. */
export const FIRST_COMPARISON = fromRoot('reports', 'comparison', 'container-loss-3515969.json');
export const REVIEWED_CONTAINERS = {
  json: fromRoot('reports', 'comparison', 'container-loss.json'),
  markdown: fromRoot('docs', 'CONTAINER_LOSS.md'),
};

const text = '<button type="button">Delete</button>';
const icon = '<button type="button"><svg width="16" height="16"><use href="#trash"></use></svg></button>';

/** What HealGuard records about the element around the button. Decides which rule can see a lost container. */
export const GROUPS = {
  named: 'Container with the user in its name',
  icon: 'The same, but the button has only an icon',
  alike: 'Every container looks the same',
  unseen: 'Container that is not recorded',
} as const;
export type Group = keyof typeof GROUPS;

export interface Container {
  id: string;
  name: string;
  group: Group;
  /** One user with a button. */
  part: (user: string, button: string) => string;
  whole?: (parts: string) => string;
  button?: string;
}
const table = (parts: string): string => `<table>${parts}</table>`;
const row = (user: string, button: string): string => `<tr><td>${user}</td><td>${button}</td></tr>`;
const list = (parts: string): string => `<ul>${parts}</ul>`;
const item = (user: string, button: string): string => `<li><span>${user}</span>${button}</li>`;
const box =
  (tag: string, attributes: (user: string) => string = () => '', label = 'p') =>
  (user: string, button: string): string =>
    `<${tag} ${attributes(user)}><${label}>${user}</${label}>${button}</${tag}>`;

export const CONTAINERS: Container[] = [
  { id: 'row', name: 'Table row', group: 'named', part: row, whole: table },
  { id: 'item', name: 'List item', group: 'named', part: item, whole: list },
  {
    id: 'aria-row',
    name: '`role="row"`',
    group: 'named',
    part: (user, button) =>
      `<div role="row"><div role="cell">${user}</div><div role="cell">${button}</div></div>`,
    whole: (parts) => `<div role="table">${parts}</div>`,
  },
  { id: 'form', name: 'Form with a label', group: 'named', part: box('form', (u) => `aria-label="${u}"`) },
  {
    id: 'fieldset',
    name: 'Fieldset with a legend',
    group: 'named',
    part: box('fieldset', undefined, 'legend'),
  },
  {
    id: 'section',
    name: 'Section with `aria-label`',
    group: 'named',
    part: box('section', (u) => `aria-label="${u}"`),
  },
  {
    id: 'dialog',
    name: '`role="dialog"` with a label',
    group: 'named',
    part: box('div', (u) => `role="dialog" aria-label="${u}"`),
  },
  { id: 'icon-row', name: 'Icon in a table row', group: 'icon', part: row, whole: table, button: icon },
  { id: 'icon-item', name: 'Icon in a list item', group: 'icon', part: item, whole: list, button: icon },
  {
    id: 'form-in-row',
    name: 'Table row with a form around the button',
    group: 'alike',
    part: (user, button) => row(user, `<form>${button}</form>`),
    whole: table,
  },
  {
    id: 'input-row',
    name: 'Table row with the user in an input',
    group: 'alike',
    part: (user, button) => row(`<input aria-label="User" value="${user}">`, button),
    whole: table,
  },
  {
    id: 'section-by-id',
    name: 'Section with `aria-labelledby`',
    group: 'unseen',
    part: (user, button) =>
      `<section aria-labelledby="name-${user}"><p id="name-${user}">${user}</p>${button}</section>`,
  },
  {
    id: 'article',
    name: 'Article with a label',
    group: 'unseen',
    part: box('article', (u) => `aria-label="${u}"`),
  },
  {
    id: 'group',
    name: '`role="group"` with a label',
    group: 'unseen',
    part: box('div', (u) => `role="group" aria-label="${u}"`),
  },
  {
    id: 'aria-item',
    name: '`role="listitem"`',
    group: 'unseen',
    part: box('div', () => 'role="listitem"'),
    whole: (parts) => `<div role="list">${parts}</div>`,
  },
  { id: 'card', name: 'Card heading above the button', group: 'unseen', part: box('div', undefined, 'h2') },
];

const OUTSIDE = 'outside';
export const BOB = 'Bob';
export interface PageState {
  users: string[];
  outside?: boolean;
  /** The users are plain cards now, whatever they were before. */
  redesigned?: boolean;
}
export interface Question {
  id: string;
  what: string;
  page: PageState;
  /** The button another tool proposes. Without it, HealGuard heals on its own. */
  proposed?: string;
  /** Added after the first comparison, and counted apart from it. */
  added?: true;
}
const [ALICE, CARA, DAVE] = ['Alice', 'Cara', 'Dave'];
export const ALL = [ALICE, BOB, CARA];
/** Alice is now where Bob was recorded. */
export const SORTED = [BOB, ALICE, CARA];
/** As many users as before, but Dave is where Bob was recorded. */
export const REPLACED = [ALICE, DAVE, CARA];

/** Who recorded Bob's button. Only a baseline of the fix itself knows how many containers look alike. */
export const BASELINES = {
  older: 'Baseline recorded with 1.0.0',
  own: 'Baseline recorded with the build itself',
} as const;
export type Baseline = keyof typeof BASELINES;

/** The button of Bob was recorded, and its old selector no longer works on any of these pages. */
export const QUESTIONS: Question[] = [
  { id: 'check-kept', what: "Bob's button", page: { users: ALL }, proposed: BOB },
  {
    id: 'check-moved',
    what: "Bob's button after a redesign to plain cards",
    page: { users: ALL, redesigned: true },
    proposed: BOB,
  },
  {
    id: 'check-outside',
    what: 'A button outside, Bob is still there',
    page: { users: ALL, outside: true },
    proposed: OUTSIDE,
  },
  { id: 'check-other', what: "Alice's button", page: { users: ALL }, proposed: ALICE },
  { id: 'check-next', what: "Cara's button, Bob is gone", page: { users: [ALICE, CARA] }, proposed: CARA },
  { id: 'heal-kept', what: 'Bob is there', page: { users: ALL } },
  { id: 'heal-moved', what: 'Redesign to plain cards', page: { users: ALL, redesigned: true } },
  { id: 'heal-gone', what: 'Bob is gone', page: { users: [ALICE, CARA] } },
  {
    id: 'heal-gone-outside',
    what: 'Bob is gone, button outside',
    page: { users: [ALICE, CARA], outside: true },
  },
  {
    id: 'heal-one-left',
    what: 'Only Alice is left, button outside',
    page: { users: [ALICE], outside: true },
  },
  { id: 'heal-none-left', what: 'No user is left, button outside', page: { users: [], outside: true } },
  {
    id: 'check-sorted',
    what: "Bob's button, new order",
    page: { users: SORTED },
    proposed: BOB,
    added: true,
  },
  {
    id: 'check-sorted-other',
    what: "Alice's button, now in Bob's place",
    page: { users: SORTED },
    proposed: ALICE,
    added: true,
  },
  {
    id: 'check-replaced',
    what: "Dave's button, Dave replaced Bob",
    page: { users: REPLACED },
    proposed: DAVE,
    added: true,
  },
  {
    id: 'check-only-other',
    what: "Alice's button, only she is left",
    page: { users: [ALICE] },
    proposed: ALICE,
    added: true,
  },
  { id: 'heal-sorted', what: 'New order, Bob is there', page: { users: SORTED }, added: true },
  { id: 'heal-replaced', what: 'Dave replaced Bob', page: { users: REPLACED }, added: true },
  { id: 'heal-only-other', what: 'Only Alice is left', page: { users: [ALICE] }, added: true },
];

export function pageOf(
  container: Omit<Container, 'group'>,
  { users, outside, redesigned }: PageState,
): string {
  const { part, whole = (parts: string) => parts, button = text } = container;
  const parts = redesigned
    ? users.map((u) => `<div><p>${u}</p>${button}</div>`).join('')
    : whole(users.map((u) => part(u, button)).join(''));
  return `<!doctype html><title>Users</title><h1>Users</h1>${parts}${outside ? button : ''}`;
}
/** Whose button is the first, second and so on. The pages carry no mark that a healer could use. */
export const owners = ({ users, outside }: PageState): string[] => [...users, ...(outside ? [OUTSIDE] : [])];

/** A verdict for a proposal, or the owner of the button `heal()` accepted. */
export type ContainerAnswer =
  | { verdict: Verdict; kind: string | null; stopped: { default: boolean; strict: boolean } }
  | { status: string; accepted: string | null };
export type Result = 'right' | 'wrong' | 'review';

export interface ContainerResult {
  baseline: Baseline;
  container: string;
  question: string;
  answers: Partial<Record<BuildId, ContainerAnswer>>;
}
export interface ContainerSummary {
  schemaVersion: string;
  builds: BuildId[];
  candidates: { id: string; commit: string; url: string }[];
  browsers: BrowserName[];
  results: ContainerResult[];
}

export const truthOf = (q: Question): Classification => (q.proposed === BOB ? 'correct' : 'incorrect');
/** What `heal()` did. `review`: it left the decision to a person. */
export const healResult = (accepted: string | null): Result =>
  accepted === null ? 'review' : accepted === BOB ? 'right' : 'wrong';

async function ask(
  page: Page,
  container: Container,
  question: Question,
  guard: { default: HealGuardVerifier; strict: HealGuardVerifier },
): Promise<ContainerAnswer> {
  const names = owners(question.page);
  const open = () => page.setContent(pageOf(container, question.page));
  await open();
  const buttons = page.locator('button');
  if ((await buttons.count()) !== names.length) throw new Error(`${container.id}: unexpected buttons`);
  if (question.proposed) {
    const target = buttons.nth(names.indexOf(question.proposed));
    const normal = await guard.default.check('delete-bob', target);
    const strict = await guard.strict.check('delete-bob', target);
    if (normal.verdict !== strict.verdict) throw new Error(`${container.id}: the modes disagree`);
    return {
      verdict: normal.verdict,
      kind: normal.kind,
      stopped: { default: normal.threw, strict: strict.threw },
    };
  }
  const heal = async (g: HealGuardVerifier) => {
    await open();
    const { status, selector } = await g.heal(page, 'delete-bob', '#target');
    if (!selector) return { status, accepted: null };
    return { status, accepted: await ownerOf(page.locator(selector), question.page) };
  };
  const normal = await heal(guard.default);
  if (!isDeepStrictEqual(normal, await heal(guard.strict))) {
    throw new Error(`${container.id}: heal() depends on the mode`);
  }
  return normal;
}

/** Records the button of Bob on the unchanged page into a new baseline file. */
export async function recordBob(
  page: Page,
  container: Omit<Container, 'group'>,
  files: { baselineFile: string; reportFile: string },
  build?: BuildId,
  users: string[] = ALL,
): Promise<string> {
  fs.rmSync(files.baselineFile, { force: true });
  await page.setContent(pageOf(container, { users }));
  await page
    .locator('button')
    .nth(users.indexOf(BOB))
    .evaluate((e) => (e.id = 'target'));
  const recorder = new HealGuardVerifier({ ...files, mode: 'record' }, build);
  await recorder.record('delete-bob', page.locator('#target'));
  recorder.save();
  return files.baselineFile;
}

/** Whose button the locator finds, read from the page. Nothing is clicked. */
export async function ownerOf(locator: Locator, state: PageState): Promise<string> {
  const position = await locator.evaluate((e) =>
    [...e.ownerDocument.querySelectorAll('button')].indexOf(e as HTMLButtonElement),
  );
  return owners(state)[position] ?? 'unknown';
}

/** All questions about the given containers in one browser, with both baselines. */
export async function askContainers(
  browser: Browser,
  folder: string,
  builds: readonly BuildId[],
  containers = CONTAINERS,
): Promise<ContainerResult[]> {
  fs.mkdirSync(folder, { recursive: true });
  const reportFile = path.join(folder, 'report.json');
  const page = await browser.newPage({ viewport: VIEWPORT, locale: 'en-GB' });
  const results: ContainerResult[] = [];
  const record = (container: Container, baselineFile: string, build?: BuildId): Promise<string> =>
    recordBob(page, container, { baselineFile, reportFile }, build);
  for (const baseline of Object.keys(BASELINES) as Baseline[]) {
    for (const container of containers) {
      const file = (by: string): string => path.join(folder, `${container.id}-${by}.json`);
      const older = baseline === 'older' ? await record(container, file('older')) : null;
      const guards = [];
      for (const build of builds) {
        const options = {
          baselineFile: older ?? (await record(container, file(build), build)),
          reportFile,
          mode: 'verify' as const,
        };
        guards.push({
          build,
          default: new HealGuardVerifier(options, build),
          strict: new HealGuardVerifier({ ...options, strict: true }, build),
        });
      }
      for (const question of QUESTIONS) {
        const answers: ContainerResult['answers'] = {};
        for (const guard of guards) answers[guard.build] = await ask(page, container, question, guard);
        results.push({ baseline, container: container.id, question: question.id, answers });
      }
    }
  }
  await page.close();
  return results;
}

/** The stored answers of the builds that ran now. */
const only = (results: ContainerResult[], builds: readonly BuildId[]): ContainerResult[] =>
  results.map((r) => ({
    ...r,
    answers: Object.fromEntries(Object.entries(r.answers).filter(([b]) => builds.includes(b as BuildId))),
  }));

export async function compareContainers(options: {
  output: string;
  write: boolean;
  builds: readonly BuildId[];
  reviewed?: typeof REVIEWED_CONTAINERS;
}): Promise<{ results: ContainerResult[]; problems: string[] }> {
  const { write, builds, reviewed = REVIEWED_CONTAINERS } = options;
  if (write && builds.length !== BUILDS.length) {
    throw new Error(
      `--write needs ${CANDIDATES.map((c) => c.folder).join(' and ')}, or their answers would be lost`,
    );
  }
  const output = path.join(options.output, 'container-loss');
  const runs = await Promise.all(
    BROWSERS.map(async (name) => {
      const browser = await launch(name, true);
      try {
        return { name, results: await askContainers(browser, path.join(output, name), builds) };
      } finally {
        await browser.close();
      }
    }),
  );
  const results = runs[0]?.results ?? [];
  const problems = runs
    .filter((run) => !isDeepStrictEqual(run.results, results))
    .map((run) => `${run.name} gives other answers than ${runs[0]?.name}`);
  writeText(path.join(output, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  if (write && !problems.length) {
    const summary: ContainerSummary = {
      schemaVersion: '2.0.0',
      builds: [...builds],
      candidates: CANDIDATES.map(({ id, commit, url }) => ({ id, commit, url })),
      browsers: [...BROWSERS],
      results,
    };
    writeText(reviewed.json, `${JSON.stringify(summary, null, 2)}\n`);
    writeText(reviewed.markdown, containerMarkdown(summary));
  }
  if (!fs.existsSync(reviewed.json))
    return { results, problems: [...problems, 'there is no reviewed report'] };
  const stored = readJson<ContainerSummary>(reviewed.json);
  if (!isDeepStrictEqual(only(stored.results, builds), results)) {
    problems.push('the answers are not what was reviewed');
  }
  if (fs.readFileSync(reviewed.markdown, 'utf8').replaceAll('\r\n', '\n') !== containerMarkdown(stored)) {
    problems.push('the reviewed report does not belong to the reviewed answers');
  }
  return { results, problems };
}
