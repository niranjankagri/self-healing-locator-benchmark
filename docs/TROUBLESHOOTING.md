# Troubleshooting

| Message or symptom                                               | Cause and fix                                                                                            |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `Executable doesn't exist`                                       | The browser is missing: `npm run setup -- chromium firefox webkit`                                       |
| `Unknown file extension ".ts"` or a syntax error in a `.ts` file | Node is too old. Use 24.12 or newer                                                                      |
| `No complete Chromium run in the output folder`                  | The report needs an unfiltered run: `npm run benchmark`                                                  |
| `reviewed "...", now "..."`                                      | A verdict changed. See [When a pinned version changes](REPRODUCIBILITY.md#when-a-pinned-version-changes) |
| `changed since datasets/holdout/FROZEN.json was written`         | A holdout file was edited. Restore it with `git checkout datasets/holdout fixtures/depot`                |
| `No baseline for lookup`                                         | A new case has no baseline: `npm run record`                                                             |
| `browserType.launch` fails on Linux                              | System packages are missing: `CI=1 npm run setup`                                                        |
| Live run: `docker ... ended with exit code`                      | See `output/live/backend-up.log`. Often Docker is not running or a port (7878, 18000) is taken           |
| Live run: Maven ends with an error                               | See `output/live/upstream-suite.log` or `harness.log`. Chrome and a JDK 21 or newer must be installed    |
| Firefox is slow                                                  | It runs with one worker on purpose, see [Architecture](ARCHITECTURE.md#decisions)                        |
| Port 5190 is taken                                               | `npm run report:serve -- --port 5200`                                                                    |

`BENCH_LOG_LEVEL=debug` prints more. In PowerShell: `$env:BENCH_LOG_LEVEL = 'debug'`.
