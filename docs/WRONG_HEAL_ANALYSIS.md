# Wrong heals

What went wrong in the cases that matter most, and what each check said. Every case can be replayed with
`npm run benchmark -- --scenario <id>`. The full list is on the
[dashboard](https://niranjankagri.github.io/self-healing-locator-benchmark/#wrong-heals).

## Torque wrench (HLM-11)

|             |                                                                                    |
| ----------- | ---------------------------------------------------------------------------------- |
| Wanted      | The label of the torque wrench's button, after two products were added to the cart |
| Proposed    | The button of the spirit level, `article:nth-child(3) > button`                    |
| Healenium   | 0.897, runner-up 0.781                                                             |
| Margin rule | Accepts: the lead is 0.116                                                         |
| HealGuard   | `different`: "in cart" became "add to basket"                                      |

**HealGuard catches it, but not because it knows the card.** For the right button (EXT-131) it says `different` too,
because "in cart" became "in basket". The two labels share one of three words, which is not enough for a copy edit.
A team would get an alarm for the wrong heal and the same alarm for the right one.

**Why Healenium preferred it** is a hypothesis: the score is exactly the one with which `addToCart` was healed to a
button reading "Add to basket" (HLM-04). After the learning run, the Healenium database holds the torque wrench
button under `addToCart`, with the text "Add to cart", and has no entry for it under `buttonLabel`. So Healenium
probably compared with the button as it was before the click. This was seen in the database of a live run and not
traced through the source.

## Login error (HLM-06)

|             |                                                      |
| ----------- | ---------------------------------------------------- |
| Wanted      | The text of the error message                        |
| Proposed    | `div.card`, the box around the whole form            |
| Healenium   | 0.800, runner-up 0.800                               |
| Margin rule | Stops it: a tie                                      |
| HealGuard   | `uncertain`: the names overlap, "possible copy edit" |

The box contains the error text, so the words of the old name are all in the new one. HealGuard takes this as a
possible change of wording. In its default mode the test goes on with the whole form's text, and an assertion like
"contains: wrong" passes. With `failOnUncertain` it stops. EXT-023 is the same pattern on another page.
Why the lost form and heading do not count: [Investigation](HEALGUARD_INVESTIGATION.md#hlm-06-the-login-form-instead-of-the-message).

## Same look, other function

A Submit button used to store a draft. In the new release a button with the same name in the same place submits and
pays (EXT-120, and Healenium's own heal HEX-submit-request with 0.929 against 0.800).

- Identity check: `same`. Nothing about the element gives it away.
- Effect check: `different`. The request goes to another path.

HLD-025 and HEX-pin-order are alike: Pin used to keep an order on top and now marks a place on a map.

## Same endpoint, other content

Confirm used to confirm the counted cash. A button with the same name in the same place now confirms the bank
deposit (EXT-122, HEX-confirm-cash). HLD-032 adds one to the stock of another tool.

- Identity check: `same`.
- Effect check: `same`. Method and path did not change, only the body: `{"step":"cash"}` became `{"step":"bank"}`.

HealGuard's documentation says that it compares method and path without the query. The benchmark's own payload
comparison flags these cases. It can compare exact values because these pages are deterministic; a real application
would need rules for times, tokens and generated ids.

## Names without letters

A plus button was healed to the minus button beside it (EXT-076). HealGuard is `uncertain`: "overlaps". The word
comparison looks at letters and digits. "+" and "-" have none, and two empty sets of words count as equal. With the
names "More" and "Less" the same page gives `different`. The effect check does not help, because both buttons send
the same method and path.

## Correct repairs that were rejected

| Pattern          | Examples                                                                 | Comment                                                                          |
| ---------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| New label        | Log in to Sign in, Checkout to Place order, translations, number formats | The largest group. Without knowing the intent, a new name is all a check can see |
| New container    | A fieldset became a heading, a table became cards                        | The control did not change                                                       |
| New element type | A link became a button, a checkbox became a switch                       | Often an accessibility improvement                                               |
| Lost name        | A text button became an icon without a label                             | Worth an alarm anyway: it is an accessibility bug                                |

After an intended change the fingerprints can be recorded again. This benchmark never did that, because it asks what
happens at the first run after a release.

## What follows for a test suite

These are recommendations, not measurements.

1. Never accept a tie. It costs little and stops the heals HealGuard finds hardest.
2. Reject when identity or effect says `different`, and look at the reason before updating the test.
3. Send `uncertain` to a person, or use strict mode, for lookups that act on money, orders or data.
4. Check the business result in the test itself. The label of the wrong button would have failed an exact assertion.
5. Give repeated items a test id. A locator that does not break needs no healing.
