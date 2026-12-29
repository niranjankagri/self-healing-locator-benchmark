# Performance and stability

Measured on 29 December 2026 on GitHub's `ubuntu-latest` runner with Chromium 161 and Node 24, 18 original lookups,
10 repeats, one at a time. Later runs are on the
[dashboard](https://niranjankagri.github.io/self-healing-locator-benchmark/#performance).

## Duration of each stage

| Stage                               | Samples | Mean   | Median | 95th percentile |
| ----------------------------------- | ------- | ------ | ------ | --------------- |
| Open the page and restore its state | 180     | 197 ms | 209 ms | 327 ms          |
| Record a fingerprint                | 180     | 26 ms  | 30 ms  | 34 ms           |
| Record an effect                    | 80      | 328 ms | 332 ms | 348 ms          |
| Check identity                      | 180     | 26 ms  | 31 ms  | 34 ms           |
| The action alone                    | 80      | 43 ms  | 49 ms  | 65 ms           |
| The action under the effect check   | 80      | 329 ms | 334 ms | 350 ms          |
| HealGuard's own healing             | 180     | 6 ms   | 6 ms   | 9 ms            |

- **Identity check:** about 30 ms per healed locator. It only runs when a locator was healed.
- **Effect check:** about 285 ms more than the action alone, at the median. HealGuard waits 300 ms by default for the page
  to settle, which explains nearly all of it. `captureEffect` has an option for it, `settleMs`; it was not changed here.
- 80 samples instead of 180: 8 of the 18 lookups click or type, the others only read.

Healenium's own healing time is not measured. It runs in another process and language, so a comparison would not be
fair.

## One slow case

`captureEffect` took about 3.35 seconds instead of 0.35 when three things came together: Chromium, a response with
`cache-control: no-store`, and a page that never reads the body. Playwright then reports no `requestfinished`, and HealGuard
waits until its limit of 3 seconds. The verdict stays right. Firefox and WebKit did not show it. The pages of this
benchmark read their responses, so the table is not affected.

## Stability

| Check                                                                 | Result                                             |
| --------------------------------------------------------------------- | -------------------------------------------------- |
| Five repeats in Chromium                                              | 258 of 258 cases with the same verdicts every time |
| Firefox 162 against Chromium                                          | 258 of 258 the same                                |
| WebKit 27 against Chromium                                            | 258 of 258 the same                                |
| Live Healenium against the recording, 18 original heals               | 18 the same element, 18 the same scores            |
| Live Healenium against the recording, 74 lookups on the Depot console | 74 the same answer                                 |

Each browser recorded its own fingerprints. The live run used another operating system and another build of Chrome than
the recording. No verdict was flaky; nothing was retried.
