import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { DashboardPage } from '../support/pages.ts';

interface Data {
  cases: {
    id: string;
    dataset: string;
    truth: string;
    decisions: Record<string, { decision: string; outcome: string }>;
  }[];
}
const SECTIONS = [
  'overview',
  'strategies',
  'matrix',
  'scenarios',
  'wrong-heals',
  'performance',
  'findings',
  'downloads',
];

let dashboard: DashboardPage;
let data: Data;

test.beforeEach(async ({ page, request }) => {
  dashboard = new DashboardPage(page);
  data = (await (await request.get('/data/dashboard.json')).json()) as Data;
});

test('tc200 every section opens from the navigation without an error', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await dashboard.open();
  for (const name of [
    'Strategies',
    'Confusion matrix',
    'Scenarios',
    'Wrong heals',
    'Performance',
    'Findings',
    'Downloads',
    'Overview',
  ]) {
    await dashboard.goTo(name);
    await expect(page.getByRole('navigation').getByRole('link', { name, exact: true })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(dashboard.heading).toBeVisible();
  }
  expect(errors).toEqual([]);
});

for (const [index, scheme] of (['light', 'dark'] as const).entries()) {
  test(`tc20${index + 1} no accessibility violations, ${scheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    for (const section of SECTIONS) {
      await dashboard.open(section);
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.map((v) => `${section}: ${v.id} ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
    }
    await dashboard.open('scenarios');
    await dashboard.rows.first().getByRole('button').click();
    const { violations } = await new AxeBuilder({ page }).include('#detail').analyze();
    expect(violations.map((v) => `detail: ${v.id} ${v.nodes[0]?.target.join(' ')}`)).toEqual([]);
  });
}

test('tc203 filters narrow the list and Clear restores it', async ({ page }) => {
  await dashboard.open('scenarios');
  await expect(dashboard.count).toHaveText(`${data.cases.length} of ${data.cases.length} cases`);
  await dashboard.choose('Dataset', 'original');
  await dashboard.choose('Repair is', 'incorrect');
  await expect(dashboard.count).toHaveText(`2 of ${data.cases.length} cases`);
  expect(await dashboard.column(1)).toEqual(['HLM-06', 'HLM-11']);
  await dashboard.choose('Strategy', 'B');
  await dashboard.choose('Outcome', 'FN');
  expect(await dashboard.column(1)).toEqual(['HLM-11']);
  await page.getByRole('button', { name: 'Clear' }).click();
  await expect(dashboard.count).toHaveText(`${data.cases.length} of ${data.cases.length} cases`);
});

test('tc204 the search finds locators and keeps the keyboard in the field', async ({ page }) => {
  await dashboard.open('scenarios');
  await page.getByLabel('Search').pressSequentially('div.card');
  await expect(page.getByLabel('Search')).toBeFocused();
  await expect(page.getByLabel('Search')).toHaveValue('div.card');
  expect(await dashboard.column(1)).toContain('HLM-06');
  await dashboard.search('nothing has this text');
  await expect(dashboard.rows).toHaveCount(0);
});

test('tc205 sorting works in both directions and is announced', async ({ page }) => {
  await dashboard.open('scenarios');
  await dashboard.choose('Dataset', 'healenium-extended');
  await dashboard.sortBy('Healenium score');
  const scores = (await dashboard.column(8)).map(Number);
  expect(scores).toEqual([...scores].sort((a, b) => a - b));
  await dashboard.sortBy('Healenium score');
  const down = (await dashboard.column(8)).map(Number);
  expect(down).toEqual([...down].sort((a, b) => b - a));
  await expect(page.locator('th[aria-sort="descending"]')).toHaveCount(1);
});

test('tc206 pages turn and stop at both ends', async ({ page }) => {
  await dashboard.open('scenarios');
  const [previous, next] = [
    page.getByRole('button', { name: 'Previous' }),
    page.getByRole('button', { name: 'Next' }),
  ];
  await expect(previous).toBeDisabled();
  const first = await dashboard.column(1);
  await next.click();
  expect(await dashboard.column(1)).not.toEqual(first);
  await previous.click();
  expect(await dashboard.column(1)).toEqual(first);
});

test('tc207 every matrix cell agrees with the data and lists its cases', async ({ page }) => {
  await dashboard.open('matrix');
  await dashboard.choose('Dataset', 'extended');
  for (const truth of ['correct', 'incorrect']) {
    for (const decision of ['accept', 'reject', 'uncertain', 'failed']) {
      const expected = data.cases.filter(
        (c) => c.dataset === 'extended' && c.truth === truth && c.decisions.D?.decision === decision,
      );
      const cell = page.locator(`[data-cell="${truth}/${decision}"]`);
      await expect(cell.locator('b')).toHaveText(String(expected.length));
      await cell.click();
      await expect(page.locator('#drill tbody tr')).toHaveCount(expected.length);
    }
  }
});

test('tc208 a chart segment opens exactly the cases it counts', async ({ page }) => {
  await dashboard.open();
  const segment = page
    .locator('section', { hasText: 'Original (18' })
    .getByRole('button', { name: /^D .*Correct repair rejected: / });
  const count = data.cases.filter((c) => c.dataset === 'original' && c.decisions.D?.outcome === 'FP').length;
  await segment.click();
  await expect(dashboard.count).toHaveText(`${count} of ${data.cases.length} cases`);
});

test('tc209 the evidence shows both screenshots, the ranking and the reasons', async ({ page }) => {
  await dashboard.open('scenarios');
  await dashboard.search('HLM-11');
  await dashboard.rows.first().getByRole('button').click();
  await expect(dashboard.dialog).toBeVisible();
  for (const image of await dashboard.dialog.getByRole('img').all()) {
    await image.scrollIntoViewIfNeeded();
    await expect.poll(() => image.evaluate((e) => (e as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  await expect(dashboard.dialog).toContainText("Healenium's ranking");
  await expect(dashboard.dialog).toContainText('What HealGuard recorded and saw');
  await page.keyboard.press('Escape');
  await expect(dashboard.dialog).toBeHidden();
});

test('tc210 the theme can be fixed and survives a reload', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await dashboard.open();
  const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const light = await background();
  await page.getByRole('button', { name: 'Theme: system' }).click();
  await page.getByRole('button', { name: 'Theme: light' }).click();
  expect(await background()).not.toBe(light);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Theme: dark' })).toBeVisible();
  expect(await background()).not.toBe(light);
});

test('tc211 every download exists', async ({ page, request }) => {
  await dashboard.open('downloads');
  const links = await page
    .locator('main a[download]')
    .evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href));
  expect(links.length).toBeGreaterThanOrEqual(6);
  for (const link of links) expect((await request.get(link)).status(), link).toBe(200);
});

test('tc212 the single-file report works without its data files', async ({ page }) => {
  await page.route('**/dashboard.json', (route) => route.abort());
  await page.goto('/data/report.html');
  await expect(dashboard.heading).toContainText('Healed locators');
});

test('tc213 missing results are explained, not hidden', async ({ page }) => {
  await page.route('**/dashboard.json', (route) => route.fulfill({ status: 404 }));
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('The results could not be loaded (HTTP 404)');
});

test('tc214 no section scrolls sideways on a phone @phone', async ({ page }) => {
  for (const section of SECTIONS) {
    await dashboard.open(section);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, section).toBeLessThanOrEqual(0);
  }
});

test('tc351 the version report compares cohorts and expands case notes @phone', async ({ page }) => {
  await dashboard.open();
  await page.getByRole('link', { name: 'Version report', exact: true }).click();
  await expect(page).toHaveURL(/\/version-report\.html$/);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Self-healing locator benchmark');
  const row = page
    .getByRole('table', { name: 'Identity checks by HealGuard version' })
    .getByRole('row', { name: /Wrong repairs rejected/ });
  for (const [scope, oldCount, newCount] of [
    ['186 upstream', '81/98', '82/98'],
    ['90 Healenium', '8/14', '8/14'],
    ['All 258', '88/110', '89/110'],
  ] as const) {
    const button = page.getByRole('button', { name: scope });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(row.getByRole('cell').nth(0)).toHaveText(oldCount);
    await expect(row.getByRole('cell').nth(1)).toHaveText(newCount);
  }
  await page.getByRole('link', { name: 'All issues', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'All issues: resolved, pending and why' })).toBeInViewport();
  await page.getByRole('button', { name: 'Expand all' }).click();
  await expect(page.getByText('Verify where the request goes.')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.getByRole('button', { name: 'Collapse all' }).click();
  await expect(page.getByText('Verify where the request goes.')).toBeHidden();
  await page.getByRole('link', { name: 'Live dashboard' }).click();
  await expect(dashboard.heading).toContainText('Healed locators');
});

test('tc404 the printed version report names author and date once, on the first page', async ({ page }) => {
  await page.goto('/version-report.html');
  const footer = page.getByRole('contentinfo');
  const byline = page.locator('.hero .byline');
  await expect(footer).toContainText('Niranjan Kumar Agri');
  const [date] = /\d{1,2} \w{3} \d{4}/.exec((await footer.textContent()) ?? '') ?? [];
  if (!date) throw new Error('The footer has no date');
  await page.emulateMedia({ media: 'print' });
  await expect(footer).toBeHidden();
  await expect(byline).toContainText('Niranjan Kumar Agri');
  await expect(byline).toContainText(date);
});
