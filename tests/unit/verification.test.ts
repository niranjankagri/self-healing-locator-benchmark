import { describe, expect, it } from 'vitest';
import { parseSeleniumBy, toPlaywright, toSeleniumBy } from '../../src/adapters/healenium/locators.ts';
import { assertBusinessResult, sameValue } from '../../src/verification/assertions.ts';
import { comparePayloads } from '../../src/verification/payload.ts';
import { anObservation } from '../support/factory.ts';

describe('locator conversion', () => {
  it.each([
    ['tc050', 'By.id: email', 'css=[id="email"]'],
    ['tc051', 'By.cssSelector: div.card', 'css=div.card'],
    ['tc052', "By.xpath: //a[text()='x']", "xpath=//a[text()='x']"],
  ])('%s %s', (_id, selenium, playwright) => {
    const locator = parseSeleniumBy(selenium);
    expect(toPlaywright(locator)).toBe(playwright);
    expect(toSeleniumBy(locator)).toBe(selenium);
  });

  it('tc053 an id with quotes or a backslash cannot break out of the selector', () => {
    expect(toPlaywright({ by: 'id', value: 'a"b\\c' })).toBe('css=[id="a\\"b\\\\c"]');
  });

  it('tc054 an unknown locator kind is an error, not a guess', () => {
    expect(() => parseSeleniumBy('By.linkText: Home')).toThrow('Unsupported Selenium locator');
    expect(() => parseSeleniumBy('email')).toThrow('Unsupported Selenium locator');
  });
});

describe('business assertions', () => {
  const post = { method: 'POST', path: '/api/cart', body: { id: 7, qty: 1 } };

  it('tc055 a request must match method, path and body, whatever the key order', () => {
    const assertion = {
      type: 'request',
      method: 'POST',
      path: '/api/cart',
      body: { qty: 1, id: 7 },
    } as const;
    expect(assertBusinessResult(assertion, anObservation({ requests: [post] })).passed).toBe(true);
    const other = anObservation({ requests: [{ ...post, body: { id: 8, qty: 1 } }] });
    expect(assertBusinessResult(assertion, other).passed).toBe(false);
    expect(assertBusinessResult(assertion, anObservation()).passed).toBe(false);
  });

  it('tc056 an extra change fails the assertion, an extra read does not', () => {
    const assertion = { type: 'request', method: 'POST', path: '/api/cart' } as const;
    const get = { method: 'GET', path: '/api/cart', body: null };
    const extra = { method: 'DELETE', path: '/api/cart/7', body: null };
    expect(assertBusinessResult(assertion, anObservation({ requests: [post, get] })).passed).toBe(true);
    expect(assertBusinessResult(assertion, anObservation({ requests: [post, extra] })).passed).toBe(false);
  });

  it('tc057 page, text and stored state', () => {
    const seen = anObservation({ path: '/cart', text: 'Total 5', storage: { cart: '[1,2]' } });
    expect(assertBusinessResult({ type: 'url', path: '/cart' }, seen).passed).toBe(true);
    expect(assertBusinessResult({ type: 'url', path: '/' }, seen).passed).toBe(false);
    expect(assertBusinessResult({ type: 'text', pattern: '^Total \\d$' }, seen).passed).toBe(true);
    expect(assertBusinessResult({ type: 'text', pattern: 'x' }, anObservation()).passed).toBe(false);
    expect(assertBusinessResult({ type: 'state', key: 'cart', equals: [1, 2] }, seen).passed).toBe(true);
    expect(assertBusinessResult({ type: 'state', key: 'cart', equals: [2, 1] }, seen).passed).toBe(false);
    expect(assertBusinessResult({ type: 'state', key: 'user', equals: 'x' }, seen)).toEqual({
      passed: false,
      detail: 'user: not set',
    });
  });

  it('tc058 a failed step never passes', () => {
    const seen = anObservation({ path: '/cart', failure: 'timeout' });
    expect(assertBusinessResult({ type: 'url', path: '/cart' }, seen).passed).toBe(false);
  });

  it('tc059 values are compared deeply and arrays keep their order', () => {
    expect(sameValue({ a: { x: 1, y: [1] } }, { a: { y: [1], x: 1 } })).toBe(true);
    expect(sameValue([1, 2], [2, 1])).toBe(false);
    expect(sameValue(undefined, null)).toBe(true);
  });
});

describe('payload comparison', () => {
  const request = (id: number) =>
    anObservation({ requests: [{ method: 'POST', path: '/api/cart', body: { id } }] });

  it('tc060 the same endpoint with another product is different', () => {
    const result = comparePayloads(request(1), request(2), 'click');
    expect(result.verdict).toBe('different');
    expect(result.reasons[0]).toContain('requests differ');
    expect(comparePayloads(request(1), request(1), 'click').verdict).toBe('same');
  });

  it('tc061 every other visible change counts too', () => {
    const base = anObservation();
    const changes = [{ path: '/x' }, { dialogs: ['alert'] }, { storage: { a: '1' } }, { failure: 'timeout' }];
    for (const change of changes) {
      expect(comparePayloads(base, anObservation(change), 'fill').reasons).toHaveLength(1);
    }
    expect(comparePayloads(anObservation({ dialogs: ['confirm'] }), base, 'click').reasons[0]).toContain(
      'confirm -> none',
    );
    expect(comparePayloads(request(1), base, 'click').reasons[0]).toContain('-> none');
  });

  it('tc062 a lookup that only reads has nothing to compare', () => {
    expect(comparePayloads(request(1), request(2), 'read').verdict).toBe('not-applicable');
  });
});
