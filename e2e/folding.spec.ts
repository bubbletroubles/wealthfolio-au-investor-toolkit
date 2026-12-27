// Long tables fit the window (design spec, "Long tables"): columns that don't fit fold into the row,
// measured in a real browser, since jsdom lays nothing out.
import { expect, test, type Page } from '@playwright/test';

async function openReport(page: Page, name: string) {
  await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
  await page.goto('/?page=reports&many');
  await page.getByRole('button', { name: 'I agree' }).click();
  await showReport(page, name);
}
async function showReport(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).click();
  await expect(page.getByRole('cell', { name: /^(Total|H01)/ }).first()).toBeVisible();
}
/** How far the table, its box and the page reach past what can be seen. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const table = document.querySelector('table:not(.sr-only)')!;
    return Math.max(
      ...[document.documentElement, table.parentElement!, table.parentElement!.parentElement!].map(
        (el) => el.scrollWidth - el.clientWidth,
      ),
    );
  });
const REPORTS = ['Performance', 'Taxable income', 'Sold securities', 'Unrealised CGT'];

for (const width of [1536, 1280, 1024, 800])
  test(`no report scrolls sideways, whatever is opened (${width} wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openReport(page, 'Performance');
    for (const report of REPORTS) {
      await showReport(page, report);
      await expect.poll(() => overflow(page), report).toBeLessThanOrEqual(0);
      const more = page.getByRole('button', { name: /^More figures for/ });
      if ((await more.count()) > 0) {
        await more.nth(1).click();
        expect(await overflow(page), `${report}, opened`).toBeLessThanOrEqual(0);
      }
    }
  });

test('long headings go on two lines when the table is tight, and never past their column', async ({
  page,
}) => {
  await openReport(page, 'Unrealised CGT');
  const wrapped: number[] = [];
  for (let width = 800; width <= 1280; width += 40) {
    await page.setViewportSize({ width, height: 800 });
    await expect.poll(() => overflow(page)).toBeLessThanOrEqual(0);
    const heads = await page.locator('thead th').evaluateAll((all) =>
      all.map((th) => {
        // Its words, as the button around them has padding of its own.
        const text = (th.querySelector('span') ?? th).getBoundingClientRect();
        const cell = th.getBoundingClientRect();
        return {
          lines: Math.round(text.height / 20),
          spills: Math.max(cell.left - text.left, text.right - cell.right),
        };
      }),
    );
    expect(Math.max(...heads.map((h) => h.spills)), `${width} wide`).toBeLessThanOrEqual(0);
    if (heads.some((h) => h.lines > 1)) wrapped.push(width);
  }
  expect(wrapped.length).toBeGreaterThan(0);
});

test('a folded column is a click away, and comes back in a wider window', async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await openReport(page, 'Unrealised CGT');
  const acquired = page.getByRole('columnheader', { name: 'Acquired' });
  await expect(acquired).toHaveCount(0);
  await page.getByRole('button', { name: 'More figures for H01' }).click();
  await expect(page.locator('dl').getByText('2023-08-01')).toBeVisible();
  await page.setViewportSize({ width: 1536, height: 800 });
  await expect(acquired).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);
});

for (const [tab, view] of [
  ['Capital gains', 'Gains'],
  ['Capital gains', 'Parcels'],
  ['Income', 'Payments'],
] as const)
  test(`nor do AU Investor's lists (${view})`, async ({ page }) => {
    await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
    await page.setViewportSize({ width: 800, height: 800 });
    await page.goto('/?many');
    await page.getByRole('button', { name: 'I agree' }).click();
    await page.getByRole('tab', { name: tab, exact: true }).click();
    await page.getByRole('tab', { name: view, exact: true }).click();
    await expect(page.getByRole('cell', { name: /H01/ }).first()).toBeVisible();
    await expect.poll(() => overflow(page)).toBeLessThanOrEqual(0);
  });

test('a folded column stays in the Columns menu, and the table stays sorted by it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 800 });
  await openReport(page, 'Unrealised CGT');
  const first = () => page.locator('tbody tr').nth(1).locator('td').first().innerText();
  const heading = page.getByRole('columnheader', { name: 'Est. taxable gain' });
  const before = await first();
  await heading.getByRole('button').first().click();
  await page.getByRole('menuitem', { name: 'Desc' }).click();
  await expect.poll(first).not.toBe(before);
  const sorted = await first();
  await page.setViewportSize({ width: 800, height: 800 });
  await expect(heading).toHaveCount(0);
  expect(await first()).toBe(sorted);
  const more = page.getByRole('button', { name: `More figures for ${sorted.trim()}` });
  await more.click();
  await expect(page.locator('dl').getByText('Est. taxable gain')).toBeVisible();
  await page.getByRole('button', { name: 'Columns' }).click();
  await page.getByRole('menuitemcheckbox', { name: 'Est. taxable gain' }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('dl').getByText('Est. taxable gain')).toHaveCount(0);
});

test('a row button keeps the focus when its sheet closes, with columns folded', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
  await page.setViewportSize({ width: 800, height: 800 });
  await page.goto('/?many');
  await page.getByRole('button', { name: 'I agree' }).click();
  await page.getByRole('tab', { name: 'Capital gains', exact: true }).click();
  await expect(page.getByRole('button', { name: /^More figures for/ }).first()).toBeVisible();
  const button = page.getByRole('button', { name: /Parcels sold/ }).nth(2);
  await button.evaluate((el) => el.setAttribute('data-same', ''));
  await button.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('[data-same]')).toBeFocused();
});

test('headings and figures stay in line after turning a phone upright and back', async ({
  page,
}) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await openReport(page, 'Unrealised CGT');
  /** Each row's cells that can be seen, by their place in the row. */
  const shown = () =>
    page
      .locator('table:not(.sr-only) tr')
      .evaluateAll((rows) =>
        rows
          .slice(0, 3)
          .map((r) =>
            [...r.children].flatMap((c, i) => (getComputedStyle(c).display === 'none' ? [] : [i])),
          ),
      );
  await expect(page.getByRole('button', { name: /^More figures for/ }).first()).toBeVisible();
  const before = await shown();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('table:not(.sr-only)')).toHaveCount(0);
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.getByRole('button', { name: /^More figures for/ }).first()).toBeVisible();
  expect(await shown()).toEqual(before);
  expect(new Set(before.map(String)).size).toBe(1);
});
