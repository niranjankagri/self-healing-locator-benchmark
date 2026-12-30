import fs from 'node:fs';
import path from 'node:path';
import type { LiveComparison } from '../adapters/healenium/live.ts';
import { toSeleniumBy } from '../adapters/healenium/locators.ts';
import type { PerformanceResults } from '../benchmark/performance.ts';
import { fromRoot } from '../configuration/config.ts';
import {
  BROWSERS,
  type BrowserName,
  type Execution,
  type LocatorSpec,
  type RunResults,
} from '../models/types.ts';
import { readJson, writeJson, writeText } from '../utilities/files.ts';
import { log } from '../utilities/logger.ts';
import { evaluate, type Summary } from './evaluate.ts';
import { findings, rootCauses } from './findings.ts';
import { DATASET_LABELS } from './format.ts';
import { resultsMarkdown } from './markdown.ts';

const ASSETS = fromRoot('src', 'reporting', 'dashboard');

const csvCell = (value: unknown): string => {
  const text = value === null || value === undefined ? '' : String(value);
  // A leading = + - @ would make a spreadsheet run the cell as a formula
  const safe = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
};

/** One line per case and strategy. */
export function toCsv(run: RunResults, summary: Summary): string {
  const cases = new Map(run.cases.map((c) => [c.id, c]));
  const header = [
    'case',
    'dataset',
    'category',
    'subcategory',
    'title',
    'method',
    'original_locator',
    'proposed_locator',
    'proposal_source',
    'healenium_score',
    'healenium_runner_up',
    'strategy',
    'truth',
    'decision',
    'outcome',
    'reason',
    'browser',
  ];
  const lines = summary.rows.map((r) => {
    const c = cases.get(r.caseId);
    return [
      r.caseId,
      r.dataset,
      r.category,
      c?.subcategory,
      c?.title,
      c?.pageObjectMethod,
      c && toSeleniumBy(c.originalLocator),
      c && toSeleniumBy(c.proposedLocator),
      c?.proposalSource,
      c?.healenium?.score,
      c?.healenium?.runnerUp,
      r.strategy,
      r.truth,
      r.decision,
      r.outcome,
      r.reason,
      run.manifest.browser.name,
    ];
  });
  return `${[header, ...lines].map((l) => l.map(csvCell).join(',')).join('\n')}\n`;
}

const by = (l: LocatorSpec | null): string | null => (l ? toSeleniumBy(l) : null);

/** The part of a fingerprint a reader can compare; the raw one stays in the results file. */
const readable = (e: Execution, side: 'baseline' | 'actual'): Record<string, string> | null => {
  const f = e.identity?.[side];
  if (!f) return null;
  return {
    role: f.role || '(none)',
    name: f.name || '(none)',
    tag: f.tag,
    field: f.nameAttr,
    link: f.hrefPath,
    container: f.container,
    heading: f.heading,
    position: `${f.slot.index + 1} of ${f.slot.count}`,
    icon: f.icon,
    'same name on page': String(f.dupCount),
  };
};

/** Everything the dashboard shows, built only from result files. */
export function dashboardData(
  runs: Partial<Record<BrowserName, RunResults>>,
  main: RunResults,
  live: RunResults | null,
  comparison: (LiveComparison & { provenance: Record<string, unknown> }) | null,
  performance: Partial<Record<BrowserName, PerformanceResults>>,
): Record<string, unknown> {
  const summary = evaluate(main);
  const truths = new Map(main.truths.map((t) => [t.caseId, t]));
  const audits = new Map(main.audits.map((a) => [a.caseId, a]));
  const first = new Map(main.executions.filter((e) => e.repeat === 1).map((e) => [e.caseId, e]));
  const decisions = new Map<string, Record<string, unknown>>();
  for (const { caseId, strategy, decision, outcome, reason } of summary.rows) {
    decisions.set(caseId, { ...decisions.get(caseId), [strategy]: { decision, outcome, reason } });
  }
  const browserVerdict = (name: BrowserName, id: string): string | null => {
    const e = runs[name]?.executions.find((x) => x.caseId === id && x.repeat === 1);
    return e ? `${e.identity?.verdict ?? e.status} / ${e.effect?.verdict ?? e.effect?.status ?? '-'}` : null;
  };
  return {
    datasetLabels: DATASET_LABELS,
    summary: { ...summary, rows: undefined },
    findings: findings(main, summary),
    rootCauses: rootCauses(main),
    cases: main.cases.map((c) => {
      const e = first.get(c.id);
      const t = truths.get(c.id);
      return {
        id: c.id,
        dataset: c.dataset,
        category: c.category,
        subcategory: c.subcategory,
        title: c.title,
        method: c.pageObjectMethod,
        steps: c.interactionSequence,
        source: c.proposalSource,
        original: by(c.originalLocator),
        proposed: by(c.proposedLocator),
        expected: by(t?.expectedTarget ?? null),
        truth: t?.classification,
        target: t?.businessTarget,
        justification: t?.justification,
        basis: t?.basis,
        healenium: c.healenium,
        decisions: decisions.get(c.id),
        matches: e?.matchCount,
        reasons: e?.identity?.reasons ?? [],
        identity: e?.identity?.verdict ?? e?.status,
        before: e && readable(e, 'baseline'),
        after: e && readable(e, 'actual'),
        effect: e?.effect && {
          verdict: e.effect.verdict ?? e.effect.status,
          reasons: e.effect.reasons,
          before: e.effect.baseline,
          after: e.effect.actual,
        },
        payload: e?.payload,
        observation: e?.observation,
        timings: e?.timings,
        browsers: Object.fromEntries(BROWSERS.map((b) => [b, browserVerdict(b, c.id)])),
        shots: audits.get(c.id)?.screenshots,
      };
    }),
    browsers: Object.values(runs).map((r) => {
      const s = evaluate(r);
      return {
        name: r.manifest.browser.name,
        version: r.manifest.browser.version,
        cases: r.cases.length,
        repeats: r.manifest.repeats,
        consistency: s.consistency,
        metrics: s.metrics.filter((m) => m.strategy === 'D' || m.strategy === 'E'),
        differsFromMain: r.cases
          .map((c) => c.id)
          .filter(
            (id) =>
              browserVerdict(r.manifest.browser.name, id) !== browserVerdict(main.manifest.browser.name, id),
          ),
      };
    }),
    live:
      live && comparison
        ? {
            startedAt: live.manifest.startedAt,
            commit: live.manifest.commit,
            comparison,
            metrics: evaluate(live).metrics,
          }
        : null,
    performance: Object.values(performance).map(({ manifest, stages }) => ({ manifest, stages })),
  };
}

const optional = <T>(file: string): T | null => (fs.existsSync(file) ? readJson<T>(file) : null);

/** Builds the static site and the exports from the result files in the output folder. */
export function buildSite(output: string, site: string): void {
  const file = (name: string): string => path.join(output, 'results', name);
  const runs: Partial<Record<BrowserName, RunResults>> = {};
  const performance: Partial<Record<BrowserName, PerformanceResults>> = {};
  for (const b of BROWSERS) {
    const run = optional<RunResults>(file(`recorded-${b}.json`));
    if (run) runs[b] = run;
    const p = optional<PerformanceResults>(file(`performance-${b}.json`));
    if (p) performance[b] = p;
  }
  const main = runs.chromium;
  if (!main) throw new Error('No complete Chromium run in the output folder: run npm run benchmark first');
  const live = optional<RunResults>(file('live-chromium.json'));
  const comparison = optional<LiveComparison & { provenance: Record<string, unknown> }>(
    file('live-comparison.json'),
  );
  const summary = evaluate(main);
  const markdown = resultsMarkdown(main, summary, performance.chromium ?? null);
  const data = dashboardData(runs, main, live, comparison, performance);

  fs.rmSync(site, { recursive: true, force: true });
  const html = fs.readFileSync(path.join(ASSETS, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(ASSETS, 'dashboard.css'), 'utf8');
  const js = fs.readFileSync(path.join(ASSETS, 'dashboard.js'), 'utf8');
  writeText(path.join(site, 'index.html'), html);
  writeText(path.join(site, 'dashboard.css'), css);
  writeText(path.join(site, 'dashboard.js'), js);
  // The dated version comparison stays separate from the current run.
  fs.copyFileSync(fromRoot('docs', 'version-report.html'), path.join(site, 'version-report.html'));
  writeJson(path.join(site, 'data', 'dashboard.json'), data);
  writeJson(path.join(site, 'data', 'summary.json'), summary);
  for (const run of [...Object.values(runs), live]) {
    if (run)
      writeJson(path.join(site, 'data', `raw-${run.manifest.mode}-${run.manifest.browser.name}.json`), run);
  }
  writeText(path.join(site, 'data', 'results.csv'), toCsv(main, summary));
  writeText(path.join(site, 'data', 'BENCHMARK_RESULTS.md'), markdown);
  // One file that works without a server; screenshots stay on the site
  const inline = JSON.stringify(data).replaceAll('<', '\\u003c');
  writeText(
    path.join(site, 'data', 'report.html'),
    html
      .replace(
        'href="version-report.html"',
        'href="https://niranjankagri.github.io/self-healing-locator-benchmark/version-report.html"',
      )
      .replace('<link rel="stylesheet" href="dashboard.css" />', () => `<style>${css}</style>`)
      .replace(
        '<script type="module" src="dashboard.js"></script>',
        () =>
          `<script type="application/json" id="embedded-data">${inline}</script><script type="module">${js}</script>`,
      ),
  );
  const shots = path.join(output, 'screenshots');
  if (fs.existsSync(shots)) fs.cpSync(shots, path.join(site, 'screenshots'), { recursive: true });
  log.info('site built', { cases: main.cases.length, browsers: Object.keys(runs), live: Boolean(live) });
}

/** Copies the generated results document into docs, where the repository shows it. */
export function publishResults(site: string): void {
  writeText(
    fromRoot('docs', 'BENCHMARK_RESULTS.md'),
    fs.readFileSync(path.join(site, 'data', 'BENCHMARK_RESULTS.md'), 'utf8'),
  );
}
