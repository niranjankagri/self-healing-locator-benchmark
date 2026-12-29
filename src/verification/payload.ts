import type { Observation } from '../models/types.ts';
import { sameValue } from './assertions.ts';

/**
 * The benchmark's own behaviour comparison. Like HealGuard's effect check it compares the step before and after the
 * release without knowing the expected result, but it also looks at request payloads, query strings, stored state
 * and the follow-up steps. It measures what that extra evidence would add; it is not part of HealGuard.
 */
export function comparePayloads(
  base: Observation,
  now: Observation,
  action: 'click' | 'fill' | 'read',
): { verdict: 'same' | 'different' | 'not-applicable'; reasons: string[] } {
  if (action === 'read') return { verdict: 'not-applicable', reasons: ['the lookup only reads text'] };
  const reasons: string[] = [];
  if (now.failure) reasons.push(`the step failed: ${now.failure}`);
  if (!sameValue(base.requests, now.requests)) {
    const list = (o: Observation): string => o.requests.map((r) => JSON.stringify(r)).join(', ') || 'none';
    reasons.push(`requests differ: ${list(base)} -> ${list(now)}`);
  }
  if (base.path !== now.path) reasons.push(`page differs: ${base.path} -> ${now.path}`);
  if (!sameValue(base.dialogs, now.dialogs)) {
    reasons.push(`dialogs differ: ${base.dialogs.join() || 'none'} -> ${now.dialogs.join() || 'none'}`);
  }
  if (!sameValue(base.storage, now.storage)) reasons.push('stored state differs');
  return { verdict: reasons.length ? 'different' : 'same', reasons };
}
