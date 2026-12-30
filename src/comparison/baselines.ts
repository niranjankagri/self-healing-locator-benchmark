import { isDeepStrictEqual } from 'node:util';
import { problem, SubmissionError } from './importer.ts';
import type { BaselineMode, Comparison, ExternalEntry } from './model.ts';

/** One check that is in both files, with whatever the choice of baseline changed. */
export interface BaselinePair {
  matched: ExternalEntry;
  last: ExternalEntry;
  scenarioId: string | null;
  recordedChanged: boolean;
  checkedChanged: boolean;
  verdictChanged: boolean;
  reasonsChanged: boolean;
}

/** A check that cannot be paired with certainty. It is reported and never guessed. */
export interface Unpaired {
  kind: 'missing' | 'ambiguous';
  matchedRows: number[];
  lastRows: number[];
}

/** What the choice of baseline did. The two files keep their own numbers; nothing here adds them up. */
export interface BaselineEffect {
  pairs: BaselinePair[];
  unpaired: Unpaired[];
  coverage: { matched: string[]; last: string[] };
}

function entriesOf(c: Comparison, mode: BaselineMode): { entry: ExternalEntry; scenarioId: string | null }[] {
  if (c.external?.format !== 'journey-checks' || c.external.submission.baseline !== mode) {
    throw new SubmissionError([
      problem(`the baseline effect needs a journey file with the ${mode} baseline`),
    ]);
  }
  const { rows, controls } = c.external;
  return [...rows, ...controls].sort((a, b) => a.entry.row - b.entry.row);
}

/** Pairs two replays of the same journeys by everything but the baseline. */
export function baselineEffect(matched: Comparison, last: Comparison): BaselineEffect {
  type Group = Record<'ours' | 'theirs', ReturnType<typeof entriesOf>>;
  const groups = new Map<string, Group>();
  for (const [side, items] of [
    ['ours', entriesOf(matched, 'matched-state')],
    ['theirs', entriesOf(last, 'last-recorded')],
  ] as const) {
    for (const item of items) {
      const { caller, originalLocator, proposedLocator, step } = item.entry;
      const key = JSON.stringify([step?.journey, caller, originalLocator, proposedLocator, step?.review]);
      const group = groups.get(key) ?? { ours: [], theirs: [] };
      group[side].push(item);
      groups.set(key, group);
    }
  }
  const pairs: BaselinePair[] = [];
  const unpaired: Unpaired[] = [];
  for (const { ours, theirs } of groups.values()) {
    if (ours.length !== theirs.length) {
      // One of several equal checks is gone, and nothing says which one
      const kind = ours.length && theirs.length ? 'ambiguous' : 'missing';
      const rows = (list: typeof ours): number[] => list.map((i) => i.entry.row);
      unpaired.push({ kind, matchedRows: rows(ours), lastRows: rows(theirs) });
      continue;
    }
    ours.forEach(({ entry: a, scenarioId }, i) => {
      const b = theirs[i]?.entry;
      if (!b) return;
      pairs.push({
        matched: a,
        last: b,
        scenarioId,
        recordedChanged: !isDeepStrictEqual(a.recorded, b.recorded),
        checkedChanged: !isDeepStrictEqual(a.checked, b.checked),
        verdictChanged: a.verdict !== b.verdict,
        reasonsChanged: !isDeepStrictEqual(a.reasons, b.reasons),
      });
    });
  }
  const covered = (c: Comparison): string[] => c.scenarios.filter((s) => s.external).map((s) => s.scenarioId);
  return { pairs, unpaired, coverage: { matched: covered(matched), last: covered(last) } };
}

export const changedPairs = ({ pairs }: BaselineEffect): BaselinePair[] =>
  pairs.filter((p) => p.recordedChanged || p.checkedChanged || p.verdictChanged || p.reasonsChanged);
