# Self-healing locator benchmark

[![CI](https://github.com/niranjankagri/self-healing-locator-benchmark/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/niranjankagri/self-healing-locator-benchmark/actions/workflows/ci.yml)
[![Full benchmark](https://github.com/niranjankagri/self-healing-locator-benchmark/actions/workflows/publish.yml/badge.svg?branch=main)](https://github.com/niranjankagri/self-healing-locator-benchmark/actions/workflows/publish.yml)
[![CodeQL](https://github.com/niranjankagri/self-healing-locator-benchmark/actions/workflows/codeql.yml/badge.svg?branch=main)](https://github.com/niranjankagri/self-healing-locator-benchmark/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

When a locator breaks, a healing tool finds another element and the test goes on. Sometimes it is the wrong
element, and the test still passes. This benchmark measures how often
[Healenium](https://github.com/healenium/healenium-web) did that here, and whether
[HealGuard](https://github.com/SuneetMalhotra/healguard) notices.

**[Open the results](https://niranjankagri.github.io/self-healing-locator-benchmark/)** ·
**[HTML version report](https://niranjankagri.github.io/self-healing-locator-benchmark/version-report.html)** · [Version notes](docs/VERSION_REPORT.md) · [Result tables](docs/BENCHMARK_RESULTS.md) · [Method](docs/METHODOLOGY.md) · [Limitations](docs/LIMITATIONS.md)

![The dashboard: outcome of each strategy for the four datasets](docs/images/overview.png)

## Results in short

Healenium proposed 90 real repairs: 18 in an existing Selenium suite and 72 on the pages of this benchmark.
14 of them point at the wrong element.

| On these 90 real heals         | Wrong repairs accepted | Wrong repairs rejected | Wrong, deferred or uncertain | Correct repairs rejected | Correct, deferred or uncertain |
| ------------------------------ | ---------------------- | ---------------------- | ---------------------------- | ------------------------ | ------------------------------ |
| Healenium alone                | 14 of 14               | 0                      | 0                            | 0 of 76                  | 0                              |
| Score and margin rule          | 6 of 14                | 0                      | 8                            | 0 of 76                  | 21                             |
| HealGuard, identity            | 3 of 14                | 8                      | 3                            | 15 of 76                 | 21                             |
| HealGuard, identity and effect | 1 of 14                | 12                     | 1                            | 15 of 76                 | 21                             |

The table counts explicit acceptances separately from uncertain verdicts. HealGuard lets both through by default,
so identity and effect together would let **2 of 14** wrong repairs continue. Strict mode would let **1 of 14**
continue while stopping **36 of 76** correct repairs.

- **HealGuard found most wrong heals, also confident ones.** It rejected the torque wrench heal, which scored 0.897
  with a clear lead.
- **The price is false alarms.** It rejected 15 of 76 correct heals. Most of these controls had a new label, role or
  container. "Log in" to "Sign in" is one.
- **It is often uncertain.** By default it lets such a heal pass. The login error heal, which points at the whole
  form, is one of them.
- **The effect check adds real protection.** It caught buttons that look the same but now do something else.
- **It compares method and path of a request, not the content.** Adding the wrong product through the right endpoint
  counts as the same effect.
- **The margin rule and HealGuard miss different heals.** No wrong heal passed both.

These numbers describe the cases of this benchmark, which were chosen and not sampled. They are not failure rates
for real projects.

## Why a passing test can be wrong

In the Toolbox shop, release 2 renames the buttons. A test wants the label of the torque wrench's button. Healenium
offers the button of the spirit level, two cards further, with a high score. The lookup succeeds. An exact assertion
on the label would fail, a loose one would pass. In the original project the score and margin rule let this heal
through, and a person rejected it in review.

![Evidence for the torque wrench heal: the proposed and the expected button](docs/images/torque-wrench.png)

[Suneet Malhotra](https://github.com/SuneetMalhotra), who wrote HealGuard, suggested testing his tool on exactly this
scenario. This benchmark is an independent evaluation. It is not a joint project, and neither HealGuard nor
Healenium endorses it.

## What is compared

|     | Strategy                      | Uses                                                      |
| --- | ----------------------------- | --------------------------------------------------------- |
| A   | Native Healenium              | Every proposal                                            |
| B   | Threshold and margin          | Score of at least 0.5 and a lead of at least 0.05         |
| C   | Human review                  | The reference for the 18 original heals, not a competitor |
| D   | HealGuard identity check      | `check()` on the proposed element                         |
| E   | HealGuard identity and effect | D, and the effect of the action                           |
| F   | HealGuard's own healing       | `heal()`, counted per lookup                              |

| Dataset                                                       | Cases | Proposals by                                                  |
| ------------------------------------------------------------- | ----- | ------------------------------------------------------------- |
| [Original](docs/DATASET.md#original)                          | 18    | Healenium, with human review                                  |
| [Healenium's own heals](docs/DATASET.md#healeniums-own-heals) | 72    | Healenium, on the pages below                                 |
| [Extended](docs/DATASET.md#extended)                          | 134   | Written by hand                                               |
| [Holdout](docs/DATASET.md#holdout)                            | 34    | Written by hand and frozen before the evaluation code existed |

All cases run on two releases of the same application, served at the same address. The verdicts are written before
the labels are read, and every run proves each label again on the page. Details: [Methodology](docs/METHODOLOGY.md),
[Metrics](docs/METRICS.md).

```mermaid
flowchart LR
  A[Original release] -->|record| B[Fingerprint and effect]
  H[Healenium's proposal] --> C[Modified release]
  B --> D[HealGuard check]
  C --> D
  D --> E[Verdict]
  L[Label] --> F[Compare]
  E --> F
  F --> R[Dashboard]
```

## Case studies

| Case                                                                              | What happened                                                                  |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| [Torque wrench](docs/WRONG_HEAL_ANALYSIS.md#torque-wrench-hlm-11)                 | Confident and wrong. HealGuard rejects it, but it rejects the right button too |
| [Login error](docs/WRONG_HEAL_ANALYSIS.md#login-error-hlm-06)                     | Healed to the form around it. HealGuard is uncertain, so it passes by default  |
| [Submit that pays](docs/WRONG_HEAL_ANALYSIS.md#same-look-other-function)          | Same look and place, other function. Only the effect check notices             |
| [Confirm the wrong step](docs/WRONG_HEAL_ANALYSIS.md#same-endpoint-other-content) | Same look and endpoint, other content. HealGuard does not notice               |

## External evaluation

An independent replay of HealGuard 1.0.0 reproduced the verdicts and reasons for **all 18 original repairs** when
the page states matched. Both runs rejected three correct repairs and left one of the two wrong repairs uncertain.

[Results by scenario](docs/EXTERNAL_COMPARISON.md) · [How the replay was checked](docs/EXTERNAL_EVALUATION.md)

## HealGuard 1.1.0

The benchmark stays on 1.0.0. On the same 186 recorded repairs, 1.1.0 changes two verdicts: the plus button healed to minus is
now rejected, and the error box that became an alert is no longer rejected but `uncertain`. The login error healed to the whole
form still passes by default. Two stricter rules for that case were simulated: both catch it, but on synthetic pages each misses wrong panels and rejects correct messages. [Messages and panels](docs/WRAPPER_BENCHMARK.md) · [Comparison](docs/HEALGUARD_VERSION_COMPARISON.md)

The complete benchmark with 1.1.0, with effects and healing in Chromium, Firefox and WebKit, changes no other verdict.
[Complete run](docs/HEALGUARD_1.1.0_BENCHMARK.md) · [Which release and which settings](docs/VERSION_REPORT.md#conclusion-which-release-and-which-settings) ·
[All issues found](docs/VERSION_REPORT.md#all-issues-resolved-pending-and-why)

HealGuard can also accept a button outside the recorded row or form. The fix is merged upstream, awaiting release. With it,
`heal()` takes a wrong button in 4 of 96 test scenarios instead of 41. After rows are reordered or a user is
replaced, a fallback that finds the button by its position can still return the button of another user, in strict mode too.
[Lost containers](docs/CONTAINER_LOSS.md) · [Strict fallbacks](docs/STRICT_FALLBACKS.md)

## Quick start

Node 24.12 or newer. The commands are the same in PowerShell, on Linux and on macOS.

```bash
git clone https://github.com/niranjankagri/self-healing-locator-benchmark
cd self-healing-locator-benchmark
npm ci
npm run setup
npm run benchmark
npm run report
npm run report:serve
```

One case with a visible browser: `npm run benchmark -- --scenario HLM-11 --headed`.

`npm run benchmark:live` starts Healenium itself and collects fresh proposals. It needs Docker, a JDK 21 or newer
and Chrome. All commands and options: [Reproducibility](docs/REPRODUCIBILITY.md).

## How the results are kept honest

- Pull requests run the tests, the recorded benchmark and the dashboard tests.
- The dashboard is published only after three browsers, five repeats, a performance run and a live Healenium run
  have all succeeded.
- A wrong label, an execution error, missing evidence or a changed verdict nobody reviewed fails the run. A miss by a
  tool does not: it is a result.
- Synthetic and real, recorded and live results are never mixed.

## Documents

[Version history and findings](docs/VERSION_REPORT.md) · [Architecture](docs/ARCHITECTURE.md) · [Methodology](docs/METHODOLOGY.md) · [Datasets](docs/DATASET.md) ·
[Metrics](docs/METRICS.md) · [Results](docs/BENCHMARK_RESULTS.md) · [Wrong heals](docs/WRONG_HEAL_ANALYSIS.md) ·
[Single cases](docs/HEALGUARD_INVESTIGATION.md) · [HealGuard 1.1.0](docs/HEALGUARD_VERSION_COMPARISON.md) · [1.1.0 on the complete benchmark](docs/HEALGUARD_1.1.0_BENCHMARK.md) · [External evaluation](docs/EXTERNAL_EVALUATION.md) ·
[Performance](docs/PERFORMANCE.md) · [Reproducibility](docs/REPRODUCIBILITY.md) ·
[Limitations](docs/LIMITATIONS.md) · [Troubleshooting](docs/TROUBLESHOOTING.md) · [Contributing](CONTRIBUTING.md)

Built with TypeScript, Playwright, Java, Selenium, TestNG, Docker and GitHub Actions.

## What could come next

- Cases and labels by someone else, ideally a real project with its history
- Another healing tool and another verifier; [the places to add them](docs/ARCHITECTURE.md#adding-to-it) exist
- Frames, shadow DOM and a framework-rendered application

## References and thanks

- HealGuard 1.0.0 by Suneet Malhotra, MIT: <https://github.com/SuneetMalhotra/healguard>. Its repository has an
  evaluation of its own, with other cases and other numbers.
- S. Malhotra, "LLM self-healing of web locators as assisted triage: An adversarial benchmark, deployment lessons, and
  an unconfirmed cross-layer observability blueprint", _Journal of Systems and Software_ 245, 113157.
  [doi:10.1016/j.jss.2026.113157](https://doi.org/10.1016/j.jss.2026.113157)
- Healenium by EPAM, Apache 2.0: <https://github.com/healenium/healenium-web>
- The Toolbox shop, the 18 heals and their review come from
  [healenium-self-healing-tests](https://github.com/niranjankagri/healenium-self-healing-tests), MIT.

Thanks to Suneet Malhotra for the suggestion and for publishing HealGuard as open source.

## License

[MIT](LICENSE)
