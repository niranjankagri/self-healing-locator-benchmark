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
  E[Evaluator's file] -->|checksum, schema| N[Normalised entries]
  N -->|id, mapping or exact heal| S[Scenarios]
  R --> C[Comparison]
  S --> C
  G[Ground truth] --> C
  C --> O[Markdown and JSON]
```

## Adding the results

1. Put the evaluator's file into `evaluations/healguard-original-18/` without editing it.
2. In `submission.json`, fill in `evaluator`, `executedAt`, `tool`, `environment` and `raw` with the file name and its
   SHA-256 (`sha256sum <file>`, in PowerShell `Get-FileHash <file>`).
3. Run `npm run compare`. Names that fit no scenario are listed. Add each to `mapping`, or to `outOfScope` with a reason.
4. Run `npm run compare -- --accept`. It writes `docs/EXTERNAL_COMPARISON.md` and the JSON in `reports/comparison/`.
5. Update the status above and test tc241, which makes sure that nothing is claimed before results exist.

The commit of the raw file should come first and on its own, so that everybody can see what was received.

### Accepted files

| Format             | Shape                                                                                                                                                       |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Benchmark          | `{ "results": [{ "id": "HLM-01", "verdict": "same", "reasons": ["..."] }] }`                                                                                |
| HealGuard report   | `.healguard/report.json`, as `flush()` writes it                                                                                                            |
| HealGuard verdicts | `{ "healguard_version": "1.0.0", "rows": [...] }`, as in HealGuard's own Healenium evaluation. A row has an `id`, or `pageObject`, `locator` and `healedTo` |

A `heals.jsonl` ledger is refused: it holds what HealGuard found as a healer, not what it says about Healenium's heals.

### What stops the import

- The file's checksum, schema or HealGuard version does not fit `submission.json`
- The evaluation is about another repository or commit
- Evaluator, date or tool is missing
- A name fits no scenario, or a mapping is wrong
- The summary of a HealGuard report does not fit its results
- The file contains a home folder or an email address. The evaluator then sends a clean file; it is not edited here
- The ground truth or the cases changed after the preserved run
- `--accept` with synthetic data

## How to read the comparison

- **Agree:** the same verdict. If the reasons differ, the scenario is listed.
- **Opposite verdicts:** one side says `same`, the other `different`.
- **One side is uncertain:** a difference in certainty, not a contradiction.
- **Not compared:** no result, an element that was only recorded, or external results that contradict each other. HealGuard
  answers `same` when it records an unknown element; that is not counted as a verdict.
- **Label supports:** the side whose decision matches the ground truth, if only one does.

Metrics for both sides use only the scenarios both evaluated. An uncertain verdict is neither right nor wrong.

### Reasons for a difference that are not errors

- **The moment of recording.** The torque wrench button reads "Add to cart" before the click and "In cart" after it. This
  benchmark records it after the click, where the test reads the label. Recorded before the click, HealGuard gives another
  reason for HLM-11 ("add to cart" to "add to basket"), with the same verdict. Other scenarios may react more strongly.
- **Another version or browser.** The report lists what is known to differ.
- **Another way to capture.** HealGuard runs in Playwright here. An evaluation through Selenium may see other states.

A disagreement is first a question about these conditions, then about either tool.

## Limits

- HealGuard's report has no field that tells a check from a heal. The importer cannot know which one a line came from, so
  the evaluator has to say it.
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
