// @vitest-environment jsdom
// Record dates asked for where they are needed: the statement editor, the payment, the sale (design
// spec, "AMIT apportionment across parcels"), and statements not issued yet. Synthetic fixtures only.
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activityFingerprint } from '../../engine';
import { act, amma, buy, divAnn, etf, sell } from '../../engine/test-helpers';
import type { AnnotationStore } from '../../store/annotations';
import {
  clearDate,
  dateBox,
  dateIn,
  openItems,
  openView,
  renderWith,
  setDate,
} from '../shared/test-utils';

const pays = [
  act({ id: 'ui0', type: 'DIVIDEND', date: '2025-10-15', amount: 5 }),
  act({ id: 'ui1', type: 'DIVIDEND', date: '2026-01-16', amount: 5 }),
];
const held = buy('2025-01-10', 100, 10);
const bought = buy('2025-12-01', 100, 10);
const withStatement =
  (amit: { shortfall?: number } = { shortfall: 30 }) =>
  async (s: AnnotationStore) => {
    await s.saveAssetDefaults(etf);
    await s.save(amma(pays, { amit }), 2026);
  };
const openStatement = async () => {
  await openView('Tax statements');
  fireEvent.click(await screen.findByRole('button', { name: 'Open' }));
  await screen.findByText('Payments this statement covers');
};
const recordDate = (paid: string) => dateBox(`Record date - required, paid ${paid}`);
/** What the form says about record dates, above the payments. */
const message = () =>
  screen.getByText(/^(Your units changed during|No record dates needed)/).textContent;
const ASKS =
  'Your units changed during FY 2025/26, so the cost base change is shared between your parcels by the units held at each record date. Enter the record date from each payment advice. You can save without them, but the cost base change stays Needs review until they are entered.';
const USED =
  'Your units changed during FY 2025/26, so these record dates are used to share the cost base change between your parcels.';
const saveButton = () => screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;

describe('the statement editor', () => {
  it('asks for every ticked payment’s record date, and saves them without losing its other details', async () => {
    const { store } = await renderWith([held, bought, ...pays], async (s) => {
      await withStatement()(s);
      await s.save(
        divAnn('ui0', { fingerprint: activityFingerprint(pays[0]!), notes: 'Keep me' }),
        2026,
      );
    });
    await openStatement();
    await setDate(recordDate('2025-10-15'), '2025-10-01');
    await setDate(recordDate('2026-01-16'), '2026-01-02');
    fireEvent.click(saveButton());
    await waitFor(async () => {
      const saved = (await store.loadAll()).filter((a) => a.kind === 'dividend');
      expect(saved).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            activityId: 'ui0',
            recordDate: '2025-10-01',
            notes: 'Keep me',
          }),
          expect.objectContaining({ activityId: 'ui1', recordDate: '2026-01-02' }),
        ]),
      );
    });
  });

  it('can be saved without them, but not with a date that can’t be right', async () => {
    await renderWith([held, bought, ...pays], withStatement());
    await openStatement();
    expect(saveButton().disabled).toBe(false);
    await setDate(recordDate('2025-10-15'), '2025-10-20');
    expect(screen.getByText('The record date can’t be after the payment date.')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    await setDate(recordDate('2025-10-15'), '0205-10-01');
    expect(screen.getByText('Check the year.')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    // Half cleared: the date before isn't quietly kept.
    await setDate(recordDate('2025-10-15'), '2025-10-01');
    expect(saveButton().disabled).toBe(false);
    await clearDate(recordDate('2025-10-15'), ['day']);
    expect(saveButton().disabled).toBe(true);
  });

  it('can’t be saved with a year no payment’s details accept, however close to the payment', async () => {
    const early = act({ id: 'early', type: 'DIVIDEND', date: '1900-01-05', amount: 5 });
    await renderWith([buy('1899-08-01', 100, 10), early], async (s) => {
      await s.saveAssetDefaults(etf);
      await s.save(amma([early], { fy: 1900, amit: { shortfall: 30 } }), 1900);
    });
    await openStatement();
    await setDate(recordDate('1900-01-05'), '1899-12-31');
    expect(screen.getByText('Check the year.')).toBeTruthy();
    expect(saveButton().disabled).toBe(true);
    await setDate(recordDate('1900-01-05'), '1900-01-02');
    expect(saveButton().disabled).toBe(false);
  });

  it('dates half typed when their boxes are hidden are blank when shown again, and don’t stop Save', async () => {
    await renderWith([held, bought, ...pays], withStatement());
    await openStatement();
    await setDate(recordDate('2026-01-16'), '2025-12-03');
    const exDate = () => dateBox('Ex-distribution date, paid 2026-01-16');
    await setDate(exDate(), '2025-12-02');
    await clearDate(exDate(), ['day']);
    await clearDate(recordDate('2026-01-16'), ['day']);
    expect(saveButton().disabled).toBe(true);
    const shortfall = screen.getByLabelText(/shortfall/i);
    fireEvent.change(shortfall, { target: { value: '' } });
    expect(screen.queryByRole('group', { name: /^Record date/ })).toBeNull();
    fireEvent.change(shortfall, { target: { value: '30' } });
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    expect(dateIn(recordDate('2026-01-16'))).toBe('');
  });

  it('saves what the form shows when an earlier Save failed partway', async () => {
    const { store } = await renderWith([held, bought, ...pays], withStatement());
    await openStatement();
    const save = store.save.bind(store);
    vi.spyOn(store, 'save').mockRejectedValueOnce(new Error('Disk full')).mockImplementation(save);
    await setDate(recordDate('2025-10-15'), '2025-10-01');
    fireEvent.click(saveButton());
    expect(await screen.findByText(/Disk full/)).toBeTruthy();
    await setDate(recordDate('2025-10-15'), '');
    fireEvent.click(saveButton());
    await screen.findByRole('button', { name: 'Open' });
    const saved = (await store.loadAll()).find((a) => a.kind === 'dividend')!;
    expect(saved).not.toHaveProperty('recordDate');
  });

  it('saves what the form shows when an earlier Save stored a date and then failed', async () => {
    const { store } = await renderWith([held, bought, ...pays], withStatement());
    await openStatement();
    const update = store.updateDividend.bind(store);
    vi.spyOn(store, 'updateDividend')
      .mockImplementationOnce(async (...args) => {
        await update(...args);
        throw new Error('Clean-up failed');
      })
      .mockImplementation(update);
    await setDate(recordDate('2025-10-15'), '2025-10-01');
    fireEvent.click(saveButton());
    expect(await screen.findByText(/Clean-up failed/)).toBeTruthy();
    await setDate(recordDate('2025-10-15'), '');
    fireEvent.click(saveButton());
    await screen.findByRole('button', { name: 'Open' });
    const saved = (await store.loadAll()).find((a) => a.kind === 'dividend')!;
    expect(saved).not.toHaveProperty('recordDate');
  });

  it('asks for the date of a payment not ticked that counts in the year anyway (s 104-107B)', async () => {
    const { store } = await renderWith([held, bought, ...pays], async (s) => {
      await s.saveAssetDefaults(etf);
      await s.save(amma([pays[1]!], { amit: { shortfall: 30 } }), 2026);
    });
    await openStatement();
    expect(
      screen.getByText(/Not ticked, but by its own dates it counts in FY 2025\/26/),
    ).toBeTruthy();
    await setDate(recordDate('2025-10-15'), '2025-10-01');
    await setDate(recordDate('2026-01-16'), '2026-01-02');
    fireEvent.click(saveButton());
    await screen.findByRole('button', { name: 'Open' });
    const all = await store.loadAll();
    expect(all.filter((a) => a.kind === 'dividend' && a.recordDate)).toHaveLength(2);
    // Still covers only the one ticked.
    expect(all.find((a) => a.kind === 'distribution')!.payments).toHaveLength(1);
  });

  it('says no record dates are needed when units never changed', async () => {
    await renderWith([held, ...pays], withStatement());
    await openStatement();
    expect(message()).toBe(
      'No record dates needed: you held the same units all through FY 2025/26, so the cost base change is shared the same way whatever the dates were.',
    );
    expect(screen.queryByRole('group', { name: /^Record date/ })).toBeNull();
  });

  it('follows an unticked payment to the year its typed record date puts it in', async () => {
    // Paid in July with no dates saved, it is taken as the June period's.
    const july = act({ id: 'july', type: 'DIVIDEND', date: '2026-07-20', amount: 5 });
    const { store } = await renderWith([held, bought, july], async (s) => {
      await s.saveAssetDefaults(etf);
      await s.save(amma([], { amit: { shortfall: 30 } }), 2026);
    });
    await openStatement();
    const type = (value: string) => setDate(recordDate('2026-07-20'), value);
    expect(
      screen.getByText(/Not ticked, but by its own dates it counts in FY 2025\/26/),
    ).toBeTruthy();
    await type('2026-06-30');
    expect(message()).toBe(USED);
    await type('2026-07-16');
    expect(screen.getByText(/By these dates it counts in FY 2026\/27/)).toBeTruthy();
    expect(message()).toBe(ASKS);
    // Its boxes stay, and what was typed is saved.
    expect(dateIn(recordDate('2026-07-20'))).toBe('2026-07-16');
    fireEvent.click(saveButton());
    await screen.findByRole('button', { name: 'Open' });
    expect((await store.loadAll()).find((a) => a.kind === 'dividend')).toMatchObject({
      recordDate: '2026-07-16',
    });
  });

  it('never stores an impossible pair when a payment’s other date changed meanwhile', async () => {
    const details = (exDate: string) =>
      divAnn('ui0', {
        fingerprint: activityFingerprint(pays[0]!),
        recordDate: '2025-10-02',
        exDate,
      });
    const { store } = await renderWith([held, bought, ...pays], async (s) => {
      await withStatement()(s);
      await s.save(details('2025-09-20'), 2026);
    });
    const stored = async () => {
      const { recordDate, exDate } = (await store.loadAll()).find((a) => a.kind === 'dividend')!;
      return { recordDate, exDate };
    };
    await openStatement();
    // On another device, the ex-date moves after the record date typed here.
    await store.save(details('2025-10-01'), 2026);
    await setDate(recordDate('2025-10-15'), '2025-09-25');
    fireEvent.click(saveButton());
    expect(await screen.findByText(/changed while this was open/)).toBeTruthy();
    expect(await stored()).toEqual({ recordDate: '2025-10-02', exDate: '2025-10-01' });
    // Saving again uses what the form shows.
    await waitFor(() => expect(saveButton().disabled).toBe(false));
    fireEvent.click(saveButton());
    await screen.findByRole('button', { name: 'Open' });
    expect(await stored()).toEqual({ recordDate: '2025-09-25', exDate: '2025-09-20' });
  });

  it('stops asking for record dates once the last one is entered, and asks again if one is cleared or can’t be right', async () => {
    await renderWith([held, bought, ...pays], withStatement());
    await openStatement();
    const type = (paid: string, value: string) => setDate(recordDate(paid), value);
    expect(message()).toBe(ASKS);
    await type('2025-10-15', '2025-10-01');
    expect(message()).toBe(ASKS);
    await type('2026-01-16', '2026-01-02');
    expect(message()).toBe(USED);
    await type('2026-01-16', '');
    expect(message()).toBe(ASKS);
    // After the payment, so it can't be right.
    await type('2026-01-16', '2026-01-20');
    expect(message()).toBe(ASKS);
  });

  it('counts an ex-date it needs as missing until it is entered', async () => {
    await renderWith([held, bought, ...pays], withStatement());
    await openStatement();
    await setDate(recordDate('2025-10-15'), '2025-10-01');
    // Units were bought two days before this record date.
    await setDate(recordDate('2026-01-16'), '2025-12-03');
    expect(message()).toBe(ASKS);
    const exDate = dateBox('Ex-distribution date, paid 2026-01-16');
    await setDate(exDate, '2025-12-02');
    expect(message()).toBe(USED);
    await setDate(exDate, '');
    expect(message()).toBe(ASKS);
  });

  it('asks for the ex-date only when units changed just before the record date', async () => {
    await renderWith([held, bought, ...pays], withStatement());
    await openStatement();
    await setDate(recordDate('2026-01-16'), '2026-01-02');
    expect(screen.queryByRole('group', { name: /^Ex-distribution date/ })).toBeNull();
    await setDate(recordDate('2026-01-16'), '2025-12-03');
    expect(dateBox('Ex-distribution date, paid 2026-01-16')).toBeTruthy();
  });

  it('offers the ex-date worked out from the record date, filled in only when chosen (ASX T+2 settlement)', async () => {
    await renderWith([held, bought, ...pays], withStatement());
    await openStatement();
    await setDate(recordDate('2025-10-15'), '2025-10-01');
    await setDate(recordDate('2026-01-16'), '2025-12-03');
    const exDate = dateBox('Ex-distribution date, paid 2026-01-16');
    expect(dateIn(exDate)).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Use 2025-12-02' }));
    expect(dateIn(exDate)).toBe('2025-12-02');
    expect(message()).toBe(USED);
    expect(screen.queryByRole('button', { name: /^Use / })).toBeNull();
  });
});

describe('what is waiting on a record date', () => {
  it('a payment offers the worked-out ex-date when units changed just before its record date', async () => {
    await renderWith([held, bought, ...pays], withStatement());
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    const row = (await screen.findByText('2026-01-16')).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Needs review' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Fix' }));
    await setDate(
      await screen.findByRole('group', { name: 'Record date - required' }),
      '2025-12-03',
    );
    const exDate = dateBox('Ex-distribution date - needed');
    expect(dateIn(exDate)).toBe('');
    fireEvent.click(screen.getByRole('button', { name: 'Use 2025-12-02' }));
    expect(dateIn(exDate)).toBe('2025-12-02');
  });

  it('a payment is Needs review, and its fix opens it with the record date required', async () => {
    await renderWith([held, bought, ...pays], withStatement());
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    const row = (await screen.findByText('2025-10-15')).closest('tr')!;
    expect(within(row).getByRole('button', { name: 'View statement' })).toBeTruthy();
    expect(within(row).queryByText('$0.00')).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Needs review' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Fix' }));
    const sheet = await screen.findByRole('dialog', { name: /paid 15 Oct 2025/ });
    const input = dateBox('Record date - required', sheet);
    expect(within(sheet).queryByText('Confirmed')).toBeNull();
    await setDate(input, '2025-10-01');
    expect(within(sheet).getByText('Confirmed')).toBeTruthy();
  });

  it('the statement stays Confirmed while its cost base change is Needs review', async () => {
    await renderWith([held, bought, ...pays], withStatement());
    await openView('Tax statements');
    const row = (await screen.findByRole('button', { name: 'Open' })).closest('tr')!;
    expect(within(row).getByText('Confirmed')).toBeTruthy();
    expect(within(row).getByRole('button', { name: 'Needs review' })).toBeTruthy();
  });

  it('a sale’s item in Needs data opens the statement, where every date is entered', async () => {
    const change = act({
      type: 'ADJUSTMENT',
      subtype: 'NOTIONAL_DISTRIBUTION',
      date: '2026-06-30',
      amount: 30,
    });
    // Sold within the year, all of it: no units are left at 30 June to take a share.
    await renderWith([held, sell('2026-02-16', 100, 12), ...pays, change], withStatement());
    await openItems('Sales waiting on record dates');
    fireEvent.click(await screen.findByRole('button', { name: 'Enter record dates' }));
    await screen.findByText('Payments this statement covers');
    expect(recordDate('2025-10-15')).toBeTruthy();
  });
});

describe('a payment whose year is being corrected', () => {
  it('needs a record date only if its new year does', async () => {
    await renderWith([held, bought, ...pays], async (s) => {
      await s.saveAssetDefaults(etf);
      await s.save(amma([pays[1]!], { amit: { shortfall: 30 } }), 2026);
    });
    fireEvent.click(await screen.findByRole('tab', { name: 'Income' }));
    const row = (await screen.findByText('2025-10-15')).closest('tr')!;
    fireEvent.click(within(row).getByRole('button', { name: 'Payment details' }));
    const sheet = await screen.findByRole('dialog', { name: /paid 15 Oct 2025/ });
    expect(dateBox('Record date - required', sheet)).toBeTruthy();
    await setDate(dateBox(/^Distribution period end/, sheet), '2025-06-30');
    expect(within(sheet).getByText('FY 2024/25')).toBeTruthy();
    expect(dateBox('Record date (not needed now)', sheet)).toBeTruthy();
  });
});

describe('a cost base change with no statement entered', () => {
  it('offers the payments, not a blank statement with nowhere to enter dates', async () => {
    const change = act({
      type: 'ADJUSTMENT',
      subtype: 'NOTIONAL_DISTRIBUTION',
      date: '2026-06-30',
      amount: 30,
    });
    await renderWith([held, sell('2026-02-16', 100, 12), ...pays, change], (s) =>
      s.saveAssetDefaults(etf),
    );
    await openItems('Trust distributions needing a record date');
    expect(screen.queryByRole('button', { name: 'Enter record dates' })).toBeNull();
  });
});

describe('an annual tax statement not issued yet (s 276-80)', () => {
  afterEach(() => void vi.useRealTimers());

  it('is shown as issued after 30 June, with nothing in Needs data asking for it', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T02:00:00Z'), toFake: ['Date'] });
    await renderWith([held, act({ type: 'DIVIDEND', date: '2026-10-20', amount: 5 })], (s) =>
      s.saveAssetDefaults(etf),
    );
    await openView('Tax statements');
    expect(await screen.findByText('Issued after 30 June 2027')).toBeTruthy();
    await openView('Needs data');
    expect(screen.queryByText('Annual tax statements (AMMA) not entered')).toBeNull();
  });
});
