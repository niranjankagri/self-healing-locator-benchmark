# Methodology

## Question

A healing tool replaces a broken locator with a new one. The test then passes, but it may act on another element.
This benchmark asks which checks notice that, and how many correct repairs they reject on the way.

## Terms

| Term               | Meaning here                                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| Lookup             | One place in a test that finds an element, in one page state                                                   |
| Proposal           | The locator a tool, or the author of a synthetic case, offers for the broken one                               |
| Correct repair     | The proposal leads to the element with the same business function on the modified release                      |
| Identity check     | HealGuard's `check()`: is this the element that was recorded?                                                  |
| Effect check       | HealGuard's `captureEffect()` and `compareEffects()`: does the action do the same?                             |
| Payload comparison | This benchmark's own comparison; also looks at request bodies, query strings, stored state and follow-up steps |

## Strategies

|     | Strategy                                                                                                                                                                                     | Applies to           |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| A   | Every heal Healenium proposes is used                                                                                                                                                        | Real Healenium heals |
| B   | Score of at least 0.5 and a lead of at least 0.05, otherwise a person decides. The settings of [healenium-self-healing-tests](https://github.com/niranjankagri/healenium-self-healing-tests) | Real Healenium heals |
| C   | The reviewed decisions of that project                                                                                                                                                       | Original 18          |
| D   | HealGuard's identity check                                                                                                                                                                   | All                  |
| E   | D, and HealGuard's effect check for clicks and typing                                                                                                                                        | All                  |
| F   | HealGuard finds the element itself                                                                                                                                                           | Per lookup           |

**C is not a competitor.** Its decisions are the ground truth of the original cases, so it is right by definition.

**The names are close.** The Java project has a class called `HealGuard`, which implements strategy B. It has
nothing to do with the npm package `healguard`, which D, E and F use.

**E, exactly:** reject if either check says `different`; otherwise uncertain if either says `uncertain`; otherwise
accept. HealGuard offers the two checks separately, so this combination is a choice of this benchmark. If the
action cannot be performed, the case counts as failed. Where a test only reads text there is no action, and E is
equal to D.

## Keeping the answers apart

1. Cases and labels are separate files.
2. The engine loads labels only after every verdict of a dataset is written.
3. HealGuard gets the recorded fingerprint and the element. It never sees a label, a score or a dataset name that would tell.
4. Baselines are read-only during an evaluation; their checksums are compared before and after.
5. HealGuard's modes are set in code, so its environment variables cannot change a run.

## Are the labels right?

Every run proves each label again on the live page:

- the original locator matches nothing on the modified release;
- the business assertion holds for the original element on the original release;
- the business assertion holds for the expected element on the modified release;
- a repair labelled correct reaches the expected element, one labelled incorrect does not;
- where the label is marked `executable`, the business result of the proposal agrees too.

One disagreement fails the run. For Healenium's own heals on the Depot console there is no hand-written label: it
is derived by comparing the healed element with the expected element, which was written down before Healenium ran.

## Recorded and live

- **Recorded:** proposals from earlier runs of the real Healenium, stored with their source. The default.
- **Live:** starts the Healenium backend with an empty database, runs the original Selenium suite at its pinned
  commit and a second Java suite on the Depot console, and evaluates what comes out. The results go to other
  files and are never mixed with recorded ones. A heal nobody has seen before is listed as unreviewed; it is not
  given a label from the review.

## Repeats and reliability

A case counts once, however often it runs. The first run gives the counts; the others only show whether the
verdict is stable. Nothing is retried.

## Reading the numbers

The cases were chosen to cover kinds of change, not drawn at random from real projects. A share describes these
cases. It does not estimate how often a tool fails in general. See [LIMITATIONS.md](LIMITATIONS.md).
