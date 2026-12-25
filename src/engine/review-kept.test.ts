// Why a figure needs review (design spec, "Why a figure needs review"): a new cause joins the
// reasons a figure already has, and a reason about one holding says which, so a total lists it
// once per holding. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { datingReasons, weightedReview } from './parcel-reasons';
import { performanceReport } from './performance';
import { performanceSeries } from './performance-series';
import { convertPrices, missingPriceReason } from './prices';
import { uniqueReasons } from './review';
import { act, amma, buy, divAnn, etf, sell } from './test-helpers';
import type { AssetDefaults, Issue, OpeningParcel, ReviewReason, TaxActivity } from './types';
import { unrealisedReport } from './unrealised';

const share: AssetDefaults = { assetId: 'VAS', structure: 'ordinary_share' };
const compute = (
  activities: TaxActivity[],
  extra: Partial<Parameters<typeof computeTax>[0]> = {},
) => computeTax({ activities, annotations: [], assetDefaults: [share], ...extra });
const codes = (reasons: ReviewReason[] | undefined) =>
  (reasons ?? []).map((r) => (r.kind === 'issue' ? r.issue.code : r.kind));

describe('a new cause joins the reasons already there', () => {
  it('a sale after two years of unposted AMIT cost base changes names both years (s 104-107B)', () => {
    const p25 = act({ type: 'DIVIDEND', date: '2025-03-01', amount: 10 });
    const p26 = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 10 });
    const r = computeTax({
      activities: [buy('2024-01-10', 100, 10), p25, p26, sell('2026-08-01', 100, 12)],
      annotations: [
        amma([p25], { fy: 2025, amit: { shortfall: 10 } }),
        amma([p26], { fy: 2026, amit: { shortfall: 10 } }),
      ],
      assetDefaults: [etf],
    });
    const sale = r.years.find((y) => y.fy === 2027)!.disposals[0]!;
    const notPosted = (sale.reasons ?? []).filter(
      (x) => x.kind === 'issue' && x.issue.code === 'amit_adjustment_not_posted',
    );
    expect(notPosted).toHaveLength(2);
  });

  it('a sale with no price in a foreign currency keeps the currency reason beside the unknown proceeds', () => {
    const r = compute([
      buy('2024-01-10', 10, 10),
      act({ type: 'SELL', date: '2025-03-01', quantity: 10, currency: 'USD' }),
    ]);
    const sale = r.years.find((y) => y.fy === 2025)!.disposals[0]!;
    expect(codes(sale.reasons)).toContain('proceeds_unknown');
    expect(codes(sale.reasons).length).toBeGreaterThan(1);
  });

  it('the 45-day test keeps an opening parcel’s own reason, such as its transfer having changed (s 207-145)', () => {
    const moved = act({ type: 'TRANSFER_IN', date: '2025-01-10', quantity: 100 });
    const parcel: OpeningParcel = {
      kind: 'opening_parcel',
      activityId: moved.id,
      parcelId: 'op1',
      acquired: '2020-01-10',
      costBaseAud: 1000,
      units: 100,
      status: 'confirmed',
      updatedAt: '2025-02-01T00:00:00Z',
      // Saved before the transfer changed in Wealthfolio.
      fingerprint: 'old',
    };
    const dividend = act({ type: 'DIVIDEND', date: '2025-10-15', amount: 70 });
    const r = compute([moved, dividend], {
      annotations: [
        parcel,
        divAnn(dividend.id, {
          fingerprint: activityFingerprint(dividend),
          frankedAud: 70,
          unfrankedAud: 0,
          frankingCreditAud: 30,
          relatedPayment: 'made',
          exDate: '2025-09-01',
        }),
      ],
      fingerprint: activityFingerprint,
    });
    const line = r.years.find((y) => y.fy === 2026)!.income[0]!;
    expect(codes(line.creditReasons)).toContain('annotation_stale');
  });

  it('a foreign currency dividend whose amounts don’t add up keeps both reasons on its amounts, as Performance shows', () => {
    const dividend = act({ type: 'DIVIDEND', date: '2025-10-15', amount: 70, currency: 'USD' });
    const r = compute([buy('2024-01-10', 100, 10), dividend], {
      annotations: [
        divAnn(dividend.id, {
          fingerprint: activityFingerprint(dividend),
          frankedAud: 50,
          unfrankedAud: 0,
          frankingCreditAud: 21.43,
        }),
      ],
      fingerprint: activityFingerprint,
    });
    const year = r.years.find((y) => y.fy === 2026)!;
    const both = ['dividend_amounts_mismatch', 'non_aud_currency'];
    expect(codes(year.income[0]!.amountsReasons).sort()).toEqual(both);
    const row = performanceReport({
      activities: r.parcelInput.activities,
      income: year.income,
      statements: [],
      prices: { VAS: [{ date: '2026-06-30', close: 10, currency: 'AUD' }] },
      start: null,
      end: '2026-06-30',
      issues: r.issues,
    }).rows[0]!;
    expect(codes(row.reasons)).toEqual(expect.arrayContaining(both));
  });

  it('a credit that doesn’t fit the franked amount makes Performance’s row Needs review, which counts it', () => {
    const dividend = act({ type: 'DIVIDEND', date: '2025-10-15', amount: 70 });
    const row = (frankingCreditAud: number) => {
      const r = compute([buy('2024-01-10', 100, 10), dividend], {
        annotations: [
          divAnn(dividend.id, {
            fingerprint: activityFingerprint(dividend),
            frankedAud: 70,
            unfrankedAud: 0,
            frankingCreditAud,
          }),
        ],
        fingerprint: activityFingerprint,
      });
      return performanceReport({
        activities: r.parcelInput.activities,
        income: r.years.find((y) => y.fy === 2026)!.income,
        statements: [],
        prices: { VAS: [{ date: '2026-06-30', close: 10, currency: 'AUD' }] },
        start: null,
        end: '2026-06-30',
        issues: r.issues,
      }).rows[0]!;
    };
    expect(row(30).status).toBe('confirmed');
    expect(row(1).status).toBe('needs_review');
    expect(codes(row(1).reasons)).toEqual(['franking_credit_mismatch']);
  });

  it('20M short of its New Zealand credit and the credit unconfirmed: both reasons (s 220-25)', () => {
    const payment = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 100 });
    const r = computeTax({
      activities: [buy('2024-01-10', 100, 10), payment],
      annotations: [
        amma([payment], {
          labels: { '13U': 0, '20E': 100, '20F': 30, '20M': 20 },
          attributionTotal: 100,
        }),
      ],
      assetDefaults: [etf],
    });
    const m = r.years.find((y) => y.fy === 2026)!.labels.find((l) => l.label === '20M')!;
    expect(codes(m.reasons)).toContain('statement_20f_unconfirmed');
    expect(
      m.reasons!.some((x) => x.kind === 'no_fix' && /less than its New Zealand/.test(x.message)),
    ).toBe(true);
  });

  it('an AMIT change in a foreign currency keeps its missing record dates beside the currency', () => {
    const missing: Issue = { code: 'record_date_missing', activityId: 'd1', message: 'No date.' };
    const review = weightedReview(
      act({ type: 'ADJUSTMENT', date: '2026-06-30', currency: 'USD' }),
      {
        fy: 2026,
        fyStart: '2025-07-01',
        fyEnd: '2026-06-30',
        recordDates: null,
        unitsSteady: false,
        datesMissing: [missing],
      },
      true,
    );
    expect(codes(review.reasons)).toEqual(['record_date_missing', 'no_fix']);
  });

  it('a franked dividend in US dollars waiting on related payments keeps the currency on its credit (s 207-145)', () => {
    const dividend = act({ type: 'DIVIDEND', date: '2025-10-15', amount: 70, currency: 'USD' });
    const r = compute([buy('2024-01-10', 100, 10), dividend], {
      annotations: [
        divAnn(dividend.id, {
          fingerprint: activityFingerprint(dividend),
          frankedAud: 70,
          unfrankedAud: 0,
          frankingCreditAud: 30,
          relatedPayment: 'made',
        }),
      ],
      fingerprint: activityFingerprint,
    });
    const year = r.years.find((y) => y.fy === 2026)!;
    expect(codes(year.income[0]!.creditReasons)).toEqual(['ex_date_missing', 'non_aud_currency']);
    const credits = year.labels.filter((l) => ['11U', '20F'].includes(l.label) && l.amountAud > 0);
    expect(credits.flatMap((l) => codes(l.reasons))).toContain('non_aud_currency');
  });

  it('a sale after 1 July 2027 with units it has no parcel for gives the oversold reason', () => {
    const r = compute([sell('2027-08-01', 10, 12)]);
    const sale = r.years.find((y) => y.fy === 2028)!.disposals[0]!;
    expect(codes(sale.reasons)).toEqual(['oversold']);
  });
});

describe('a reason about one holding says which', () => {
  it('the chart keeps a missing price for each of two holdings with the same symbol', () => {
    const held = (assetId: string) =>
      buy('2024-01-10', 10, 10, { assetId, symbol: 'SAME', accountId: 'acc1' });
    const s = performanceSeries({
      activities: [held('A'), held('B')],
      income: [],
      statements: [],
      prices: {},
      start: null,
      end: '2026-12-01',
    });
    expect(s.leftOutIds).toEqual(['A', 'B']);
    expect(Object.keys(s.priceReasons).sort()).toEqual(['A', 'B']);
  });

  it('a missing exchange rate names its holding, so two holdings missing the same rate are both listed', () => {
    const prices = convertPrices(
      {
        A: [{ date: '2026-06-29', close: 10, currency: 'USD' }],
        B: [{ date: '2026-06-29', close: 20, currency: 'USD' }],
      },
      {},
    );
    const a = missingPriceReason(prices.A, 'A', '2026-06-30');
    const b = missingPriceReason(prices.B, 'B', '2026-06-30');
    expect(a).toMatchObject({ kind: 'no_rate', assetId: 'A' });
    expect(uniqueReasons([a], [b])).toHaveLength(2);
  });

  it('Unrealised CGT’s foreign resident note names its holding on the total (s 115-115)', () => {
    const bought = (assetId: string) => buy('2010-01-10', 10, 10, { assetId, symbol: assetId });
    const { parcels } = compute([bought('A'), bought('B')], {
      assetDefaults: [
        { assetId: 'A', structure: 'ordinary_share' },
        { assetId: 'B', structure: 'ordinary_share' },
      ],
    });
    const price = [{ date: '2026-06-30', close: 50, currency: 'AUD' }];
    const total = unrealisedReport(parcels, { A: price, B: price }, '2026-06-30', {
      taxpayer: { entity: 'individual', residency: 'foreign_resident' },
    }).totals;
    const notes = (total.reasons ?? []).filter((x) => x.kind === 'no_fix');
    expect(notes.map((x) => x.kind === 'no_fix' && x.assetId)).toEqual(['A', 'B']);
  });
  it('20M short for two holdings names each, so the panel lists it under both', () => {
    const pay = (assetId: string) =>
      act({ type: 'DIVIDEND', date: '2026-03-01', amount: 100, assetId, symbol: assetId });
    const [a, b] = [pay('VAS'), pay('VGS')];
    const short = { labels: { '13U': 0, '20E': 100, '20F': 30, '20M': 20 }, attributionTotal: 100 };
    const r = computeTax({
      activities: [a, b],
      annotations: [amma([a], short), amma([b], { ...short, assetId: 'VGS' })],
      assetDefaults: [etf, { assetId: 'VGS', structure: 'etf_amit' }],
    });
    const m = r.years.find((y) => y.fy === 2026)!.labels.find((l) => l.label === '20M')!;
    const notes = (m.reasons ?? []).filter(
      (x) => x.kind === 'no_fix' && /less than/.test(x.message),
    );
    expect(notes.map((x) => x.kind === 'no_fix' && x.assetId)).toEqual(['VAS', 'VGS']);
  });

  it('an AMIT change’s notes and a sale’s dating notes name their holding', () => {
    const review = weightedReview(
      act({ type: 'ADJUSTMENT', date: '2026-06-30', currency: 'USD', assetId: 'VAS' }),
      {
        fy: 2026,
        fyStart: '2025-07-01',
        fyEnd: '2026-06-30',
        recordDates: null,
        unitsSteady: false,
      },
      true,
    );
    const named = (reasons: ReviewReason[] | undefined) =>
      (reasons ?? []).map((x) => x.kind === 'no_fix' && x.assetId);
    expect(named(review.reasons)).toEqual(['VAS', 'VAS']);
    expect(named(datingReasons({ leapDayAmbiguous: true }, 'VAS'))).toEqual(['VAS']);
  });
});
