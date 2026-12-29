import type { Verdict } from '../../src/models/types.ts';

/** The smallest pages that show one answer of HealGuard. `.x` is the element recorded before and healed after. */
export interface Example {
  id: string;
  about: string;
  before: string;
  after: string;
  /** What healguard 1.0.0 answers. An expectation about the tool, not a judgement of the repair. */
  verdict: Verdict;
  reason: string;
}

const MESSAGE = 'Email or password is wrong.';
const ERROR = `<h1>Sign in</h1><form><div class="x">${MESSAGE}</div></form>`;
/** The login form of the next release inside a new wrapper. */
const card = (target: 'wrapper' | 'message', extra = ''): string =>
  `<div class="${target === 'wrapper' ? 'x' : 'card'}"><form><h1>Welcome back</h1>
     <label>Email <input></label><label>Password <input></label>${extra}<button>Sign in</button>
     <div class="${target === 'message' ? 'x' : 'alert'}">${MESSAGE}</div></form></div>`;

const cards = (labels: [string, string], target: 0 | 1): string =>
  ['Torque wrench', 'Spirit level']
    .map(
      (name, i) =>
        `<article><h3>${name}</h3><button${i === target ? ' class="x"' : ''}>${labels[i]}</button></article>`,
    )
    .join('');

const button = (label: string): string => `<h1>Account</h1><button class="x">${label}</button>`;

export const EXAMPLES: Example[] = [
  {
    id: 'wrapper',
    about: 'HLM-06: an error message healed to the wrapper around the whole form',
    before: ERROR,
    after: card('wrapper'),
    verdict: 'uncertain',
    reason: 'possible copy edit',
  },
  {
    id: 'wrapper-more-text',
    about: 'the same wrong heal when the form has one more link',
    before: ERROR,
    after: card('wrapper', '<a href="/forgot">Forgot your login details? Reset them</a>'),
    verdict: 'different',
    reason: 'accessible name changed',
  },
  {
    id: 'wrapper-below-heading',
    about: 'the same wrong heal when the page has a heading above the wrapper',
    before: ERROR,
    after: `<h1>Toolbox shop</h1>${card('wrapper')}`,
    verdict: 'different',
    reason: 'accessible name changed',
  },
  {
    id: 'message',
    about: 'the right heal: the message itself, under a new heading',
    before: ERROR,
    after: card('message'),
    verdict: 'uncertain',
    reason: 'page context (heading/container/label) changed',
  },
  {
    id: 'other-card',
    about: 'HLM-11: the button of another product',
    before: cards(['In cart', 'Add to cart'], 0),
    after: cards(['In basket', 'Add to basket'], 1),
    verdict: 'different',
    reason: '"in cart" -> "add to basket"',
  },
  {
    id: 'same-card',
    about: 'EXT-131: the right button, relabelled',
    before: cards(['In cart', 'Add to cart'], 0),
    after: cards(['In basket', 'Add to basket'], 0),
    verdict: 'different',
    reason: '"in cart" -> "in basket"',
  },
  {
    id: 'log-in',
    about: 'HLM-03: Log in relabelled to Sign in',
    before: button('Log in'),
    after: button('Sign in'),
    verdict: 'different',
    reason: 'accessible name changed',
  },
  {
    id: 'log-out',
    about: 'HLM-10: Log out relabelled to Sign out',
    before: button('Log out'),
    after: button('Sign out'),
    verdict: 'different',
    reason: 'accessible name changed',
  },
  {
    id: 'checkout',
    about: 'HLM-16: Checkout relabelled to Place order',
    before: button('Checkout'),
    after: button('Place order'),
    verdict: 'different',
    reason: 'accessible name changed',
  },
  {
    id: 'copy-edit',
    about: 'control: a label that keeps half of its words',
    before: button('Save'),
    after: button('Save changes'),
    verdict: 'uncertain',
    reason: 'possible copy edit',
  },
  {
    id: 'symbols',
    about: 'EXT-076: plus healed to minus',
    before: button('+'),
    after: button('-'),
    verdict: 'uncertain',
    reason: 'possible copy edit',
  },
];
