// Tables and the toolbar line up (design spec, "Columns"), measured in a real browser, since jsdom
// lays nothing out.
import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, tab: string, view: string, path = '/') {
  await page.clock.setFixedTime(new Date('2026-12-21T01:00:00Z'));
  await page.goto(path);
  await page.getByRole('button', { name: 'I agree' }).click();
  await page.getByRole('tab', { name: tab, exact: true }).click();
  await page.getByRole('tab', { name: view, exact: true }).click();
  await expect(page.getByRole('table').first()).toBeVisible();
}

/** Each table's columns: where the heading's text starts and ends, and each cell's contents. */
const columns = (page: Page) =>
  page.evaluate(() => {
    const edges = (cell: Element) => {
      // A status or button by its outline, anything else by its text.
      const outlined = cell.matches('td') && cell.querySelector('[data-slot=badge], button');
      const range = document.createRange();
      const rects: DOMRect[] = [];
      if (outlined) rects.push(outlined.getBoundingClientRect());
      else {
        const texts = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
        while (texts.nextNode()) {
          range.selectNodeContents(texts.currentNode);
          rects.push(...range.getClientRects());
        }
      }
      if (rects.length === 0) return null;
      return {
        left: Math.min(...rects.map((r) => r.left)),
        right: Math.max(...rects.map((r) => r.right)),
      };
    };
    return [...document.querySelectorAll('table:not(.sr-only)')].map((table) =>
      [...table.querySelectorAll('thead th')].flatMap((th, i) => {
        const heading = edges(th);
        if (!heading) return [];
        const cells = [...table.querySelectorAll(`tbody td:nth-child(${i + 1})`)].flatMap(
          (td) => edges(td) ?? [],
        );
        const first = table.querySelector(`tbody td:nth-child(${i + 1})`)!;
        const inner = first.firstElementChild ?? first;
        const right = [first, inner].some((el) => getComputedStyle(el).textAlign === 'end');
        return [{ name: th.textContent!, heading, cells, right }];
      }),
    );
  });

for (const [tab, view, amount] of [
  ['Capital gains', 'Gains', 'Proceeds'],
  // Its heading has a help icon.
  ['Capital gains', 'Parcels', 'Cost base changes'],
  ['Income', 'Payments', 'Cash'],
  ['Income', 'Tax statements', 'Payments'],
] as const)
  test(`each heading lines up with what is under it (${view})`, async ({ page }) => {
    await open(page, tab, view);
    const all = (await columns(page)).flat();
    expect(all.find((c) => c.name === amount)?.right).toBe(true);
    for (const { name, heading, cells, right } of all)
      for (const cell of cells) {
        const edge = right ? 'right' : 'left';
        expect(Math.abs(cell[edge] - heading[edge]), `${name}, ${edge}`).toBeLessThan(2);
      }
  });

test('and with a Year column, for several years of payments', async ({ page }) => {
  await open(page, 'Income', 'Payments', '/?trusts=2');
  await page.getByRole('button', { name: /^Financial years/ }).click();
  await page.getByRole('menuitemcheckbox', { name: 'All years' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('cell', { name: 'FY 2026/27' })).toBeVisible();
  for (const { name, heading, cells, right } of (await columns(page)).flat())
    for (const cell of cells) {
      const edge = right ? 'right' : 'left';
      expect(Math.abs(cell[edge] - heading[edge]), `${name}, ${edge}`).toBeLessThan(2);
    }
});

for (const width of [1440, 800])
  test(`Tax statements' columns line up from holding to holding (${width} wide)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, 'Income', 'Tax statements', '/?trusts=2');
    await page.getByRole('button', { name: /^Financial years/ }).click();
    await page.getByRole('menuitemcheckbox', { name: 'All years' }).click();
    await page.keyboard.press('Escape');
    await expect(page.getByText('Issued after 30 June 2027')).toBeVisible();
    // The widest thing in its column.
    await expect(page.getByRole('button', { name: 'Draft cost base change' })).toBeVisible();
    const [first, second] = await columns(page);
    expect(first!.map((c) => c.name)).toEqual(second!.map((c) => c.name));
    first!.forEach((c, i) => {
      expect(second![i]!.heading.left, c.name).toBeCloseTo(c.heading.left, 0);
      expect(second![i]!.heading.right, c.name).toBeCloseTo(c.heading.right, 0);
    });
    // Nothing is wider than its column.
    const spills = await page
      .locator('td, th')
      .evaluateAll((all) => all.filter((c) => c.scrollWidth > c.clientWidth).length);
    expect(spills).toBe(0);
  });

test('all of the help icon beside a heading on the right can be pressed', async ({ page }) => {
  await open(page, 'Capital gains', 'Parcels');
  const icon = page.getByRole('button', { name: 'About Cost base changes' });
  const { width, height } = (await icon.boundingBox())!;
  for (const x of [1, width / 2, width - 1])
    // Fails when something else is on top there.
    await icon.click({ trial: true, position: { x, y: height / 2 }, timeout: 2000 });
});

for (const width of [1440, 900])
  test(`the toolbar's controls share one height (${width} wide)`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, 'Income', 'Payments', '/?taxpayers');
    const height = async (name: string | RegExp, role: 'combobox' | 'button') =>
      (await page.getByRole(role, { name }).first().boundingBox())!.height;
    const filter = await height('Account', 'button');
    expect(await height('Taxpayer', 'combobox')).toBeCloseTo(filter, 0);
    expect(await height(/^Financial years/, 'button')).toBeCloseTo(filter, 0);
    await page.getByRole('tab', { name: 'Capital gains', exact: true }).click();
    expect(await height('Financial year', 'combobox')).toBeCloseTo(filter, 0);
  });
