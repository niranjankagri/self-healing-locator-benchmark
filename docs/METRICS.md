# Metrics

The positive prediction is **reject**: the checks exist to find wrong repairs.

| Repair is | Rejected | Accepted | Uncertain | Could not run | Matches nothing |
| --------- | -------- | -------- | --------- | ------------- | --------------- |
| Wrong     | TP       | FN       | uncertain | failed        | unresolved      |
| Correct   | FP       | TN       | uncertain | failed        | unresolved      |

Cases a strategy does not apply to are counted as `not-applicable` and enter no denominator.

## Decided cases only

| Metric              | Formula                         |
| ------------------- | ------------------------------- |
| Precision           | TP / (TP + FP)                  |
| Recall              | TP / (TP + FN)                  |
| Specificity         | TN / (TN + FP)                  |
| Accuracy            | (TP + TN) / (TP + TN + FP + FN) |
| Balanced accuracy   | (recall + specificity) / 2      |
| F1                  | 2 TP / (2 TP + FP + FN)         |
| False positive rate | FP / (FP + TN)                  |
| False negative rate | FN / (FN + TP)                  |

These look better the more often a tool says `uncertain`. Never read them without the next table.

## All applicable cases

| Metric                                          | Formula                                                   |
| ----------------------------------------------- | --------------------------------------------------------- |
| Wrong repairs rejected (detection rate)         | TP / all wrong repairs                                    |
| Wrong repairs accepted (escape rate)            | FN / all wrong repairs                                    |
| Correct repairs accepted (verified repair rate) | TN / all correct repairs                                  |
| Correct repairs rejected (blocked repair rate)  | FP / all correct repairs                                  |
| Uncertain rate                                  | uncertain / applicable                                    |
| Abstention rate                                 | (uncertain + failed + unresolved) / applicable            |
| Coverage                                        | (TP + TN + FP + FN) / applicable                          |
| Failure rate                                    | (failed + unresolved) / applicable                        |
| Review workload                                 | (rejected + uncertain + failed + unresolved) / applicable |

## In a test run

HealGuard lets an `uncertain` repair pass by default and stops it with `failOnUncertain`.

| Metric                  | Default mode                                 | Strict mode                  |
| ----------------------- | -------------------------------------------- | ---------------------------- |
| Wrong repairs used      | (FN + uncertain wrong) / wrong               | FN / wrong                   |
| Correct repairs stopped | (FP + failed + unresolved correct) / correct | the same + uncertain correct |

## Rules

- **Empty denominator:** the metric is `null` and shown as `n/a`, not as 0 % or 100 %.
- **Counts** stand beside every share.
- **Intervals** are 95 % Wilson intervals. They show how little a small count says. The cases are no random sample,
  so they are not confidence intervals for real projects.
- **Percentiles** use the nearest rank, so each was really measured. The deviation is the sample deviation.
- **Repeats** never add cases.
- **Strategy F** is counted per lookup: right element, wrong element, abstained, rejected with the target still
  there, rejected with the target gone.

The formulas are in [`src/metrics/metrics.ts`](../src/metrics/metrics.ts); `tests/unit/metrics.test.ts` checks them
against values worked out by hand.
