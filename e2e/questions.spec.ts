// A question in Settings is in sight as soon as the change is made (design spec, "Questions and
// errors in Settings"), measured in a real browser, since jsdom neither lays out nor scrolls.
import { expect, test, type Page } from '@playwright/test';

/** Settings, with a bar over the bottom of the page as Wealthfolio has on a phone. */
async function openSettings(page: Page, width: number) {
  await page.setViewportSize({ width, height: 700 });
  await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
  await page.goto('/?taxpayers&accounts');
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
/** Scroll so that this is just above the bar, where what opens below it would be out of sight. */
const toBottom = (page: Page, box: string) =>
  page
    .getByRole('combobox', { name: box, exact: true })
    .evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 90));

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

for (const width of [1280, 390])
  test.describe(`${width} wide`, () => {
    test('moving an account asks under its row, in a long list', async ({ page }) => {
      await openSettings(page, width);
      await toBottom(page, 'Taxpayer for Broker');
      await choose(page, 'Taxpayer for Broker', 'Kid');
      const question = await inSight(page, 'Move account');
      const box = page.getByRole('combobox', { name: 'Taxpayer for Broker', exact: true });
      await expect(box).toHaveText('Kid');
      const row = (await box.boundingBox())!;
      expect(question.y - (row.y + row.height)).toBeGreaterThanOrEqual(0);
      expect(question.y - (row.y + row.height)).toBeLessThan(60);
    });

    test('unlocking asks in sight, from the bottom of the window', async ({ page }) => {
      await openSettings(page, width);
      await page.getByRole('button', { name: 'Lock', exact: true }).click();
      const unlock = page.getByRole('button', { name: 'Unlock', exact: true });
      await expect(unlock).toBeVisible();
      await unlock.evaluate((el) =>
        window.scrollBy(0, el.getBoundingClientRect().bottom - innerHeight + 90),
      );
      await unlock.click();
      await inSight(page, 'Cancel');
    });
  });
