import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Classification, Verdict } from '../../src/models/types.ts';
import { readJson } from '../../src/utilities/files.ts';
import { REVIEWED } from '../../src/versions/command.ts';
import {
  MESSAGE_SETS,
  messageChecksum,
  messageManifest,
  messageTruths,
} from '../../src/versions/messages.ts';
import type { VersionSummary } from '../../src/versions/summary.ts';
import { wrapperMarkdown } from '../../src/versions/wrappers-report.ts';
import {
  publishedProblems,
  REVIEWED_WRAPPERS,
  summariseWrappers,
  type WrapperRow,
  type WrapperSummary,
} from '../../src/versions/wrappers.ts';

const stored = readJson<WrapperSummary>(REVIEWED_WRAPPERS.json);
const published = readJson<VersionSummary>(REVIEWED.json);

describe('messages and panels', () => {
  it('tc398 every repair has one label, one right and one wrong per page, and no id is used twice', () => {
    const all = MESSAGE_SETS.flatMap((set) => {
      const ids = messageManifest(set).pairs.flatMap((p) => p.proposals.map((x) => x.id));
      const { truths } = messageTruths(set);
      expect(truths.map((t) => t.caseId)).toEqual(ids);
      for (const pair of messageManifest(set).pairs) {
        const labels = pair.proposals.map((p) => truths.find((t) => t.caseId === p.id)?.classification);
        expect(labels).toEqual(['correct', 'incorrect']);
      }
      return ids;
    });
    expect(new Set(all).size).toBe(26);
    expect(all).toHaveLength(26);
  });

  it('tc399 the published pages are untouched, and the reviewed report belongs to its pages and numbers', () => {
    expect(messageChecksum()).toBe(published.messages.sha256);
    expect(stored.sets.map((s) => s.sha256)).toEqual(MESSAGE_SETS.map((set) => messageChecksum(set)));
    const text = fs.readFileSync(REVIEWED_WRAPPERS.markdown, 'utf8').replaceAll('\r\n', '\n');
    expect(text).toBe(wrapperMarkdown(stored));
  });

  it('tc400 another answer for a published repair is a problem', () => {
    const results = published.synthetic.results;
    expect(publishedProblems(stored, results)).toEqual([]);
    const changed = structuredClone(stored);
    const [first] = changed.results;
    if (!first) throw new Error('no results');
    first.answers['1.0.0'].verdict = 'different';
    expect(publishedProblems(changed, results)).toEqual([`${first.caseId} is not as published`]);
    expect(publishedProblems(stored, results.slice(1)).join()).toContain('another number of repairs');
  });

  it('tc401 the modes are counted from what stopped, and wrong and right are kept apart', () => {
    const row = (caseId: string, verdict: Verdict, stoppedByDefault: boolean, stoppedByStrict: boolean) => {
      const answer = { verdict, kind: null, reasons: [], score: 1 };
      const facts = { name: 'saved', heading: '', container: '', controls: 0 };
      const both = <T>(value: T) => ({ '1.0.0': value, '1.1.0': value });
      return {
        caseId,
        pair: caseId,
        change: '',
        set: 'dismiss-layouts',
        answers: both(answer),
        input: { verdict, before: facts, after: facts },
        containsMessage: false,
        stopped: { default: both(stoppedByDefault), strict: both(stoppedByStrict) },
      } satisfies WrapperRow;
    };
    const truths = new Map<string, Classification>([
      ['a', 'incorrect'],
      ['b', 'incorrect'],
      ['c', 'correct'],
      ['d', 'correct'],
    ]);
    const rows = [
      row('a', 'uncertain', false, true),
      row('b', 'same', false, false),
      row('c', 'uncertain', false, true),
      row('d', 'different', true, true),
    ];
    const { outcomes } = summariseWrappers(rows, truths, ['chromium']);
    expect(outcomes.all['1.1.0']).toEqual({
      wrong: { total: 2, accepted: 1, uncertain: 1, rejected: 0 },
      right: { total: 2, accepted: 0, uncertain: 1, rejected: 1 },
      modes: {
        default: { wrongPassed: 2, rightStopped: 1 },
        strict: { wrongPassed: 1, rightStopped: 2 },
      },
    });
    expect(outcomes['message-wrappers']['1.1.0'].wrong.total).toBe(0);
    expect(() => summariseWrappers(rows, new Map(), ['chromium'])).toThrow('no label');
  });
});
