// @vitest-environment jsdom
// What the payment editor says when a dividend's amounts don't add up (design spec, "Franking
// credits and dividends"). Synthetic fixtures only.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { DividendAnnotation } from '../../engine';
import { activityFingerprint } from '../../engine';
import { act as activity, divAnn } from '../../engine/test-helpers';
import { noRelatedPayments, renderWith } from '../shared/test-utils';

const paid = activity({ id: 'div', type: 'DIVIDEND', date: '2025-09-26', amount: 65.34 });
const saved = (extra: Partial<DividendAnnotation>) =>
  divAnn('div', {
    fingerprint: activityFingerprint(paid),
    frankingCreditAud: undefined,
    ...extra,
  });

// The year's related payments question is answered, so only the amounts decide the status.
const open = async (ann?: DividendAnnotation) => {
  const { store } = await renderWith([paid], async (s) => {
    await noRelatedPayments(s);
    await s.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
    if (ann) await s.save(ann, 2026);
  });
  fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  await screen.findByLabelText('Franked amount');
  return store;
};
const box = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const type = (name: string, value: string) => fireEvent.change(box(name), { target: { value } });
const outline = (name: string) =>
  box(name)
    .className.split(' ')
    .filter((c) => c === 'border-warning' || c === 'border-destructive')[0] ?? null;
const label = (name: string) => screen.getByText(name, { selector: 'label' }).className;
const sheet = () => screen.getByRole('dialog', { name: /· paid/ });
const status = (name: string) => within(sheet()).queryAllByText(name).length > 0;
const save = () => screen.getByRole<HTMLButtonElement>('button', { name: 'Save' });

describe('franked and unfranked amounts in the payment editor', () => {
  it('nothing entered yet: nothing is outlined', async () => {
    await open();
    for (const name of ['Franked amount', 'Unfranked amount', 'Franking credit'])
      expect(outline(name)).toBeNull();
  });

  it('franked too low and unfranked blank: the blank box is amber, never Confirmed, and it saves', async () => {
    const store = await open();
    type('Franked amount', '18.5');
    expect(outline('Unfranked amount')).toBe('border-warning');
    expect(label('Unfranked amount')).toContain('text-warning');
    expect(outline('Franked amount')).toBeNull();
    expect(sheet().textContent).toContain(
      'These should come to $65.34, but come to $18.50 ($46.84 short).',
    );
    expect(status('Confirmed')).toBe(false);
    expect(save().disabled).toBe(false);
    fireEvent.click(save());
    await waitFor(async () =>
      expect((await store.loadAll()).find((a) => a.kind === 'dividend')).toMatchObject({
        frankedAud: 18.5,
      }),
    );
  });

  it('both filled in but short: both are red, until they add up', async () => {
    await open();
    type('Franked amount', '18.5');
    type('Unfranked amount', '5');
    expect(outline('Franked amount')).toBe('border-destructive');
    expect(outline('Unfranked amount')).toBe('border-destructive');
    expect(status('Confirmed')).toBe(false);
    expect(save().disabled).toBe(false);
    type('Unfranked amount', '46.84');
    expect(outline('Franked amount')).toBeNull();
    expect(outline('Unfranked amount')).toBeNull();
    expect(status('Confirmed')).toBe(true);
  });

  it('franked is the whole payment: Confirmed with unfranked blank', async () => {
    await open();
    type('Franked amount', '65.34');
    expect(outline('Unfranked amount')).toBeNull();
    expect(status('Confirmed')).toBe(true);
  });

  it('franked too high: it is red, not the blank box', async () => {
    await open();
    type('Franked amount', '100');
    expect(outline('Franked amount')).toBe('border-destructive');
    expect(outline('Unfranked amount')).toBeNull();
  });

  it('text that isn’t an amount is red and can’t be saved', async () => {
    await open();
    type('Franked amount', '12x');
    expect(outline('Franked amount')).toBe('border-destructive');
    expect(save().disabled).toBe(true);
  });

  it('a credit that doesn’t fit the franked amount is red, with what is expected, and saves', async () => {
    await open();
    type('Franked amount', '65.34');
    type('Franking credit', '1');
    expect(outline('Franking credit')).toBe('border-destructive');
    expect(sheet().textContent).toContain('Expected $28.00 (30% rate) or $21.78 (25% rate).');
    expect(status('Confirmed')).toBe(false);
    expect(save().disabled).toBe(false);
    type('Franking credit', '28');
    expect(outline('Franking credit')).toBeNull();
    expect(status('Confirmed')).toBe(true);
  });
});

describe('what a screen reader says on a marked box', () => {
  const described = (name: string) =>
    (box(name).getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' ');
  it('includes what is wrong, while it is', async () => {
    await open();
    expect(box('Franked amount').getAttribute('aria-describedby')).toBeNull();
    type('Franked amount', '18.5');
    for (const name of ['Franked amount', 'Unfranked amount'])
      expect(described(name)).toContain('($46.84 short)');
    type('Franked amount', '65.34');
    expect(box('Unfranked amount').getAttribute('aria-describedby')).toBeNull();
    expect(described('Franking credit')).toBe('Blank: calculated.');
    type('Franking credit', '1');
    expect(described('Franking credit')).toContain('Expected $28.00');
  });
});

describe('a credit typed with the amounts left to the holding’s usual franking %', () => {
  it('is checked against that', async () => {
    await renderWith([paid], async (s) => {
      await noRelatedPayments(s);
      await s.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share', frankingPct: 1 });
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    await screen.findByLabelText('Franking credit');
    type('Franking credit', '280');
    expect(outline('Franking credit')).toBe('border-destructive');
    expect(status('Needs review')).toBe(true);
    type('Franking credit', '28');
    expect(outline('Franking credit')).toBeNull();
    expect(status('Estimated')).toBe(true);
  });
});

describe('a credit on a dividend from when a lower rate was 27.5%', () => {
  it('names the rate as such in the editor', async () => {
    const old = activity({ id: 'old', type: 'DIVIDEND', date: '2019-03-01', amount: 70 });
    await renderWith([old], async (s) => {
      await s.saveAssetDefaults({ assetId: 'VAS', structure: 'ordinary_share' });
    });
    fireEvent.click(await screen.findByRole('button', { name: /^Needs data/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Dividends without franking/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Fix' }));
    await screen.findByLabelText('Franked amount');
    type('Franked amount', '70');
    type('Franking credit', '25.55');
    expect(sheet().textContent).toContain('Expected $30.00 (30% rate) or $26.55 (27.5% rate).');
  });
});

describe('notes on a company dividend', () => {
  const more = () => screen.getByText(/^More:/).closest('details')!;
  it('are folded away until there is one', async () => {
    await open();
    expect(more().open).toBe(false);
    expect(more().contains(box('Notes'))).toBe(true);
  });
  it('show straight away when one is saved', async () => {
    await open(saved({ frankedAud: 65.34, notes: 'Rang the registry.' }));
    expect(more().open).toBe(true);
    expect(box('Notes').value).toBe('Rang the registry.');
  });
});
