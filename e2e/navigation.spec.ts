// The two rows of tabs at the top (design spec, "Navigation"), measured in a real browser, since
// jsdom lays nothing out: on any width nothing but the row itself scrolls sideways, and the way to
// Needs data and Settings stays in sight.
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, path = '/?many') {
  await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
  await page.goto(path);
  await page.getByRole('button', { name: 'I agree' }).click();
}

const VIEWS = [
  ['Reports', ['Performance', 'Taxable income', 'Sold securities', 'Unrealised CGT']],
  ['Capital gains', ['Gains', 'Parcels']],
  ['Income', ['Payments', 'Tax statements']],
  ['Yearly summary', ['Summary', 'Tax agent files']],
] as const;

for (const width of [1280, 800, 390, 320])
  test(`every tab can be reached, with the page no wider than the window (${width} wide)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page);
    // A theme can have a wide font, and so can the computer the tests run on.
    await page.addStyleTag({ content: 'body { letter-spacing: 0.08em; }' });
    for (const [tab, views] of VIEWS) {
      const main = page.getByRole('tab', { name: tab, exact: true });
      await main.click();
      for (const view of views) {
        const toggle = page.getByRole('tab', { name: view, exact: true });
        await toggle.click();
        // The tab chosen is whole, wherever its row had to scroll to.
        for (const t of [main, toggle]) await expect(t).toBeInViewport({ ratio: 0.99 });
        for (const name of [/^Needs data/, 'Settings'])
          await expect(page.getByRole('button', { name }).first()).toBeInViewport({ ratio: 0.99 });
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          view,
        ).toBeLessThanOrEqual(0);
        // The rows scroll sideways only: the line under the chosen tab isn't cut off.
        expect(
          await page
            .getByRole('tablist')
            .evaluateAll((lists) =>
              Math.max(
                ...lists.map((l) => l.parentElement!.scrollHeight - l.parentElement!.clientHeight),
              ),
            ),
          view,
        ).toBeLessThanOrEqual(0);
      }
    }
  });

test('on a wide window the reports and their filters are one row, with a taxpayer to choose too', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, '/?many&taxpayers');
  await expect(page.getByRole('combobox', { name: 'Taxpayer' })).toBeVisible();
  for (const report of VIEWS[0][1]) {
    await page.getByRole('tab', { name: report, exact: true }).click();
    const middle = async (name: string, role: 'tab' | 'button') => {
      const b = (await page.getByRole(role, { name, exact: true }).first().boundingBox())!;
      return b.y + b.height / 2;
    };
    expect(
      Math.abs((await middle(report, 'tab')) - (await middle('Holding', 'button'))),
    ).toBeLessThan(8);
  }
});
