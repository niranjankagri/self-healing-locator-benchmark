import { parseSeleniumBy, toSeleniumBy } from '../adapters/healenium/locators.ts';
import type { CaseInput, GroundTruth, LocatorSpec } from '../models/types.ts';
import { problem } from './importer.ts';
import type {
  ControlRow,
  ElementState,
  ExternalEntry,
  Problem,
  ReferenceScenario,
  ResolvedRow,
  Submission,
} from './model.ts';

/**
 * Other locators of the right element, for the heals that chose a wrong one. Test tc187 opens release 2 and checks that
 * each finds the element the ground truth names. A control with any other locator is refused.
 */
export const CONTROL_TARGETS: Record<string, LocatorSpec[]> = {
  'HLM-06': [
    { by: 'css', value: 'div.form-alert' },
    { by: 'css', value: '.form-alert' },
  ],
  'HLM-11': [
    { by: 'css', value: 'article:nth-child(1) > button' },
    { by: 'css', value: 'html > body > main > section > div > article:nth-child(1) > button' },
  ],
};

/** Selenium notation in one spelling, or null when it is another notation. */
export function normalised(locator: string): string | null {
  try {
    return toSeleniumBy(parseSeleniumBy(locator.trim()));
  } catch {
    return null;
  }
}

/** Role and name decide which state a page was in, compared as HealGuard shortens them. */
export const sameElement = (a: ElementState, b: ElementState): boolean => {
  const text = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 200);
  return text(a.role) === text(b.role) && text(a.name) === text(b.name);
};

export const isControl = (e: ExternalEntry): boolean => e.step?.review === 'control-correct-element';

/** A control may use plain CSS: it was written by a person, not proposed by Healenium. */
const targetOf = (e: ExternalEntry): string =>
  normalised(e.proposedLocator ?? '') ?? `By.cssSelector: ${e.proposedLocator?.trim()}`;

const isRightElement = (id: string, e: ExternalEntry): boolean =>
  (CONTROL_TARGETS[id] ?? []).some((t) => toSeleniumBy(t) === targetOf(e));

/** A check of the right element that is not called a control would be read as another proposal of Healenium. */
export function relabelled(e: ExternalEntry, cases: CaseInput[]): Problem[] {
  if (!e.step || isControl(e)) return [];
  const known = cases.some(
    (c) =>
      c.pageObjectMethod === e.caller?.trim() &&
      toSeleniumBy(c.originalLocator) === normalised(e.originalLocator ?? '') &&
      isRightElement(c.id, e),
  );
  return known
    ? [problem('the row checks the right element, but it is not marked as a control', undefined, e.row)]
    : [];
}

interface Context {
  cases: CaseInput[];
  truths: GroundTruth[];
  reference: ReferenceScenario[];
  plan: Pick<Submission, 'mapping' | 'outOfScope'>;
}

/** Pairs every control with the one scored check it belongs to. Whatever cannot be paired stops the import. */
export function resolveControls(
  controls: ExternalEntry[],
  rows: ResolvedRow[],
  { cases, truths, reference, plan }: Context,
): { controls: ControlRow[]; problems: Problem[] } {
  const problems: Problem[] = [];
  const fail = (message: string, e: ExternalEntry): [] => {
    const about = `${e.step?.journey}, ${e.caller}, ${e.originalLocator}, ${e.proposedLocator}`;
    problems.push(problem(message, `${message}: ${about}`, e.row));
    return [];
  };
  const place = (e: ExternalEntry): string =>
    JSON.stringify([e.step?.journey, e.caller?.trim(), normalised(e.originalLocator ?? '')]);

  const found = controls.flatMap((e): ControlRow[] => {
    if ([...plan.mapping, ...plan.outOfScope].some((s) => s.row === e.row)) {
      return fail('a control cannot be mapped or left out', e);
    }
    if (cases.some((c) => toSeleniumBy(c.proposedLocator) === targetOf(e))) {
      return fail('the row is marked as a control, but it checks a proposal of Healenium', e);
    }
    const pairs = rows.filter((r) => r.scenarioId !== null && place(r.entry) === place(e));
    const [pair] = pairs;
    if (!pair?.scenarioId) return fail('the control has no scored check in the same journey', e);
    if (pairs.length > 1 || controls.some((o) => o !== e && place(o) === place(e))) {
      return fail('the control fits several checks', e);
    }
    const id = pair.scenarioId;
    const truth = truths.find((t) => t.caseId === id);
    const own = reference.find((r) => r.scenarioId === id);
    if (pair.exclusion === 'different-proposal' || truth?.classification !== 'incorrect' || !own) {
      return fail('the control does not belong to a heal that chose a wrong element', e);
    }
    if (!isRightElement(id, e)) return fail('the control does not check the right element', e);
    // The ground truth has a text assertion for both heals. HealGuard stores names in lower case
    const { assertion } = truth;
    const passes =
      assertion.type === 'text' && new RegExp(assertion.pattern, 'i').test(e.checked?.name ?? '');
    return [
      {
        entry: e,
        scenarioId: id,
        pairedRow: pair.entry.row,
        pairedVerdict: pair.entry.verdict,
        sameState: passes && e.recorded !== null && sameElement(e.recorded, own.baseline),
      },
    ];
  });
  return { controls: found, problems };
}
