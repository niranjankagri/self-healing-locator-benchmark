# Contributing

Corrections to labels and new scenarios are the most useful contributions.

## Set up

```bash
npm ci
npm run setup
npm run benchmark && npm run report
npm test
```

## Rules

- **Labels first.** Write the expected element and the business assertion before running a tool on the case.
- **Synthetic stays synthetic.** Never give a hand-written proposal a score or a Healenium source.
- **The holdout is frozen.** Change it only with a new dataset version and a reason.
- **No tuning.** Do not change a case, threshold or rule because a tool looks bad, or good.
- **A changed verdict is reviewed.** Explain each one before `--accept`.
- **Tests start with a lower-case case id**, `tc191 ...`. Take the next free number.
- **No fixed waits, no retries, no skipped tests.**

## A new case

1. Add the page with both releases to `fixtures/depot/<page>/` and its title to `pages.json`.
2. Add the case to `datasets/extended/cases.json` and its label to `ground-truth.json`.
3. `npm run validate`, `npm run record`, then `npm run benchmark -- --scenario <id>`. The audit tells you if the
   label does not hold on the page.

Commits follow [Conventional Commits](https://www.conventionalcommits.org). Pull requests need green checks.
