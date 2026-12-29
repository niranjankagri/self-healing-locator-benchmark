## What changes and why

## Checks

- [ ] `npm run lint`, `npm run typecheck`, `npm run test:unit` and `npm run test:integration` pass
- [ ] New behaviour has a test whose name starts with the next free case id (`tc...`)
- [ ] The holdout dataset is untouched, or its version and freeze are renewed and the reason is given
- [ ] Changed verdicts in `reports/reviewed/verdicts.json` are explained one by one
- [ ] No label is read before the verdicts exist, and synthetic proposals are marked as synthetic
