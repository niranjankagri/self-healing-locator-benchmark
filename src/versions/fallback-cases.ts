import {
  ALL,
  BOB,
  CONTAINERS,
  owners,
  REPLACED,
  SORTED,
  type Container,
  type PageState,
} from './containers.ts';

/** What tells the users apart, and so what HealGuard could use. */
export const KINDS = {
  alike: 'Every container looks the same',
  unseen: 'Container that is not recorded',
  control: 'Control: a row, heading or name tells the users apart',
} as const;
export type Kind = keyof typeof KINDS;
export type FallbackContainer = Omit<Container, 'group'> & { kind: Kind };

const reuse = (kind: Kind, ...ids: string[]): FallbackContainer[] =>
  ids.map((id) => {
    const found = CONTAINERS.find((c) => c.id === id);
    if (!found) throw new Error(`There is no container "${id}"`);
    const { name, part, whole, button } = found;
    return { id, name, kind, part, whole, button };
  });

/** The pages of the container comparison, a repeated legend, and a button that names its user. */
export const FALLBACK_CONTAINERS: FallbackContainer[] = [
  ...reuse('alike', 'form-in-row', 'input-row'),
  {
    id: 'legend',
    name: 'Fieldset with the legend "Actions"',
    kind: 'alike',
    part: (user, button) => `<div><p>${user}</p><fieldset><legend>Actions</legend>${button}</fieldset></div>`,
  },
  ...reuse('unseen', 'article', 'group', 'aria-item', 'section-by-id'),
  ...reuse('control', 'row', 'card'),
  {
    id: 'unique',
    name: 'Button with the user in its name',
    kind: 'control',
    part: (user) => `<div><p>${user}</p><button type="button">Delete ${user}</button></div>`,
  },
];

const [ALICE, CARA, DAVE] = ['Alice', 'Cara', 'Dave'];
export const PAGES = {
  unchanged: { what: 'Nothing changed', page: { users: ALL } },
  swapped: { what: 'Alice and Bob swapped', page: { users: SORTED } },
  replaced: { what: 'Dave replaced Bob', page: { users: REPLACED } },
  removed: { what: 'Bob is gone', page: { users: [ALICE, CARA] } },
  'removed-outside': {
    what: 'Bob is gone, button outside',
    page: { users: [ALICE, CARA], outside: true },
  },
} as const satisfies Record<string, { what: string; page: { users: string[]; outside?: boolean } }>;
export type PageId = keyof typeof PAGES;

/**
 * What `resolve()` gets. `owner` is whose button it has to judge, written down before any build ran. The primary locator is
 * missing unless `primary` is set.
 */
export interface Attempt {
  id: string;
  what: string;
  page: PageId;
  owner: string;
  primary?: true;
  /** The button of another user, in case the working primary locator is passed over. */
  fallback?: string;
}
export const ATTEMPTS: Attempt[] = [
  { id: 'unchanged-place', what: 'Nothing changed, second button', page: 'unchanged', owner: BOB },
  { id: 'swapped-place', what: 'Alice and Bob swapped, second button', page: 'swapped', owner: ALICE },
  { id: 'replaced-place', what: 'Dave replaced Bob, second button', page: 'replaced', owner: DAVE },
  { id: 'removed-place', what: 'Bob is gone, second button', page: 'removed', owner: CARA },
  {
    id: 'outside-place',
    what: 'Bob is gone, button outside, second button',
    page: 'removed-outside',
    owner: CARA,
  },
  { id: 'swapped-bob', what: "Alice and Bob swapped, Bob's button", page: 'swapped', owner: BOB },
  {
    id: 'unchanged-primary',
    what: 'Nothing changed, primary locator finds Bob',
    page: 'unchanged',
    owner: BOB,
    primary: true,
    fallback: CARA,
  },
  {
    id: 'swapped-primary',
    what: 'Alice and Bob swapped, primary locator finds Bob',
    page: 'swapped',
    owner: BOB,
    primary: true,
    fallback: ALICE,
  },
  {
    id: 'swapped-primary-place',
    what: 'Alice and Bob swapped, primary locator finds the second button',
    page: 'swapped',
    owner: ALICE,
    primary: true,
    fallback: CARA,
  },
];

/** The page of HealGuard issue #14, as it is written there: two rows, each with a form around the button, then swapped. */
export const TWO_ROWS = {
  container: 'form-in-row',
  recorded: [ALICE, BOB],
  page: { users: [BOB, ALICE] },
  owner: ALICE,
};

/** Where a button is on the page, so a test never depends on a mark the healer could use. */
export function positionOf(page: PageState, owner: string): number {
  const position = owners(page).indexOf(owner);
  if (position < 0) throw new Error(`${owner} has no button here`);
  return position;
}
