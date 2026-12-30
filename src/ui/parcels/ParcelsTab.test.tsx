// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
// Parcels: explaining each parcel, and saved opening parcels.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { activityFingerprint, assignAccount, defaultSettings } from '../../engine';
import { act as activity, amma } from '../../engine/test-helpers';
import type { DataAdapter, PortfolioData } from '../../sdk/adapter';
import { atPhoneWidth, dateIn, openView, PHONE_ACTIVITIES, renderWith } from '../shared/test-utils';

describe('Parcels page explains each parcel (design spec, "Parcel management")', () => {
  it('a parcel bought in a foreign currency shows its cost in AUD and the rate used', async () => {
    const trade = activity({
      type: 'BUY',
      date: '2024-03-20',
      quantity: 100,
      unitPrice: 10,
      currency: 'USD',
      fxRate: 1.5,
      id: 'b1',
    });
    await renderWith([trade], undefined, {}, 'summary', {
      fx: {
        accountCurrency: { acc1: 'AUD' },
        rates: { USD: [{ date: '2024-03-20', rate: 1.51 }] },
      },
    });
    await openView('Parcels');
    const parcel = await screen.findByRole('button', { name: 'VAS bought 2024-03-20: details' });
    const row = parcel.closest('tr')!;
    expect(row.textContent).toContain('1,500.00');
    expect(row.textContent).toContain('Confirmed');
    fireEvent.click(parcel);
    expect(
      await screen.findByText(
        'Converted from USD at 1.5 Australian dollars, the rate saved on the trade.',
      ),
    ).toBeTruthy();
  });

  it('a parcel is Estimated because of its cost base change, and selecting it says why', async () => {
    await renderWith([
      activity({
        type: 'BUY',
        date: '2024-03-20',
        quantity: 100,
        unitPrice: 10,
        amount: 1000,
        id: 'b1',
      }),
      activity({
        type: 'ADJUSTMENT',
        subtype: 'RETURN_OF_CAPITAL',
        date: '2025-07-15',
        amount: 50,
        quantity: null,
        id: 'roc',
      }),
    ]);
    await openView('Parcels');
    expect(screen.getByText('Cost base changes')).toBeTruthy();
    const parcel = await screen.findByRole('button', { name: 'VAS bought 2024-03-20: details' });
    const row = parcel.closest('tr')!;
    expect(row.textContent).toContain('-$50.00');
    expect(row.textContent).toContain('Estimated');
    fireEvent.click(parcel);
    expect(await screen.findByText(/Bought on 2024-03-20 in Broker/)).toBeTruthy();
    expect(
      screen.getByText(/From Wealthfolio, in Australian dollars, with nothing missing/),
    ).toBeTruthy();
    expect(screen.getByText('2025-07-15: lowered by')).toBeTruthy();
    expect(screen.getByText(/shared by the units held on its date/)).toBeTruthy();
  });

  it('links to the purchase and the adjustment in Wealthfolio, and to the annual tax statement the adjustment matches', async () => {
    const opened: string[] = [];
    const pay = activity({
      type: 'DIVIDEND',
      date: '2025-10-15',
      assetId: 'ETF',
      symbol: 'ETF',
      amount: 12,
      id: 'pay',
    });
    await renderWith(
      [
        activity({
          type: 'BUY',
          date: '2025-01-10',
          assetId: 'ETF',
          symbol: 'ETF',
          quantity: 10,
          unitPrice: 50,
          amount: 500,
          fee: 0,
          id: 'b1',
        }),
        pay,
        activity({
          type: 'ADJUSTMENT',
          subtype: 'RETURN_OF_CAPITAL',
          date: '2026-06-30',
          assetId: 'ETF',
          symbol: 'ETF',
          amount: 3,
          quantity: null,
          id: 'adj',
        }),
      ],
      async (store) => {
        await store.saveAssetDefaults({ assetId: 'ETF', structure: 'etf_amit' });
        await store.save(
          {
            kind: 'distribution',
            accountId: 'acc1',
            assetId: 'ETF',
            fy: 2026,
            status: 'confirmed',
            updatedAt: '',
            labels: { '13U': 12 },
            capitalGains: { discountedShownAs: 'grossed_up' },
            cash: {},
            amit: { excess: 3 },
            payments: [{ activityId: pay.id, fingerprint: activityFingerprint(pay) }],
          },
          2026,
        );
      },
      { openActivity: async (id: string) => void opened.push(id) } as Partial<DataAdapter>,
    );
    await openView('Parcels');
    fireEvent.click(await screen.findByRole('button', { name: 'ETF bought 2025-01-10: details' }));
    expect(
      await screen.findByText(/AMIT cost base decrease, from the adjustment of 2026-06-30/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open the purchase in Wealthfolio' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open the adjustment in Wealthfolio' }));
    expect(opened).toEqual(['b1', 'adj']);
    fireEvent.click(screen.getByRole('button', { name: 'Open the annual tax statement' }));
    expect(await screen.findByText('Part A: tax return items')).toBeTruthy();
  });

  it('a return of capital that found the cost base already nil shows as lowered by $0.00, all of it a capital gain', async () => {
    await renderWith([
      activity({
        type: 'BUY',
        date: '2024-03-20',
        quantity: 10,
        unitPrice: 1,
        amount: 10,
        fee: 0,
        id: 'b1',
      }),
      activity({
        type: 'ADJUSTMENT',
        subtype: 'RETURN_OF_CAPITAL',
        date: '2025-07-15',
        amount: 10,
        quantity: null,
        id: 'roc1',
      }),
      activity({
        type: 'ADJUSTMENT',
        subtype: 'RETURN_OF_CAPITAL',
        date: '2025-09-15',
        amount: 5,
        quantity: null,
        id: 'roc2',
      }),
    ]);
    await openView('Parcels');
    fireEvent.click(await screen.findByRole('button', { name: 'VAS bought 2024-03-20: details' }));
    expect(await screen.findByText('2025-09-15: lowered by')).toBeTruthy();
    expect(screen.queryByText(/raised by/)).toBeNull();
    expect(screen.queryByText(/AMIT cost base increase/)).toBeNull();
    expect(
      screen.getByText(/The cost base was already nil, so all of it was a capital gain/),
    ).toBeTruthy();
  });

  it('a transfer in with no history says so, and its button opens the opening parcel form', async () => {
    await renderWith([
      activity({ type: 'TRANSFER_IN', date: '2025-08-01', quantity: 100, id: 'tin' }),
    ]);
    await openView('Parcels');
    const parcel = await screen.findByRole('button', { name: 'VAS bought 2025-08-01: details' });
    const row = parcel.closest('tr')!;
    expect(row.textContent).toContain('Needs review');
    fireEvent.click(parcel);
    expect(
      await screen.findByText(/Transferred in on 2025-08-01 with no purchase history/),
    ).toBeTruthy();
    expect(screen.getByText(/Transfer in with no history: add an opening parcel/)).toBeTruthy();
    expect(screen.getByText('None since it was bought.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add opening parcels' }));
    expect(await screen.findByLabelText('Bought on')).toBeTruthy();
  });
});

describe('saved opening parcels can be reopened from Parcels', () => {
  it('an estimated opening parcel has Edit, which opens its form with the saved figures', async () => {
    const transfer = activity({
      type: 'TRANSFER_IN',
      date: '2025-08-01',
      quantity: 100,
      id: 'tin',
    });
    await renderWith([transfer], async (store) => {
      await store.save(
        {
          kind: 'opening_parcel',
          activityId: 'tin',
          fingerprint: activityFingerprint(transfer),
          parcelId: 'op_tin_1',
          acquired: '2020-05-04',
          units: 100,
          costBaseAud: 1000,
          status: 'estimated',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        2026,
      );
    });
    await openView('Parcels');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(dateIn(await screen.findByRole('group', { name: 'Bought on' }))).toBe('2020-05-04');
    expect((screen.getByLabelText('Cost base (AUD)') as HTMLInputElement).value).toBe('1000');
  });

  it('a saved set whose transfer changed in Wealthfolio shows Needs review, not its saved status', async () => {
    const transfer = activity({
      type: 'TRANSFER_IN',
      date: '2025-08-01',
      quantity: 120,
      id: 'tin',
    });
    await renderWith([transfer], async (store) => {
      await store.save(
        {
          kind: 'opening_parcel',
          activityId: 'tin',
          fingerprint: activityFingerprint({ ...transfer, quantity: 100 }),
          parcelId: 'op_tin_1',
          acquired: '2020-05-04',
          units: 100,
          costBaseAud: 1000,
          status: 'confirmed',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        2026,
      );
    });
    await openView('Parcels');
    const row = (await screen.findByRole('button', { name: 'Edit' })).closest('tr')!;
    expect(row.textContent).toContain('Needs review');
    expect(row.textContent).not.toContain('Confirmed');
  });

  it('a transfer from an excluded account doesn’t pair, as in the engine, so the set keeps its status', async () => {
    const out = activity({
      type: 'TRANSFER_OUT',
      date: '2025-08-01',
      quantity: 100,
      accountId: 'acc9',
    });
    const transfer = activity({
      type: 'TRANSFER_IN',
      date: '2025-08-01',
      quantity: 100,
      id: 'tin',
    });
    await renderWith([out, transfer], async (store) => {
      await store.saveSettings(
        assignAccount(defaultSettings(['acc1', 'acc9']), 'acc9', 'excluded'),
      );
      await store.save(
        {
          kind: 'opening_parcel',
          activityId: 'tin',
          fingerprint: activityFingerprint(transfer),
          parcelId: 'op_tin_1',
          acquired: '2020-05-04',
          units: 100,
          costBaseAud: 1000,
          status: 'confirmed',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        2026,
      );
    });
    await openView('Parcels');
    const row = (await screen.findByRole('button', { name: 'Edit' })).closest('tr')!;
    expect(row.textContent).toContain('Confirmed');
  });

  it('opening parcels whose units are all sold can still be edited (the sale uses their dates and cost bases)', async () => {
    const transfer = activity({
      type: 'TRANSFER_IN',
      date: '2025-08-01',
      quantity: 100,
      id: 'tin',
    });
    const sale = activity({
      type: 'SELL',
      date: '2025-10-01',
      quantity: 100,
      unitPrice: 12,
      amount: 1200,
      id: 's1',
    });
    await renderWith([transfer, sale], async (store) => {
      await store.save(
        {
          kind: 'opening_parcel',
          activityId: 'tin',
          fingerprint: activityFingerprint(transfer),
          parcelId: 'op_tin_1',
          acquired: '2020-05-04',
          units: 100,
          costBaseAud: 1000,
          status: 'estimated',
          updatedAt: '2026-01-01T00:00:00Z',
        },
        2026,
      );
    });
    await openView('Parcels');
    expect(await screen.findByText('No open parcels.')).toBeTruthy();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    expect(dateIn(await screen.findByRole('group', { name: 'Bought on' }))).toBe('2020-05-04');
  });
});

describe('on a phone (design spec, "Narrow screens")', () => {
  atPhoneWidth();

  it('lists parcels as rows that open the parcel sheet', async () => {
    await renderWith(PHONE_ACTIVITIES);
    fireEvent.click(await screen.findByRole('tab', { name: 'Capital gains' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Parcels' }));
    expect(screen.queryByRole('table')).toBeNull();
    fireEvent.click(
      await screen.findByRole('button', { name: /VAS.*100 units.*bought 2025-01-20/ }),
    );
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });
});

describe('a parcel of units a cost base change may have missed (s 104-107B)', () => {
  it('says on its sheet that the distribution’s record date is missing', async () => {
    const paid = activity({ type: 'DIVIDEND', date: '2026-01-16', amount: 100, id: 'pay' });
    const leg = (type: 'TRANSFER_OUT' | 'TRANSFER_IN', accountId: string) =>
      activity({ type, date: '2026-03-01', quantity: 100, accountId, sourceGroupId: 'g' });
    const activities = [
      activity({ type: 'BUY', date: '2025-07-01', quantity: 100, unitPrice: 8, amount: 800 }),
      paid,
      activity({
        type: 'ADJUSTMENT',
        subtype: 'RETURN_OF_CAPITAL',
        date: '2026-06-30',
        amount: 10,
      }),
      leg('TRANSFER_OUT', 'acc1'),
      leg('TRANSFER_IN', 'acc2'),
    ];
    const accounts = [
      { id: 'acc1', name: 'Broker' },
      { id: 'acc2', name: 'Other broker' },
    ] as PortfolioData['accounts'];
    await renderWith(
      activities,
      async (store) => {
        await store.saveAssetDefaults({ assetId: 'VAS', structure: 'etf_amit' });
        await store.save(amma([paid], { amit: { excess: 10 } }), 2026);
      },
      {},
      'summary',
      { accounts },
    );
    await openView('Parcels');
    fireEvent.click(await screen.findByRole('button', { name: 'VAS bought 2025-07-01: details' }));
    expect(await screen.findByText(/Enter the record date from the payment advice/)).toBeTruthy();
    expect(screen.queryByText('See Needs data for this holding.')).toBeNull();
  });
});
