# Reproducibility

## What is pinned

| Part                        | Version                                                                   |
| --------------------------- | ------------------------------------------------------------------------- |
| HealGuard                   | npm `healguard` 1.0.0, tag `v1.0.0`, commit `f600445`                     |
| Healenium project           | `niranjankagri/healenium-self-healing-tests` at `3eb32e3`                 |
| Healenium                   | healenium-web 3.7.0, hlm-backend 4.0.0 (by digest), selector-imitator 1.6 |
| Selenium, TestNG            | 4.54.0, 7.12.0                                                            |
| Playwright and its browsers | 1.66.1                                                                    |
| Everything else in npm      | `package-lock.json`                                                       |
| GitHub Actions              | Commit hashes                                                             |

Chrome for the live run is the installed one; its version is stored with the proposals.

## Recorded benchmark

Needs Node 24.12 or newer. The commands are the same in PowerShell, on Linux and on macOS.

```bash
git clone https://github.com/niranjankagri/self-healing-locator-benchmark
cd self-healing-locator-benchmark
npm ci
npm run setup
npm run benchmark
npm run report
npm run report:serve
```

`npm run setup -- chromium firefox webkit` installs all browsers. On Linux, `CI=1 npm run setup` also installs the
system packages the browsers need.

The run is valid when the last log line says `the run is valid` and the exit code is 0. It fails when a verdict
differs from [`reports/reviewed/verdicts.json`](../reports/reviewed/verdicts.json).

## Live Healenium

Needs Docker with Compose, a JDK 21 or newer, Google Chrome, and the free ports 7878 and 18000.

```bash
npm run benchmark:live
```

It starts the backend with an empty database, checks out the Healenium project into `.cache/` at the pinned
commit, runs both Java suites, evaluates the answers and removes the containers and their data again. Logs are in
`output/live/`.

## All commands

| Command                                                  | What it does                                                               |
| -------------------------------------------------------- | -------------------------------------------------------------------------- |
| `npm run validate`                                       | Schemas, labels, checksums, upstream comparison; no browser                |
| `npm run record`                                         | Record the baselines; `-- --check` only compares them                      |
| `npm run benchmark`                                      | All recorded datasets                                                      |
| `npm run benchmark:original`, `:extended`, `:holdout`    | One dataset                                                                |
| `npm run benchmark:behaviour`                            | Strategy E only                                                            |
| `npm run benchmark:repeat`                               | Every case five times                                                      |
| `npm run benchmark:performance`                          | Durations, one lookup at a time                                            |
| `npm run benchmark:live`                                 | Fresh Healenium proposals                                                  |
| `npm run report`, `npm run report:serve`                 | Build and open the dashboard                                               |
| `npm run compare`, `npm run compare:demo`                | External results against the preserved run; demo with invented data        |
| `npm run benchmark -- --healguard 1.1.0`                 | The complete benchmark with another release, in its own output folder      |
| `npm run compare:releases`                               | Both complete runs of each browser, against the stored report              |
| `npm run compare:versions`                               | HealGuard 1.0.0 and 1.1.0 on the same elements, against the stored report  |
| `npm run compare:wrappers`                               | A message and the panel around it, both releases, modes and three browsers |
| `npm run compare:containers`                             | A button whose row or form is gone, both releases and three browsers       |
| `npm run compare:fallbacks`                              | Whose button strict `resolve()` returns after rows changed, three browsers |
| `npm run compare:candidate`                              | Two complete runs, HealGuard 1.1.0 against the unreleased fix              |
| `npm run compare:published`                              | Checks and shows the published comparison                                  |
| `npm run compare:baselines`                              | Pairs a private replay with the last-recorded baseline with the first one  |
| `npm run compare:private`                                | The same for the results in `private/external`, with a short summary only  |
| `npm run evidence -- --artifact <zip>`                   | Check the artifact of the preserved run                                    |
| `npm run examples:healguard`                             | HealGuard's answers on minimal pages                                       |
| `npm run test:unit`, `test:integration`, `test:coverage` | Tests; the dashboard part needs a built report                             |
| `npm run lint`, `format:check`, `typecheck`              | Static checks                                                              |
| `npm run clean`                                          | Delete `output`, `site` and `coverage`                                     |

Options go after `--`:

```bash
npm run benchmark -- --scenario HLM-11 --headed
npm run benchmark -- --dataset extended --category accessibility --browser webkit
npm run benchmark -- --mode live --output output/live-run
```

`node src/cli.ts --help` lists them all. Defaults can come from the environment, see `.env.example`.

## What a run leaves behind

| File                                   | Content                                                               |
| -------------------------------------- | --------------------------------------------------------------------- |
| `output/raw/<mode>-<browser>.jsonl`    | One line per execution, written before anything is evaluated          |
| `output/results/<mode>-<browser>.json` | The whole run: manifest, cases, labels, answers, audit                |
| `output/results/partial-...json`       | A filtered run; never used for the report                             |
| `output/screenshots/`                  | Both releases with the original, proposed and expected element marked |
| `output/results/live-comparison.json`  | Live against recorded heals                                           |

The manifest holds versions, commits, dataset checksums, times and the platform. It holds no user name, host name
or path; a test checks that.

## Replaying a case

Every case id works with `--scenario`. The raw answer has HealGuard's reasons and both fingerprints; the
dashboard shows the same with the screenshots.

## When a pinned version changes

1. Update the version and run `npm run benchmark`. The gate lists every changed verdict.
2. Look at each one. Then `npm run benchmark -- --accept` stores them as reviewed.
3. For Healenium, renew the recording: `npm run benchmark:live -- --accept`.
4. Describe the changes in `CHANGELOG.md`.

## An unreleased HealGuard build

[The report on lost containers](CONTAINER_LOSS.md) also has the answers of [HealGuard PR #12](https://github.com/SuneetMalhotra/healguard/pull/12).
npm does not have these builds. Each version runs only from a clean checkout of its commit in `src/adapters/healguard/releases.ts`:

```bash
git clone https://github.com/SuneetMalhotra/healguard.git ../healguard-pr12
git -C ../healguard-pr12 fetch origin pull/12/head
git -C ../healguard-pr12 checkout 6af1e40a7f205496eb01eda5687cac47d37724c1
npm --prefix ../healguard-pr12 ci --ignore-scripts
npm --prefix ../healguard-pr12 run build

export HEALGUARD_CANDIDATE=../healguard-pr12 # PowerShell: $env:HEALGUARD_CANDIDATE = '../healguard-pr12'
npm run compare:containers
npm run benchmark -- --healguard 1.1.0
npm run benchmark -- --healguard 1.1.0+pr12.2
npm run compare:candidate

# The fix also records the baselines
npm run benchmark -- --healguard 1.1.0+pr12.2 --own-baseline
npm run compare:candidate -- --own-baseline
```

The first version is `3515969d7fe5c607e104291c788450f75ffa5759`. Build it in a second folder and name that in `HEALGUARD_CANDIDATE_1`.
`npm run compare:containers -- --write` needs both, so no stored answer is lost.

The fix as it was merged upstream is `4769342b208bcaf3811e86436ccd365b19fe0bde`. Build it in a third folder:

```bash
export HEALGUARD_MERGED=../healguard-merged
npm run compare:fallbacks
npm run benchmark -- --healguard 1.1.0+main.4769342
npm run compare:candidate -- --merged
```

`npm run compare:fallbacks -- --write` needs that folder too.
