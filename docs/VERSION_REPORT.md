# Self-healing locator benchmark by version

**Evidence through 31 December 2026**

[Interactive HTML report](https://niranjankagri.github.io/self-healing-locator-benchmark/version-report.html) · [Dashboard](https://niranjankagri.github.io/self-healing-locator-benchmark/) · [Full tables](BENCHMARK_RESULTS.md) · [Independent replay](EXTERNAL_COMPARISON.md)

When a broken locator is repaired, does the test still act on the intended element? On these pages, Healenium
chose the wrong element for **14 of 90 repairs**. HealGuard 1.0.0 rejected eight of those by inspecting the element.
Checking the action as well raised that to **12 of 14**. Both strategies also rejected **15 of 76 correct repairs**.

HealGuard 1.1.0 changed two decisions on the saved inputs. It caught a repair that targeted minus instead of plus
and stopped rejecting a valid error message. Both proposals were hand-written. **All 90 Healenium proposals kept
their identity verdicts.**

[Releases side by side](#the-two-releases-side-by-side) · [All issues](#all-issues-resolved-pending-and-why) ·
[Conclusion](#conclusion-which-release-and-which-settings) ·
[Version history](#version-history) · [Browser results](#healguard-100-in-the-browser) ·
[What changed in 1.1.0](#what-changed) · [The two rules](#when-is-a-larger-element-wrong) · [Reproduction](#evidence-and-reproduction)

## The two releases side by side

|                                                 | HealGuard 1.0.0                                                                                   | HealGuard 1.1.0                                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| Published on npm                                | 24 Dec 2026                                                                                       | 30 Dec 2026                                                                                                                               |
| Identity check                                  | Compares role, name, form field, link target, row or container, icon and heading                  | Same check, with three changes to names, live messages and explanations                                                                   |
| Names made only of symbols                      | Always counted as overlapping: plus to minus was `uncertain`                                      | Compared as written: plus to minus is `different`                                                                                         |
| Message that gains an alert, status or log role | `different`, so the right message was rejected                                                    | `same`, or `uncertain` if its heading or container changed too                                                                            |
| Reason for a box around the element             | “possible copy edit”                                                                              | “possibly a container around the element”, verdict still `uncertain`                                                                      |
| Effect check                                    | Compares requests by method and path, navigation, dialogs and page structure                      | Same code                                                                                                                                 |
| HealGuard’s own healing                         | Proposes, verifies, and abstains when unsure                                                      | Same decisions in our 92 lookups. The maintainer reports faster candidate search: 552 to 210 ms on a 100-row table. We did not measure it |
| Baseline file                                   | Recorded by 1.0.0 in all our runs                                                                 | Same format; baselines of 1.0.0 work unchanged                                                                                            |
| Known cost of the update                        | –                                                                                                 | A symbol swapped for a similar one, such as × for ✕, is now `different` too                                                               |
| What we ran                                     | All 258 cases with actions, 92 own heals, three browsers, timings, independent replay of 18 cases | All 258 cases with actions, 92 own heals, three browsers. Timings were not compared                                                       |

### Results of both releases

All 258 cases with identity and effect check, and 92 lookups of HealGuard’s own healing. The numbers are the same in Chromium,
Firefox and WebKit. [Complete run](HEALGUARD_1.1.0_BENCHMARK.md)

| Outcome                       |  1.0.0 |   1.1.0 | Change |
| ----------------------------- | -----: | ------: | -----: |
| Wrong repairs rejected        | 99/110 | 100/110 |     +1 |
| Wrong repairs uncertain       |  7/110 |   6/110 |     −1 |
| Wrong repairs accepted        |  3/110 |   3/110 |      0 |
| Wrong repairs, action failed  |  1/110 |   1/110 |      0 |
| Correct repairs rejected      | 35/148 |  34/148 |     −1 |
| Correct repairs uncertain     | 36/148 |  37/148 |     +1 |
| Correct repairs accepted      | 77/148 |  77/148 |      0 |
| Own healing: right element    |  42/92 |   42/92 |      0 |
| Own healing: wrong element    |   4/92 |    4/92 |      0 |
| Own healing: left to a person |  30/92 |   30/92 |      0 |
| Own healing: rejected         |  16/92 |   16/92 |      0 |

## All issues: resolved, pending and why

Issue status on 1 January 2027. F-03 and F-19 to F-23 have an open upstream issue. A fix for F-19 and F-21, and for a part of F-22 and F-23, is merged upstream and awaits a release. The other pending ones are not reported there yet. With both checks, 1.1.0 leaves **10 of 110 wrong repairs** unrejected: F-03 has two, F-04 three, F-05 two, F-06 two and F-07 one.

### Resolved in 1.1.0

| ID   | Issue                                                     | Kind        | Cases   | 1.0.0                                       | 1.1.0                          | Reason                                                                                                                                                                                                     |
| ---- | --------------------------------------------------------- | ----------- | ------- | ------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-01 | Plus and minus counted as the same name                   | Defect      | EXT-076 | Wrong repair `uncertain`, passes by default | `different`, rejected          | Names without letters or digits gave two empty word lists, and two empty lists counted as equal. Fixed in [#5](https://github.com/SuneetMalhotra/healguard/pull/5) after this benchmark reported the case. |
| F-02 | The right error message was rejected for a new alert role | False alarm | EXT-129 | `different`, rejected                       | `uncertain`, passes by default | Fixed in [#8](https://github.com/SuneetMalhotra/healguard/pull/8). It is not `same` because the heading above the message changed too, which still deserves a look.                                        |

### Partly resolved

| ID   | Issue                                           | Kind  | Cases                    | 1.0.0                             | 1.1.0                                             | Reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---- | ----------------------------------------------- | ----- | ------------------------ | --------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-03 | A box around the message passes for the message | Limit | HLM-06, EXT-023, EXT-094 | `uncertain`, “possible copy edit” | `uncertain`, now with a warning about a container | The explanation improved, the verdict stays `uncertain`. The maintainer decided to add neither proposed rule: on our synthetic pages, rule A rejects the correct message in WR-04 and rule B the one in WR-05. Panels without controls support this: rule B misses all four. The rules are described in [issue #9](https://github.com/SuneetMalhotra/healguard/issues/9). The effect check rejects EXT-094; the other two only read text, so there is no action to check. |

### Pending

| ID   | Issue                                                 | Kind             | Cases                                                                                                             | 1.0.0                                              | 1.1.0                                              | Reason                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ---- | ----------------------------------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-19 | Loss of container context can cause a false heal      | Defect           | No benchmark case, own test pages                                                                                 | `same`, own healing accepts it                     | Unchanged, merged upstream, awaiting release       | When the original element belongs to a specific row or form, HealGuard can accept a matching button outside that container. After Bob’s row is removed, `heal()` accepts an unrelated “Delete” button outside the table. The same happens with forms. Strict mode does not prevent this because the identity verdict is `same`. The fix in [PR #12](https://github.com/SuneetMalhotra/healguard/pull/12) is merged upstream, awaiting release. We tested its second version, which has the same files: `heal()` takes a wrong button in 4 of 96 scenarios, 41 with 1.1.0 and 20 with the first version. No decision changes in the 258 cases and 92 lookups in Chromium, Firefox and WebKit. The cost: a button that leaves its row or form becomes `uncertain`. [Test](https://github.com/niranjankagri/self-healing-locator-benchmark/blob/main/tests/integration/known-issues.test.ts) [Results](CONTAINER_LOSS.md) |
| F-20 | A message that gains a Dismiss button can be rejected | False alarm      | WR-05, WR-11, WR-12, WR-13. Found by the maintainer, after our suggestion to test a message with a Dismiss button | 2 of 4 layouts rejected                            | 2 of 4 layouts rejected                            | With the text in a span, HealGuard reads “saveddismiss” as one word. A new alert role is accepted since 1.1.0, but only if the name stays the same, and the button changes it. In that layout the wrong panel even passes as `uncertain`. [Issue #11](https://github.com/SuneetMalhotra/healguard/issues/11) is open and names our suggestion as the starting point. A fix could change recorded baselines, so the maintainer wants to measure first. [Results](WRAPPER_BENCHMARK.md)                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| F-21 | Icon buttons can still be healed out of their row     | Defect           | No benchmark case, own test pages                                                                                 | `same`, own healing accepts it                     | Unchanged, merged upstream, awaiting release       | A button with only an icon has no name, so another rule decides, and that rule takes a missing row for a matching one. `heal()` then accepts an icon button outside the table after Bob’s row is removed. The second version of PR #12 covers this: `heal()` abstains in all 6 of these scenarios. Reported in [issue #13](https://github.com/SuneetMalhotra/healguard/issues/13). [Results](CONTAINER_LOSS.md)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| F-22 | Containers that look alike do not tell users apart    | Defect           | No benchmark case, own test pages                                                                                 | Another user’s button is `same`                    | Unchanged, partly fixed upstream, awaiting release | With a form around each button, HealGuard records “form” for every row. In a row with inputs it does not read their values. The button in Alice’s row is then `same` as the one in Bob’s, in strict mode too. With the second version of PR #12, `heal()` abstains, and the wrong heal the first version added is gone. Two gaps stay. A button in Bob’s old place is still `same` after a new order or a replaced user, so strict `resolve()` returns the button of another user. And with a baseline of 1.0.0 the only row left is accepted. A new baseline closes the second gap, not the first. Reported in [issue #14](https://github.com/SuneetMalhotra/healguard/issues/14), first in [issue #13](https://github.com/SuneetMalhotra/healguard/issues/13). [Results](CONTAINER_LOSS.md) [Strict fallbacks](STRICT_FALLBACKS.md)                                                                                  |
| F-23 | Some containers are not recorded                      | Limit            | No benchmark case, own test pages                                                                                 | Own healing accepts the next user’s button         | Unchanged, partly fixed upstream, awaiting release | An article, a group, an element with the listitem role and a section named by another element do not count as containers. Only the position among the buttons is left. With PR #12, `heal()` abstains when the number of buttons changes. It still takes another user’s button when the users have a new order, when another user replaced Bob, or when a button outside makes up for his. Strict `resolve()` returns these buttons too. A heading inside each card prevents both. Reported in [issue #15](https://github.com/SuneetMalhotra/healguard/issues/15), first in [issue #13](https://github.com/SuneetMalhotra/healguard/issues/13). [Results](CONTAINER_LOSS.md) [Strict fallbacks](STRICT_FALLBACKS.md)                                                                                                                                                                                                   |
| F-04 | Same request path, other content                      | Documented limit | EXT-122, HLD-032, HEX-confirm-cash                                                                                | Accepted by both checks                            | Accepted by both checks                            | The effect check compares method and path, not the body. “Confirm cash” and “confirm bank deposit” look and act alike to it. Assert the product, amount or step in the test.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| F-05 | The same button of another product                    | Limit            | EXT-045, EXT-046                                                                                                  | `uncertain`, effect `same`                         | Unchanged                                          | The button has the same name under another heading. HealGuard doubts it but does not reject it, and the request path is the same for every product. In HLD-011 and HEX-promote-amara the path differs, so the effect check rejects them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| F-06 | Another control that shares words                     | Limit            | EXT-063, EXT-104                                                                                                  | `uncertain` with both checks                       | Unchanged                                          | “Search customers” shares a word with “Search”, like a small copy edit would. The effect check rejects four similar cases (EXT-016, EXT-091, EXT-113, HEX-send-fax), but gives no clear difference in these two.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| F-07 | A hidden copy of the button                           | Limit            | EXT-096                                                                                                           | `uncertain`, then the click times out              | Unchanged                                          | The proposal is the hidden mobile checkout button. No effect could be observed, so we count a failed action and not a rejection.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| F-08 | Own healing picked a wrong element                    | Limit            | submit-request, confirm-cash, pin-order, adjust-ladder                                                            | 4 of 92 lookups                                    | 4 of 92 lookups                                    | `heal()` verifies identity only. In all four, a button with the same look now does something else. The effect check tells two of them apart (submit-request, pin-order). In the other two only the request body differs, as in F-04.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| F-09 | Effect capture waits 3 seconds                        | Small defect     | No benchmark case                                                                                                 | About 3.4 s instead of 0.4 s                       | Unchanged, measured again with 1.1.0               | Only in Chromium, when a response has `cache-control: no-store` and the page never reads it. The verdict stays right. The effect code is the same in both releases. [Measurements](PERFORMANCE.md#one-slow-case)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| F-10 | The reason does not name the changed heading          | Enhancement      | HLM-11, EXT-131                                                                                                   | Wrong and right button get the same kind of reason | Unchanged                                          | Both are rejected for a new label. Only the heading tells the spirit level from the torque wrench, and the reason leaves it out.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

### Works as designed

| ID   | Issue                            | Kind                   | Cases                                               | 1.0.0                               | 1.1.0                                                                  | Reason                                                                                                                                                                                                                                                                                                            |
| ---- | -------------------------------- | ---------------------- | --------------------------------------------------- | ----------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-11 | Correct repairs rejected         | Documented behaviour   | 34 cases with 1.1.0                                 | 35 of 148 rejected                  | 34 of 148 rejected                                                     | 18 controls have a new label, 8 a new container, 6 another element type or role, and 2 lost their name. A softer rule would let wrong repairs in: 1.1.0 rejects 46 repairs for a new name under the same heading, and 40 of them are wrong (1.0.0: 39 of 45). Record the baseline again after an intended change. |
| F-12 | Same look, other function        | Needs the effect check | EXT-120, HLD-025, HEX-submit-request, HEX-pin-order | Identity `same`, effect `different` | Unchanged                                                              | Nothing about the element shows the change. The effect check rejects all four in both releases, so use both checks for actions.                                                                                                                                                                                   |
| F-13 | Page text is not compared        | Documented limit       | Found by the maintainer                             | Not documented                      | Documented in [#6](https://github.com/SuneetMalhotra/healguard/pull/6) | Two buttons with the same toast and another status text have the same effect for HealGuard. A fix needs a new field in the stored effect.                                                                                                                                                                         |
| F-14 | A renamed form field is rejected | Documented limit       | Found by the maintainer                             | Not documented                      | Documented in [#6](https://github.com/SuneetMalhotra/healguard/pull/6) | Sometimes a false alarm. The maintainer keeps the rule because a softer one would let two wrong heals in their own data pass.                                                                                                                                                                                     |

### Outside HealGuard

| ID   | Issue                                      | Kind                     | Cases                       | 1.0.0                                                                                      | 1.1.0                           | Reason                                                                                                                                                                                                                                                                                                                        |
| ---- | ------------------------------------------ | ------------------------ | --------------------------- | ------------------------------------------------------------------------------------------ | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| F-15 | Healenium chose the wrong element          | Healenium 3.7.0          | 14 of 90 proposals          | 14 wrong proposals                                                                         | Same saved proposals            | 8 of the 14 are caught by asking for a score of 0.5 and a lead of 0.05, the other 6 are not. Only this Healenium version was tested, and it was not run again for 1.1.0.                                                                                                                                                      |
| F-16 | The basket counter disagreed in the replay | Our method, resolved     | HLM-07                      | Fixed in [PR #16](https://github.com/niranjankagri/self-healing-locator-benchmark/pull/16) | –                               | One baseline came from the last page state and not from the same step. Compared at the same step, all 18 verdicts match.                                                                                                                                                                                                      |
| F-17 | WebKit gives other effects on Windows      | Our setup, known         | EXT-092, HEX-confirm-delete | Effect `uncertain` on Windows                                                              | Same with 1.1.0                 | WebKit on Windows does not focus a clicked button. All published numbers come from Linux, where the browsers agree.                                                                                                                                                                                                           |
| F-18 | Weak evidence for the rules of issue #9    | Our test pages, resolved | WR-01 to WR-13              | Same verdicts as 1.1.0                                                                     | Rules simulated, both modes run | Panels without controls are tested now: rule B rejects none of the four, rule A two. With the Dismiss layouts, each rule also rejects 2 of 13 correct messages. Only four correct recorded repairs could have been rejected at all, so how often this happens in real projects stays unknown. [Results](WRAPPER_BENCHMARK.md) |

## Conclusion: which release and which settings

Use 1.1.0. In our tests it was never worse than 1.0.0, and the old baselines still work. The larger difference comes from the settings: this is what they let through with 1.1.0.

| HealGuard 1.1.0                                   | Wrong repairs that pass | Correct repairs stopped |
| ------------------------------------------------- | ----------------------: | ----------------------: |
| 258 cases, identity check                         |                  21/110 |                  34/148 |
| 258 cases, identity check, strict mode            |                   7/110 |                  71/148 |
| 258 cases, identity and effect check              |                   9/110 |                  34/148 |
| 258 cases, identity and effect check, strict mode |                   3/110 |                  71/148 |
| 26 messages and panels                            |                   12/13 |                    2/13 |
| 26 messages and panels, rule A simulated          |                    8/13 |                    4/13 |
| 26 messages and panels, rule B simulated          |                    4/13 |                    4/13 |
| 26 messages and panels, strict mode               |                    0/13 |                    8/13 |

- **Use both checks for every action.** Together they reject 11 more wrong repairs than the identity check alone, and no further correct one.
- **Use strict mode where a wrong repair costs more than a stopped test.** It stops about half of the correct repairs of the 258 cases, so plan time for the review.
- **Assert the text or business value too.** The same request with another amount, or a panel around a message, can pass both checks.
- **Review HealGuard’s own heals, and fallbacks by position.** Its healing chose a wrong element in 4 of 92 lookups, and it can leave the row or form (F-19, F-21) or take the button of another user (F-22, F-23). A fallback that finds the button by its position can do that in strict mode too (F-22, F-23).
- **Record the baseline again after an intended change** of a label, container or role.

The 26 messages and panels are invented and kept apart from the 258 cases. The numbers compare settings on these pages and are not a failure rate for other projects. [Messages and panels](WRAPPER_BENCHMARK.md)

## Version history

The benchmark, the applications it tests and the HealGuard package have separate versions. The benchmark package
and all four datasets are at **1.0.0**. The browser benchmark still pins HealGuard **1.0.0**.

| Date        | Milestone                                                                          | Evidence                                                                                                                                                                                                                                                                                                              |
| ----------- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 29 Dec 2026 | Benchmark 1.0.0                                                                    | [Published tables](BENCHMARK_RESULTS.md) from [6712cae](https://github.com/niranjankagri/self-healing-locator-benchmark/commit/6712caef748675078ab341e458324a2dbcfed35d) cover six strategies, browser stability and timings.                                                                                         |
| 29 Dec 2026 | Preserved comparison                                                               | [PR #15](https://github.com/niranjankagri/self-healing-locator-benchmark/pull/15) preserved the original 18 cases from [run 52470985613](https://github.com/niranjankagri/self-healing-locator-benchmark/actions/runs/52470985613) and added the external comparison workflow.                                        |
| 30 Dec 2026 | Independent replay of HealGuard 1.0.0                                              | [PR #16](https://github.com/niranjankagri/self-healing-locator-benchmark/pull/16) published the reviewed comparison. All 18 verdicts and reasons matched on equivalent page states.                                                                                                                                   |
| 30 Dec 2026 | [HealGuard 1.1.0](https://github.com/SuneetMalhotra/healguard/releases/tag/v1.1.0) | Replaying the saved element fingerprints changed two verdicts. Three other cases had new explanations.                                                                                                                                                                                                                |
| 30 Dec 2026 | HealGuard 1.1.0 in the browser                                                     | [Identity checks in Chromium](HEALGUARD_VERSION_COMPARISON.md) on the 186 cases, five repeats. The same two verdicts and three explanations changed as in the replay.                                                                                                                                                 |
| 30 Dec 2026 | HealGuard 1.1.0 on the complete benchmark                                          | [All 258 cases with effects and healing](HEALGUARD_1.1.0_BENCHMARK.md) in Chromium, Firefox and WebKit. No other verdict changed.                                                                                                                                                                                     |
| 30 Dec 2026 | Messages and panels                                                                | [26 invented repairs](WRAPPER_BENCHMARK.md) in default and strict mode, in three browsers. Both releases gave the same verdicts.                                                                                                                                                                                      |
| 30 Dec 2026 | Fix for F-19, not released                                                         | [16 kinds of containers](CONTAINER_LOSS.md) with 1.0.0, 1.1.0 and the fix in [PR #12](https://github.com/SuneetMalhotra/healguard/pull/12), in three browsers.                                                                                                                                                        |
| 31 Dec 2026 | Fix for F-19, second version, not released                                         | [288 scenarios with two kinds of baselines](CONTAINER_LOSS.md) and the complete benchmark, with [PR #12](https://github.com/SuneetMalhotra/healguard/pull/12) at `6af1e40`, in three browsers.                                                                                                                        |
| 1 Jan 2027  | Fix for F-19 merged, not released                                                  | [Strict fallbacks after the rows change](STRICT_FALLBACKS.md): `check()`, `resolve()` and `heal()` with 1.1.0 and the merged commit [4769342](https://github.com/SuneetMalhotra/healguard/commit/4769342b208bcaf3811e86436ccd365b19fe0bde), in three browsers. The complete benchmark ran with the merged commit too. |

## Which cases count

A proposal is a candidate replacement locator. Each case has a separate judgement of whether that candidate serves
the original business purpose. The benchmark records verdicts before loading those judgements.

| Dataset                   | Source                                                                                                                                                                         | Correct | Wrong | Total |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------: | ----: | ----: |
| Original, `HLM`           | Healenium proposals from the [Toolbox shop](https://github.com/niranjankagri/healenium-self-healing-tests/tree/3eb32e3e96f61ebe0d763969094b148210be61f2), reviewed by a person |      16 |     2 |    18 |
| Healenium extended, `HEX` | Healenium produced 72 proposals for 74 Depot lookups. Two lookups had no proposal.                                                                                             |      60 |    12 |    72 |
| Extended, `EXT`           | Hand-written cases covering changes to layout, labels, accessibility and behaviour                                                                                             |      57 |    77 |   134 |
| Holdout, `HLD`            | Hand-written cases [frozen before evaluation](../datasets/holdout/FROZEN.json)                                                                                                 |      15 |    19 |    34 |
| All proposals             | Four datasets                                                                                                                                                                  |     148 |   110 |   258 |

The **90** Healenium proposals span the original and HEX sets. The **186** cases in the
[upstream comparison](https://github.com/SuneetMalhotra/healguard/pull/8) combine the same 18 with 168 hand-written cases.
Each of the **258** proposals counts once, regardless of repeats.

## HealGuard 1.0.0 in the browser

### What happens to the 90 Healenium proposals

| Strategy                                | Wrong accepted | Wrong uncertain | Wrong rejected | Correct accepted | Correct uncertain | Correct rejected |
| --------------------------------------- | -------------: | --------------: | -------------: | ---------------: | ----------------: | ---------------: |
| A · Use every proposal                  |             14 |               0 |              0 |               76 |                 0 |                0 |
| B · Require score ≥ 0.5 and lead ≥ 0.05 |              6 |               8 |              0 |               55 |                21 |                0 |
| D · Check identity                      |              3 |               3 |              8 |               40 |                21 |               15 |
| E · Check identity and effect           |              1 |               1 |             12 |               40 |                21 |               15 |

Strategy B sends borderline repairs to a person. Strategy C is the human reference for the original 18.
Strategy E rejects when either check says `different`. A read-only lookup has no action to check.

**Default mode lets uncertain repairs through.** With identity alone, 6 of 14 wrong repairs would continue.
With the effect check, 2 would continue. Strict mode reduces the second number to 1, but stops 36 of the 76
correct repairs instead of 15. [How the metrics work](METRICS.md)

**A useful lead for further testing.** Requiring explicit acceptance from both the margin rule and strategy E
would have passed 31 repairs, all correct. It would also have sent 59 to review, including 45 correct ones.
This combination was examined after seeing the results. It needs validation on new cases.

**Strategy F asks a different question.** When HealGuard chose its own replacement across 92 lookups, it selected
42 correct elements and 4 wrong ones, abstained 30 times and rejected 16 candidates. The target was absent in
2 of those 16 cases. [Per-dataset breakdown](BENCHMARK_RESULTS.md#healguards-own-healing-strategy-f)

### What the failures taught us

![HLM-11 shows the expected torque wrench button and the proposed spirit level button](images/torque-wrench.png)

| Case                                                                                        | What happened                                                                                                                                                             | Implication for tests                                                                                      |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| [HLM-11 and EXT-131](WRONG_HEAL_ANALYSIS.md#torque-wrench-hlm-11)                           | Healenium ranked the spirit level above the torque wrench, 0.897 to 0.781. HealGuard rejected the wrong button and also rejected the correct one after its label changed. | Assert the product identity and the action. A score or a rejection alone cannot identify the correct card. |
| [HLM-06 and EXT-023](WRONG_HEAL_ANALYSIS.md#login-error-hlm-06)                             | A containing panel included the expected error text. The wrong element was `uncertain` and would pass by default.                                                         | Check the message node itself. A text search over the whole form can pass accidentally.                    |
| HLM-03, HLM-10 and HLM-16                                                                   | The sign-in, sign-out and checkout controls still worked. New wording caused all three original false alarms.                                                             | Review intentional copy changes before accepting new fingerprints.                                         |
| [EXT-120 and HEX-submit-request](WRONG_HEAL_ANALYSIS.md#same-look-other-function)           | A button still looked like Submit but now initiated payment. The request path exposed the change.                                                                         | Check the business effect of sensitive actions.                                                            |
| [EXT-122, HLD-032 and HEX-confirm-cash](WRONG_HEAL_ANALYSIS.md#same-endpoint-other-content) | Identity and effect both said `same`. The request body or stored value distinguished the wrong operation.                                                                 | Assert the expected product, amount or workflow step.                                                      |

Across all four datasets, checking effects caught **11 more wrong repairs** than identity alone (99 of 110, up from 88).
Three wrong repairs were accepted and seven were uncertain. In EXT-096 a click on a hidden checkout button timed out.
That counts as a failed action, separate from a rejection. In 33 wrong repairs
the effect still looked the same. The benchmark's own payload check distinguished all 33 on these deterministic pages.
Three of them also passed identity, as shown in the last row. [Detailed investigation](HEALGUARD_INVESTIGATION.md)

### Independent replay of the original 18

The evaluator replayed six journeys using the recorded proposals. The review labels were visible. This checks
repeatability of `check()`. Healenium and the effect checks were outside the replay.

| Baseline            | Comparable observations | Unique repairs covered | Matching verdicts |
| ------------------- | ----------------------: | ---------------------: | ----------------: |
| Same journey step   |                      38 |                  18/18 |             18/18 |
| Last recorded state |                      37 |                  17/18 |             17/17 |

Both files contained 42 observations, including two unscored controls. Only **HLM-07**, the basket counter,
changed verdict between the two runs. Comparing 2 with 2 gave `same`. Using a baseline of 0 against 2 gave
`different`. That second comparison has no matching reference state for this repair.

**Agreement measures reproducibility.** Both sides rejected only one of the two wrong repairs.
The other remained uncertain. [Reviewed comparison](EXTERNAL_COMPARISON.md) · [Baseline and controls](EXTERNAL_EVALUATION.md)

## HealGuard 1.1.0 on the same saved inputs

The public `compare()` function from each npm release received identical recorded fingerprints. All 1,290
observations (258 cases × five Chromium repeats) reproduced the archived 1.0.0 verdict, reasons, kind and score.
Each version gave a stable answer across repeats. This isolates the comparison logic. Browser capture, action
effects, healing and performance were not rerun for 1.1.0.

### What changed

| Case                     | Ground truth | 1.0.0     | 1.1.0         | Explanation                                                                                                                                                                  |
| ------------------------ | ------------ | --------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| EXT-076                  | Wrong        | uncertain | **different** | Plus and minus used to produce two empty word sets. The [symbol fix](https://github.com/SuneetMalhotra/healguard/pull/5) distinguishes them.                                 |
| EXT-129                  | Correct      | different | **uncertain** | The correct login message gained `role="alert"`. The [live-region fix](https://github.com/SuneetMalhotra/healguard/pull/8) allows that change, but the heading also changed. |
| HLM-06, EXT-023, EXT-094 | Wrong        | uncertain | uncertain     | The explanation now warns about a possible enclosing element. In EXT-094 the proposed button is behind a dialog, so the warning alone cannot diagnose the cause.             |

**Why totals alone miss the change.** Across the 186 cases, both versions returned 46 `same`, 36 `uncertain`
and 104 `different`. The two changed cases moved in opposite directions. Both were in the extended set.

| Identity checks on 186 cases                 | 1.0.0 | 1.1.0 |
| -------------------------------------------- | ----: | ----: |
| Wrong repairs rejected                       | 81/98 | 82/98 |
| Wrong repairs uncertain                      | 13/98 | 12/98 |
| Wrong repairs explicitly accepted            |  4/98 |  4/98 |
| Wrong repairs that would continue by default | 17/98 | 16/98 |
| Correct repairs rejected                     | 23/88 | 22/88 |
| Correct repairs uncertain                    | 23/88 | 24/88 |
| Correct repairs explicitly accepted          | 42/88 | 42/88 |

The other 72 proposals kept their verdicts. In total **256 of 258 verdicts were unchanged**. Three of those 256
had new explanations. The [1.1.0 release review](https://github.com/SuneetMalhotra/healguard/pull/10) also
reports the two verdict changes. The release notes credit this benchmark.

### The same comparison in the browser

Both npm releases also checked the 186 cases on the same opened pages in Chromium, five times each. The verdict
changes, the new explanations and the totals are the ones above. Only identity was checked. [Browser comparison](HEALGUARD_VERSION_COMPARISON.md)

### The complete benchmark with 1.1.0

A separate run covered all 258 cases with action effects, and HealGuard's own healing on 92 lookups, in Chromium, Firefox
and WebKit. EXT-076 and EXT-129 are again the only changed verdicts. With identity and effect together, 100 of 110 wrong
repairs are rejected in every browser (99 with 1.0.0) and 34 of 148 correct ones (35 with 1.0.0). No effect answer changed, and
every lookup had the same healing result. Durations were not compared. [Complete run](HEALGUARD_1.1.0_BENCHMARK.md)

### When is a larger element wrong?

The maintainer decided to add neither of the two rules below, because each rejects a correct message. The verdict stays
`uncertain`.

[HealGuard issue #9](https://github.com/SuneetMalhotra/healguard/issues/9) asks when to reject a larger element
that contains the original text. The maintainer reported these experiments on the 186 cases.

| Proposed rule                                   | Additional wrong repairs caught | Correct change it could reject                                                   |
| ----------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------- |
| A · Extra words and a lost heading or container | 3 — HLM-06, EXT-023, EXT-094    | “Changes saved” expands to “Changes saved successfully” as a heading disappears. |
| B · Extra words and newly nested controls       | 2 — HLM-06, EXT-023             | A legitimate message gains a Dismiss button.                                     |

Neither rule produced another false alarm on those 186 cases. The two counterexamples fall outside that set.
Both rules were then simulated on the browser answers of 1.1.0. On the 186 cases the result is the one in the table.
Only four correct repairs there have a text that grew, so the missing false alarms are weak evidence.

Thirteen synthetic pages score the intended message and its surrounding panel separately. They are outside all totals above.

| Proposed rule | Panels with a control | Panels without controls | Dismiss layouts | Correct messages rejected |
| ------------- | --------------------: | ----------------------: | --------------: | ------------------------- |
| A             |                2 of 6 |                  2 of 4 |          0 of 3 | 2 of 13: WR-04 and WR-10  |
| B             |                6 of 6 |                  0 of 4 |          2 of 3 | 2 of 13: WR-05 and WR-11  |

Rule A needs a lost heading, and rule B a control inside the panel. Looking for the message as an element of its own does not make
a better rule by itself: a correct message with a Dismiss button can contain one too
([issue #11](https://github.com/SuneetMalhotra/healguard/issues/11)). [All results](WRAPPER_BENCHMARK.md)

[Upstream notes on page text and renamed fields](https://github.com/SuneetMalhotra/healguard/pull/6) describe
two further limits.

## Evidence and reproduction

- **Versions.** Healenium Web 3.7.0, backend 4.0.0, selector imitator 1.6, Playwright 1.66.1, Node 24.24.0 and
  Chromium 161.0.8219.4. See [pinned dependencies and commands](REPRODUCIBILITY.md).
- **Stability.** In the [1.0.0 browser runs](PERFORMANCE.md#stability), all 258 cases agreed across five Chromium
  repeats and against Firefox and WebKit. The live run reproduced the 18 original repairs and all 74 Depot lookup outcomes.
- **Cost.** The [timing study](PERFORMANCE.md) measured a 30.6 ms median identity check. The median action went from
  49.2 ms to 333.6 ms with effect capture. These timings came from one runner.
- **Scope.** These are selected cases from two small applications. The holdout was frozen, but the author had read
  the tool's source. The results cannot estimate a production failure rate. See [limitations](LIMITATIONS.md).
- **Source.** [Run 52470985613](https://github.com/niranjankagri/self-healing-locator-benchmark/actions/runs/52470985613)
  at `9d516f2`, artifact `output-chromium`, file `results/recorded-chromium.json`.
  The [preserved reference](../evaluations/healguard-original-18/reference.json) records the archive checksum and
  retains the original 18 cases. The [reviewed verdicts](../reports/reviewed/verdicts.json) cover all 258 proposals.

<details>
<summary>Reproduce the offline comparison without changing the benchmark dependencies</summary>

While the artifact is available, verify it with `npm run evidence -- --artifact output-chromium.zip` from a
checkout with dependencies installed. Copy `results/recorded-chromium.json` from the archive into an empty
working directory. Run the following there with Node 24 and Bash. After artifact expiry, a new full run from
the pinned commit with `npm run benchmark:repeat` can provide fresh inputs. Record its provenance separately.

```bash
npm init -y
npm install --ignore-scripts --no-save --package-lock=false hg100@npm:healguard@1.0.0 hg110@npm:healguard@1.1.0 @playwright/test@1.66.1
node --input-type=module <<'JS'
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compare as before } from 'hg100';
import { compare as after } from 'hg110';

const run = JSON.parse(readFileSync('recorded-chromium.json', 'utf8'));
const fields = ({ verdict, reasons, kind, score }) => [verdict, reasons, kind ?? null, score];
const pairs = new Map();
for (const { caseId, repeat, identity } of run.executions) {
  const { baseline, actual } = identity;
  const a = fields(before(baseline, actual));
  const b = fields(after(baseline, actual));
  assert.deepEqual(a, fields(identity), caseId);
  const row = pairs.get(caseId) ?? { a, b, repeats: new Set() };
  assert.deepEqual([a, b], [row.a, row.b], caseId);
  row.repeats.add(repeat);
  pairs.set(caseId, row);
}
assert.equal(run.executions.length, 1290);
assert.equal(pairs.size, 258);
for (const [id, { a, b, repeats }] of pairs) {
  assert.equal(repeats.size, 5);
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    console.log(id, a[0], '->', b[0], a[1], b[1]);
  }
}
JS
```

</details>

### Updating this report

Update this file and [the HTML edition](version-report.html) together. When the next version is tested, add a dated entry with package versions, dataset versions, run link and scope.
Give every new finding the next `F-` number and keep its status and reason the same in both files; a test compares them.
Keep earlier results intact. Record changed case IDs, explanations, false alarms, missed repairs and unresolved
questions. Link fresh browser runs separately from fingerprint replays.
