// @vitest-environment jsdom
// The statement form follows the fund's own statement (design spec, "AMMA statements").
// Made-up figures in each fund's layout (CLAUDE.md, "Data privacy").
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { foreignTotalMissing, STATEMENT_LABELS } from '../../engine';
import { ISSUER_OPTIONS, nameOf } from '../shared/options';
import { renderApp, select, selected } from '../shared/test-utils';
import { parseSum, sumOk } from './statement-form';
import { ALL_FIELDS, fieldsOf, type FormField, layoutFor } from './statement-layouts';

const issuedBy = (id: string) => select(/^Issued by/, nameOf(ISSUER_OPTIONS, id)!);
const box = (label: RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: RegExp, value: string) => fireEvent.change(box(label), { target: { value } });
/** The boxes in page order, by the label in front of each. */
const codes = () =>
  [...document.querySelectorAll('label[for^="au-st-"] .font-mono')].map((e) => e.textContent);

describe('the layouts', () => {
  it.each(['ishares', 'betashares', 'vanguard', 'other'])('%s has each box once', (issuer) => {
    const fields = fieldsOf(layoutFor(issuer));
    expect(new Set(fields).size).toBe(fields.length);
  });

  it.each(['ishares', 'betashares', 'vanguard', 'other'])(
    '%s has a box for every tax return label, so none on the statement is left out',
    (issuer) => {
      for (const label of STATEMENT_LABELS) expect(fieldsOf(layoutFor(issuer))).toContain(label);
    },
  );

  it('the total foreign income is needed for just the funds whose own layout has its box', () => {
    for (const { value: issuer } of ISSUER_OPTIONS) {
      const own = layoutFor(issuer) !== layoutFor('');
      expect([issuer, foreignTotalMissing({ labels: { '20E': 5 } }, issuer)]).toEqual([
        issuer,
        own && fieldsOf(layoutFor(issuer)).includes('foreignTotal'),
      ]);
    }
  });

  it('the general layout has every box, and is used for a fund with none of its own', () => {
    expect(layoutFor('')).toBe(layoutFor('vaneck'));
    // A restored backup can name anything, a word every object has included.
    expect(layoutFor('constructor')).toBe(layoutFor(''));
    const all = ALL_FIELDS.map((l) => l.field);
    for (const label of STATEMENT_LABELS) expect(all).toContain(label);
    for (const issuer of ['ishares', 'betashares', 'vanguard'])
      for (const f of fieldsOf(layoutFor(issuer))) expect(all).toContain(f);
  });
});

describe('choosing who issued the statement', () => {
  it('puts the boxes in the order and wording of that fund’s statement', async () => {
    await renderApp();
    await issuedBy('betashares');
    expect(codes()).toEqual('13U 13C 13Q 13R 13A 18A 18H 19K 20E 20M 20F 20O'.split(' '));
    expect(box(/^Gross cash distribution/)).toBeTruthy();
    expect(screen.queryByLabelText(/Cash Distribution column/)).toBeNull();
    expect(screen.queryByLabelText(/Attribution column/)).toBeNull();
    expect(screen.getByText(/“Other non-attributable amounts” and the total/)).toBeTruthy();
    await issuedBy('ishares');
    expect(codes()).toEqual('13U 13C 13Q 13R 13A 18A 18H 20E 20M 20O 20F 19K'.split(' '));
    expect(box(/^Gross amount - Cash Distribution column/)).toBeTruthy();
    await issuedBy('vanguard');
    // Not on every Vanguard statement, but some funds may have it.
    expect(box(/^20F.*\(if shown\)/)).toBeTruthy();
  });

  it('a Betashares statement with an NZ franking credit can be fully checked', async () => {
    await renderApp();
    await issuedBy('betashares');
    for (const [label, value] of [
      [/^13U/, '10'],
      [/^13C/, '5'],
      [/^13Q/, '2'],
      [/^18A/, '2'],
      [/^18H/, '4'],
      [/^20E/, '3'],
      [/^20F/, '1'],
      [/^20O/, '1'],
      [/^Capital gains - Discounted method/, '4'],
      [/^Gross cash distribution/, '12'],
      [/^Net cash distribution/, '12'],
      [/shortfall/, '7'],
    ] as const)
      type(label, value);
    // The only thing left is a figure Betashares prints, not an attribution total it doesn't.
    expect(screen.getByRole('button', { name: /^20F against/ }).textContent).toMatch(
      /: enter the total foreign income\.$/,
    );
    expect(screen.queryByText(/attribution total/i)).toBeNull();
    type(/^Total foreign income/, '4');
    expect(screen.getByText('✓ The figures add up')).toBeTruthy();
    expect(screen.queryByText('Not checked')).toBeNull();
    // Only the payments are off: no box is red, so none is pointed to.
    fireEvent.click(screen.getByRole('checkbox', { name: /Paid 2025-10-15/ }));
    expect(screen.getByText('Some figures don’t add up')).toBeTruthy();
    expect(screen.queryByText(/marked in red/)).toBeNull();
  });

  it('20E typed as the total foreign income marks only that box, says why, and clears once corrected', async () => {
    await renderApp();
    await issuedBy('betashares');
    for (const [label, value] of [
      [/^13U/, '100'],
      [/^13C/, '500'],
      [/^13Q/, '150'],
      [/^18A/, '20'],
      [/^18H/, '40'],
      [/^20E/, '30'],
      [/^20M/, '30'],
      [/^20F/, '2'],
      [/^20O/, '5'],
      [/^Capital gains - Discounted method/, '40'],
      [/^Gross cash distribution/, '530'],
      [/excess/, '15'],
      [/^Total foreign income/, '30'],
    ] as const)
      type(label, value);
    const marked = () => [...document.querySelectorAll('[aria-invalid="true"]')].map((e) => e.id);
    expect(marked()).toEqual(['au-st-foreignTotal']);
    expect(screen.getByText(/looks like it leaves out 20F/).textContent).toBe(
      '✗ Total foreign income looks like it leaves out 20F. Use the statement’s Total foreign income line: expected $32.00, got $30.00.',
    );
    expect(screen.getByText(/includes the New Zealand franking credit, not/)).toBeTruthy();
    type(/^Total foreign income/, '32');
    expect(marked()).toEqual([]);
    expect(screen.queryByText(/looks like it leaves out 20F/)).toBeNull();
    expect(screen.queryByText(/marked in red/)).toBeNull();
  });

  it.each(['ishares', 'betashares'])(
    'an amount at any of 19K, 20E, 20M, 20O and 20F asks for the total foreign income (%s)',
    async (issuer) => {
      await renderApp();
      await issuedBy(issuer);
      const asked = () =>
        screen.queryByRole('button', { name: /^✗ Enter the Total foreign income/ });
      for (const label of [/^19K/, /^20E/, /^20M/, /^20O/, /^20F/]) {
        expect(asked()).toBeNull();
        type(label, '2');
        expect(asked()).toBeTruthy();
        type(/^Total foreign income/i, '2');
        expect(asked()).toBeNull();
        type(/^Total foreign income/i, '');
        type(label, '');
      }
    },
  );

  it.each(['ishares', 'betashares'])(
    '%s says what to enter as the total foreign income when an older statement has no such line',
    async (issuer) => {
      await renderApp();
      await issuedBy(issuer);
      expect(
        screen.getByText(
          /If there is no total line, add up the lines under “Foreign income” in Part B\.$/,
        ),
      ).toBeTruthy();
    },
  );

  it('foreign income with no total entered asks for it, until it is entered or isn’t needed', async () => {
    await renderApp();
    await issuedBy('ishares');
    const asked = () => screen.queryByRole('button', { name: /^✗ Enter the Total foreign income/ });
    type(/^20O/, '0');
    expect(asked()).toBeNull();
    type(/^20E/, '40');
    expect(asked()).toBeTruthy();
    expect(screen.getByText('A figure is missing')).toBeTruthy();
    expect(screen.getByText(/You can still save/).textContent).toContain('Needs review');
    // Red as soon as it is asked for, label too, like a figure that fails a check.
    const total = box(/^Total Foreign income/);
    const red = () => total.classList.contains('border-destructive');
    expect(red()).toBe(true);
    expect(total.getAttribute('aria-invalid')).toBe('true');
    expect(document.querySelector('label[for="au-st-foreignTotal"]')!.className).toContain(
      'text-destructive',
    );
    fireEvent.click(asked()!);
    expect(document.activeElement).toBe(total);
    type(/^Total Foreign income/, '40');
    expect(asked()).toBeNull();
    expect(red()).toBe(false);
    type(/^Total Foreign income/, '');
    expect(asked()).toBeTruthy();
    await issuedBy('vanguard');
    expect(asked()).toBeNull();
  });

  it('a fund that is cleared stays cleared once saved, so its total is no longer asked for', async () => {
    const store = await renderApp();
    const saveAndReopen = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
      await screen.findByText(/annual tax statement · year ended 30 June 2026/);
    };
    await issuedBy('ishares');
    type(/^20E/, '12');
    type(/^Net cash distribution/i, '12');
    await saveAndReopen();
    expect(selected(/^Issued by/)).toBe(nameOf(ISSUER_OPTIONS, 'ishares'));
    await select(/^Issued by/, 'Choose…');
    await saveAndReopen();
    expect(selected(/^Issued by/)).toBe('Choose…');
    expect(screen.queryByRole('button', { name: /^✗ Enter the Total foreign/ })).toBeNull();
    expect((await store.loadAssetDefaults()).find((d) => d.assetId === 'ETF')).toEqual({
      assetId: 'ETF',
      structure: 'etf_amit',
    });
  });

  it('a fund chosen elsewhere while the form is open is kept, unless one is chosen on the form', async () => {
    const store = await renderApp();
    const saved = async () =>
      (await store.loadAssetDefaults()).find((d) => d.assetId === 'ETF')?.issuer;
    type(/^13U/, '12');
    await store.updateAssetDefaults('ETF', { issuer: 'ishares' });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    await screen.findByText(/annual tax statement · year ended 30 June 2026/);
    expect(await saved()).toBe('ishares');

    await store.updateAssetDefaults('ETF', { issuer: 'vanguard' });
    await issuedBy('betashares');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Open' });
    expect(await saved()).toBe('betashares');
  });

  it('never loses or hides a figure the new layout has no box for', async () => {
    await renderApp();
    await issuedBy('betashares');
    type(/^13U/, '5');
    type(/^Net exempt income/, '7');
    expect(screen.queryByText('Other figures entered')).toBeNull();
    await issuedBy('vanguard');
    expect(screen.getByText('Other figures entered')).toBeTruthy();
    expect(box(/^Net exempt income/).value).toBe('7');
    expect(box(/^13U/).value).toBe('5');
    // Clearing it doesn't take the box away while it is being retyped.
    type(/^Net exempt income/, '');
    type(/^Net exempt income/, '8');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    await screen.findByText('Other figures entered');
    // Remembered for the holding.
    expect(selected(/^Issued by/)).toBe('Vanguard');
    expect(box(/^Net exempt income/).value).toBe('8');
  });
});

describe('moving between funds keeps every value', () => {
  const FUNDS = ['vanguard', 'other', 'betashares', 'ishares'] as const;
  /** Every move there is between the four, in one trip from the first and back to it. */
  const everyMove = (first: string) => {
    const [a, b, c, d] = [first, ...FUNDS.filter((f) => f !== first)] as [
      string,
      string,
      string,
      string,
    ];
    return [a, b, a, c, a, d, b, c, b, d, c, d, a];
  };
  /** A different value for every box, with a 0 and a sum among them. */
  const VALUES = Object.fromEntries(
    ALL_FIELDS.map(({ field }, i) => [field, `${100 + i}.${10 + i}`]),
  ) as Record<FormField, string>;
  VALUES['13R'] = '0';
  VALUES.otherMethod = '1.50 + 2.25';

  /** The amount boxes, not the date or the payments' tick boxes. */
  const inputs = () => [
    ...document.querySelectorAll<HTMLInputElement>('input[id^="au-st-"][inputmode]'),
  ];
  /** What the filled boxes on the page hold, by figure. One shown twice would be two entries. */
  const filled = () =>
    inputs()
      .filter((e) => e.value !== '')
      .map((e) => [e.id.replace('au-st-', ''), e.value])
      .sort();
  const fill = (fields: FormField[]) => {
    for (const f of fields)
      fireEvent.change(document.getElementById(`au-st-${f}`)!, { target: { value: VALUES[f] } });
    return fields.map((f) => [f, VALUES[f]]).sort();
  };
  /** Each check with its result and the amounts it compares. */
  const results = () => screen.getAllByText(/^[✓✗] .* = /).map((e) => e.textContent);
  const saved = async (store: Awaited<ReturnType<typeof renderApp>>) => {
    const s = (await store.loadAll()).find((a) => a.kind === 'distribution')!;
    return { ...s, updatedAt: '' };
  };
  const save = async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByRole('button', { name: 'Open' });
  };

  it('the trip covers all 12 moves', () => {
    for (const first of FUNDS) {
      const trip = everyMove(first);
      expect(new Set(trip.slice(1).map((to, i) => `${trip[i]} to ${to}`)).size).toBe(12);
    }
  });

  it.each(FUNDS)(
    'entered on %s: every box, check result and saved figure is the same after every move',
    async (first) => {
      const store = await renderApp();
      await issuedBy(first);
      const entered = fill(fieldsOf(layoutFor(first)));
      expect(filled()).toEqual(entered);
      const before = results();
      expect(before.length).toBeGreaterThan(0);
      for (const fund of everyMove(first)) {
        await issuedBy(fund);
        // Nothing lost or altered, nothing filled in that wasn't typed, nothing shown twice.
        expect(filled()).toEqual(entered);
        expect(results()).toEqual(before);
      }
      await save();
      const s = await saved(store);
      if (s.kind !== 'distribution') throw new Error('not a statement');
      const { labels, capitalGains, cash, amit, nane, exemptIncome, foreignTotal } = s;
      const { discountedShownAs: _, ...gains } = capitalGains;
      const kept = {
        ...labels,
        ...gains,
        ...cash,
        ...amit,
        nane,
        exemptIncome,
        foreignTotal,
        attributionTotal: s.attributionTotal,
      };
      expect(kept).toEqual(Object.fromEntries(entered.map(([f, v]) => [f, parseSum(v!)])));
    },
  );

  it.each(FUNDS)(
    'a saved statement reopened and saved under %s has the same figures',
    async (fund) => {
      const store = await renderApp();
      await issuedBy('other');
      fill(fieldsOf(layoutFor('other')));
      await save();
      const before = await saved(store);
      fireEvent.click(screen.getByRole('button', { name: 'Open' }));
      await screen.findByText(/annual tax statement · year ended 30 June 2026/);
      const shown = filled();
      expect(shown).toHaveLength(ALL_FIELDS.length);
      await issuedBy(fund);
      expect(filled()).toEqual(shown);
      await save();
      expect(await saved(store)).toEqual(before);
    },
  );
});

describe('adding lines up in a box', () => {
  it('joins amounts with +, shows the total and saves it', async () => {
    await renderApp();
    type(/^Discounted capital gains/, '1.50 + 2.25');
    expect(screen.getByText('$3.75').closest('p')!.textContent).toBe('= $3.75');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
    await screen.findByText(/annual tax statement · year ended 30 June 2026/);
    expect(box(/^Discounted capital gains/).value).toBe('3.75');
  });

  it('accepts only amounts of zero or more, ignoring a + with nothing after it yet', () => {
    expect([parseSum('0.1 + 0.2'), parseSum('$1,000 + 5'), parseSum('1.50 +')]).toEqual([
      0.3, 1005, 1.5,
    ]);
    expect(parseSum('')).toBeUndefined();
    // One amount is kept as it is: opening and saving a statement changes no figure.
    expect(parseSum('123.456')).toBe(123.456);
    for (const ok of ['', '5', '1.50 +', '1+2+3']) expect(sumOk(ok)).toBe(true);
    for (const bad of ['-5', '1 + -2', '+ 2', '1 ++ 2', '1 + x', '+'])
      expect(sumOk(bad)).toBe(false);
  });
});
