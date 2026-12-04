// Choosing which parcels a sale uses: methods, suggestions and previews (design spec,
// "Parcel management"; ATO Guide to capital gains tax, "Identifying shares or units sold").
import { describe, expect, it } from 'vitest';
import {
  currentMatchingDefault,
  defaultMethodFor,
  orderParcels,
  parcelOutcome,
  suggestPicks,
} from './matching';
import { buildParcels, previewSale } from './parcels';
import {
  addTaxpayer,
  assignAccount,
  defaultSettings,
  setMatchingDefault,
  updateTaxpayer,
} from './settings';
import { buy, sell } from './test-helpers';
import type { Parcel, ParcelSelection, Settings } from './types';

const parcel = (id: string, acquired: string, units: number, costBase: number): Parcel => ({
  id,
  accountId: 'acc1',
  assetId: 'VAS',
  symbol: 'VAS',
  acquired,
  units,
  originalUnits: units,
  costBase,
  reducedCostBase: costBase,
  adjustments: [],
  sourceActivityId: id,
  via: [],
  status: 'confirmed',
});

// Sold 1 June 2026 at $10 a unit, individual (50% discount, s 115-100(a)).
const sale = { date: '2026-06-01', proceedsPerUnit: 10, discountRate: 0.5 };
const old = parcel('old', '2020-01-10', 100, 400); // $4 a unit: $6 gain, discount eligible ($3 after discount)
const recent = parcel('recent', '2026-01-10', 100, 600); // $6 a unit: $4 gain, not eligible
const underwater = parcel('under', '2025-01-10', 100, 1200); // $12 a unit: $2 loss
const pool = [old, underwater, recent];
const ids = (ps: Parcel[]) => ps.map((p) => p.id);

describe('parcel outcome if sold (s 104-10(4), s 115-25(1))', () => {
  it('gain per unit, and whether the 12-month discount applies', () => {
    expect(parcelOutcome(old, sale)).toEqual({
      gainPerUnit: 6,
      discountEligible: true,
      taxablePerUnit: 3,
    });
    expect(parcelOutcome(recent, sale)).toEqual({
      gainPerUnit: 4,
      discountEligible: false,
      taxablePerUnit: 4,
    });
    expect(parcelOutcome(underwater, sale).gainPerUnit).toBe(-2);
  });
  it('no discount on a sale from 1 July 2027, which needs the post-2027 rules (Subdiv 112-E)', () => {
    expect(parcelOutcome(old, { ...sale, date: '2027-07-01' }).discountEligible).toBe(false);
  });
  it('neither gain nor loss between the reduced cost base and the cost base (s 104-10(4))', () => {
    const p = { ...parcel('p', '2020-01-10', 10, 120), reducedCostBase: 90 };
    expect(parcelOutcome(p, sale).gainPerUnit).toBe(0);
  });
});

describe('matching methods (ATO, "Identifying shares or units sold")', () => {
  it('FIFO keeps the oldest-first order, LIFO reverses it', () => {
    expect(ids(orderParcels('fifo', pool, sale))).toEqual(['old', 'under', 'recent']);
    expect(ids(orderParcels('lifo', pool, sale))).toEqual(['recent', 'under', 'old']);
  });
  it('maximise gain: the largest gain before the discount first (s 104-10(4))', () => {
    expect(ids(orderParcels('maximise_gain', pool, sale))).toEqual(['old', 'recent', 'under']);
  });
  it('minimise gain: the smallest gain before the discount first, so the largest loss leads', () => {
    expect(ids(orderParcels('minimise_gain', pool, sale))).toEqual(['under', 'recent', 'old']);
  });
  it('minimise CGT: losses, then the smallest gain after the discount (s 102-5(1) step 3, s 115-100)', () => {
    // The old parcel's $6 gain counts as $3 after the discount, less than the recent parcel's $4.
    expect(ids(orderParcels('minimise_cgt', pool, sale))).toEqual(['under', 'old', 'recent']);
  });
  it('minimise CGT for a company, which gets no discount (s 115-10), is the same as minimise gain', () => {
    expect(ids(orderParcels('minimise_cgt', pool, { ...sale, discountRate: 0 }))).toEqual([
      'under',
      'recent',
      'old',
    ]);
  });
  it('ties keep the oldest first', () => {
    const twin = parcel('twin', '2021-01-10', 100, 400);
    expect(ids(orderParcels('maximise_gain', [old, twin], sale))).toEqual(['old', 'twin']);
  });
  it('a suggestion takes whole parcels in order and part of the last', () => {
    expect(suggestPicks('minimise_cgt', pool, 150, sale)).toEqual([
      { parcelId: 'under', units: 100 },
      { parcelId: 'old', units: 50 },
    ]);
  });
});

describe('default matching method per taxpayer (design spec, "Parcel management")', () => {
  const settings: Pick<Settings, 'accounts' | 'taxpayers' | 'matchingDefaults'> = {
    taxpayers: [
      { id: 'me', name: 'Me', entity: 'individual' },
      { id: 'sam', name: 'Sam', entity: 'individual' },
    ],
    accounts: [
      { accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 },
      { accountId: 'acc2', taxpayerId: 'sam', ownershipPct: 100 },
    ],
    matchingDefaults: [
      { taxpayerId: 'me', method: 'minimise_cgt', from: '2026-01-01' },
      { taxpayerId: 'me', method: 'lifo', from: '2026-06-01' },
    ],
  };
  it('FIFO before the first change; each change applies from its own date until the next', () => {
    expect(defaultMethodFor(settings, 'acc1', '2025-12-31')).toBe('fifo');
    expect(defaultMethodFor(settings, 'acc1', '2026-01-01')).toBe('minimise_cgt');
    expect(defaultMethodFor(settings, 'acc1', '2026-05-31')).toBe('minimise_cgt');
    expect(defaultMethodFor(settings, 'acc1', '2026-06-01')).toBe('lifo');
  });
  it("is the account's taxpayer's: another taxpayer's default doesn't apply", () => {
    expect(defaultMethodFor(settings, 'acc2', '2026-07-01')).toBe('fifo');
  });
  it('an account not assigned in Settings belongs to the first taxpayer', () => {
    expect(defaultMethodFor(settings, 'acc9', '2026-07-01')).toBe('lifo');
  });
  it('the default in force today, and from when', () => {
    expect(currentMatchingDefault(settings, 'me', '2026-03-01')).toEqual({
      taxpayerId: 'me',
      method: 'minimise_cgt',
      from: '2026-01-01',
    });
    expect(currentMatchingDefault(settings, 'sam', '2026-03-01')).toBeNull();
  });

  it('a sale with no selection uses the default in force on its date, and says so', () => {
    const b1 = buy('2020-01-10', 100, 4);
    const b2 = buy('2026-01-10', 100, 6);
    const early = sell('2026-03-01', 50, 10);
    const late = sell('2026-06-10', 50, 10);
    const r = buildParcels({ activities: [b1, b2, early, late], settings });
    const of = (id: string) => r.disposals.filter((d) => d.activityId === id);
    // 1 March: minimise CGT takes the old parcel ($3 a unit after the discount).
    expect(of(early.id).map((d) => [d.parcelId, d.matching])).toEqual([
      [`p_${b1.id}`, 'MINIMISE_CGT'],
    ]);
    // 10 June: newest first.
    expect(of(late.id).map((d) => [d.parcelId, d.matching])).toEqual([[`p_${b2.id}`, 'LIFO']]);
  });

  it('a saved selection that no longer fits falls back to the default method, and names it', () => {
    const b1 = buy('2020-01-10', 100, 4);
    const b2 = buy('2026-01-10', 100, 6);
    const s = sell('2026-06-10', 50, 10);
    const bad: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: s.id,
      fingerprint: 'fp',
      status: 'confirmed',
      updatedAt: '',
      picks: [{ parcelId: 'gone', units: 50 }],
    };
    const r = buildParcels({ activities: [b1, b2, s], settings, parcelSelections: [bad] });
    expect(r.disposals[0]!.matching).toBe('LIFO');
    expect(r.disposals[0]!.status).toBe('needs_review');
    expect(r.issues.find((i) => i.code === 'bad_parcel_selection')?.message).toContain('LIFO');
  });
});

describe('a sale’s parcels to choose from, and a preview of a choice', () => {
  const b1 = buy('2020-01-10', 100, 4);
  const b2 = buy('2026-01-10', 100, 6);
  const s = sell('2026-06-01', 150, 10, { fee: 15 });
  const later = sell('2026-06-20', 50, 10);
  const activities = [b1, b2, s, later];

  it('each sale lists what its account held just before it, with proceeds per unit net of brokerage (s 110-25(2))', () => {
    const r = buildParcels({ activities });
    const pool = r.salePools[s.id]!;
    expect(pool.parcels.map((p) => [p.id, p.units])).toEqual([
      [`p_${b1.id}`, 100],
      [`p_${b2.id}`, 100],
    ]);
    expect(pool.proceedsPerUnit).toBeCloseTo((1500 - 15) / 150, 9);
    expect(pool.matching).toBe('FIFO');
    expect(pool.defaultMethod).toBe('fifo');
    // The later sale sees only what the first one left.
    expect(r.salePools[later.id]!.parcels.map((p) => p.units)).toEqual([50]);
  });

  it('the pool is a copy: later sales don’t change the units it lists', () => {
    const r = buildParcels({ activities });
    expect(r.salePools[s.id]!.parcels[1]!.units).toBe(100);
  });

  it('a preview gives the lines saving the choice would give, and leaves the saved state alone', () => {
    const input = { activities };
    const picks = [
      { parcelId: `p_${b2.id}`, units: 100 },
      { parcelId: `p_${b1.id}`, units: 50 },
    ];
    const preview = previewSale(input, s.id, { picks });
    expect(preview.applied).toBe(true);
    expect(preview.disposals.map((d) => [d.parcelId, d.units, d.matching])).toEqual([
      [`p_${b2.id}`, 100, 'SPECIFIC'],
      [`p_${b1.id}`, 50, 'SPECIFIC'],
    ]);
    expect(preview.disposals.reduce((t, d) => t + d.gainOrLoss, 0)).toBeCloseTo(
      1485 - 600 - 200,
      6,
    );
    expect(buildParcels(input).disposals.find((d) => d.activityId === s.id)!.matching).toBe('FIFO');
  });

  it('a method chosen for one sale picks from what the account holds before it, and overrides the portfolio default', () => {
    const chosen: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: s.id,
      fingerprint: 'fp',
      status: 'confirmed',
      updatedAt: '',
      method: 'lifo',
      picks: [],
    };
    const r = buildParcels({ activities, parcelSelections: [chosen] });
    expect(
      r.disposals
        .filter((d) => d.activityId === s.id)
        .map((d) => [d.parcelId, d.units, d.matching]),
    ).toEqual([
      [`p_${b2.id}`, 100, 'LIFO'],
      [`p_${b1.id}`, 50, 'LIFO'],
    ]);
    expect(r.salePools[s.id]!.chosenForSale).toBe(true);
    expect(r.salePools[later.id]!.chosenForSale).toBe(false);
    // The later sale, on the portfolio default (FIFO), gets what is left.
    expect(r.disposals.filter((d) => d.activityId === later.id).map((d) => d.parcelId)).toEqual([
      `p_${b1.id}`,
    ]);
  });

  it('a preview with a method, or with the portfolio default, gives that choice’s lines', () => {
    expect(previewSale({ activities }, s.id, { method: 'lifo' }).disposals[0]!.parcelId).toBe(
      `p_${b2.id}`,
    );
    expect(previewSale({ activities }, s.id, null).disposals[0]!.parcelId).toBe(`p_${b1.id}`);
  });

  it('a method saved with its parcels keeps them, and is Needs review when the method would now pick others', () => {
    // The first sale (oldest first) leaves 50 units of b2. The later sale saved "last in, first
    // out", which took those. Then the first sale is changed to take all of b2 by hand.
    const savedLater: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: later.id,
      fingerprint: 'fp',
      status: 'confirmed',
      updatedAt: '',
      method: 'lifo',
      picks: [{ parcelId: `p_${b2.id}`, units: 50 }],
    };
    const ok = buildParcels({ activities, parcelSelections: [savedLater] });
    expect(ok.issues.some((i) => i.code === 'parcel_choice_changed')).toBe(false);
    expect(ok.disposals.find((d) => d.activityId === later.id)!.status).toBe('confirmed');

    const firstByHand: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: s.id,
      fingerprint: 'fp',
      status: 'confirmed',
      updatedAt: '',
      picks: [
        { parcelId: `p_${b2.id}`, units: 100 },
        { parcelId: `p_${b1.id}`, units: 50 },
      ],
    };
    const changed = buildParcels({ activities, parcelSelections: [savedLater, firstByHand] });
    // b2 has no units left for the later sale's saved 50: the method's own pick (b1) is used, flagged.
    const line = changed.disposals.find((d) => d.activityId === later.id)!;
    expect([line.parcelId, line.matching, line.status]).toEqual([
      `p_${b1.id}`,
      'LIFO',
      'needs_review',
    ]);
    expect(changed.issues.find((i) => i.activityId === later.id)?.code).toBe(
      'bad_parcel_selection',
    );
  });

  it('a method saved with parcels that still fit, but which the method no longer picks, keeps them, labels them as chosen and asks to check', () => {
    // Saved "last in, first out" picking b1 (as if b2 hadn't been bought yet); b2 is newer, so it would now pick b2.
    const saved: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: s.id,
      fingerprint: 'fp',
      status: 'confirmed',
      updatedAt: '',
      method: 'lifo',
      picks: [
        { parcelId: `p_${b1.id}`, units: 100 },
        { parcelId: `p_${b2.id}`, units: 50 },
      ],
    };
    const r = buildParcels({ activities, parcelSelections: [saved] });
    const lines = r.disposals.filter((d) => d.activityId === s.id);
    expect(lines.map((d) => [d.parcelId, d.units])).toEqual([
      [`p_${b1.id}`, 100],
      [`p_${b2.id}`, 50],
    ]);
    expect(lines.every((d) => d.status === 'needs_review')).toBe(true);
    // Not "last in, first out": those aren't the newest parcels any more.
    expect(lines.every((d) => d.matching === 'SPECIFIC')).toBe(true);
    expect(r.issues.find((i) => i.activityId === s.id)?.code).toBe('parcel_choice_changed');
  });

  it('a sale with no price or amount: gain-based methods can’t rank parcels, so oldest first is used and the proceeds show as unknown', () => {
    const noPrice = sell('2026-06-01', 50, 0, { unitPrice: null, amount: null, fee: 10 });
    const settings: Pick<Settings, 'accounts' | 'taxpayers' | 'matchingDefaults'> = {
      taxpayers: [{ id: 'me', name: 'Me', entity: 'individual' }],
      accounts: [{ accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 }],
      matchingDefaults: [{ taxpayerId: 'me', method: 'minimise_cgt', from: '2000-01-01' }],
    };
    const r = buildParcels({ activities: [b1, b2, noPrice], settings });
    const pool = r.salePools[noPrice.id]!;
    expect(pool.proceedsPerUnit).toBeNull();
    expect(pool.defaultMethod).toBe('fifo');
    expect(r.disposals.find((d) => d.activityId === noPrice.id)!.matching).toBe('FIFO');
    expect(
      orderParcels('minimise_cgt', pool.parcels, {
        date: pool.date,
        proceedsPerUnit: null,
        discountRate: 0.5,
      }).map((p) => p.id),
    ).toEqual([`p_${b1.id}`, `p_${b2.id}`]);
  });

  it('a preview whose units don’t add up to the sale is not applied', () => {
    const preview = previewSale({ activities }, s.id, {
      picks: [{ parcelId: `p_${b2.id}`, units: 100 }],
    });
    expect(preview.applied).toBe(false);
  });
});

describe('Minimise CGT keeps the discount its sales were ranked with (s 115-100; design spec, "Parcel management")', () => {
  // Sold 100 at $20 in June 2025. Old: $4, discount-eligible (gain $16, $8 after a 50% discount).
  // New: $10, under 12 months (gain $10). At 50% Minimise CGT takes Old; at 0% (a company), New.
  const acts = [
    buy('2020-01-10', 100, 4, { id: 'old' }),
    buy('2025-01-10', 100, 10, { id: 'new' }),
    sell('2025-06-01', 100, 20, { id: 'sale' }),
  ];
  const individual = setMatchingDefault(
    defaultSettings(['acc1']),
    'default',
    'minimise_cgt',
    '2000-01-01',
  );
  const parcelSold = (settings: Settings) =>
    buildParcels({ activities: acts, settings }).disposals.find((d) => d.activityId === 'sale')!
      .parcelId;

  it('as reported: an individual (50%) takes the discounted parcel', () => {
    expect(parcelSold(individual)).toBe('p_old');
  });

  it('moving the account to a company taxpayer later doesn’t change the parcels its past sale took', () => {
    const added = addTaxpayer(individual, 'Pty Ltd');
    const company = updateTaxpayer(added.settings, added.id, { entity: 'company' }, '2026-12-02');
    const moved = assignAccount(
      setMatchingDefault(company, added.id, 'minimise_cgt', '2000-01-01'),
      'acc1',
      added.id,
      '2026-12-02',
    );
    expect(parcelSold(moved)).toBe('p_old');
  });

  it('changing the taxpayer’s entity later doesn’t change the parcels its past sales took', () => {
    expect(
      parcelSold(updateTaxpayer(individual, 'default', { entity: 'company' }, '2026-12-02')),
    ).toBe('p_old');
  });

  it('a sale after the entity change ranks with the new discount', () => {
    const later = [...acts.slice(0, 2), sell('2027-01-10', 100, 20, { id: 'sale' })];
    const settings = updateTaxpayer(individual, 'default', { entity: 'company' }, '2026-12-02');
    // Both are eligible by then: Old $16, New $10, no discount either way, so New.
    expect(
      buildParcels({ activities: later, settings }).disposals.find((d) => d.activityId === 'sale')!
        .parcelId,
    ).toBe('p_new');
  });
});
