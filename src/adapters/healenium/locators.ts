import type { LocatorSpec } from '../../models/types.ts';

const KINDS: Record<string, LocatorSpec['by']> = { id: 'id', cssSelector: 'css', xpath: 'xpath' };

/** Reads Selenium's `By.toString()` form, for example `By.cssSelector: div.card`. */
export function parseSeleniumBy(text: string): LocatorSpec {
  const match = /^By\.(\w+): ([\s\S]+)$/.exec(text);
  const by = match?.[1] ? KINDS[match[1]] : undefined;
  if (!match?.[2] || !by) throw new Error(`Unsupported Selenium locator: ${text}`);
  return { by, value: match[2] };
}

export function toSeleniumBy(locator: LocatorSpec): string {
  const kind = { id: 'id', css: 'cssSelector', xpath: 'xpath' }[locator.by];
  return `By.${kind}: ${locator.value}`;
}

/** The same locator as a Playwright selector string. An id is matched exactly, whatever characters it holds. */
export function toPlaywright(locator: LocatorSpec): string {
  switch (locator.by) {
    case 'id':
      return `css=[id="${locator.value.replace(/["\\]/g, '\\$&')}"]`;
    case 'css':
      return `css=${locator.value}`;
    case 'xpath':
      return `xpath=${locator.value}`;
  }
}
