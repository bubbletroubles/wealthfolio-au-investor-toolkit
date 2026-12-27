// A table's headings stay in view however far it is scrolled (design spec, "Long tables"), in a real
// browser, since jsdom lays nothing out.
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, path: string) {
  await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
  await page.goto(path);
  await page.getByRole('button', { name: 'I agree' }).click();
}

/** Scrolls everything to the end, then says whether the headings can still be seen. */
async function scrolledToEnd(page: Page) {
  const table = page.locator('table:not(.sr-only)').first();
  await table
    .locator('tbody tr')
    .last()
    .evaluate((row) => row.scrollIntoView({ block: 'end' }));
  return table.evaluate((t) => {
    const cell = t.querySelector('thead th')!.getBoundingClientRect();
    const seen = document.elementFromPoint(cell.left + 12, cell.top + cell.height / 2);
    let box = t.parentElement;
    while (box && box.scrollTop === 0) box = box.parentElement;
    return { scrolled: box != null, headings: seen?.closest('thead') != null };
  });
}

/** How far the table's box or the page reaches past what can be seen. */
const sideways = (page: Page) =>
  page.evaluate(() =>
    Math.max(
      ...[
        document.querySelector('table')!.parentElement!.parentElement!,
        document.documentElement,
      ].map((el) => el.scrollWidth - el.clientWidth),
    ),
  );

for (const [width, height] of [
  [1280, 700],
  [390, 700],
] as const) {
  // A theme can have a wide font, and so can the computer the tests run on.
  test(`the Summary in a wide font (${width} wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, '/?many');
    await page.getByRole('tab', { name: 'Yearly summary' }).click();
    await page.addStyleTag({ content: 'body { letter-spacing: 0.12em; }' });
    await page.getByRole('button', { name: '18H: what makes it up' }).click();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
    await page.getByRole('button', { name: 'By holding' }).click();
    await expect(page.getByRole('heading', { name: 'Dividends', exact: true })).toBeVisible();
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  test(`the Summary by label, with labels open (${width} wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, '/?many');
    await page.getByRole('tab', { name: 'Yearly summary' }).click();
    for (const code of ['11S', '18H', '18A'])
      await page.getByRole('button', { name: `${code}: what makes it up` }).click();
    expect(await scrolledToEnd(page)).toEqual({ scrolled: true, headings: true });
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });

  test(`the Summary by holding (${width} wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, '/?many');
    await page.getByRole('tab', { name: 'Yearly summary' }).click();
    await page.getByRole('button', { name: 'By holding' }).click();
    await expect(page.getByRole('heading', { name: 'Dividends', exact: true })).toBeVisible();
    expect(await scrolledToEnd(page)).toEqual({ scrolled: true, headings: true });
    expect(await sideways(page)).toBeLessThanOrEqual(0);
  });
}

test('the holdings list in Settings', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await open(page, '/?many');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const table = page.locator('table', { has: page.getByText('Usual franking %') });
  await table
    .locator('tbody tr')
    .last()
    .evaluate((row) => row.scrollIntoView({ block: 'end' }));
  await expect(table.getByText('Usual franking %')).toBeInViewport();
});

for (const [width, height] of [
  [390, 844],
  [1280, 500],
] as const)
  test(`a sale with many parcels (${width} x ${height})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await open(page, '/?parcels');
    await page.getByRole('tab', { name: 'Capital gains', exact: true }).click();
    if (width < 768) await page.getByRole('button', { name: /^CO/ }).first().click();
    await page.getByRole('button', { name: 'Parcels sold', exact: true }).click();
    const table = page.getByRole('dialog').locator('table');
    const last = table.locator('tbody tr').last();
    await last.evaluate((row) => row.scrollIntoView({ block: 'end' }));
    await expect(last).toBeInViewport();
    const seen = await table.evaluate((t) => {
      const cell = t.querySelector('thead th')!.getBoundingClientRect();
      const at = document.elementFromPoint(cell.left + 12, cell.top + cell.height / 2);
      return at?.closest('thead') != null;
    });
    expect(seen).toBe(true);
  });

test('the reports', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 700 });
  await open(page, '/?many');
  for (const name of ['Performance', 'Taxable income', 'Sold securities', 'Unrealised CGT']) {
    await page.getByRole('tab', { name, exact: true }).click();
    await expect(page.getByRole('cell', { name: /^(Total|H01)/ }).first()).toBeVisible();
    expect((await scrolledToEnd(page)).headings, name).toBe(true);
  }
});
