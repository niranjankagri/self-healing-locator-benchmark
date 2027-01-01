# Changelog

This project follows [Semantic Versioning](https://semver.org).

## Unreleased

- `npm run compare:fallbacks` asks whose button strict `resolve()` returns after rows changed: 10 layouts, 9 attempts, two kinds
  of baselines, three browsers. The [report](docs/STRICT_FALLBACKS.md) keeps the verifier (F-22, HealGuard issue #14) and automatic
  healing (F-23, issue #15) apart and names the goals a fix has to reach. A wrong button counts in every attempt, also when the
  locator finds the right one. The two rows of issue #14 are a case of their own
- `--healguard 1.1.0+main.4769342` runs the benchmark with the fix for F-19 as it was merged upstream. F-19 and F-21 are merged and
  await a release, F-22 and F-23 are fixed in part
- `npm run compare:containers` asks HealGuard about a button whose row or form is gone: 16 kinds of containers, three browsers.
  The [report](docs/CONTAINER_LOSS.md) includes the unreleased fix for F-19 and what it leaves open, listed as F-21 to F-23
- The second version of that fix is tested too, with 112 more scenarios (new order, replaced users, only one user left) and with
  baselines recorded by 1.0.0 and by the build itself. The first comparison is kept unchanged
- `--healguard 1.1.0+pr12.2` runs the benchmark with the second version of that fix, `1.1.0+pr12` with the first, each from a
  checkout of its exact commit. With `--own-baseline` that build also records the baselines
- `npm run compare:wrappers` checks a message and the panel around it: 26 invented repairs, HealGuard 1.0.0 and 1.1.0, default
  and strict mode, three browsers. New are panels without controls and the Dismiss layouts of HealGuard issue #11.
  CI compares the result with the [reviewed report](docs/WRAPPER_BENCHMARK.md)
- The version report has a conclusion: which release and which settings let what through
- The version report shows HealGuard 1.0.0 and 1.1.0 side by side and lists every issue found with its status and reason.
  Two of them are not in the 258 cases and are kept as tests on their own pages
- `npm run benchmark -- --healguard 1.1.0` runs the complete benchmark with the newer release. `npm run compare:releases` and
  a CI job per browser check the [result](docs/HEALGUARD_1.1.0_BENCHMARK.md)
- `npm run compare:versions` checks 186 repairs with HealGuard 1.0.0 and 1.1.0 in Chromium. CI compares the result with the
  [reviewed report](docs/HEALGUARD_VERSION_COMPARISON.md), which also simulates the two rules of HealGuard issue #9
- [HTML version report](https://niranjankagri.github.io/self-healing-locator-benchmark/version-report.html) linked from the dashboard, with dataset selection, case studies and a print layout.
- [Version notes](docs/VERSION_REPORT.md) covering the browser benchmark, independent replay, upstream fixes and
  outstanding questions. The offline comparison of HealGuard 1.0.0 and 1.1.0 leaves the browser dependency at 1.0.0.
- [Reviewed external results](docs/EXTERNAL_COMPARISON.md) for the original 18 repairs. All verdicts and reasons
  agreed on matching page states. The [evaluation guide](docs/EXTERNAL_EVALUATION.md) explains the two baselines and controls.
- External rows are assigned by id, mapping and heal, each checked on its own. Contradictions are refused with the row
- Files from an evaluator stay in the ignored `private/` folder. Publishing takes a reviewed summary of allowed fields only
- The verdicts of run 52470985613 for the 18 original heals, kept with the checksums of its artifact
- Investigation of single cases with minimal examples that are part of the tests

## 1.0.0 - 2026-12-29

First release.

- 18 original Healenium heals with their upstream review, 134 extended and 34 frozen holdout cases
- 72 real Healenium heals on the benchmark's own pages, with scores and rankings
- Six strategies: Healenium alone, with threshold and margin, with human review, and HealGuard 1.0.0 as identity
  check, identity and effect check, and healer
- Recorded and live mode, three browsers, repeats and a performance run
- Labels proven on every run; quality gates for labels, errors, evidence and changed verdicts
- Dashboard with evidence, and exports as HTML, JSON, CSV and Markdown
