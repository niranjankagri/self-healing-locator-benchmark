import type { Browser, BrowserContext, Dialog, Locator, Page, Request } from '@playwright/test';
import { toPlaywright } from '../adapters/healenium/locators.ts';
import { firstLine } from '../adapters/healguard/verifier.ts';
import type { ApplicationServer } from '../application/server.ts';
import { ACTION_TIMEOUT_MS, NAVIGATION_TIMEOUT_MS, VIEWPORT } from '../configuration/config.ts';
import type { CaseInput, LocatorSpec, Observation, ObservedRequest, Release, Step } from '../models/types.ts';

/** Position of an element in the document, for comparing two elements of the same page state. Runs in the browser. */
export function structuralPath(element: Element): string {
  const parts: string[] = [];
  for (let e: Element | null = element; e; e = e.parentElement) {
    const index = e.parentElement ? [...e.parentElement.children].indexOf(e) + 1 : 1;
    parts.unshift(`${e.tagName.toLowerCase()}:nth-child(${index})`);
  }
  return parts.join(' > ');
}

/**
 * One scenario on one release: a fresh browser context, brought to the state in which the test looks the element
 * up. Nothing survives {@link close}, so scenarios cannot influence each other.
 */
export class ScenarioPage {
  readonly page: Page;
  private readonly context: BrowserContext;
  private readonly scenario: CaseInput;
  private readonly release: Release;
  private readonly requests: ObservedRequest[] = [];
  private readonly dialogs: string[] = [];

  private constructor(context: BrowserContext, page: Page, scenario: CaseInput, release: Release) {
    this.context = context;
    this.page = page;
    this.scenario = scenario;
    this.release = release;
  }

  static async open(
    browser: Browser,
    app: ApplicationServer,
    scenario: CaseInput,
    release: Release,
  ): Promise<ScenarioPage> {
    app.deploy(release);
    const context = await browser.newContext({ viewport: VIEWPORT, locale: 'en-GB' });
    const page = await context.newPage();
    page.setDefaultTimeout(ACTION_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(NAVIGATION_TIMEOUT_MS);
    const opened = new ScenarioPage(context, page, scenario, release);
    try {
      await page.goto(app.pageUrl(scenario.page));
      for (const step of scenario.setup) await opened.perform(step);
      if (scenario.ready) await opened.locate(scenario.ready[release]).first().waitFor({ state: 'attached' });
      await opened.settle();
      return opened;
    } catch (error) {
      await context.close();
      throw new Error(`${scenario.id}: could not reach its page state on ${release}: ${firstLine(error)}`, {
        cause: error,
      });
    }
  }

  locate(locator: LocatorSpec): Locator {
    return this.page.locator(toPlaywright(locator));
  }

  /** Performs the test's action on an element, the way the page-object method does. */
  async act(target: Locator): Promise<void> {
    if (this.scenario.action === 'click') await target.click();
    if (this.scenario.action === 'fill') await target.fill(this.scenario.value ?? '');
  }

  /**
   * Runs `action`, then the follow-up steps, and records everything the page did. A click can return before the
   * navigation it starts, so a caller that knows where the step ends up passes that path; if the page never gets
   * there, the observation shows where it stayed.
   */
  async observe(
    target: Locator,
    action: () => Promise<void>,
    expectedPath: string | null = null,
  ): Promise<Observation> {
    const onRequest = (r: Request): void => {
      if (!['fetch', 'xhr'].includes(r.resourceType())) return;
      const url = new URL(r.url());
      this.requests.push({
        method: r.method(),
        path: url.pathname + url.search,
        body: r.postDataJSON() as unknown,
      });
    };
    const onDialog = (d: Dialog): void => {
      this.dialogs.push(d.type());
      // HealGuard's effect capture may have dismissed it already
      d.dismiss().catch(() => undefined);
    };
    this.page.on('request', onRequest);
    this.page.on('dialog', onDialog);
    let failure: string | null = null;
    let text: string | null = null;
    try {
      if (this.scenario.action === 'read') text = (await target.innerText()).trim();
      await action();
      for (const step of this.scenario.followUp) await this.perform(step);
      if (expectedPath !== null) {
        await this.page
          .waitForURL((url) => url.pathname === expectedPath, { timeout: ACTION_TIMEOUT_MS })
          .catch(() => undefined);
      }
      await this.settle();
    } catch (error) {
      failure = firstLine(error);
    } finally {
      this.page.off('request', onRequest);
      this.page.off('dialog', onDialog);
    }
    return {
      requests: [...this.requests],
      path: new URL(this.page.url()).pathname,
      dialogs: [...this.dialogs],
      storage: await this.page.evaluate(() => ({ ...sessionStorage }) as Record<string, string>),
      text,
      failure,
    };
  }

  async close(): Promise<void> {
    await this.context.close();
  }

  private async perform(step: Step): Promise<void> {
    const target = this.locate(step.target[this.release]);
    if (step.action === 'fill') await target.fill(step.value ?? '');
    else await target.click();
    if (step.expectUrl)
      await this.page.waitForURL((url) => url.pathname === step.expectUrl, { timeout: ACTION_TIMEOUT_MS });
  }

  /** Waits for the page's own work: a loaded document, and no script still waiting for an answer. */
  private async settle(): Promise<void> {
    await this.page.waitForLoadState('load');
    // Requests are delivered in order, so once this round trip is back the earlier ones have been recorded
    await this.page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0))),
    );
  }
}
