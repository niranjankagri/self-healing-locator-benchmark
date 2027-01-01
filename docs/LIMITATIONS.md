# Limitations

## Selection

- **The cases were chosen, not sampled.** They cover kinds of change. The shares are not failure rates of
  Healenium or HealGuard in real projects.
- **One author** wrote the pages, proposals and labels, and also the Healenium project the original cases come from.
- **HealGuard's source was read first.** Knowing its rules shapes which cases come to mind. The holdout is frozen
  but not blind.
- **More than half of the synthetic repairs are wrong.** In practice most repairs may be right. Precision, F1 and
  accuracy depend on that mix.
- **Two small applications.** No framework, no login service, no iframe, no shadow DOM, no real backend.
- **The original set is small:** 18 heals, 2 of them wrong.

## Labels

- What counts as the same function is a judgement. Is "Place order" the same as "Submit order"? Here yes, if it
  does the same. Cases that rest on judgement alone are marked `judgement` in the label file.
- For its own heals, Healenium is judged against the expected element written for the synthetic case.

## HealGuard

- The published results are for version 1.0.0, with its default settings. [1.1.0 on the same cases](HEALGUARD_1.1.0_BENCHMARK.md)
  is a separate report. No LLM proposer was used in strategy F.
- The [messages and panels](WRAPPER_BENCHMARK.md) are 26 invented repairs around one message. They show how the modes and rules
  work, not how often such cases happen.
- The [pages with a lost row or form](CONTAINER_LOSS.md) are invented, and the containers were chosen to find gaps in one fix. The same holds for the [strict fallbacks](STRICT_FALLBACKS.md).
  The answers of that unreleased fix come from a local run, not from CI.
- The baseline was recorded once and never updated. A team that records again after an intended change would see
  fewer rejected repairs.
- Strategy E combines two checks HealGuard offers separately. Another combination gives other numbers.
- The effect check needs to perform the action. In a real suite that is the action of the test itself.

## Healenium

- One version, one configuration: `score-cap` 0.5, one recovery try. The threshold table shows other settings on
  the same scores, not on new runs.
- Healenium learned each element from one visit.

## Payload comparison

- It compares with the exact recorded values. In a real application, times, tokens and generated ids would differ
  and need rules. That it found every wrong click here is a property of deterministic pages.

## Performance

- Durations come from one machine and small local pages. The proportions tell more than the milliseconds.
- "Overhead" is the median action under the effect check minus the median plain action.

## Threats to validity

| Threat                    | What was done                                                                             | What remains               |
| ------------------------- | ----------------------------------------------------------------------------------------- | -------------------------- |
| Labels leak into verdicts | Separate files, loaded late, tested                                                       | None known                 |
| Wrong labels              | Proven on every run by element and business result                                        | Judgement cases            |
| Tuning to the results     | Frozen holdout, upstream thresholds                                                       | The author knew the tools  |
| Unstable results          | Repeats, three browsers, no retries                                                       | Other systems and versions |
| Author's interest         | One of the evaluated projects is the author's own; all misses of both tools are published | Independent replication    |
