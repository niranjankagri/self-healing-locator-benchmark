# Changelog

This project follows [Semantic Versioning](https://semver.org).

## Unreleased

- Import, validation and scenario-level comparison of external HealGuard results, with Markdown and JSON reports. No external
  results have arrived yet
- External rows are assigned by id, mapping and heal, each checked on its own. Contradictions are refused with the row
- Files from an evaluator stay in the ignored `private/` folder. Publishing takes a reviewed summary of allowed fields only
- The verdicts of run 52470985613 for the 18 original heals, kept with the checksums of its artifact
- Investigation of single cases with minimal examples that are part of the tests

## 1.0.0 - 2026-12-29

First release.

- 18 original Healenium heals with their upstream review, 134 extended and 34 frozen holdout cases
- 72 real Healenium heals on the benchmark's own pages, with scores and rankings
- Six strategies: Healenium alone, with threshold and margin, with human review, and HealGuard 1.0.0 as identity
  check, identity and effect check, and healer
- Recorded and live mode, three browsers, repeats and a performance run
- Labels proven on every run; quality gates for labels, errors, evidence and changed verdicts
- Dashboard with evidence, and exports as HTML, JSON, CSV and Markdown
