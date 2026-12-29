# External evaluation

Someone else runs HealGuard on the 18 original Healenium heals, and this project compares their answers with its own.
The current state is in [External comparison](EXTERNAL_COMPARISON.md).

**Status: Awaiting external evaluation results.** Everything below was tested with invented data only.

## What is compared with what

| Side            | Source                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Benchmark       | [Run 52470985613](https://github.com/niranjankagri/self-healing-locator-benchmark/actions/runs/52470985613) at `9d516f2`: HealGuard 1.0.0 in Chromium, five repeats |
| External        | The evaluator's own result file, unchanged                                                                                                                          |
| Subject of both | [healenium-self-healing-tests](https://github.com/niranjankagri/healenium-self-healing-tests) at `3eb32e3`                                                          |
| Judge           | The ground truth of the 18 heals, written before either evaluation                                                                                                  |

GitHub deletes the run's artifact on 28 January 2027. Its verdicts, reasons and fingerprints for the 18 heals are
therefore kept in `evaluations/healguard-original-18/reference.json`, with the checksums of the artifact and its files.

```mermaid
flowchart LR
  A[Preserved run] -->|checksum| R[reference.json]
  subgraph P[private, never committed]
    E[Evaluator's file] -->|checksum, schema| N[Rows]
    N -->|id, mapping, heal| S[Scenarios]
    C --> F[Full comparison]
  end
  R --> C[Comparison]
  S --> C
  G[Ground truth] --> C
  C -->|allowed fields only| U[Public summary]
  U -->|review, checks| O[Markdown and JSON]
```

## Importing results

Everything an evaluator sends stays in `private/`, which git ignores. This repository is public, so the file, its checksum,
the evaluator's name and the full comparison are never committed.

1. Create `private/external/` and copy `evaluations/healguard-original-18/submission.json` into it.
2. Put the evaluator's file beside it without editing it.
3. Fill in `evaluator`, `executedAt`, `tool`, `environment` and `raw` with the file name and its SHA-256
   (`sha256sum <file>`, in PowerShell `Get-FileHash <file>`, in lower case).
4. Run `npm run compare:private`. The console shows a status, counts and a checksum. Everything else is in
   `private/external/comparison/`: `comparison.md` with all details, or `problems.json` if the import was refused.
5. Solve each problem in `submission.json`, never in the evaluator's file.

| Field        | Use                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------ |
| `mapping`    | Gives a scenario to a row, by `row` number, `externalId` or both                                 |
| `outOfScope` | Leaves out a row that is not about these scenarios, with a reason                                |
| `confirmed`  | Scenarios for which a person checked the proposal and page state, with the basis for saying that |

### Accepted files

| Format             | Shape                                                                                         |
| ------------------ | --------------------------------------------------------------------------------------------- |
| Benchmark          | `{ "results": [...] }`, see below                                                             |
| HealGuard report   | `.healguard/report.json`, as `flush()` writes it                                              |
| HealGuard verdicts | `{ "healguard_version": "1.0.0", "rows": [...] }`, as in HealGuard's own Healenium evaluation |

A row of the benchmark format with everything it can say. Only `verdict` and either `id` or the three heal fields are
required:

```json
{
  "id": "HLM-07",
  "caller": "HeaderComponent#cartCount",
  "originalLocator": "By.cssSelector: .cart-count",
  "proposedLocator": "By.cssSelector: span.basket-badge",
  "before": { "role": "", "name": "2" },
  "after": { "role": "", "name": "2" },
  "verdict": "same",
  "reasons": ["..."],
  "status": "completed",
  "error": null
}
```

A `heals.jsonl` ledger is refused: it holds what HealGuard found as a healer, not what it says about Healenium's heals.

### Which scenario a row belongs to

The id, the mapping, the caller, the old locator and the proposed locator are looked up separately. All that are present must
fit the same scenario.

- A mapping cannot redirect a row whose id is already a scenario id, also in another spelling such as `hlm 4`.
- An unknown id is fine if caller, old locator and proposed locator together fit one scenario.
- HLM-04 and HLM-11 have the same old XPath. The caller and the proposal keep them apart.
- Two sources that disagree stop the import, with the number of the row.

### Which verdicts are compared

A row without a comparable verdict is listed with its reason and never scored. An error always wins over a verdict in the
same row, because the verdict may be left over from an earlier step. So does `healenium_healed: false`: without a heal
there was nothing to verify.

| Reason                  | Meaning                                                                                    |
| ----------------------- | ------------------------------------------------------------------------------------------ |
| `missing`               | No row for this scenario                                                                   |
| `recorded-only`         | HealGuard recorded the element and says `same` without a comparison                        |
| `unresolved`            | The locator matched nothing                                                                |
| `execution-error`       | The check failed                                                                           |
| `not-checked`           | No verdict                                                                                 |
| `different-proposal`    | The verdict is about another healed element                                                |
| `proposal-unverified`   | The file does not say which element was proposed, and nobody confirmed it                  |
| `different-page-state`  | Role or name differ from the preserved run. This cannot be confirmed away                  |
| `page-state-unverified` | The file does not show role and name before and after, and nobody confirmed the page state |

### What stops the import

- The file's checksum, schema or HealGuard version does not fit `submission.json`
- The evaluation is about another repository or commit
- Evaluator, date or tool is missing, or the tool is not HealGuard. A fork under another name is another tool
- A row marked as out of scope has a known id or mapping, or its heal fits known scenarios
- A row fits no scenario, or its sources point to different ones
- Two rows give different verdicts for the same scenario
- The summary of a HealGuard report does not fit its results
- The ground truth or the cases changed after the preserved run
- The submission is in this repository, but not in `private/`

## Publishing a summary

1. Read `private/external/comparison/public-summary.md` and `public-summary.json`. These are the exact files that would be
   published.
2. Pass on the checksum the console showed:

   ```bash
   npm run compare:private -- --accept --reviewed <checksum>
   ```

The summary has verdicts, counts and metrics per scenario, and the version of HealGuard. It has no evaluator, reasons, own
ids, locators, environment, dates, file names or checksums of the external side. Before writing, both files are checked for
unknown fields, email addresses, local paths and any text of the submission. Nothing is written if a check fails, nothing
could be compared, the checksum is another one, or the data is synthetic.

Then change the status in this file and in the README.

## How to read the comparison

- **Coverage:** scenarios with a comparable verdict, of all 18.
- **Agreement:** equal verdicts, of the compared scenarios only. It is n/a when nothing could be compared; the status is
  then "External evaluation incomplete".
- **Opposite verdicts:** one side says `same`, the other `different`. A disagreement is a result, not a failed import.
- **One side is uncertain:** a difference in certainty, not a contradiction.
- **Label supports:** the side whose decision matches the ground truth, if only one does.

Metrics for both sides use only the scenarios both evaluated. An uncertain verdict is neither right nor wrong.

### Reasons for a difference that are not errors

- **The moment of recording.** The torque wrench button reads "Add to cart" before the click and "In cart" after it. This
  benchmark records it after the click, where the test reads the label. Recorded before the click, HealGuard gives another
  reason for HLM-11 ("add to cart" to "add to basket"), with the same verdict. Such a row is not compared, because its page
  state is another one.
- **Another version or browser.** The private report lists what is known to differ.
- **Another way to capture.** HealGuard runs in Playwright here. An evaluation through Selenium may see other states.

A disagreement is first a question about these conditions, then about either tool.

## Limits

- HealGuard's report has no field that tells a check from a heal. The importer cannot know which one a line came from, so
  the evaluator has to say it.
- HealGuard's report has no page state either, so its rows need a confirmation by a person. The public summary names them.
- Page state means role and name of the two elements. Other differences of the page are not noticed.
- The checks before publishing find known private text, addresses and paths. They do not replace reading the summary.
- Only the identity check is compared, not the effect check.
- Two of the 18 heals are wrong. Agreement on them says little about others.
- The label author is also the author of this benchmark and of the Healenium project.

## Try it

```bash
npm run compare:demo
```

This uses `tests/fixtures/external/synthetic-demo`, whose verdicts are invented to show every part of the report.

To check the preserved run yourself, download `output-chromium` from the run page and pass the zip file:

```bash
npm run evidence -- --artifact output-chromium.zip
```

It compares the checksum with the one GitHub recorded, reads the labels and verdicts in the archive, and compares them with
the repository. Test tc248 repeats HealGuard's comparison on the stored fingerprints without a browser.
