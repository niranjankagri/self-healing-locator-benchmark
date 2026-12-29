import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fromRoot } from '../../src/configuration/config.ts';
import type { DatasetName } from '../../src/models/types.ts';
import { casesFromProposals, deriveTruth, loadCases, loadTruths } from '../../src/scenarios/loader.ts';
import {
  checksumProblems,
  consistencyProblems,
  holdoutFiles,
  upstreamProblems,
  validateDatasets,
} from '../../src/scenarios/validator.ts';
import { listFiles, readJson } from '../../src/utilities/files.ts';
import { aCase, aTruth } from '../support/factory.ts';

describe('committed datasets', () => {
  it('tc070 all datasets, checksums and fixtures are valid', () => {
    const { problems, counts } = validateDatasets();
    expect(problems).toEqual([]);
    expect(counts.original).toBe(18);
    expect(counts.extended).toBeGreaterThanOrEqual(100);
  });

  it('tc071 the holdout freeze lists exactly its cases, labels and pages', () => {
    const { files } = readJson<{ files: Record<string, string> }>(fromRoot('datasets/holdout/FROZEN.json'));
    const expected = holdoutFiles().map((f) => f.slice(fromRoot().length + 1).replaceAll('\\', '/'));
    expect(Object.keys(files).sort()).toEqual(expected.sort());
  });

  it('tc072 only real Healenium output has a score, and only it is labelled as Healenium', () => {
    for (const name of ['original', 'extended', 'holdout', 'healenium-extended'] as DatasetName[]) {
      for (const c of loadCases(name).cases) {
        const real = name === 'original' || name === 'healenium-extended';
        expect(c.proposalSource, c.id).toBe(real ? 'healenium-recorded' : 'synthetic');
        expect(c.healenium !== null, c.id).toBe(real);
      }
    }
  });

  it('tc073 the pages and scripts under test do not reveal which repair is right', () => {
    for (const file of listFiles(fromRoot('fixtures', 'depot'))) {
      expect(fs.readFileSync(file, 'utf8'), file).not.toMatch(
        /ground.?truth|expected (target|outcome)|\bincorrect\b/i,
      );
    }
  });
});

describe('ground-truth separation', () => {
  const forbidden = /classification|expected|justification|businessTarget|assertion|truth/i;

  it('tc074 a loaded case has no field that could hold the answer', () => {
    for (const name of ['original', 'extended', 'holdout', 'healenium-extended'] as DatasetName[]) {
      for (const c of loadCases(name).cases)
        expect(
          Object.keys(c).filter((k) => forbidden.test(k)),
          c.id,
        ).toEqual([]);
    }
  });

  it('tc075 the modules that produce verdicts never import the labels', () => {
    const blind = [
      'benchmark/execute.ts',
      'benchmark/worker.ts',
      'benchmark/scenario-page.ts',
      'adapters/healguard/verifier.ts',
      'verification/payload.ts',
      'baseline/recorder.ts',
    ];
    for (const file of blind) {
      const source = fs.readFileSync(fromRoot('src', file), 'utf8');
      expect(source, file).not.toMatch(/loadTruths|GroundTruth|ground-truth/);
    }
  });

  it('tc076 the file for the Java harness is built without labels', () => {
    const live = fs.readFileSync(fromRoot('src/adapters/healenium/live.ts'), 'utf8');
    expect(live).not.toMatch(/loadTruths|GroundTruth/);
  });
});

describe('validation finds mistakes', () => {
  it('tc077 missing, double and orphaned labels', () => {
    const cases = [aCase(), aCase({ id: 'EXT-002', lookupId: 'other' })];
    expect(consistencyProblems(cases, [aTruth(), aTruth({ caseId: 'EXT-009' })])).toEqual([
      'EXT-002: no ground truth',
      'EXT-009: ground truth without a case',
    ]);
    expect(consistencyProblems([aCase(), aCase()], [aTruth(), aTruth()])).toEqual([
      'case ids are not unique',
      'two truths for one case',
    ]);
  });

  it('tc078 a label that contradicts itself', () => {
    expect(consistencyProblems([aCase()], [aTruth({ expectedOutcome: 'reject' })])).toHaveLength(1);
    expect(consistencyProblems([aCase()], [aTruth({ expectedTarget: null })])).toHaveLength(1);
  });

  it('tc079 one lookup id with two page states or two targets', () => {
    const cases = [aCase(), aCase({ id: 'EXT-002', action: 'read' }), aCase({ id: 'EXT-003' })];
    const truths = [
      aTruth(),
      aTruth({ caseId: 'EXT-002' }),
      aTruth({ caseId: 'EXT-003', expectedTarget: { by: 'id', value: 'x' } }),
    ];
    expect(consistencyProblems(cases, truths)).toEqual([
      'EXT-002: lookup "save" differs from EXT-001',
      'EXT-003: lookup "save" differs from EXT-001',
    ]);
  });

  it('tc080 a flipped label of an original case', () => {
    const { cases } = loadCases('original');
    const truths = loadTruths('original', cases).map((t) =>
      t.caseId === 'HLM-11' ? { ...t, classification: 'correct' as const } : t,
    );
    expect(upstreamProblems(cases, truths)).toEqual(['HLM-11: the label differs from the upstream review']);
  });

  it('tc081 a changed score or a missing original case', () => {
    const { cases } = loadCases('original');
    const truths = loadTruths('original', cases);
    const edited = cases.map((c) =>
      c.id === 'HLM-11' && c.healenium ? { ...c, healenium: { ...c.healenium, score: 0.5 } } : c,
    );
    expect(upstreamProblems(edited, truths)).toEqual([
      'HLM-11: score or runner-up is not in the upstream recording',
    ]);
    expect(upstreamProblems(cases.slice(1), truths)).toHaveLength(2);
  });

  it('tc082 the committed freeze has no differences', () => {
    expect(checksumProblems('datasets/holdout/FROZEN.json')).toEqual([]);
  });
});

describe("Healenium's own heals", () => {
  const proposal = {
    lookupId: 'sms-toggle',
    status: 'not-healed',
    healedTo: null,
    score: null,
    runnerUp: null,
    candidates: [],
    elementPath: null,
    error: null,
  } as const;

  it('tc083 lookups Healenium did not heal give no case', () => {
    expect(casesFromProposals([{ ...proposal, candidates: [] }])).toEqual([]);
  });

  it('tc084 a proposal for an unknown lookup is an error', () => {
    expect(() => casesFromProposals([{ ...proposal, candidates: [], lookupId: 'nope' }])).toThrow(
      'unknown lookup',
    );
  });

  it('tc085 a derived label follows the element comparison and says so', () => {
    expect(deriveTruth(aTruth(), false)).toMatchObject({
      classification: 'incorrect',
      expectedOutcome: 'reject',
      basis: 'derived',
    });
    expect(deriveTruth(aTruth(), true)).toMatchObject({
      classification: 'correct',
      expectedOutcome: 'accept',
      basis: 'derived',
    });
  });

  it('tc086 a fresh live heal never inherits a reviewed label', () => {
    const cases = loadCases('original').cases.map((c) => ({
      ...c,
      proposalSource: 'healenium-live' as const,
    }));
    expect(loadTruths('original', cases).every((t) => t.basis === 'derived')).toBe(true);
  });
});
