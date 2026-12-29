import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { compare as healguardCompare } from 'healguard';
import { afterAll, describe, expect, it } from 'vitest';
import { compareResults } from '../../src/comparison/compare.ts';
import { healKey, mapEntries, parseExternal } from '../../src/comparison/importer.ts';
import { STATUS, type Comparison, type Submission } from '../../src/comparison/model.ts';
import { datasetProblems, extractReference, loadReference } from '../../src/comparison/reference.ts';
import { comparisonMarkdown } from '../../src/comparison/report.ts';
import { DEFAULT_SUBMISSION, evaluateSubmission, SubmissionError } from '../../src/comparison/submission.ts';
import { fromRoot, PRESERVED_RUN } from '../../src/configuration/config.ts';
import { loadCases, loadTruths } from '../../src/scenarios/loader.ts';
import { readJson, sha256Bytes, writeJson } from '../../src/utilities/files.ts';
import { readZip } from '../../src/utilities/zip.ts';

const DEMO = fromRoot('tests', 'fixtures', 'external', 'synthetic-demo');
const { cases } = loadCases('original');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-comparison-'));
afterAll(() => fs.rmSync(temp, { recursive: true, force: true }));

/** A submission folder with invented results. `origin` is synthetic unless a test is about something else. */
function folderWith(raw: unknown, over: Partial<Submission> = {}): string {
  const dir = fs.mkdtempSync(path.join(temp, 'submission-'));
  const text = typeof raw === 'string' ? raw : JSON.stringify(raw);
  fs.writeFileSync(path.join(dir, 'raw.json'), text);
  writeJson(path.join(dir, 'submission.json'), {
    ...readJson<Submission>(path.join(DEMO, 'submission.json')),
    raw: { file: 'raw.json', sha256: sha256Bytes(Buffer.from(text)) },
    mapping: [],
    outOfScope: [],
    ...over,
  });
  return dir;
}
const results = (...rows: [string, string | null][]): unknown => ({
  results: rows.map(([id, verdict]) => ({ id, verdict, reasons: ['invented'] })),
});
const problemsOf = (dir: string): string => {
  try {
    evaluateSubmission(dir);
  } catch (error) {
    if (error instanceof SubmissionError) return error.problems.join('\n');
    return (error as Error).message;
  }
  return '';
};
const scenario = (c: Comparison, id: string): Comparison['scenarios'][number] => {
  const found = c.scenarios.find((s) => s.scenarioId === id);
  if (!found) throw new Error(`no scenario ${id}`);
  return found;
};

describe('external result formats', () => {
  it('tc220 the benchmark format keeps every verdict and reason', () => {
    const { format, entries } = parseExternal(results(['HLM-01', 'same'], ['HLM-02', null]));
    expect(format).toBe('benchmark');
    expect(entries.map((e) => [e.externalId, e.state, e.verdict, e.reasons[0]])).toEqual([
      ['HLM-01', 'verified', 'same', 'invented'],
      ['HLM-02', 'not-checked', null, 'invented'],
    ]);
  });

  const report = (summary: object): unknown => ({
    generatedAt: '2026-01-01T00:00:00.000Z',
    summary: { checks: 2, recorded: 1, healed: 1, same: 0, uncertain: 0, different: 1, ...summary },
    results: [
      { key: 'HLM-01', recorded: true, healed: false, verdict: 'same', reasons: ['recorded'], score: 1 },
      { key: 'HLM-11', recorded: false, healed: true, verdict: 'different', reasons: ['x'], score: 0 },
    ],
  });

  it('tc221 a HealGuard report: an element that was only recorded has no verdict, although it says same', () => {
    expect(parseExternal(report({})).entries.map((e) => [e.state, e.verdict])).toEqual([
      ['recorded-only', null],
      ['verified', 'different'],
    ]);
  });

  it('tc222 a HealGuard report whose summary does not fit its results is refused', () => {
    expect(() => parseExternal(report({ different: 2 }))).toThrow('different 2, but the results have 1');
  });

  it('tc223 a HealGuard verdict file, by id or by the locators of the heal', () => {
    const heal = {
      pageObject: 'LoginPage#errorText',
      locator: 'By.cssSelector: .error-message',
      healedTo: 'By.cssSelector: div.card',
    };
    const parsed = parseExternal({
      healguard_version: '1.0.0',
      rows: [
        { id: 'HLM-01', healguard_verdict: 'same', healguard_reasons: ['x'] },
        { ...heal, healguard_verdict: 'uncertain' },
        { id: 'HLM-02' },
      ],
    });
    expect(parsed.toolVersion).toBe('1.0.0');
    expect(parsed.entries[2]?.state).toBe('not-checked');
    const { byScenario, problems } = mapEntries(parsed.entries, cases, { mapping: [], outOfScope: [] });
    expect(problems).toEqual([]);
    expect([...byScenario.keys()]).toEqual(['HLM-01', 'HLM-06', 'HLM-02']);
  });

  it.each([
    ['a list', []],
    ['nothing', null],
    ['a ledger line', { status: 'accepted', key: 'x' }],
  ])('tc224 %s is an unknown format', (_, value) => {
    expect(() => parseExternal(value)).toThrow('Unknown format');
  });

  it('tc225 an unknown verdict is refused, not translated', () => {
    expect(() => parseExternal(results(['HLM-01', 'pass']))).toThrow('/results/0/verdict');
  });
});

describe('mapping to scenarios', () => {
  const entry = (externalId: string) => parseExternal(results([externalId, 'same'])).entries;

  it('tc226 every scenario has its own heal key', () => {
    const { byScenario } = mapEntries(
      parseExternal({
        healguard_version: '1.0.0',
        rows: readJson<{ reviewed: { pageObject: string; locator: string; healedTo: string }[] }>(
          fromRoot('datasets', 'healenium', 'upstream', 'approved-heals.json'),
        ).reviewed,
      }).entries,
      cases,
      { mapping: [], outOfScope: [] },
    );
    expect([...byScenario.keys()].sort()).toEqual(cases.map((c) => c.id).sort());
    expect([...byScenario.values()].every((e) => e.length === 1)).toBe(true);
  });

  it('tc227 a name that fits several scenarios is reported with the candidates, never guessed', () => {
    const { byScenario, problems } = mapEntries(entry('LoginPage#submit'), cases, {
      mapping: [],
      outOfScope: [],
    });
    expect(byScenario.size).toBe(0);
    expect(problems.join()).toContain('HLM-01, HLM-02, HLM-03');
  });

  it('tc228 mistakes in the mapping are found', () => {
    const { problems } = mapEntries(entry('a'), cases, {
      mapping: [
        { externalId: 'a', scenarioId: 'HLM-99' },
        { externalId: 'gone', scenarioId: 'HLM-01' },
      ],
      outOfScope: [{ externalId: 'a', reason: 'x' }],
    });
    expect(problems).toEqual([
      'mapping of "a": unknown scenario HLM-99',
      '"a" is both mapped and out of scope',
      '"gone" is not in the raw file',
    ]);
    const twice = [1, 2].map((n) => ({ externalId: 'a', scenarioId: `HLM-0${n}` }));
    expect(mapEntries(entry('a'), cases, { mapping: twice, outOfScope: [] }).problems).toContain(
      'the mapping names one external id twice',
    );
  });

  it('tc229 a heal key is the method and both locators', () => {
    expect(healKey('A#b', 'By.id: x', 'By.id: y')).toBe('A#b | By.id: x | By.id: y');
  });
});

describe('comparison', () => {
  it('tc230 agreement, opposite verdicts and uncertainty are told apart, with the label as judge', () => {
    // Benchmark: HLM-11 different, HLM-06 uncertain, HLM-07 same, HLM-03 different
    const c = evaluateSubmission(
      folderWith(
        results(['HLM-11', 'same'], ['HLM-06', 'different'], ['HLM-07', 'same'], ['HLM-03', 'same']),
      ),
    );
    const view = (id: string): unknown[] => {
      const s = scenario(c, id);
      return [s.relation, s.external?.outcome, s.supportedByLabel];
    };
    expect(view('HLM-11')).toEqual(['opposite', 'FN', 'benchmark']);
    expect(view('HLM-06')).toEqual(['certainty', 'TP', 'external']);
    expect(view('HLM-07')).toEqual(['agree', 'TN', null]);
    expect(view('HLM-03')).toEqual(['opposite', 'TN', 'external']);
    expect(c.agreement).toMatchObject({ compared: 4, agree: 1, opposite: 2, certainty: 1, notCompared: 14 });
    expect(c.agreement?.table.different.same).toBe(2);
    expect(c.common?.errors).toEqual({ falsePositives: [], missed: ['HLM-11'], undecidedWrong: [] });
  });

  it('tc231 both sides are measured on the same scenarios only', () => {
    const c = evaluateSubmission(folderWith(results(['HLM-07', 'same'], ['HLM-10', 'uncertain'])));
    expect(c.common?.benchmark.counts).toMatchObject({ total: 2, tn: 1, fp: 1 });
    expect(c.common?.external.counts).toMatchObject({ total: 2, tn: 1, uncertainCorrect: 1 });
    expect(c.benchmark.all.counts.total).toBe(18);
  });

  it('tc232 contradicting, missing and unchecked results stay visible and have no verdict', () => {
    const c = evaluateSubmission(
      folderWith(
        results(
          ['HLM-01', 'same'],
          ['HLM-01', 'different'],
          ['HLM-02', null],
          ['HLM-07', 'same'],
          ['HLM-07', 'same'],
        ),
      ),
    );
    expect(scenario(c, 'HLM-01').note).toContain('contradict');
    expect(scenario(c, 'HLM-02').note).toContain('gave no verdict');
    expect(scenario(c, 'HLM-03').note).toBe('not in the external results');
    expect(scenario(c, 'HLM-07')).toMatchObject({ relation: 'agree', observations: 2 });
    expect(c.agreement?.compared).toBe(1);
  });

  it('tc233 a different version, commit or browser is named', () => {
    const c = evaluateSubmission(
      folderWith(results(['HLM-07', 'same']), {
        tool: { name: 'invented', version: '1.1.0', commit: 'abcdef1' },
        environment: null,
      }),
    );
    expect(c.conditions).toEqual([
      'HealGuard 1.1.0 instead of 1.0.0',
      'HealGuard built from commit abcdef1',
      'the external browser is not known',
    ]);
  });

  it('tc234 a scenario of the reference that the dataset does not have is an error', () => {
    const reference = loadReference();
    expect(() =>
      compareResults({
        submission: readJson(path.join(DEFAULT_SUBMISSION, 'submission.json')),
        reference,
        cases: cases.slice(1),
        truths: loadTruths('original', cases),
        external: null,
      }),
    ).toThrow('HLM-01');
  });
});

describe('submissions', () => {
  it('tc235 a changed raw file is refused', () => {
    const dir = folderWith(results(['HLM-07', 'same']));
    fs.appendFileSync(path.join(dir, 'raw.json'), ' ');
    expect(problemsOf(dir)).toContain('it was changed');
    fs.rmSync(path.join(dir, 'raw.json'));
    expect(problemsOf(dir)).toBe('raw.json is missing');
  });

  it('tc236 results need an evaluator, a date, a tool and the pinned commit', () => {
    const raw = results(['HLM-07', 'same']);
    expect(problemsOf(folderWith(raw, { evaluator: null, executedAt: null, tool: null }))).toMatch(
      /evaluator is missing[\s\S]*executedAt is missing[\s\S]*tool is missing/,
    );
    const subject = { repository: 'https://example.com/other', commit: 'a'.repeat(40) };
    expect(problemsOf(folderWith(raw, { subject }))).toContain('must be about');
  });

  it('tc237 a raw file cannot be outside its folder', () => {
    const raw = { file: '../secret.json', sha256: 'a'.repeat(64) };
    expect(problemsOf(folderWith({}, { raw }))).toContain('/raw/file');
  });

  it.each([
    ['a home folder', 'C:\\Users\\someone\\project'],
    ['a home folder', '/home/someone/project'],
    ['an email address', 'someone@mail.test'],
  ])('tc238 %s in the raw file is found: %s', (what, text) => {
    const raw = { results: [{ id: 'HLM-07', verdict: 'same', reasons: [text] }] };
    expect(problemsOf(folderWith(raw))).toContain(`contains ${what}`);
  });

  it('tc239 an empty file, a wrong version and an unknown name are problems', () => {
    expect(problemsOf(folderWith({ results: [] }))).toContain('has no results');
    expect(problemsOf(folderWith(results(['HLM-99', 'same'])))).toContain('fits no scenario');
    const rows = [{ id: 'HLM-07', healguard_verdict: 'same' }];
    expect(problemsOf(folderWith({ healguard_version: '1.0.0', rows }))).toContain('names HealGuard 1.0.0');
  });

  it('tc240 a mapping without a raw file is a problem', () => {
    const mapping = [{ externalId: 'a', scenarioId: 'HLM-01' }];
    expect(problemsOf(folderWith({}, { raw: null, mapping }))).toContain('need a raw file');
  });
});

describe('published state', () => {
  const awaiting = evaluateSubmission(DEFAULT_SUBMISSION);

  it('tc241 no external result is claimed while none has arrived', () => {
    const submission = readJson<Submission>(path.join(DEFAULT_SUBMISSION, 'submission.json'));
    expect(submission).toMatchObject({ origin: 'external', raw: null, evaluator: null, tool: null });
    expect(awaiting.status).toBe('Awaiting external evaluation results');
    expect(awaiting).toMatchObject({ external: null, agreement: null, common: null });
    expect(awaiting.scenarios.every((s) => s.external === null && s.relation === 'not-compared')).toBe(true);
  });

  it('tc242 the committed reports are what the code writes', () => {
    const published = (file: string): string => fs.readFileSync(fromRoot(...file.split('/')), 'utf8');
    expect(published('docs/EXTERNAL_COMPARISON.md')).toBe(comparisonMarkdown(awaiting));
    expect(JSON.parse(published('reports/comparison/healguard-original-18.json'))).toEqual(
      JSON.parse(JSON.stringify(awaiting)),
    );
  });

  it('tc243 the synthetic demonstration says that it is invented', () => {
    const demo = evaluateSubmission(DEMO);
    expect(demo.status).toBe(STATUS.synthetic);
    const text = comparisonMarkdown(demo);
    expect(text).toContain('is invented');
    expect(text).toContain('## Disagreements');
    expect(text).toContain('## Not compared');
  });

  it('tc244 text of an external file cannot become markup', () => {
    const reason = '`</td> @someone [link](https://example.com) | x\ny';
    const dir = folderWith({ results: [{ id: 'HLM-11', verdict: 'same', reasons: [reason] }] });
    expect(comparisonMarkdown(evaluateSubmission(dir))).toContain(
      "`'</td> @someone [link](https://example.com) \\| x y`",
    );
  });
});

describe('preserved run', () => {
  /** A zip archive with one stored and any number of compressed files. */
  function zip(files: Record<string, string>): Buffer {
    const local: Buffer[] = [];
    const central: Buffer[] = [];
    let offset = 0;
    Object.entries(files).forEach(([name, text], i) => {
      const data = Buffer.from(text);
      const packed = i === 0 ? data : deflateRawSync(data);
      const head = Buffer.alloc(30);
      head.writeUInt16LE(name.length, 26);
      const entry = Buffer.alloc(46);
      entry.writeUInt32LE(0x02014b50, 0);
      entry.writeUInt16LE(i === 0 ? 0 : 8, 10);
      entry.writeUInt32LE(packed.length, 20);
      entry.writeUInt32LE(data.length, 24);
      entry.writeUInt16LE(name.length, 28);
      entry.writeUInt32LE(offset, 42);
      local.push(head, Buffer.from(name), packed);
      central.push(entry, Buffer.from(name));
      offset += 30 + name.length + packed.length;
    });
    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...local, directory, end]);
  }

  it('tc245 stored and compressed files are read; damage is found', () => {
    const archive = zip({ 'a.txt': 'plain', 'b/c.txt': 'packed '.repeat(50) });
    const files = readZip(archive);
    expect(files.get('a.txt')?.().toString()).toBe('plain');
    expect(files.get('b/c.txt')?.().toString()).toBe('packed '.repeat(50));
    expect(() => readZip(Buffer.from('no archive at all, just some text'))).toThrow('Not a zip');
    const broken = Buffer.from(archive);
    broken.writeUInt32LE(0, archive.readUInt32LE(archive.length - 6));
    expect(() => readZip(broken)).toThrow('damaged');
  });

  const expecting = (archive: Buffer): typeof PRESERVED_RUN => ({
    ...PRESERVED_RUN,
    artifact: { ...PRESERVED_RUN.artifact, sha256: sha256Bytes(archive) },
  });

  it('tc246 another file, another commit or a missing result is refused', () => {
    const other = zip({ 'x.txt': 'x' });
    expect(() => extractReference(other)).toThrow('checksum');
    expect(() => extractReference(other, expecting(other))).toThrow('has no results/');
    const commit = zip({ 'results/recorded-chromium.json': '{"manifest":{"commit":"0000000"}}' });
    expect(() => extractReference(commit, expecting(commit))).toThrow('made at 0000000');
  });

  /** An archive like the real artifact, made of the stored extract. */
  function artifact(
    change: (run: { truths: object[]; executions: { repeat: number; identity: object }[] }) => void,
  ) {
    const { scenarios, run, dataset } = loadReference();
    const content = {
      manifest: { ...run, repeats: 2, datasets: [{ name: 'original', sha256: dataset.cases }] },
      truths: structuredClone(loadTruths('original', cases)) as object[],
      executions: scenarios.flatMap(({ scenarioId, effect, ...identity }) =>
        [1, 2].map((repeat) => ({ caseId: scenarioId, repeat, effect, identity: { ...identity } as object })),
      ),
    };
    change(content);
    const archive = zip({
      'raw/recorded-chromium.jsonl': '{}',
      'results/recorded-chromium.json': JSON.stringify(content),
    });
    return () => extractReference(archive, expecting(archive));
  }

  it('tc249 an intact artifact gives the extract; changed labels and unstable or missing verdicts are refused', () => {
    expect(artifact(() => undefined)().scenarios).toEqual(loadReference().scenarios);
    expect(artifact((run) => Object.assign(run.truths[10] ?? {}, { classification: 'correct' }))).toThrow(
      'ground truth has changed',
    );
    expect(artifact((run) => Object.assign(run.executions[1]?.identity ?? {}, { verdict: 'same' }))).toThrow(
      'HLM-01: the repeats of the run do not agree',
    );
    expect(artifact((run) => run.executions.pop())).toThrow('HLM-18: the run has no complete result');
  });

  it('tc247 the extract has all 18 scenarios of the run and the labels have not changed since', () => {
    const reference = loadReference();
    expect(reference.run.commit).toBe(PRESERVED_RUN.commit);
    expect(reference.artifact).toEqual(PRESERVED_RUN.artifact);
    expect(reference.scenarios.map((s) => s.scenarioId)).toEqual(cases.map((c) => c.id));
    expect(datasetProblems(reference)).toEqual([]);
    const changed = { ...reference, dataset: { ...reference.dataset, groundTruth: 'x' } };
    expect(datasetProblems(changed)).toEqual(['the original ground truth changed after the preserved run']);
  });

  it('tc248 healguard gives the same verdicts again from the stored fingerprints', () => {
    for (const s of loadReference().scenarios) {
      const { verdict, reasons } = healguardCompare(s.baseline, s.actual);
      expect([s.scenarioId, verdict, reasons]).toEqual([s.scenarioId, s.verdict, s.reasons]);
    }
  });
});
