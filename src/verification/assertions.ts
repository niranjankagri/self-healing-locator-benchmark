import type { Assertion, Observation, ObservedRequest } from '../models/types.ts';

const sorted = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [k, sorted(v)]),
    );
  }
  return value;
};
/** Equality that ignores the order of object keys. */
export const sameValue = (a: unknown, b: unknown): boolean =>
  JSON.stringify(sorted(a) ?? null) === JSON.stringify(sorted(b) ?? null);

export const isMutating = (r: ObservedRequest): boolean => !['GET', 'HEAD'].includes(r.method);

const describe = (r: ObservedRequest): string =>
  `${r.method} ${r.path}${r.body == null ? '' : ` ${JSON.stringify(r.body)}`}`;

/**
 * Checks the business result of a step: the right request (and no other change), page, text or stored state.
 * It is written per lookup in business terms and is used to prove the labels, not to verify a repair.
 */
export function assertBusinessResult(
  assertion: Assertion,
  seen: Observation,
): { passed: boolean; detail: string } {
  if (seen.failure) return { passed: false, detail: `the step failed: ${seen.failure}` };
  switch (assertion.type) {
    case 'request': {
      const matches = (r: ObservedRequest): boolean =>
        r.method === assertion.method &&
        r.path === assertion.path &&
        (assertion.body === undefined || sameValue(r.body, assertion.body));
      const passed = seen.requests.some(matches) && !seen.requests.some((r) => isMutating(r) && !matches(r));
      return { passed, detail: `requests: ${seen.requests.map(describe).join(', ') || 'none'}` };
    }
    case 'url':
      return { passed: seen.path === assertion.path, detail: `page: ${seen.path}` };
    case 'text':
      return {
        passed: new RegExp(assertion.pattern).test(seen.text ?? ''),
        detail: `text: ${JSON.stringify(seen.text)}`,
      };
    case 'state': {
      const raw = seen.storage[assertion.key];
      return {
        passed: raw !== undefined && sameValue(JSON.parse(raw), assertion.equals),
        detail: `${assertion.key}: ${raw ?? 'not set'}`,
      };
    }
  }
}
