import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { Browser, Page } from '@playwright/test';
import { HealGuardVerifier } from '../adapters/healguard/verifier.ts';
import { toPlaywright } from '../adapters/healenium/locators.ts';
import { structuralPath } from '../benchmark/scenario-page.ts';
import { fromRoot, VIEWPORT } from '../configuration/config.ts';
import type { IdentityResult, LocatorSpec } from '../models/types.ts';
import { readJson, sha256Bytes } from '../utilities/files.ts';
import { CONTROL_SELECTOR, visibleControls } from './controls.ts';
import type {
  Answer,
  MessageManifest,
  MessagePair,
  MessageResult,
  MessageTruths,
  PerRelease,
  RuleInput,
} from './types.ts';

/** Folders in fixtures/. The first set was published with the version comparison and never changes. */
export const MESSAGE_SETS = ['message-wrappers', 'panels-without-controls', 'dismiss-layouts'] as const;
export type MessageSet = (typeof MESSAGE_SETS)[number];

const PUBLISHED: MessageSet = 'message-wrappers';
const KEY = 'save-message';
const folderOf = (set: MessageSet): string => fromRoot('fixtures', set);

export const messageManifest = (set: MessageSet = PUBLISHED): MessageManifest =>
  readJson(path.join(folderOf(set), 'manifest.json'));
export const messageTruths = (set: MessageSet = PUBLISHED): MessageTruths =>
  readJson(path.join(folderOf(set), 'ground-truth.json'));

/** Checksum of all pages, proposals and labels of a set together. */
export const messageChecksum = (set: MessageSet = PUBLISHED): string =>
  sha256Bytes(
    Buffer.from(
      fs
        .readdirSync(folderOf(set))
        .sort()
        .map((f) => `${f}\n${fs.readFileSync(path.join(folderOf(set), f), 'utf8').replaceAll('\r\n', '\n')}`)
        .join('\n'),
    ),
  );

const answer = ({ verdict, kind, reasons, score }: IdentityResult): Answer => ({
  verdict,
  kind,
  reasons,
  score,
});

/** Runs in the browser: the text of an element without the labels of the buttons in it. */
const textWithoutButtons = (element: Element): string => {
  const copy = element.cloneNode(true) as Element;
  for (const button of copy.querySelectorAll('button')) button.remove();
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
};

/** One browser page, both releases and one baseline that both read. */
export class MessageBench {
  private readonly set: MessageSet;
  private readonly page: Page;
  private readonly guards: PerRelease<HealGuardVerifier>;
  private readonly controlsBefore: number;
  private readonly baseline: { file: string; checksum: string };

  private constructor(
    set: MessageSet,
    page: Page,
    guards: PerRelease<HealGuardVerifier>,
    controlsBefore: number,
    baseline: { file: string; checksum: string },
  ) {
    this.set = set;
    this.page = page;
    this.guards = guards;
    this.controlsBefore = controlsBefore;
    this.baseline = baseline;
  }

  /** Records the message on the original page once, with 1.0.0. */
  static async open(
    browser: Browser,
    folder: string,
    { set = PUBLISHED, strict = false }: { set?: MessageSet; strict?: boolean } = {},
  ): Promise<MessageBench> {
    const { before, originalLocator } = messageManifest(set);
    const page = await browser.newPage({ viewport: VIEWPORT, locale: 'en-GB' });
    await page.setContent(fs.readFileSync(path.join(folderOf(set), before), 'utf8'));
    const message = page.locator(toPlaywright(originalLocator));
    const file = path.join(folder, 'message-baseline.json');
    fs.rmSync(file, { force: true });
    const options = (release: string) => ({
      baselineFile: file,
      reportFile: path.join(folder, `message-report-${release}.json`),
    });
    const recorder = new HealGuardVerifier({ ...options('record'), mode: 'record' }, '1.0.0');
    await recorder.record(KEY, message);
    recorder.save();
    const controls = await message.evaluate(visibleControls, CONTROL_SELECTOR);
    const guards = {
      '1.0.0': new HealGuardVerifier({ ...options('1.0.0'), mode: 'verify', strict }, '1.0.0'),
      '1.1.0': new HealGuardVerifier({ ...options('1.1.0'), mode: 'verify', strict }, '1.1.0'),
    };
    const checksum = sha256Bytes(fs.readFileSync(file));
    return new MessageBench(set, page, guards, controls, { file, checksum });
  }

  private locate(locator: LocatorSpec) {
    return this.page.locator(toPlaywright(locator));
  }

  private async load(file: string): Promise<void> {
    await this.page.setContent(fs.readFileSync(path.join(folderOf(this.set), file), 'utf8'));
  }

  private async check(
    locator: LocatorSpec,
  ): Promise<{ answers: PerRelease<Answer>; stopped: PerRelease<boolean>; input: RuleInput }> {
    const target = this.locate(locator);
    const old = await this.guards['1.0.0'].check(KEY, target);
    const now = await this.guards['1.1.0'].check(KEY, target);
    if (!isDeepStrictEqual([old.baseline, old.actual], [now.baseline, now.actual])) {
      throw new Error('The releases saw different fingerprints of a synthetic page');
    }
    const facts = ({ name, heading, container }: IdentityResult['actual']) => ({ name, heading, container });
    return {
      answers: { '1.0.0': answer(old), '1.1.0': answer(now) },
      stopped: { '1.0.0': old.threw, '1.1.0': now.threw },
      input: {
        verdict: now.verdict,
        before: { ...facts(now.baseline), controls: this.controlsBefore },
        after: { ...facts(now.actual), controls: await target.evaluate(visibleControls, CONTROL_SELECTOR) },
      },
    };
  }

  /** Both releases on both proposals of a page. The labels are read afterwards, by {@link audit}. */
  async run(pair: MessagePair): Promise<{
    results: MessageResult[];
    /** Whether HealGuard threw, which stops a test. This depends on the mode the bench was opened with. */
    stopped: Map<string, PerRelease<boolean>>;
    problems: string[];
  }> {
    await this.load(pair.page);
    const checked = [];
    for (const p of pair.proposals) checked.push({ p, ...(await this.check(p.locator)) });
    const { problems, contains } = await this.audit(pair);
    if (sha256Bytes(fs.readFileSync(this.baseline.file)) !== this.baseline.checksum) {
      problems.push(`${pair.id}: the baseline changed`);
    }
    const results = checked.map(({ p, answers, input }) => ({
      caseId: p.id,
      pair: pair.id,
      change: pair.change,
      answers,
      input,
      containsMessage: contains.get(p.id) ?? false,
    }));
    return { results, stopped: new Map(checked.map(({ p, stopped }) => [p.id, stopped])), problems };
  }

  /** The control outside the pairs: only the alert role is new. */
  async alertOnly(): Promise<PerRelease<Answer>> {
    const { alertOnly } = messageManifest(this.set);
    if (!alertOnly) throw new Error(`${this.set} has no page with only the alert role`);
    const { page, locator } = alertOnly;
    await this.load(page);
    return (await this.check(locator)).answers;
  }

  /** Proves the labels on the page itself: which element is the message, what it says, and what Dismiss removes. */
  private async audit(pair: MessagePair): Promise<{ problems: string[]; contains: Map<string, boolean> }> {
    const { target, truths } = messageTruths(this.set);
    const problems: string[] = [];
    const expect = (ok: boolean, what: string): void => {
      if (!ok) problems.push(`${pair.id}: ${what}`);
    };
    const message = this.locate(target);
    expect((await message.count()) === 1, 'the page does not have exactly one message');
    expect(
      (await this.locate(messageManifest(this.set).originalLocator).count()) === 0,
      'the old selector still works',
    );
    const messagePath = await message.evaluate(structuralPath);
    const contains = new Map<string, boolean>();
    for (const { id, locator } of pair.proposals) {
      const truth = truths.find((t) => t.caseId === id);
      const proposed = this.locate(locator);
      expect((await proposed.count()) === 1, `${id} does not match exactly one element`);
      const own = await proposed.evaluate(structuralPath);
      const passes = own === messagePath && (await proposed.evaluate(textWithoutButtons)) === truth?.text;
      expect(passes === (truth?.classification === 'correct'), `${id} is labelled ${truth?.classification}`);
      const holds = messagePath.startsWith(`${own} > `);
      expect(holds === (truth?.classification === 'incorrect'), `${id}: the containment is not as labelled`);
      contains.set(id, holds);
    }
    const inside = message.getByRole('button', { name: 'Dismiss' });
    const all = this.page.getByRole('button', { name: 'Dismiss' });
    expect((await all.count()) === (pair.dismiss ? 1 : 0), 'the number of Dismiss buttons is wrong');
    expect((await inside.count()) === (pair.dismiss === 'inside' ? 1 : 0), 'Dismiss is in the wrong place');
    if (pair.dismiss && !problems.length) {
      await all.click();
      expect((await message.count()) === 0, 'Dismiss does not remove the message');
      expect(
        await this.page.getByRole('checkbox', { name: 'Email' }).isVisible(),
        'Dismiss removes the panel',
      );
    }
    return { problems, contains };
  }

  async close(): Promise<void> {
    await this.page.close();
  }
}
