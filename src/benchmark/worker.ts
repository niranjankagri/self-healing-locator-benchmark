import type { Browser } from '@playwright/test';
import { ApplicationServer } from '../application/server.ts';
import type { ApplicationName, CaseInput, Release } from '../models/types.ts';
import { ScenarioPage } from './scenario-page.ts';

/** One lane of the run: its own servers (so releases can be switched independently) in a shared browser. */
export class Worker {
  private readonly browser: Browser;
  private readonly apps: Record<ApplicationName, ApplicationServer>;

  private constructor(browser: Browser, apps: Record<ApplicationName, ApplicationServer>) {
    this.browser = browser;
    this.apps = apps;
  }

  static async start(browser: Browser): Promise<Worker> {
    const [shop, depot] = await Promise.all([
      ApplicationServer.start('toolbox-shop'),
      ApplicationServer.start('depot'),
    ]);
    return new Worker(browser, { 'toolbox-shop': shop, depot });
  }

  /** Opens a scenario, runs `use` on it and always closes it. */
  async with<R>(scenario: CaseInput, release: Release, use: (page: ScenarioPage) => Promise<R>): Promise<R> {
    const page = await ScenarioPage.open(this.browser, this.apps[scenario.application], scenario, release);
    try {
      return await use(page);
    } finally {
      await page.close();
    }
  }

  async stop(): Promise<void> {
    await Promise.all(Object.values(this.apps).map((app) => app.stop()));
  }
}

export const workerPool = (
  browser: Browser,
): { open: () => Promise<Worker>; close: (w: Worker) => Promise<void> } => ({
  open: () => Worker.start(browser),
  close: (worker) => worker.stop(),
});
