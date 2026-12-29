import type { Locator, Page } from '@playwright/test';

/** Page object of the results dashboard. */
export class DashboardPage {
  readonly page: Page;
  readonly heading: Locator;
  readonly dialog: Locator;
  readonly rows: Locator;
  readonly count: Locator;

  constructor(page: Page) {
    this.page = page;
    this.heading = page.getByRole('heading', { level: 1 });
    this.dialog = page.getByRole('dialog');
    this.rows = page.locator('#cases tbody tr');
    this.count = page.locator('#count');
  }

  async open(section = 'overview'): Promise<void> {
    await this.page.goto(`/#${section}`);
    await this.heading.waitFor();
  }

  async goTo(name: string): Promise<void> {
    await this.page.getByRole('navigation').getByRole('link', { name, exact: true }).click();
  }

  async choose(filter: string, option: string): Promise<void> {
    await this.page.getByLabel(filter, { exact: true }).selectOption(option);
  }

  async search(text: string): Promise<void> {
    await this.page.getByLabel('Search').fill(text);
  }

  sortBy(column: string): Promise<void> {
    return this.page.locator('#cases').getByRole('button', { name: column }).click();
  }

  column(index: number): Promise<string[]> {
    return this.rows.locator(`td:nth-child(${index})`).allInnerTexts();
  }
}
