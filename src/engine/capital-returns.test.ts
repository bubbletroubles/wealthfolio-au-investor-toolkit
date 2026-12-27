// Returns of capital shared by who held the units at the record date (design spec, "Returns of
// capital"). The rates per share are Leo Lithium's published ones (ATO class rulings CR 2025/17, CR
// 2025/92 and CR 2026/20); the holdings are synthetic.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint, fnv1a } from './fingerprint';
import { defaultSettings } from './settings';
import { act, buy, divAnn, sell } from './test-helpers';
import type { AssetStructure, DividendAnnotation, TaxActivity } from './types';

const PAID = '2025-11-11';
const RECORD = '2025-10-31';
const EX = '2025-10-30';

const paid = (units: number, extra: Partial<TaxActivity> = {}) =>
  act({
    id: 'roc',
    type: 'DIVIDEND',
    subtype: 'RETURN_OF_CAPITAL',
    date: PAID,
    amount: units * 0.047,
    ...extra,
  });

const run = (
  activities: TaxActivity[],
  dates?: Partial<DividendAnnotation>,
  structure: AssetStructure | null = 'ordinary_share',
  fingerprint?: (a: TaxActivity) => string,
) =>
  computeTax({
    activities,
    annotations: dates ? [divAnn('roc', dates)] : [],
    assetDefaults: structure ? [{ assetId: 'VAS', structure }] : [],
    ...(fingerprint && { fingerprint }),
  });
const codes = (r: ReturnType<typeof run>) => r.issues.map((i) => i.code);
const lowered = (r: ReturnType<typeof run>) =>
  r.parcels.map((p) => Number(p.adjustments.reduce((t, a) => t + a.amountAud, 0).toFixed(2)));
const gains = (r: ReturnType<typeof run>) =>
  r.years.flatMap((y) => y.disposals.filter((d) => d.kind === 'capital_return_excess'));

describe('units held at the record date and the payment (CGT event G1, s 104-135; CR 2025/92 paras 14-16)', () => {
  it('without a record date it is shared by units held when paid, Estimated, and asks for the date', () => {
    const r = run([buy('2023-01-10', 1000, 1), paid(1000)]);
    expect(lowered(r)).toEqual([-47]);
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('estimated');
    expect(codes(r)).toEqual(['return_record_date_missing']);
  });

  it('with it, and no units changed, it is Confirmed with nothing left to fix', () => {
    const r = run([buy('2023-01-10', 1000, 1), buy('2024-01-10', 500, 1), paid(1500)], {
      recordDate: RECORD,
    });
    expect(lowered(r)).toEqual([-47, -23.5]);
    expect(r.parcels.flatMap((p) => p.adjustments.map((a) => a.status))).toEqual([
      'confirmed',
      'confirmed',
    ]);
    expect(codes(r)).toEqual([]);
  });

  it('more than the cost base is a capital gain on the payment date (s 104-135(3))', () => {
    const r = run([buy('2023-01-10', 1000, 0.01), paid(1000)], { recordDate: RECORD });
    expect(r.parcels[0]!.costBase).toBe(0);
    expect(gains(r)).toMatchObject([
      { disposed: PAID, status: 'confirmed', discountEligible: true },
    ]);
    expect(gains(r)[0]!.gainOrLoss).toBeCloseTo(37);
  });

  it('works for an ADJUSTMENT on a company share as for a payment', () => {
    const roc = paid(1000, { type: 'ADJUSTMENT' });
    expect(codes(run([buy('2023-01-10', 1000, 1), roc]))).toEqual(['return_record_date_missing']);
    expect(codes(run([buy('2023-01-10', 1000, 1), roc], { recordDate: RECORD }))).toEqual([]);
  });

  it('an ADJUSTMENT on a holding with no type asks for the type, as it could be an AMIT change', () => {
    const roc = paid(1000, { type: 'ADJUSTMENT' });
    const r = run([buy('2023-01-10', 1000, 1), roc], { recordDate: RECORD }, null);
    expect(codes(r)).toEqual(['cost_adjustment_by_units']);
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('estimated');
  });
});

describe('units changed between the ex-date and the payment', () => {
  it('units bought from the ex-date get no share', () => {
    const r = run([buy('2023-01-10', 1000, 1), buy('2025-11-05', 1000, 1), paid(1000)], {
      recordDate: RECORD,
    });
    expect(lowered(r)).toEqual([-47, 0]);
    expect(codes(r)).toEqual([]);
  });

  it('units sold make a gain of their own when it is paid, with no cost base (CGT event C2, s 104-25; CR 2025/92 paras 18-21)', () => {
    const r = run([buy('2023-01-10', 1000, 1), sell('2025-11-05', 400, 2), paid(1000)], {
      recordDate: RECORD,
    });
    expect(lowered(r)).toEqual([-28.2]);
    expect(gains(r)).toMatchObject([
      { disposed: PAID, acquired: '2023-01-10', costBase: 0, status: 'confirmed' },
    ]);
    expect(gains(r)[0]!.gainOrLoss).toBeCloseTo(18.8);
    // The sale keeps its whole cost base.
    const sale = r.years.flatMap((y) => y.disposals).find((d) => d.kind === 'sale')!;
    expect(sale.costBase).toBeCloseTo(400);
  });

  it('the discount on that gain needs 12 months from the purchase to the payment (s 115-25(1); CR 2025/92 para 22)', () => {
    const on = (bought: string) =>
      gains(
        run([buy(bought, 1000, 1), sell('2025-11-05', 1000, 2), paid(1000)], {
          recordDate: RECORD,
        }),
      )[0]!.discountEligible;
    expect(on('2024-11-10')).toBe(true);
    expect(on('2024-11-11')).toBe(false);
  });

  it('all sold before it was paid: the item says so, and the record date makes it a gain', () => {
    const activities = [buy('2023-01-10', 1000, 1), sell('2025-11-05', 1000, 2), paid(1000)];
    expect(codes(run(activities))).toEqual(['return_without_units']);
    const r = run(activities, { recordDate: RECORD });
    expect(codes(r)).toEqual([]);
    expect(gains(r)[0]!.gainOrLoss).toBeCloseTo(47);
  });

  it('a sale on the payment date is of units still owned then: their cost base is lowered', () => {
    const r = run([buy('2023-01-10', 1000, 1), sell(PAID, 1000, 2), paid(1000)], {
      recordDate: RECORD,
    });
    expect(gains(r)).toEqual([]);
    expect(r.years[0]!.disposals[0]!.costBase).toBeCloseTo(953);
  });

  it('units moved to the taxpayer’s other account take their share with them', () => {
    const r = run(
      [
        buy('2023-01-10', 1000, 1, { accountId: 'A' }),
        act({ type: 'TRANSFER_OUT', date: '2025-11-05', accountId: 'A', quantity: 1000 }),
        act({ type: 'TRANSFER_IN', date: '2025-11-05', accountId: 'B', quantity: 1000 }),
        paid(1000, { accountId: 'A' }),
      ],
      { recordDate: RECORD },
    );
    const moved = r.parcels.find((p) => p.accountId === 'B')!;
    expect(moved.costBase).toBeCloseTo(953);
    expect(codes(r)).toEqual([]);
  });

  it('a split in between keeps each parcel’s share', () => {
    const r = run(
      [
        buy('2023-01-10', 1000, 1),
        buy('2024-01-10', 500, 1),
        act({ type: 'SPLIT', date: '2025-11-05', amount: 2 }),
        paid(1500),
      ],
      { recordDate: RECORD },
    );
    expect(lowered(r)).toEqual([-47, -23.5]);
  });

  it('no units at the record date: says to check the date', () => {
    const r = run([buy('2025-11-05', 1000, 1), paid(1000)], { recordDate: RECORD });
    expect(codes(r)).toEqual(['return_without_units']);
    expect(r.issues[0]!.message).toContain('at the record date');
  });
});

describe('units sold before it was paid, around 30 June 2027', () => {
  const gain = (ex: string, record: string, sale: string, bought = '2024-01-10') =>
    gains(
      run([buy(bought, 1000, 1), sell(sale, 1000, 2), paid(1000, { date: '2027-09-10' })], {
        recordDate: record,
        exDate: ex,
      }),
    )[0]!;

  it('a right from after it is all a gain, Confirmed, with no discount for an individual (s 104-25, s 115-100(aa))', () => {
    const d = gain('2027-08-30', '2027-08-31', '2027-09-01');
    expect(d).toMatchObject({ status: 'confirmed', discountEligible: false });
    expect(d.gainOrLoss).toBeCloseTo(47);
    expect(d.notes.join()).not.toContain('only once it exceeds');
  });

  it('a right held on 30 June 2027 says its value that day could change the gain (s 112-155)', () => {
    const d = gain('2027-06-24', '2027-06-25', '2027-06-28');
    expect(d.status).toBe('needs_review');
    expect(d.notes.join()).toContain('held the right to it on 30 June 2027');
  });

  // Reacquired on 1 July 2027 (s 112-175), so a super fund's 12 months start then.
  it.each([
    ['2027-08-30', '2027-08-31', '2027-09-01', '2027-09-10', false],
    ['2028-08-30', '2028-08-31', '2028-09-01', '2028-09-10', true],
  ])(
    'of pre-CGT units in a super fund, ex-date %s: 12 months count from 1 July 2027 (s 112-175)',
    (exDate, recordDate, sale, date, discountEligible) => {
      const r = computeTax({
        activities: [buy('1984-01-10', 1000, 1), sell(sale, 1000, 2), paid(1000, { date })],
        annotations: [divAnn('roc', { exDate, recordDate })],
        assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
        settings: {
          ...defaultSettings(['acc1']),
          taxpayers: [{ id: 'default', name: 'Fund', entity: 'smsf' }],
        },
      });
      expect(gains(r)).toMatchObject([{ status: 'confirmed', discountEligible }]);
    },
  );

  it('of pre-CGT units held on 30 June 2027: the gain to then could be disregarded (s 112-175)', () => {
    const d = gain('2027-06-24', '2027-06-25', '2027-06-28', '1984-01-10');
    expect(d.status).toBe('needs_review');
    expect(d.notes.join()).toContain('could be disregarded (s 112-175)');
    expect(d.notes.join()).not.toContain('deferred gain');
  });

  it('of pre-CGT units, paid before then: disregarded as a right, not as an excess (s 104-25(5))', () => {
    const d = gains(
      run([buy('1984-01-10', 1000, 1), sell('2025-11-05', 1000, 2), paid(1000)], {
        recordDate: RECORD,
      }),
    )[0]!;
    expect(d.gainOrLoss).toBe(0);
    expect(d.notes.join()).toContain('s 104-25(5)');
  });
});

describe('units sold before it was paid, their parcel in doubt', () => {
  it('needs review like the sale, whose saved parcels no longer fit', () => {
    const r = computeTax({
      activities: [
        buy('2023-01-10', 1000, 1),
        sell('2025-11-05', 1000, 2, { id: 's1' }),
        paid(1000),
      ],
      annotations: [
        divAnn('roc', { recordDate: RECORD }),
        {
          kind: 'parcel_selection',
          activityId: 's1',
          fingerprint: 'fp',
          status: 'confirmed',
          updatedAt: '2026-01-01T00:00:00Z',
          picks: [{ parcelId: 'gone', units: 1000 }],
        },
      ],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
    });
    expect(codes(r)).toContain('bad_parcel_selection');
    expect(gains(r)).toMatchObject([{ status: 'needs_review' }]);
    expect(gains(r)[0]!.reasons).toMatchObject([{ issue: { code: 'bad_parcel_selection' } }]);
  });
});

describe('one parcel sold in two sales before it was paid', () => {
  it('gives a line for each, naming its sale', () => {
    const r = run(
      [
        buy('2023-01-10', 1000, 1),
        sell('2025-11-04', 300, 2, { id: 's1' }),
        sell('2025-11-05', 200, 2, { id: 's2' }),
        paid(1000),
      ],
      { recordDate: RECORD },
    );
    expect(gains(r).map((d) => d.paidAfterSale)).toEqual([
      { saleId: 's1', exDate: EX },
      { saleId: 's2', exDate: EX },
    ]);
    expect(lowered(r)).toEqual([-23.5]);
  });
});

describe('units changed just before the record date', () => {
  const activities = [buy('2023-01-10', 1000, 1), buy('2025-10-29', 1000, 1), paid(2000)];

  it('asks for the ex-date, Estimated until it is entered', () => {
    const r = run(activities, { recordDate: RECORD });
    expect(codes(r)).toEqual(['return_record_date_missing']);
    expect(r.issues[0]!.message).toContain('ex-date');
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('estimated');
    const dated = run(activities, { recordDate: RECORD, exDate: EX });
    expect(codes(dated)).toEqual([]);
    expect(lowered(dated)).toEqual([-47, -47]);
  });

  it('an ex-date entered decides who was paid', () => {
    const r = run(activities, { recordDate: RECORD, exDate: '2025-10-29' });
    expect(lowered(r)).toEqual([-94, 0]);
  });
});

describe('dates saved for a payment that has since changed in Wealthfolio', () => {
  it('make it Needs review until they are checked (design spec, "Integrity")', () => {
    const r = run(
      [buy('2023-01-10', 1000, 1), paid(1000)],
      { recordDate: RECORD, fingerprint: 'old' },
      'ordinary_share',
      (a) => fnv1a([a.id]),
    );
    expect(codes(r)).toEqual(['annotation_stale']);
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('needs_review');
  });

  it('a payment in a foreign currency stays Needs review with its date', () => {
    const r = run([buy('2023-01-10', 1000, 1), paid(1000, { currency: 'USD' })], {
      recordDate: RECORD,
    });
    expect(codes(r)).toContain('non_aud_currency');
    expect(r.parcels[0]!.adjustments[0]!.status).toBe('needs_review');
  });
});

describe('a payment once saved as one dividend with another', () => {
  const roc = paid(1000);
  const drip = act({ id: 'drip', type: 'DIVIDEND', subtype: 'DRIP', date: PAID, amount: 5 });
  const link = divAnn('roc', {
    recordDate: RECORD,
    pairedWith: { activityId: 'drip', fingerprint: 'old' },
    fingerprint: activityFingerprint(roc),
  });
  const stale = (annotations: DividendAnnotation[]) =>
    computeTax({
      activities: [buy('2023-01-10', 1000, 1), roc, drip],
      annotations,
      fingerprint: activityFingerprint,
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
    })
      .issues.filter((i) => i.code === 'annotation_stale')
      .map((i) => i.activityId);

  it('is not stale itself, and the other payment needs review until it has its own details', () => {
    expect(stale([link])).toEqual(['drip']);
    expect(stale([link, divAnn('drip', { fingerprint: activityFingerprint(drip) })])).toEqual([]);
  });
});
