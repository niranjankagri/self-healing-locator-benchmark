/**
 * What rule B counts, fixed before any result existed: elements a person can operate, below the checked element.
 * A disabled control counts, a hidden one does not. The element itself never counts.
 */
export const CONTROL_SELECTOR = [
  'a[href]',
  'button',
  'input:not([type="hidden"])',
  'select',
  'textarea',
  'summary',
  '[contenteditable="true"]',
  ...[
    'button',
    'link',
    'checkbox',
    'radio',
    'switch',
    'textbox',
    'combobox',
    'slider',
    'menuitem',
    'tab',
  ].map((role) => `[role="${role}"]`),
].join(', ');

/** Runs in the browser. */
export const visibleControls = (element: Element, selector: string): number =>
  [...element.querySelectorAll(selector)].filter((e) => e.checkVisibility({ visibilityProperty: true }))
    .length;
