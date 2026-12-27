// @vitest-environment jsdom
// Choosing a sale's parcels (design spec, "Parcel management"). Synthetic fixtures only.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  activityFingerprint,
  convertTrades,
  buildParcels,
  cgtRulesFor,
  lockMatching,
  type ParcelInput,
  type Settings,
  type ParcelSelection,
} from '../../engine';
import { buy, sell, settings } from '../../engine/test-helpers';
import type { DataAdapter } from '../../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import { ParcelPickerSheet } from './ParcelPickerSheet';
import { select, selected } from '../shared/test-utils'; // also matchMedia shim, and cleanup after each test

// Old parcel: $4 a unit, held over 12 months. Recent: $12 a unit, at a loss when sold at $10.
const old = buy('2020-01-10', 100, 4, { id: 'b-old' });
const recent = buy('2026-01-10', 100, 12, { id: 'b-recent' });
const sale = sell('2026-06-01', 100, 10, { id: 's1' });
const input: ParcelInput = { activities: [old, recent, sale] };

function setup(existing?: ParcelSelection, parcelInput: ParcelInput = input) {
  const store = new AnnotationStore(new MemoryStore());
  const adapter = { store } as unknown as DataAdapter;
  const pool = buildParcels({ ...parcelInput, parcelSelections: existing ? [existing] : [] })
    .salePools['s1']!;
  render(
    <ParcelPickerSheet
      adapter={adapter}
      sale={sale}
      pool={pool}
      existing={existing}
      parcelInput={parcelInput}
      accountName="Broker"
      fyStart="07-01"
      onClose={() => undefined}
      onSaved={() => undefined}
    />,
  );
  return store;
}

const unitsBox = (acquired: string) =>
  screen.getByLabelText(`Units sold from the parcel bought ${acquired}`) as HTMLInputElement;
const METHOD = 'Parcels for this sale';
const choose = (option: string) => select(METHOD, option);
const selections = async (store: AnnotationStore) =>
  (await store.loadAll()).filter((a): a is ParcelSelection => a.kind === 'parcel_selection');

describe('parcels sold (ATO, "Identifying shares or units sold")', () => {
  it('says what a sale with its own choice would use without it, and where that was set', async () => {
    setup();
    expect(screen.queryByText(/Without its own choice/)).toBeNull();
    await choose('Last in, first out');
    expect(screen.getByText(/Without its own choice/).textContent).toBe(
      'Without its own choice, this sale would use first in, first out (no default set).',
    );
  });

  it('says a default that needs the proceeds isn’t used until they are entered', () => {
    const matchingDefaults = [
      { taxpayerId: 'me', method: 'minimise_gain' as const, from: '2020-01-01' },
    ];
    const unpriced = { ...sale, unitPrice: null, amount: null };
    setup(undefined, {
      activities: [old, recent, unpriced],
      settings: settings({ matchingDefaults }),
    });
    expect(selected(METHOD)).toBe('Portfolio default: First in, first out');
    expect(screen.getByText(/^The default is/).textContent).toBe(
      'The default is minimise gain, which needs the proceeds. Until they are entered, the oldest parcels are used.',
    );
  });

  it('names the holding’s own method as the default, and starts from it', () => {
    const holdingMatching = [
      { taxpayerId: 'me', assetId: 'VAS', method: 'lifo' as const, from: '2026-01-01' },
    ];
    setup(undefined, { ...input, settings: settings({ holdingMatching }) });
    expect(selected(METHOD)).toBe('This holding, all accounts: Last in, first out');
    const row = screen.getByText('2026-01-10').closest('tr')!;
    expect(row.textContent).toContain('100');
    expect(screen.getByText('2020-01-10').closest('tr')!.textContent).not.toMatch(/100$/);
  });

  it('offers the portfolio default, the five methods and choosing parcels by hand', async () => {
    setup();
    expect(await select(METHOD)).toEqual([
      'No default set: First in, first out',
      'First in, first out',
      'Last in, first out',
      'Maximise gain',
      'Minimise gain',
      'Minimise CGT',
      'Choose parcels myself',
    ]);
  });

  it('starts on the portfolio default, showing the parcels it takes', () => {
    setup();
    expect(selected(METHOD)).toBe('No default set: First in, first out');
    expect(unitsBox('2020-01-10').textContent).toBe('100');
    expect(unitsBox('2026-01-10').textContent).toBe('-');
  });

  it('a sale in a foreign currency shows its proceeds in AUD and the rate used', () => {
    const activities = convertTrades([old, recent, { ...sale, currency: 'USD' }], {
      accountCurrency: {},
      rates: { USD: [{ date: '2026-06-01', rate: 1.5 }] },
    });
    setup(undefined, { activities });
    const about = screen.getByText(/units sold on 2026-06-01/).textContent;
    expect(about).toContain('$15.00');
    expect(about).toContain(
      "Converted from USD at 1.5 Australian dollars, Wealthfolio's rate for 2026-06-01.",
    );
  });

  it('a method for this sale shows its parcels and gain, and saving records the method against the sale', async () => {
    const store = setup();
    await choose('Minimise CGT');
    expect(unitsBox('2026-01-10').textContent).toBe('100');
    // The preview is the sale's own CGT line: 1,000 proceeds less 1,200 cost base.
    expect(screen.getByText(/Gain or loss on this sale/).textContent).toMatch(/200/);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const [saved] = await selections(store);
      expect(saved?.activityId).toBe('s1');
      expect(saved?.method).toBe('minimise_cgt');
      expect(saved?.picks).toEqual([{ parcelId: 'p_b-recent', units: 100 }]);
      expect(saved?.fingerprint).toBe(activityFingerprint(sale));
    });
  });

  it('chosen by hand: saves the parcels, once their units add up to the units sold', async () => {
    const store = setup();
    await choose('Choose parcels myself');
    fireEvent.change(unitsBox('2020-01-10'), { target: { value: '60' } });
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    expect(screen.getByText(/choose exactly 100 to save/)).toBeTruthy();
    fireEvent.change(unitsBox('2026-01-10'), { target: { value: '40' } });
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const [saved] = await selections(store);
      expect(saved?.method).toBeUndefined();
      expect(saved?.picks).toEqual([
        { parcelId: 'p_b-old', units: 60 },
        { parcelId: 'p_b-recent', units: 40 },
      ]);
    });
  });

  it('chosen by hand: can’t take more units from a parcel than it holds', async () => {
    setup();
    await choose('Choose parcels myself');
    fireEvent.change(unitsBox('2020-01-10'), { target: { value: '150' } });
    expect(screen.getByText('0 to 100')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
  });

  it('a saved choice opens as saved, and going back to the portfolio default removes it', async () => {
    const existing: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: 's1',
      fingerprint: activityFingerprint(sale),
      method: 'lifo',
      picks: [],
      status: 'confirmed',
      updatedAt: '2026-06-01T10:00:00Z',
    };
    const store = setup(existing);
    await store.save(existing, 2026);
    expect(selected(METHOD)).toBe('Last in, first out');
    expect(screen.getByText(/saved 2026-06-01/)).toBeTruthy();
    await choose('No default set: First in, first out');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => expect(await selections(store)).toEqual([]));
  });

  it('saved parcels that no longer add up to the units sold: warned, and not filled in as if they still applied', () => {
    // Saved when the sale was 100 units; Wealthfolio now says 80.
    const smaller = { ...sale, quantity: 80, amount: 800 };
    const store = new AnnotationStore(new MemoryStore());
    const existing: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: 's1',
      fingerprint: activityFingerprint(smaller),
      picks: [{ parcelId: 'p_b-old', units: 100 }],
      status: 'confirmed',
      updatedAt: '2026-06-01T10:00:00Z',
    };
    const inp: ParcelInput = { activities: [old, recent, smaller] };
    const pool = buildParcels({ ...inp, parcelSelections: [existing] }).salePools['s1']!;
    render(
      <ParcelPickerSheet
        adapter={{ store } as unknown as DataAdapter}
        sale={smaller}
        pool={pool}
        existing={existing}
        parcelInput={inp}
        accountName="Broker"
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
    expect(screen.getByText(/no longer add up to the units sold/)).toBeTruthy();
    expect(selected(METHOD)).toBe('Choose parcels myself');
    expect(unitsBox('2020-01-10').value).toBe('80');
  });

  it('saved parcels that no longer fit on a method of its own: warned, though the sale keeps its method', async () => {
    setup({
      kind: 'parcel_selection',
      activityId: 's1',
      fingerprint: activityFingerprint(sale),
      method: 'lifo',
      picks: [{ parcelId: 'p_gone', units: 100 }],
      status: 'confirmed',
      updatedAt: '2026-06-01T10:00:00Z',
    });
    expect(screen.getByText(/no longer add up to the units sold/)).toBeTruthy();
    await choose('Choose parcels myself');
    // Not the stale picks: what LIFO takes now.
    expect(unitsBox('2026-01-10').value).toBe('100');
  });

  it('choosing by hand after a method was saved starts from the parcels that method picks', async () => {
    setup({
      kind: 'parcel_selection',
      activityId: 's1',
      fingerprint: activityFingerprint(sale),
      method: 'lifo',
      picks: [{ parcelId: 'p_b-recent', units: 100 }],
      status: 'confirmed',
      updatedAt: '2026-06-01T10:00:00Z',
    });
    await choose('Choose parcels myself');
    expect(unitsBox('2026-01-10').value).toBe('100');
    expect(unitsBox('2020-01-10').value).toBe('');
  });

  it('saving a method records the parcels it picks, the record of the sale', async () => {
    const store = setup();
    await choose('Last in, first out');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const [saved] = await selections(store);
      expect(saved?.method).toBe('lifo');
      expect(saved?.picks).toEqual([{ parcelId: 'p_b-recent', units: 100 }]);
    });
  });

  it('a sale with no price or amount says its proceeds are unknown and shows no gains', () => {
    const noPrice = { ...sale, unitPrice: null, amount: null };
    const store = new AnnotationStore(new MemoryStore());
    const inp: ParcelInput = { activities: [old, recent, noPrice] };
    const pool = buildParcels(inp).salePools['s1']!;
    render(
      <ParcelPickerSheet
        adapter={{ store } as unknown as DataAdapter}
        sale={noPrice}
        pool={pool}
        existing={undefined}
        parcelInput={inp}
        accountName="Broker"
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
    expect(screen.getByText(/the proceeds are unknown/)).toBeTruthy();
    expect(screen.queryByText(/Gain or loss on this sale/)).toBeNull();
  });

  it('a sale of more units than the account held can’t save a method, which couldn’t cover it', async () => {
    const few = buy('2020-01-10', 60, 4, { id: 'b-few' });
    const inp: ParcelInput = { activities: [few, sale] };
    const store = new AnnotationStore(new MemoryStore());
    const pool = buildParcels(inp).salePools['s1']!;
    render(
      <ParcelPickerSheet
        adapter={{ store } as unknown as DataAdapter}
        sale={sale}
        pool={pool}
        existing={undefined}
        parcelInput={inp}
        accountName="Broker"
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
    await choose('Last in, first out');
    expect(
      screen.getByText(/The account held 60 units before this sale, fewer than the 100 sold/),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    // The portfolio default saves nothing, so it stays available.
    await choose('No default set: First in, first out');
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false);
  });

  it('a save that fails part way reloads what is stored, so the sheet doesn’t act on a choice it thinks isn’t there', async () => {
    const store = new AnnotationStore(new MemoryStore());
    const save = store.save.bind(store);
    // Written, then the rest of the write fails.
    store.save = async (...args: Parameters<AnnotationStore['save']>) => {
      await save(...args);
      throw new Error('index write failed');
    };
    let reloads = 0;
    let reloaded: () => void = () => undefined;
    const pool = buildParcels(input).salePools['s1']!;
    const onSaved = () => {
      reloads += 1;
      return new Promise<void>((r) => (reloaded = r));
    };
    render(
      <ParcelPickerSheet
        adapter={{ store } as unknown as DataAdapter}
        sale={sale}
        pool={pool}
        existing={undefined}
        parcelInput={input}
        accountName="Broker"
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={onSaved}
      />,
    );
    await choose('Last in, first out');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Could not save: index write failed/)).toBeTruthy();
    expect(reloads).toBe(1);
    // Save stays off until the reload is done.
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
    reloaded();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false),
    );
  });

  it('a method saves its parcels at full precision, so a whole parcel past six decimal places still fits', async () => {
    const fine = buy('2020-01-10', 1.0000005, 4, { id: 'b-fine' });
    const fineSale = sell('2026-06-01', 1.0000005, 10, { id: 's1' });
    const inp: ParcelInput = { activities: [fine, fineSale] };
    const store = new AnnotationStore(new MemoryStore());
    const pool = buildParcels(inp).salePools['s1']!;
    render(
      <ParcelPickerSheet
        adapter={{ store } as unknown as DataAdapter}
        sale={fineSale}
        pool={pool}
        existing={undefined}
        parcelInput={inp}
        accountName="Broker"
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
    await choose('Last in, first out');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(async () => {
      const [saved] = await selections(store);
      expect(saved?.picks).toEqual([{ parcelId: 'p_b-fine', units: 1.0000005 }]);
    });
    // The engine uses the saved parcels.
    const [saved] = await selections(store);
    expect(
      buildParcels({ ...inp, parcelSelections: [saved!] }).salePools['s1']!.chosenForSale,
    ).toBe(true);
  });

  it('a choice saved before the sale changed in Wealthfolio is flagged for checking', () => {
    setup({
      kind: 'parcel_selection',
      activityId: 's1',
      fingerprint: 'old',
      picks: [{ parcelId: 'p_b-old', units: 100 }],
      status: 'confirmed',
      updatedAt: '2026-06-01T10:00:00Z',
    });
    expect(screen.getByText(/This sale changed in Wealthfolio/)).toBeTruthy();
  });
});

describe('a sale in a locked period (design spec, "Locking past sales")', () => {
  it('a lock saved after the sheet opened still refuses the change when saving', async () => {
    const store = setup(undefined, { ...input, settings: settings() });
    await store.saveSettings(
      lockMatching(settings(), 'me', '2026-06-30', '2026-12-21T00:00:00Z', [old, recent, sale]),
    );
    await choose('Minimise CGT');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/now in a locked period/)).toBeTruthy();
    expect(await selections(store)).toEqual([]);
  });

  it('keeps its parcels: Save is off and the sheet says why', async () => {
    const locks = lockMatching(
      settings(),
      'me',
      '2026-06-30',
      '2026-12-01T00:00:00Z',
      input.activities,
    );
    setup(undefined, { ...input, settings: locks });
    expect(screen.getByText(/Sales up to 2026-06-30 are locked in Settings/)).toBeTruthy();
    await choose('Last in, first out');
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('the preview of a sale from 1 July 2027 (s 112-160)', () => {
  it('counts the deferred gain to 30 June 2027 as discount-eligible and the gain after it as not', () => {
    const later = sell('2028-01-10', 100, 10, { id: 's2' });
    const parcelInput: ParcelInput = { activities: [old, later] };
    const pool = buildParcels(parcelInput).salePools['s2']!;
    render(
      <ParcelPickerSheet
        adapter={{ store: new AnnotationStore(new MemoryStore()) } as unknown as DataAdapter}
        sale={later}
        pool={pool}
        existing={undefined}
        parcelInput={parcelInput}
        post2027={{
          rulesFor: () => cgtRulesFor({ entity: 'individual' }),
          transitionValues: new Map([['VAS', { valuePerUnitAud: 6, status: 'confirmed' }]]),
          issues: [],
        }}
        accountName="Broker"
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
    // $400 cost, $600 on 30 June 2027, $1,000 proceeds.
    expect(screen.getByText(/Discount-eligible gains/).textContent).toMatch(
      /Discount-eligible gains \$200\.00 · other gains \$400\.00/,
    );
  });

  // A super fund keeps its discount from 1 July 2027 (s 115-100(b)); an individual's sale has
  // it only on the deferred gain to 30 June 2027 (s 112-160(3)).
  const beforeChange = [
    buy('2025-01-01', 1, 10, { id: 'b-old' }),
    buy('2026-06-29', 1, 10, { id: 'b-last' }),
    buy('2026-06-30', 1, 10, { id: 'b-0630' }),
    buy('2026-07-01', 1, 10, { id: 'b-0701' }),
    buy('2026-07-02', 1, 10, { id: 'b-0702' }),
    sell('2026-12-26', 1, 20, { id: 's3' }),
  ];
  const fundSale = sell('2028-08-01', 1, 20, { id: 's3' });
  const fundActivities = [
    buy('2025-01-01', 1, 10, { id: 'f-old' }),
    buy('2027-07-01', 1, 12, { id: 'f-new' }),
    fundSale,
  ];
  const renderFor = (
    entity: 'smsf' | 'individual' | 'company' | 'trust',
    activities = fundActivities,
    more: Partial<Settings> = {},
  ) => {
    const parcelInput: ParcelInput = {
      activities,
      settings: settings({ taxpayers: [{ id: 'me', name: 'Me', entity }], ...more }),
    };
    const pool = buildParcels(parcelInput).salePools['s3']!;
    render(
      <ParcelPickerSheet
        adapter={{ store: new AnnotationStore(new MemoryStore()) } as unknown as DataAdapter}
        sale={activities[activities.length - 1]!}
        pool={pool}
        existing={undefined}
        parcelInput={parcelInput}
        accountName="Broker"
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
  };

  it('labels the Discount column by the taxpayer: a super fund keeps it on both parcels', () => {
    renderFor('smsf');
    expect(screen.getAllByText('Yes')).toHaveLength(2);
    expect(screen.queryByText('Deferred gain')).toBeNull();
  });

  it('labels the Discount column by the taxpayer: an individual has it only on the deferred gain', () => {
    renderFor('individual');
    expect(screen.getByText('Deferred gain')).toBeTruthy();
    // From 1 July 2027 the table's gains are from the cost base; the sale's own gain differs.
    expect(screen.getByText('Gain from cost base')).toBeTruthy();
    expect(screen.getByText('No')).toBeTruthy();
  });

  it('labels the Discount column by the taxpayer: a company has none', () => {
    renderFor('company');
    expect(screen.getAllByText('No')).toHaveLength(2);
  });

  it("a super fund's pre-CGT parcel sold from 1 July 2027 counts its 12 months from then (s 112-175)", () => {
    // Sold on 1 September 2027 (the sale id the sheet opens is s3).
    renderFor('smsf', [
      buy('1980-03-01', 1, 1, { id: 'f-1980' }),
      sell('2027-09-01', 1, 20, { id: 's3' }),
    ]);
    expect(screen.getByText('From 2028-07-02')).toBeTruthy();
  });

  it("an individual's sale before 1 July 2027: a parcel reaching 12 months from then says the discount covers only the gain to 30 June 2027 (s 112-160(3))", () => {
    renderFor('individual', beforeChange);
    expect(screen.getByText('Yes')).toBeTruthy();
    // The last purchase to reach 12 months under the current rules.
    expect(screen.getByText('From 2027-06-30')).toBeTruthy();
    for (const from of ['2027-07-01', '2027-07-02', '2027-07-03'])
      expect(screen.getByText(`Gain to 30 June 2027, from ${from}`)).toBeTruthy();
  });

  it("a super fund's sale before 1 July 2027 keeps the plain dates (s 115-100(b)), and a company has none (s 115-10)", () => {
    renderFor('smsf', beforeChange);
    for (const from of ['2027-06-30', '2027-07-01', '2027-07-02', '2027-07-03'])
      expect(screen.getByText(`From ${from}`)).toBeTruthy();
    cleanup();
    renderFor('company', beforeChange);
    expect(screen.getAllByText('No')).toHaveLength(5);
  });

  it("a sale made before the account became a super fund's keeps an individual's wording, as it keeps the 50% discount (s 115-100)", () => {
    renderFor('smsf', beforeChange, {
      accountMatching: [
        {
          accountId: beforeChange[0]!.accountId,
          method: 'fifo',
          from: '1900-01-01',
          until: '2027-01-01',
          discountRate: 0.5,
        },
      ],
    });
    expect(screen.getByText('From 2027-06-30')).toBeTruthy();
    expect(screen.getByText('Gain to 30 June 2027, from 2027-07-02')).toBeTruthy();
  });

  it('a super fund on Minimise CGT ranks with its discount, as the saved sale does', async () => {
    // Older: $10 gain, a third off = $6.67; newer: $8, held under 12 months at 2027-08-01.
    const early = sell('2027-08-01', 1, 20, { id: 's4' });
    const parcelInput: ParcelInput = {
      activities: [...fundActivities.slice(0, 2), early],
      settings: settings({ taxpayers: [{ id: 'me', name: 'Me', entity: 'smsf' }] }),
    };
    const pool = buildParcels(parcelInput).salePools['s4']!;
    render(
      <ParcelPickerSheet
        adapter={{ store: new AnnotationStore(new MemoryStore()) } as unknown as DataAdapter}
        sale={early}
        pool={pool}
        existing={undefined}
        parcelInput={parcelInput}
        accountName="Broker"
        fyStart="07-01"
        onClose={() => undefined}
        onSaved={() => undefined}
      />,
    );
    await choose('Minimise CGT');
    expect(unitsBox('2025-01-01').textContent).toBe('1');
    expect(unitsBox('2027-07-01').textContent).toBe('-');
  });
});
