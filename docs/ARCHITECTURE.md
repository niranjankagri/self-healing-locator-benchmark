# Architecture

## Overview

```mermaid
flowchart LR
  subgraph Input
    C[cases.json<br>no labels]
    G[ground-truth.json]
    P[real Healenium<br>proposals]
  end
  subgraph Engine
    B[Baseline<br>original release] --> E[Execution<br>modified release]
    E --> I[HealGuard<br>identity check]
    I --> F[HealGuard effect check<br>and payload comparison]
  end
  C --> B
  P --> E
  F --> V[(Raw verdicts)]
  V --> A[Audit]
  G --> A
  A --> M[Decisions and metrics]
  M --> R[Dashboard, CSV, JSON,<br>Markdown, HTML]
```

The labels enter only at the audit. The engine receives a `CaseInput`, a type without any expected result, and a
test checks that the modules producing verdicts never import the labels.

## One case, step by step

```mermaid
sequenceDiagram
  participant W as Worker
  participant A as Application server
  participant P as Page
  participant H as HealGuard
  W->>A: deploy the modified release at the same URL
  W->>P: fresh browser context, reach the state of the test
  W->>P: resolve the proposed locator (0, 1 or more matches)
  W->>H: check(key, element), read-only
  W->>H: captureEffect(action), compareEffects
  W->>P: follow-up steps, record requests, storage, dialogs, text
  W->>W: compare payloads, write the raw answer
  W->>P: close the context
  Note over W,H: after the last verdict of the dataset
  W->>P: audit the label: element path and business result
```

## Modules

| Folder                              | Job                                                                                 |
| ----------------------------------- | ----------------------------------------------------------------------------------- |
| `src/application`                   | Serves both applications; a release is switched at the same URL, as in a deployment |
| `src/adapters/healguard`            | Thin wrapper around the public API of `healguard`                                   |
| `src/adapters/healenium`            | Locator conversion, live run, pinned upstream checkout                              |
| `src/baseline`                      | Records fingerprints and effects on the original release                            |
| `src/benchmark`                     | Page state, workers, execution, audit, gates, performance                           |
| `src/verification`                  | Business assertions (labels) and the payload comparison (a check of this benchmark) |
| `src/classification`, `src/metrics` | Strategies and formulas, pure functions                                             |
| `src/evidence`                      | Run manifest and annotated screenshots                                              |
| `src/comparison`                    | Imports external HealGuard results, compares them, and publishes a reviewed summary |
| `src/versions`                      | Runs two HealGuard releases on the same elements and simulates the proposed rules   |
| `src/reporting`                     | Evaluation, findings, exports, dashboard                                            |
| `live/harness`                      | Java, Selenium and Healenium: asks for proposals, judges nothing                    |
| `infrastructure`                    | The Healenium backend for live runs                                                 |

## Decisions

- **No build step.** Node 24 runs the TypeScript files directly; `tsc` only checks types.
- **The dashboard is plain HTML, CSS and JavaScript.** It reads one JSON file, so nothing in it can drift from the results.
- **One server per worker.** Two workers can have different releases deployed at the same time.
- **Firefox always runs with one worker.** Four contexts in one Firefox process took as long in total as one after the other, but each action was about five times slower.
- **Nothing is retried.** A step that fails is an execution error and fails the run.

## Adding to it

- **Another healing tool:** write its proposals in the format of `datasets/schemas/healenium-proposals.schema.json`
  and map them to cases in `src/scenarios/loader.ts`.
- **Another verification tool:** add an adapter beside `adapters/healguard`, its answer to `Execution`, and a
  strategy in `src/classification/strategies.ts`.
- **Another application:** add a request handler in `src/application/server.ts`.
