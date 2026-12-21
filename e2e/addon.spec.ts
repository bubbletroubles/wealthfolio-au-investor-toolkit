// The packaged add-on in a real browser (docs/development.md, "Tests"): it starts, every screen
// opens, and what is entered is saved. What each screen says is covered by the screen tests.
import { expect, test as base, type Page } from '@playwright/test';

/** A test that fails on any error the page logs or throws. */
const test = base.extend<{ errors: string[] }>({
  errors: [
    async ({ page }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text());
      });
      await use(errors);
      expect(errors, 'errors on the page').toEqual([]);
    },
    { auto: true },
  ],
});

/** Open a page on a fixed day, so what is due doesn't change with the date the test runs. */
async function open(page: Page, path = '/') {
  await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
  await page.goto(path);
  await page.getByRole('button', { name: 'I agree' }).click();
}

test('AU Investor starts, and every tab and view opens', async ({ page }) => {
  await open(page);
  for (const [tab, views] of [
    ['Summary', []],
    ['Capital gains', ['Gains', 'Parcels']],
    ['Income', ['Payments', 'Tax statements']],
  ] as const) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expect(page.getByRole('tabpanel', { name: tab })).toBeVisible();
    for (const view of views) {
      const toggle = page.getByRole('tab', { name: view, exact: true });
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tabpanel', { name: tab })).toContainText(/CO|ETF/);
    }
  }
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Settings' })).toBeVisible();
  await page.getByRole('tab', { name: 'Diagnostics' }).click();
  await expect(page.getByRole('tabpanel', { name: 'Diagnostics' })).toBeVisible();
});

test('a dividend is fixed from Needs data, and is no longer listed', async ({ page }) => {
  await open(page);
  await page.getByRole('button', { name: /^Needs data/ }).click();
  await page.getByRole('button', { name: /Dividends without franking details/ }).click();
  const sheet = page.getByRole('dialog', { name: /^Dividends without franking details/ });
  await sheet.getByRole('button', { name: 'Fix' }).click();
  await page.getByLabel('Franked amount', { exact: true }).fill('70');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('tabpanel', { name: 'Needs data' })).toBeVisible();
  await expect(page.getByText('Dividends without franking details')).toHaveCount(0);
});

test('an annual tax statement opens for entry', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Income', exact: true }).click();
  await page.getByRole('tab', { name: 'Tax statements' }).click();
  await page.getByRole('button', { name: 'Enter statement' }).click();
  await expect(page.getByText(/annual tax statement · year ended 30 June 2026/)).toBeVisible();
});

test('AU Reports starts, and every report opens', async ({ page }) => {
  await open(page, '/?page=reports');
  // Each report's card, by how its title starts (Tax agent files has one per taxpayer).
  for (const [report, title] of [
    ['Performance', 'Performance - '],
    ['Taxable income', 'Taxable income - '],
    ['Sold securities', 'Sold securities - '],
    ['Unrealised CGT', 'Unrealised CGT'],
    ['Tax agent files', 'Me · '],
  ] as const) {
    await page.getByLabel('Report', { exact: true }).getByText(report).click();
    await expect(
      page
        .getByRole('tabpanel', { name: 'Reports' })
        .locator('[data-slot=card-title]', { hasText: title })
        .first(),
    ).toBeVisible();
  }
});
