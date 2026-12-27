// Fields and sheets line up (design spec, "Forms and sheets"), measured in a real browser, since
// jsdom lays nothing out.
import { expect, test, type Locator, type Page } from '@playwright/test';

async function openPayment(page: Page, { more = false, path = '/' } = {}) {
  await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
  await page.goto(path);
  await page.getByRole('button', { name: 'I agree' }).click();
  await page.getByRole('tab', { name: 'Income', exact: true }).click();
  if (page.viewportSize()!.width < 640) {
    // A phone's list: the payment opens in place first.
    await page.getByRole('button', { name: /^CO\b/ }).click();
    await page.getByRole('button', { name: 'Edit' }).click();
  } else
    await page
      .getByRole('row', { name: /^CO/ })
      .first()
      .getByRole('button', { name: 'Edit' })
      .click();
  const sheet = page.getByRole('dialog', { name: /^CO · paid/ });
  await expect(sheet).toBeVisible();
  if (more) await sheet.getByText(/^More:/).click();
  // Slid all the way in.
  await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  return sheet;
}

const boxOf = async (el: Locator) => {
  const b = (await el.boundingBox())!;
  return { top: b.y, bottom: b.y + b.height, height: b.height, left: b.x, right: b.x + b.width };
};

test('boxes in a row share their top and height, and columns their edges', async ({ page }) => {
  const sheet = await openPayment(page);
  const field = (name: string) => sheet.getByLabel(name, { exact: true });
  // The date's border is on the group around its parts and button.
  const date = (name: string) =>
    sheet
      .getByRole('group', { name })
      .locator('xpath=ancestor-or-self::*[contains(@class,"h-input-height")][1]');
  const rows = [
    [field('Holding type'), field('Share registry')],
    [field('Source'), date('Date on the document')],
    [field('Franked amount'), field('Unfranked amount')],
    [field('Franking credit'), date('Ex-dividend date')],
  ] as const;
  const first = { left: await boxOf(rows[0][0]), right: await boxOf(rows[0][1]) };
  for (const [l, r] of rows) {
    const [left, right] = [await boxOf(l), await boxOf(r)];
    expect(right.top).toBeCloseTo(left.top, 0);
    for (const b of [left, right]) expect(b.height).toBeCloseTo(first.left.height, 0);
    for (const edge of ['left', 'right'] as const) {
      expect(left[edge]).toBeCloseTo(first.left[edge], 0);
      expect(right[edge]).toBeCloseTo(first.right[edge], 0);
    }
  }
});

for (const [size, width, height] of [
  ['wide', 1280, 600],
  ['phone', 375, 700],
] as const)
  test(`title, fields and buttons share the sheet's edges, buttons in sight (${size})`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const sheet = await openPayment(page, { more: true });
    const title = await boxOf(sheet.getByRole('heading', { name: /^CO · paid/ }));
    const notes = await boxOf(sheet.getByLabel('Notes'));
    const save = await boxOf(sheet.getByRole('button', { name: 'Save', exact: true }));
    expect(notes.left).toBeCloseTo(title.left, 0);
    expect(save.right).toBeCloseTo(notes.right, 0);
    // Without scrolling, though the fields are longer than the sheet.
    expect(save.bottom).toBeLessThan(height);
    const body = sheet.locator('[data-slot=sheet-body]');
    expect(await body.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
    expect((await boxOf(body)).bottom).toBeLessThanOrEqual(save.top);
  });

/**
 * Wealthfolio's default font and field height, in place of the test page's. What fits depends on
 * them, and "monospace" is a different font, with other widths, from one computer to the next.
 */
async function usualTheme(page: Page) {
  await page.addStyleTag({
    content:
      ":root { --spacing-input-height: 2.5rem !important } body { font-family: 'Inter Variable' !important }",
  });
  await page.evaluate(() => document.fonts.load("14px 'Inter Variable'"));
  expect(await page.evaluate(() => document.fonts.check("14px 'Inter Variable'"))).toBe(true);
}

// Partly reinvested, it has the question about its two parts as well.
for (const [what, path, height, franked] of [
  ['a company dividend', '/', 730, '70'],
  ['one partly reinvested', '/?reinvested', 740, '135.10'],
] as const)
  test(`${what} fits a laptop window without scrolling`, async ({ page }) => {
    await page.setViewportSize({ width: 1536, height });
    const sheet = await openPayment(page, { path });
    await usualTheme(page);
    await sheet.getByLabel('Franked amount', { exact: true }).fill(franked);
    // As its row in the list says: the year's related payments question has no answer here.
    await expect(sheet.getByText('Needs review')).toBeVisible();
    const over = await sheet
      .locator('[data-slot=sheet-body]')
      .evaluate((el) => el.scrollHeight - el.clientHeight);
    expect(over).toBeLessThanOrEqual(0);
  });

test("a sale's Parcels sold looks like a button, fits a laptop window, and its ticker opens the same sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1536, height: 730 });
  await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
  await page.goto('/');
  await page.getByRole('button', { name: 'I agree' }).click();
  await page.getByRole('tab', { name: 'Capital gains', exact: true }).click();
  await usualTheme(page);
  const button = page.getByRole('button', { name: 'Parcels sold', exact: true });
  await expect(button).toBeVisible();
  const border = await button.evaluate((el) => {
    const s = getComputedStyle(el);
    return { width: parseFloat(s.borderTopWidth), style: s.borderTopStyle };
  });
  expect(border).toEqual({ width: 1, style: 'solid' });
  // Nothing to scroll sideways for: the button is in sight, in every box around it.
  const over = await button.evaluate((el) => {
    let most = 0;
    for (let e = el.parentElement; e; e = e.parentElement)
      if (e !== document.documentElement) most = Math.max(most, e.scrollWidth - e.clientWidth);
    return most;
  });
  expect(over).toBeLessThanOrEqual(1);

  const choice = page.getByLabel('Parcels for this sale', { exact: true });
  await button.click();
  await expect(choice).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(choice).toHaveCount(0);
  await page.getByRole('button', { name: /^CO sold 2025-09-10: parcels sold$/ }).click();
  await expect(choice).toBeVisible();
});

test('on a phone, a choice opens over the sheet and comes back to it', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  const sheet = await openPayment(page);
  const registry = sheet.getByLabel('Share registry', { exact: true });
  await registry.click();
  await page.getByRole('option', { name: 'Automic' }).click();
  await expect(registry).toHaveText('Automic');
  await expect(sheet.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  // And can be cleared again.
  await registry.click();
  await page.getByRole('option', { name: 'Not set' }).click();
  await expect(registry).toHaveText('Not set');
});

// A phone on its side, or with its keyboard open.
for (const [width, height] of [
  [667, 375],
  [375, 260],
] as const)
  test(`on a short screen (${width} x ${height}), fields and Save can still be reached`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 700 });
    const sheet = await openPayment(page);
    // As long as the opening parcels sheet's.
    await sheet
      .locator('[data-slot=sheet-description]')
      .evaluate((el) => (el.textContent = 'Enter when each parcel was bought. '.repeat(7)));
    await page.setViewportSize({ width, height });
    const body = sheet.locator('[data-slot=sheet-body]');
    await expect.poll(async () => (await boxOf(body)).height).toBeGreaterThan(150);
    for (const el of [
      sheet.getByLabel('Unfranked amount', { exact: true }),
      sheet.getByRole('button', { name: 'Save', exact: true }),
    ]) {
      await el.scrollIntoViewIfNeeded();
      await expect(el).toBeInViewport({ ratio: 1 });
    }
  });

for (const [size, width, height] of [
  ['wide', 1280, 800],
  ['phone', 390, 844],
] as const) {
  test(`a return of capital is resolved in a sheet like the others (${size})`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
    await page.goto('/?returned');
    await page.getByRole('button', { name: 'I agree' }).click();
    const inbox = page.getByRole('button', { name: /^Needs data/ });
    await inbox.click();
    const kind = page.getByRole('button', { name: /Returns of capital needing a record date/ });
    await kind.click();
    await page.getByRole('button', { name: 'Enter record date' }).click();
    const sheet = page.getByRole('dialog', { name: /^CO · return of capital paid/ });
    await expect(sheet).toBeVisible();
    await sheet.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
    // As wide as Wealthfolio's activity editor, or the whole phone, with nothing past its edges.
    expect((await boxOf(sheet)).right).toBeCloseTo(width, 0);
    expect(await sheet.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
    const save = sheet.getByRole('button', { name: 'Save' });
    await expect(save).toBeDisabled();
    await expect(save).toBeInViewport();
    await sheet.getByRole('spinbutton', { name: /day/i }).click();
    await page.keyboard.type('31102025');
    await expect(save).toBeEnabled();
    await save.click();
    await expect(sheet).toBeHidden();
    await expect(kind).toHaveCount(0);
  });
}

for (const width of [1280, 900, 390])
  test(`a link in a sentence is no taller than its text (${width} wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('/');
    await page.getByRole('button', { name: 'I agree' }).click();
    // Wealthfolio's buttons are at least 44px tall in a window under 1024px.
    const link = await boxOf(page.getByRole('button', { name: 'Full notice' }));
    expect(link.height).toBeLessThan(24);
  });
