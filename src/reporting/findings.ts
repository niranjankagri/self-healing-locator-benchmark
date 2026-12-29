import type { Metrics } from '../metrics/metrics.ts';
import type { CaseInput, DatasetName, Execution, RunResults, StrategyId } from '../models/types.ts';
import type { Summary } from './evaluate.ts';
import { share } from './format.ts';

export type FindingKind = 'finding' | 'hypothesis' | 'recommendation' | 'limitation';
export interface Finding {
  kind: FindingKind;
  title: string;
  text: string;
  cases: string[];
}

/** Why a decision went wrong or stayed open, read from the rule HealGuard names in its own reason. */
export function rootCause(e: Execution, truth: 'correct' | 'incorrect'): string {
  const identity = e.identity;
  const reason = identity?.reasons.join(' ') ?? '';
  if (!identity) return 'The proposed element could not be checked';
  if (identity.verdict === 'same') {
    return e.effect?.verdict === 'different'
      ? 'Same identity, changed behaviour'
      : 'Same identity and same visible effect; only the payload differs';
  }
  if (/overlaps/.test(reason)) return 'Names share words, so a different control passes for a copy edit';
  if (/link target is unchanged|field name/.test(reason)) return 'New label on the same field or link';
  if (/page context/.test(reason)) {
    return truth === 'incorrect'
      ? 'Look-alike under another heading is doubted, not rejected'
      : 'Heading or container text changed around the same control';
  }
  if (/unique and is now shared|shared by/.test(reason)) return 'A second element now has the same name';
  if (/role changed|tag changed/.test(reason)) return 'Element type or ARIA role changed';
  if (/different container/.test(reason)) return 'Container changed or was renamed';
  if (/name lost/.test(reason)) return 'Accessible name lost';
  if (/accessible name changed/.test(reason)) return 'Control relabelled or translated';
  return 'Other rule';
}

const metricsOf = (s: Summary, dataset: DatasetName, strategy: StrategyId): Metrics | undefined =>
  s.metrics.find((m) => m.dataset === dataset && m.strategy === strategy)?.metrics;

const say = (e: Execution | undefined): string =>
  e?.identity ? `\`${e.identity.verdict}\` (${e.identity.reasons[0]})` : 'no verdict';

/**
 * The findings, with every number and verdict taken from the results. When a result changes, the text changes or
 * the finding disappears; nothing here states an outcome on its own.
 */
export function findings(run: RunResults, summary: Summary): Finding[] {
  const first = new Map(run.executions.filter((e) => e.repeat === 1).map((e) => [e.caseId, e]));
  const truth = new Map(run.truths.map((t) => [t.caseId, t.classification]));
  const ids = (keep: (e: Execution, c: CaseInput) => boolean): string[] =>
    run.cases
      .filter((c) => {
        const e = first.get(c.id);
        return e !== undefined && keep(e, c);
      })
      .map((c) => c.id);
  const wrong = (c: CaseInput): boolean => truth.get(c.id) === 'incorrect';
  const out: Finding[] = [];
  const add = (kind: FindingKind, title: string, text: string, cases: string[] = []): void => {
    out.push({ kind, title, text, cases });
  };

  const torque = first.get('HLM-11');
  const torqueRight = first.get('EXT-131');
  const torqueScore = run.cases.find((c) => c.id === 'HLM-11')?.healenium;
  if (torque) {
    add(
      'finding',
      'Torque wrench: Healenium was confident and wrong',
      `Healenium healed the torque wrench label to the spirit level's button with a clear lead (${torqueScore?.score.toFixed(3)} against ${torqueScore?.runnerUp?.toFixed(3)}), so the margin rule let it through. HealGuard answered ${say(torque)}.` +
        (torqueRight
          ? ` The rejection does not mean HealGuard knows the right card: for the right button (EXT-131, a hand-written proposal) it answered ${say(torqueRight)}.`
          : ''),
      ['HLM-11', ...(torqueRight ? ['EXT-131'] : [])],
    );
  }
  const login = first.get('HLM-06');
  if (login) {
    add(
      'finding',
      'Login error: the form wrapper',
      `Healenium healed the error message to the card around the whole form, a tie at 0.800 that the margin rule stops. HealGuard answered ${say(login)}. ` +
        (login.identity?.verdict === 'uncertain'
          ? 'In its default mode an uncertain verdict does not stop the test, so this wrong heal would be used; in strict mode it is stopped.'
          : ''),
      ['HLM-06'],
    );
  }
  const d = metricsOf(summary, 'original', 'D');
  if (d) {
    const blocked = ids(
      (e, c) => c.dataset === 'original' && !wrong(c) && e.identity?.verdict === 'different',
    );
    const relabelled = blocked.every((id) =>
      first.get(id)?.identity?.reasons[0]?.startsWith('accessible name changed'),
    );
    add(
      'finding',
      'HealGuard rejects legitimate heals when the wording changes',
      `On the original heals it accepted ${share(d.overall.verifiedRepairRate)} of the correct repairs, rejected ${share(d.overall.blockedRepairRate)} and was uncertain about ${d.counts.uncertainCorrect}.${relabelled ? ' Every rejection there is a control that was relabelled, such as Log in to Sign in.' : ''}`,
      blocked,
    );
  }
  const hexA = metricsOf(summary, 'healenium-extended', 'A');
  const hexB = metricsOf(summary, 'healenium-extended', 'B');
  const hexD = metricsOf(summary, 'healenium-extended', 'D');
  const hexE = metricsOf(summary, 'healenium-extended', 'E');
  if (hexA && hexB && hexD && hexE) {
    add(
      'finding',
      'On real Healenium heals the checks catch different mistakes',
      `Healenium healed ${hexA.counts.applicable} lookups on the benchmark pages and picked the wrong element in ${hexA.counts.incorrect}. The threshold and margin rule used ${hexB.counts.fn} of the wrong heals. HealGuard's identity check rejected ${share(hexD.overall.detectionRate)} of them and accepted ${hexD.counts.fn}; with the effect check it rejected ${share(hexE.overall.detectionRate)} and accepted ${hexE.counts.fn}. The price: it also rejected ${share(hexD.overall.blockedRepairRate)} of the correct heals.`,
      ids((e, c) => c.dataset === 'healenium-extended' && wrong(c) && e.identity?.verdict === 'same'),
    );
  }
  const decided = new Map(summary.rows.map((r) => [`${r.caseId} ${r.strategy}`, r.decision]));
  const real = run.cases.filter((c) => c.healenium);
  if (real.length) {
    const used = real.filter(
      (c) => decided.get(`${c.id} B`) === 'accept' && decided.get(`${c.id} E`) === 'accept',
    );
    const usedWrong = used.filter(wrong).map((c) => c.id);
    add(
      'finding',
      'Score margin and HealGuard miss different heals',
      `Of the ${real.length} real Healenium heals, ${used.length} pass both the margin rule and HealGuard's two checks. ${usedWrong.length} of them are wrong, out of ${real.filter(wrong).length} wrong heals in all. The other ${real.length - used.length} would go to a person, among them ${real.filter((c) => !wrong(c)).length - (used.length - usedWrong.length)} of ${real.filter((c) => !wrong(c)).length} correct heals. This combination was counted after the results were known, so it is an observation and not a tested strategy.`,
      usedWrong,
    );
  }
  const behaviour = ids(
    (e, c) => wrong(c) && e.identity?.verdict !== 'different' && e.effect?.verdict === 'different',
  );
  if (behaviour.length) {
    add(
      'finding',
      'The effect check finds wrong repairs that identity does not reject',
      `${behaviour.length} incorrect repairs, over all datasets, were accepted or doubted by the identity check and rejected by HealGuard's effect check, for example a Submit button that keeps its label and place but now pays.`,
      behaviour,
    );
  }
  const payload = ids((e, c) => wrong(c) && e.effect?.verdict === 'same');
  if (payload.length) {
    const escaped = payload.filter((id) => first.get(id)?.identity?.verdict === 'same');
    add(
      'finding',
      'A wrong product through the same endpoint has the same effect',
      `For ${payload.length} incorrect repairs HealGuard's effect check answered \`same\`: the method and path of the request stayed the same, or only stored state changed, while the payload named another product, amount or step. HealGuard documents that it compares method and path without the query. In ${escaped.length} of them the identity check also said \`same\`, so neither check objected. This benchmark's own payload comparison marked all ${payload.filter((id) => first.get(id)?.payload.verdict === 'different').length} as different, and ${ids((e, c) => !wrong(c) && e.payload.verdict === 'different').length} correct repairs. That works on these deterministic pages; real payloads with times and ids would need rules.`,
      payload,
    );
  }
  const symbol = first.get('EXT-076');
  if (symbol?.identity?.verdict === 'uncertain') {
    add(
      'finding',
      'Names made only of symbols always overlap',
      `When the plus button was healed to the minus button, HealGuard answered ${say(symbol)}. Its word comparison finds no letters or digits in either name and scores two empty sets as identical, so any symbol-only name counts as a possible copy edit of any other.`,
      ['EXT-076'],
    );
  }
  const uncertain = ids((e) => e.identity?.verdict === 'uncertain');
  const uncertainWrong = uncertain.filter((id) => truth.get(id) === 'incorrect');
  add(
    'finding',
    'Uncertain is common and is not a warning sign by itself',
    `The identity check was uncertain in ${uncertain.length} of ${run.cases.length} cases; ${uncertainWrong.length} of those repairs were wrong and ${uncertain.length - uncertainWrong.length} were right. HealGuard's default mode lets all of them pass and strict mode stops all of them.`,
    uncertainWrong,
  );
  for (const h of summary.healCounts) {
    const { counts } = h;
    add(
      'finding',
      `HealGuard's own healing: ${h.dataset}`,
      `Of ${h.lookups} lookups it accepted ${counts['accepted-right']} right and ${counts['accepted-wrong']} wrong elements, abstained on ${counts.abstained}, rejected ${counts['rejected-target-present']} although the target was still there and ${counts['rejected-target-gone']} whose target had been removed.`,
      summary.healRows
        .filter((r) => r.dataset === h.dataset && r.outcome === 'accepted-wrong')
        .map((r) => r.lookupId),
    );
  }
  const addedLater = run.cases.find((c) => c.id === 'HLM-04')?.healenium?.score;
  if (torque && torqueScore && torqueScore.score === addedLater) {
    add(
      'hypothesis',
      'Why Healenium preferred the wrong card',
      `The wrong heal has exactly the score (${torqueScore.score.toFixed(3)}) with which addToCart was healed to a button reading Add to basket (HLM-04). After the learning run the Healenium database holds the torque wrench button under addToCart, where it reads Add to cart, but has no entry for it under buttonLabel. So Healenium probably compared with the button as it was before the click. This was not traced through Healenium's source.`,
      ['HLM-11', 'HLM-04'],
    );
  }
  add(
    'recommendation',
    'Combine the checks, and keep a person for what stays uncertain',
    'Stop ties with the margin rule, reject on a different identity or effect, and send uncertain verdicts to review instead of letting them pass. After an intended relabelling, record the fingerprints again; otherwise correct heals are rejected.',
  );
  add(
    'recommendation',
    'Give repeated items a stable hook',
    'The torque wrench heal went to the same button in another card. A test id per item makes such a locator unambiguous, so it needs no healing after a redesign.',
  );
  add(
    'limitation',
    'The cases were chosen, not sampled',
    "One author wrote the pages, the proposals and the labels, after reading HealGuard's source. The shares describe these cases only; they are not failure rates of Healenium or HealGuard in real projects. The intervals show how small the counts are, nothing more.",
  );
  add(
    'limitation',
    'The original 18 heals come from one small shop',
    `Only ${metricsOf(summary, 'original', 'A')?.counts.incorrect ?? 0} of them are wrong, too few to estimate a detection rate.`,
  );
  return out;
}

/** Decisions of the identity check that were wrong or open, grouped by the rule behind them. */
export function rootCauses(
  run: RunResults,
): { truth: 'correct' | 'incorrect'; verdict: string; cause: string; cases: string[] }[] {
  const groups = new Map<
    string,
    { truth: 'correct' | 'incorrect'; verdict: string; cause: string; cases: string[] }
  >();
  const truth = new Map(run.truths.map((t) => [t.caseId, t.classification]));
  for (const e of run.executions) {
    const label = truth.get(e.caseId);
    const verdict = e.identity?.verdict;
    if (e.repeat !== 1 || !label || !verdict) continue;
    if ((label === 'correct' && verdict === 'same') || (label === 'incorrect' && verdict === 'different'))
      continue;
    const cause = rootCause(e, label);
    const key = [label, verdict, cause].join('|');
    const group = groups.get(key) ?? { truth: label, verdict, cause, cases: [] };
    group.cases.push(e.caseId);
    groups.set(key, group);
  }
  return [...groups.values()].sort(
    (a, b) => b.truth.localeCompare(a.truth) || b.cases.length - a.cases.length,
  );
}
