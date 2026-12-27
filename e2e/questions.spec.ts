// A question in Settings is in sight as soon as the change is made (design spec, "Questions and
// errors in Settings"), measured in a real browser, since jsdom neither lays out nor scrolls.
import { expect, test, type Page } from '@playwright/test';

/** Settings, with a bar over the bottom of the page as Wealthfolio has on a phone. */
async function openSettings(page: Page, width: number, framed: string) {
  await page.setViewportSize({ width, height: 700 });
  await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
  await page.goto(`/?taxpayers&accounts${framed}`);
  await page.addStyleTag({
    content: `:root { --mobile-nav-total-offset: 80px }
      #bar { position: fixed; inset: auto 0 0 0; height: 80px; z-index: 40 }`,
  });
  await page.evaluate(() => {
    const bar = document.createElement('div');
    bar.id = 'bar';
    document.body.append(bar);
  });
  await page.getByRole('button', { name: 'I agree' }).click();
  await page.getByRole('button', { name: 'Settings' }).first().click();
}
const choose = async (page: Page, box: string, option: string) => {
  await page.getByRole('combobox', { name: box, exact: true }).click();
  await page.getByRole('option', { name: option, exact: true }).click();
  await expect(page.getByRole('listbox')).toHaveCount(0);
};
const aboveBar = (el: Element) =>
  (document.querySelector('[data-page-scroll-container]') ?? window).scrollBy(
    0,
    el.getBoundingClientRect().bottom - innerHeight + 90,
  );
/** Wealthfolio's own box around the page hasn't moved: it has no scrollbar to put it back. */
const frameStill = async (page: Page) =>
  expect(await page.evaluate(() => document.getElementById('frame')?.scrollTop ?? 0)).toBe(0);
/** Scroll so that this is just above the bar, where what opens below it would be out of sight. */
const toBottom = (page: Page, box: string) =>
  page.getByRole('combobox', { name: box, exact: true }).evaluate(aboveBar);

/** Whole, above the bar and between the sides of the window. */
const inSight = async (page: Page, button: string) => {
  const alert = page.getByRole('alert').filter({ has: page.getByRole('button', { name: button }) });
  await expect(alert).toBeVisible();
  await expect
    .poll(async () => {
      const b = (await alert.boundingBox())!;
      const { width, height } = page.viewportSize()!;
      return b.x >= 0 && b.x + b.width <= width && b.y >= 0 && b.y + b.height <= height - 80;
    })
    .toBe(true);
  return (await alert.boundingBox())!;
};

for (const [width, framed] of [
  [1280, ''],
  [390, ''],
  [1280, '&framed'],
  [390, '&framed'],
] as const)
  test.describe(`${width} wide${framed && ', framed as in Wealthfolio'}`, () => {
    test('moving an account asks under its row, in a long list', async ({ page }) => {
      await openSettings(page, width, framed);
      await toBottom(page, 'Taxpayer for Broker');
      await choose(page, 'Taxpayer for Broker', 'Kid');
      const question = await inSight(page, 'Move account');
      const box = page.getByRole('combobox', { name: 'Taxpayer for Broker', exact: true });
      await expect(box).toHaveText('Kid');
      const row = (await box.boundingBox())!;
      expect(question.y - (row.y + row.height)).toBeGreaterThanOrEqual(0);
      expect(question.y - (row.y + row.height)).toBeLessThan(60);
      await frameStill(page);
    });

    test('unlocking asks in sight, from the bottom of the window', async ({ page }) => {
      await openSettings(page, width, framed);
      await page.getByRole('button', { name: 'Lock', exact: true }).click();
      const unlock = page.getByRole('button', { name: 'Unlock', exact: true });
      await expect(unlock).toBeVisible();
      await unlock.evaluate(aboveBar);
      await unlock.click();
      await inSight(page, 'Cancel');
      await frameStill(page);
    });
  });

test('with no room left to scroll the page, Wealthfolio’s own layout still doesn’t move', async ({
  page,
}) => {
  await openSettings(page, 1280, '&framed');
  await page.setViewportSize({ width: 1280, height: 1000 });
  // More room asked for below the question than the page has, near its end.
  await page.addStyleTag({ content: ':root { --mobile-nav-total-offset: 650px }' });
  await page.locator('input[type=file]').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from('{}'),
  });
  await inSight(page, 'Replace with backup');
  await frameStill(page);
});
