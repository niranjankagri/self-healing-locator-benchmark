# Investigation of single cases

Why HealGuard 1.0.0 answered as it did in the cases that raised questions. `npm run examples:healguard` shows the same answers
on the smallest possible pages; `tests/integration/healguard-examples.test.ts` keeps them fixed.

Checked on 29 December 2026 against version 1.0.0 (`f600445`) and the main branch (`ad96566`), which give the same answers for all
of these pages.

## Result

| Case                   | Answer                   | Assessment                                           |
| ---------------------- | ------------------------ | ---------------------------------------------------- |
| HLM-06                 | Wrong heal, `uncertain`  | Enhancement opportunity                              |
| HLM-11                 | Wrong heal, `different`  | Works as documented                                  |
| EXT-131                | Right heal, `different`  | Works as documented; the reason could say more       |
| HLM-03, HLM-10, HLM-16 | Right heals, `different` | Works as documented; the rest is a business decision |
| EXT-076                | Wrong heal, `uncertain`  | Defect in the word comparison                        |

No sign of a mistake in the benchmark was found. For the original heals, HealGuard's `compare()` gives the same verdicts from the
stored fingerprints alone (test tc248), and the minimal pages give the same answers without the benchmark's applications.

## HLM-06: the login form instead of the message

**Observed.** The message "Email or password is wrong." was healed to the box around the whole form. HealGuard says `uncertain`,
"possible copy edit".

**Cause.** Two rules meet:

1. The box contains the message, so all five words of the old name are in the new one. They are five of nine, and half is enough for
   a possible copy edit.
2. That rule also asks for an unchanged context. The message had the heading "Sign in" and was inside a form. The box has neither, and
   HealGuard compares heading and container only when both elements have one. A missing context counts as unchanged.

**How stable is it?** The same wrong heal becomes `different` when the form has one more link, or when the page has a heading above the
box. The verdict depends on text that has nothing to do with the message.

**Assessment.** `uncertain` means that a person decides, and HealGuard's documentation says so. That is no broken promise. The reason
"possible copy edit" points that person in the wrong direction, though. An element that holds the old text plus several other
controls is a container, and saying so would help. This is an enhancement.

## HLM-11 and EXT-131: wrong and right button, same verdict

**Observed.** After the relabelling, HealGuard rejects the spirit level's button ("add to basket") and also the torque wrench's own button
("in basket").

**Cause.** The name decides first. "in cart" shares no word with "add to basket" and one of three with "in basket". Both are below one half.

**What the fingerprint knows.** The right button is still under the heading "torque wrench"; the wrong one is under "spirit level". The
reason does not mention it.

**Should the heading change the verdict?** This data says no. The preserved run rejected 72 repairs with the reason
"accessible name changed":

| Rejected because of the name | Correct repairs | Wrong repairs |
| ---------------------------- | --------------- | ------------- |
| Heading unchanged            | 6               | 39            |
| Heading changed or missing   | 12              | 15            |

Under an unchanged heading, most rejected repairs were rightly rejected: usually another button of the same card. The heading helps a
person to decide, not the rule.

**Assessment.** Both verdicts follow the documented rule that the name has to match. Naming the heading in the reason would be an
enhancement.

## HLM-03, HLM-10 and HLM-16: new labels

**Observed.** Log in became Sign in, Log out became Sign out, Checkout became Place order. The repairs are right and HealGuard rejects
them. Its effect check says `same` for all three.

**Cause.** The names share one word of three, one of three and none. HealGuard has no list of synonyms.

**Assessment.** This is documented behaviour. HealGuard's product description prefers a false alarm to a false heal, and its README names
the remedy: record again after an intended change. Whether "Place order" is still the checkout button is known to the people who changed it.
A tool that accepted such pairs by itself would also accept some wrong ones.

**For a team:** review the rejected heals of a release once, record the approved ones again, and commit the new baseline. For actions, the
effect check is good evidence in that review.

## EXT-076: plus and minus

**Observed.** The plus button healed to the minus button is `uncertain`: "accessible name changed but overlaps".

**Cause.** The comparison looks at letters and digits. Neither name has any, and two empty sets count as identical. The same happens with
other pairs of symbols.

**Assessment.** A defect: the names have nothing in common, and the reason says they overlap. With "More" and "Less" the answer is
`different`.

## What was checked in the upstream project

README, PRODUCT.md, API and effect documentation, tests, changelog, and all issues and pull requests, open and closed. On 29 December
2026 there were four closed pull requests and no issues. None of them is about these cases.

## What changed upstream afterwards

Two pull requests followed later that day. Both came after the tested release, so every answer above stays the answer of 1.0.0.

- [HealGuard #5](https://github.com/SuneetMalhotra/healguard/pull/5) credits this benchmark. Two different names made only of
  symbols are now `different`, which fixes EXT-076. For HLM-06 the reason now says that the element may be a container around the
  old one. The verdict is still `uncertain`.
- [HealGuard #6](https://github.com/SuneetMalhotra/healguard/pull/6) documents two known limits and changes no verdict.

### Release 1.1.0

[HealGuard 1.1.0](https://www.npmjs.com/package/healguard/v/1.1.0) of 30 December 2026 contains both, and
[#8](https://github.com/SuneetMalhotra/healguard/pull/8): a message that gains `role="alert"`, `"status"` or `"log"` and keeps its
text and tag is not rejected for the new role any more. Both releases were run on the same 186 recorded repairs
([comparison](HEALGUARD_VERSION_COMPARISON.md)):

- **EXT-076** goes from `uncertain` to `different`, so the default mode stops it.
- **EXT-129**, the real error box, goes from `different` to `uncertain`. The false alarm is gone. It is not `same`, because the
  heading changed too.
- **HLM-06** stays `uncertain`, with a reason that names a possible container.

### When is a box around the message a wrong heal?

[Issue #9](https://github.com/SuneetMalhotra/healguard/issues/9) proposes two rules that would turn such an `uncertain` into
`different`. Simulated on the recorded repairs, both catch HLM-06 and reject no right one, but only four right ones could have been rejected. On six synthetic pages with
twelve repairs, made for this question, both have a cost:

- **A, the heading or container is gone,** also rejects a message that was reworded on a page that lost its heading (WR-04). It
  misses a box that is still under the old heading.
- **B, there are controls inside now,** catches every box of these pages, and also rejects a message that got a Dismiss button (WR-05).

In all six pairs, the wrong element contains the message as an element of its own, and the right one does not. Neither rule looks at that. On its own such a check would not work either: in two layouts of [issue #11](https://github.com/SuneetMalhotra/healguard/issues/11) a correct message with a Dismiss button is an element of its own too.

Panels without any control show the blind spot of rule B: it catches none of the four, and rule A two.
[All 26 repairs, in both modes and three browsers](WRAPPER_BENCHMARK.md)

The maintainer decided to add neither rule, so the verdict stays `uncertain`.

EXT-076 is not one of the 18 original heals, so it plays no part in the [external comparison](EXTERNAL_COMPARISON.md).
