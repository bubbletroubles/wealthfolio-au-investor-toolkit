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
    ['Capital gains', ['Gains', 'Parcels']],
    ['Income', ['Payments', 'Tax statements']],
    ['Yearly summary', ['Summary']],
  ] as const) {
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await expect(page.getByRole('tabpanel', { name: tab })).toBeVisible();
    for (const view of views) {
      const toggle = page.getByRole('tab', { name: view, exact: true });
      await toggle.click();
      await expect(toggle).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tabpanel', { name: tab })).toContainText(/CO|ETF|18H/);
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

test('an annual tax statement opens for entry, from the payment too', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Income', exact: true }).click();
  await page.getByRole('button', { name: 'Enter statement' }).click();
  await expect(page.getByText(/annual tax statement · year ended 30 June 2026/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).first().click();
  await page.getByRole('tab', { name: 'Tax statements' }).click();
  // In that view: the one left, with a button of the same name, stays a moment as it closes.
  const statements = page.locator('#au-panel-statements');
  await statements.getByRole('button', { name: 'Enter statement' }).click();
  await expect(page.getByText(/annual tax statement · year ended 30 June 2026/)).toBeVisible();
});

test('a date is typed, corrected and picked in Wealthfolio’s date field', async ({ page }) => {
  await open(page);
  await page.getByRole('tab', { name: 'Income', exact: true }).click();
  await page.getByRole('row', { name: /^CO/ }).getByRole('button', { name: 'Edit' }).click();
  const sheet = page.getByRole('dialog', { name: /^CO · paid/ });
  await sheet.getByLabel('Franked amount', { exact: true }).fill('70');
  await sheet.getByText(/^More:/).click();
  const date = sheet.getByRole('group', { name: 'Ex-dividend date' });
  const save = sheet.getByRole('button', { name: 'Save', exact: true });
  const part = (name: string) => date.getByRole('spinbutton', { name: new RegExp(`^${name}`) });

  // Typed straight through, moving from part to part.
  await date.getByRole('spinbutton').first().click();
  const order = await date
    .getByRole('spinbutton')
    .evaluateAll((parts) => parts.map((p) => p.getAttribute('data-type')));
  await page.keyboard.type(order[0] === 'day' ? '30092025' : '09302025');
  await expect(part('year')).toHaveText('2025');
  await expect(save).toBeEnabled();

  // A fifth digit doesn't make a five-digit year, and Backspace takes back one digit at a time.
  await page.keyboard.type('6');
  await expect(part('year')).not.toHaveText(/\d{5}/);
  await sheet.getByLabel('Notes').click();
  await expect(sheet.getByText('Check the year.')).toBeVisible();
  await expect(save).toBeDisabled();
  await part('year').click();
  await page.keyboard.type('2025');
  await page.keyboard.press('Backspace');
  await expect(part('year')).toHaveText(/^0*202$/);

  // Half cleared, it can't be saved as the date it was.
  for (let i = 0; i < 3; i++) await page.keyboard.press('Backspace');
  await sheet.getByLabel('Notes').click();
  await expect(sheet.getByText('Finish this date, or clear it.')).toBeVisible();
  await expect(save).toBeDisabled();
  await part('year').click();
  await page.keyboard.type('2025');

  // 31 September: pressing Save straight away doesn't save the 30th it is moved to unseen.
  await part('day').click();
  await page.keyboard.type('31');
  await save.click({ force: true });
  await expect(sheet.getByText(/That month has no such day/)).toBeVisible();
  await expect(sheet).toBeVisible();

  // The calendar opens over the sheet, and picking a day doesn't close it.
  await date.getByRole('button').click();
  await page.getByRole('button', { name: /\b16 September 2025|September 16, 2025/ }).click();
  await expect(part('day')).toHaveText('16');
  await expect(sheet).toBeVisible();

  // Picking the date it was before fills in a part that was cleared.
  await part('month').click();
  for (let i = 0; i < 2; i++) await page.keyboard.press('Backspace');
  await expect(save).toBeDisabled();
  await date.getByRole('button').click();
  await page.getByRole('button', { name: /\b16 September 2025|September 16, 2025/ }).click();
  await expect(part('month')).toHaveText(/^0?9$/);
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('it opens on the reports, and every report and the tax agent files open', async ({ page }) => {
  await open(page);
  // Each report's card, by how its title starts (Tax agent files has one per taxpayer).
  for (const [tab, view, title] of [
    ['Reports', 'Performance', 'Performance - '],
    ['Reports', 'Taxable income', 'Taxable income - '],
    ['Reports', 'Sold securities', 'Sold securities - '],
    ['Reports', 'Unrealised CGT', 'Unrealised CGT'],
    ['Yearly summary', 'Tax agent files', 'Me · '],
  ] as const) {
    // Performance is open already.
    if (view === 'Tax agent files') await page.getByRole('tab', { name: tab }).click();
    if (view !== 'Performance') await page.getByRole('tab', { name: view }).click();
    await expect(
      page
        .getByRole('tabpanel', { name: tab })
        .locator('[data-slot=card-title]', { hasText: title })
        .first(),
    ).toBeVisible();
  }
});
