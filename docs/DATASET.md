# Datasets

| Dataset              | Cases | Who proposed the locator                                                   | Label                                |
| -------------------- | ----- | -------------------------------------------------------------------------- | ------------------------------------ |
| `original`           | 18    | Healenium, recorded 2026 in the upstream project                           | Upstream human review                |
| `extended`           | 134   | Written by hand                                                            | Written by hand, proven by the audit |
| `holdout`            | 34    | Written by hand, then frozen                                               | Written by hand, proven by the audit |
| `healenium-extended` | 72    | Healenium, recorded on 29 December 2026 on the pages of the two sets above | Derived from the expected element    |

**Synthetic proposals are not Healenium output.** `extended` and `holdout` test the checks, not Healenium. Their
cases have `"proposalSource": "synthetic"` and no score, and strategies A and B do not apply to them.

## Original

The [Toolbox shop](../fixtures/toolbox-shop) in two releases and the 18 heals its Selenium suite produced, copied
from [healenium-self-healing-tests](https://github.com/niranjankagri/healenium-self-healing-tests) at commit
`3eb32e3`. 16 were approved in review, 2 rejected:

- **HLM-11**, the torque wrench: Healenium chose the spirit level's button, with 0.897 against 0.781.
- **HLM-06**, the login error: Healenium chose the card around the whole form, a tie at 0.800.

`npm run validate` compares every score, locator and decision with the upstream files.

### Controls

[`controls.json`](../datasets/healenium/controls.json) holds lookups that are not heals: `LoginPage#isErrorShown`,
where healing is switched off, before and after a failed login, and `#order-total`, which did not change. They are
tested, but never counted.

## Extended

The Depot console is a tool-hire back office written for this benchmark: small pages, each in two releases.
128 cases use it, 6 the shop. Categories:

| Category               | Examples                                                            |
| ---------------------- | ------------------------------------------------------------------- |
| Locator change         | Renamed id, class, attribute, test id, text                         |
| DOM restructuring      | New wrapper, table to cards, removed fieldset, reordering           |
| Element identity       | Same button in several cards or rows, neighbour, icon-only buttons  |
| Dynamic behaviour      | Late content, dialogs, hidden copies, sorted lists                  |
| Accessibility          | Role changes, lost names, screen-reader text, translations          |
| Application evolution  | Removed features, replaced steps, changed wording                   |
| Business functionality | Same look with another function, other product, amount or recipient |
| Advanced               | Several changes at once                                             |

## Holdout

Frozen before the evaluation code existed: `FROZEN.json` has the checksums of its cases, labels and pages, and
validation fails if one changes. Strategies, thresholds and rules were not adjusted after seeing its results.

It is **frozen, not blind**. The same person wrote both sets, after reading HealGuard's source. It protects
against tuning; it is not independent evidence.

## Healenium's own heals

The Java harness runs all 74 lookups of the Depot console through the real Healenium. It healed 72; for
`sms-toggle` and `tab-utilisation` nothing scored above 0.5. The file keeps scores, ranking and versions.

## Files

- `cases.json`: page, steps, original and proposed locator. No expected result.
- `ground-truth.json`: label, expected element, business assertion, reason.
- `schemas/`: JSON Schema of both and of the Healenium proposals.
