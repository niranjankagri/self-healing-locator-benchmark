import fs from 'node:fs';
import path from 'node:path';
import { installedVersion } from '../adapters/healguard/releases.ts';
import { launch } from '../benchmark/runner.ts';
import { REVIEWED_VERDICTS, type ReviewedVerdicts } from '../benchmark/gates.ts';
import { fromRoot } from '../configuration/config.ts';
import { environmentFacts } from '../evidence/manifest.ts';
import type { Classification } from '../models/types.ts';
import { datasetFiles, loadCases, loadTruths } from '../scenarios/loader.ts';
import { readJson, sha256, writeJson, writeText } from '../utilities/files.ts';
import { collectChecks, countOriginalControls, lookupKey, selectedCases } from './collect.ts';
import { CONTROL_SELECTOR } from './controls.ts';
import { MessageBench, messageChecksum, messageManifest, messageTruths } from './messages.ts';
import { pairChecks, reviewedProblems } from './pairs.ts';
import { versionMarkdown } from './report.ts';
import { summarise, type VersionSummary } from './summary.ts';
import { COMPARED_DATASETS, RELEASES, type MessageResult } from './types.ts';

export const REVIEWED = {
  json: fromRoot('reports', 'comparison', 'healguard-1.0.0-1.1.0.json'),
  markdown: fromRoot('docs', 'HEALGUARD_VERSION_COMPARISON.md'),
};

export interface VersionOptions {
  repeats: number;
  workers: number;
  output: string;
  /** Replace the reviewed files with this run. A person then reviews the difference in the pull request. */
  write: boolean;
  reviewed?: typeof REVIEWED;
}

const render = (summary: VersionSummary): { json: string; markdown: string } => ({
  json: `${JSON.stringify(summary, null, 2)}\n`,
  markdown: versionMarkdown(summary),
});

/** Differences between a run and the reviewed files. A run with fewer repeats may confirm them. */
export function driftProblems(summary: VersionSummary, reviewed: typeof REVIEWED = REVIEWED): string[] {
  if (!fs.existsSync(reviewed.json) || !fs.existsSync(reviewed.markdown)) {
    return ['there is no reviewed comparison yet: run with --write and review the files'];
  }
  const stored = readJson<VersionSummary>(reviewed.json);
  const now = render({ ...summary, repeats: stored.repeats });
  const text = (file: string): string => fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
  const parts = (Object.keys(summary) as (keyof VersionSummary)[]).filter(
    (k) => k !== 'repeats' && JSON.stringify(summary[k]) !== JSON.stringify(stored[k]),
  );
  return [
    ...parts.map((k) => `"${k}" is not what was reviewed`),
    ...(!parts.length && now.json !== text(reviewed.json) ? ['the reviewed JSON was changed by hand'] : []),
    ...(now.markdown !== text(reviewed.markdown) ? ['the reviewed report does not belong to this run'] : []),
  ];
}

/** Runs the paired comparison and the synthetic pages, and keeps all evidence of the run in the output folder. */
export async function compareVersions(
  options: VersionOptions,
): Promise<{ summary: VersionSummary | null; problems: string[] }> {
  const { repeats, workers } = options;
  const output = path.join(options.output, 'version-comparison');
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });
  const raw = path.join(output, 'checks.jsonl');
  fs.writeFileSync(raw, '');

  const startedAt = new Date().toISOString();
  const cases = selectedCases();
  const browser = await launch('chromium', true);
  try {
    const { checks, baselines } = await collectChecks(browser, cases, { repeats, workers, output }, (check) =>
      fs.appendFileSync(raw, `${JSON.stringify(check)}\n`),
    );
    const controls = await countOriginalControls(browser, cases, workers);
    const bench = await MessageBench.open(browser, output);
    const messages: MessageResult[] = [];
    const problems: string[] = [];
    for (const pair of messageManifest().pairs) {
      const { results, problems: found } = await bench.run(pair);
      messages.push(...results);
      problems.push(...found);
    }
    const alertOnly = await bench.alertOnly();
    await bench.close();

    writeJson(path.join(output, 'manifest.json'), {
      startedAt,
      finishedAt: new Date().toISOString(),
      ...environmentFacts(),
      healguard: Object.fromEntries(RELEASES.map((r) => [r, installedVersion(r)])),
      browser: { name: 'chromium', version: browser.version() },
      repeats,
      workers,
      baselines,
      pairs: checks.length / RELEASES.length,
    });
    writeJson(path.join(output, 'controls.json'), {
      selector: CONTROL_SELECTOR,
      original: Object.fromEntries(controls),
    });
    writeJson(path.join(output, 'messages.json'), { alertOnly, messages });

    const { rows, problems: unpaired } = pairChecks(
      checks,
      cases.map((c) => c.key),
      repeats,
    );
    problems.push(...unpaired);
    if (problems.length) return { summary: null, problems };

    // Every verdict exists now, so the labels and the reviewed verdicts may be read
    const others = new Set(loadCases('healenium-extended').cases.map((c) => c.id));
    problems.push(...reviewedProblems(rows, readJson<ReviewedVerdicts>(REVIEWED_VERDICTS).cases, others));
    const truths = new Map<string, Classification>();
    const datasets = COMPARED_DATASETS.map((name) => {
      const own = loadCases(name).cases;
      for (const t of loadTruths(name, own)) truths.set(t.caseId, t.classification);
      const [casesFile = '', labelsFile = ''] = datasetFiles(name);
      return {
        name,
        cases: own.length,
        casesSha256: sha256(casesFile),
        labelsSha256: sha256(labelsFile),
        baselineSha256: baselines[name],
      };
    });
    const summary = summarise({
      rows,
      cases: new Map(cases.map((c) => [c.scenario.id, c.scenario])),
      truths,
      controlsBefore: (row) => controls.get(lookupKey(row)) ?? null,
      messages,
      messageTruths: new Map(messageTruths().truths.map((t) => [t.caseId, t.classification])),
      alertOnly,
      facts: {
        browser: 'chromium',
        repeats,
        datasets,
        messages: { proposals: messages.length, sha256: messageChecksum() },
      },
    });
    if (!summary.sharedLookup.distinct) {
      problems.push('the form does not contain the message as an element of its own');
    }
    const files = render(summary);
    writeText(path.join(output, 'summary.json'), files.json);
    writeText(path.join(output, 'report.md'), files.markdown);
    const reviewed = options.reviewed ?? REVIEWED;
    if (options.write && !problems.length) {
      writeText(reviewed.json, files.json);
      writeText(reviewed.markdown, files.markdown);
    }
    return { summary, problems: [...problems, ...driftProblems(summary, reviewed)] };
  } finally {
    await browser.close();
  }
}
