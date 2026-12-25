// Why a figure needs review (design spec, "Why a figure needs review"): each Needs review figure
// carries its reasons, each a Needs data item, a missing price or rate, or something with nothing
// to fix. Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { paymentReview } from './income';
import { performanceReport } from './performance';
import { convertPrices, type PriceQuote } from './prices';
import { combine, issueKey, noFix, uniqueReasons } from './review';
import { act, buy, divAnn, sell, unexplainedReviews } from './test-helpers';
import type { AssetDefaults, Issue, ReviewReason, TaxActivity } from './types';
import { unrealisedReport } from './unrealised';

const share: AssetDefaults = { assetId: 'VAS', structure: 'ordinary_share' };
const compute = (
  activities: TaxActivity[],
  extra: Partial<Parameters<typeof computeTax>[0]> = {},
) => computeTax({ activities, annotations: [], assetDefaults: [share], ...extra });
const codes = (reasons: ReviewReason[] | undefined) =>
  (reasons ?? []).map((r) => (r.kind === 'issue' ? r.issue.code : r.kind));
const item = (code: Issue['code']): Issue => ({ code, message: code });

describe('combining figures combines their reasons', () => {
  it('keeps the reasons of the figures that need review, each once', () => {
    const why = [{ kind: 'issue' as const, issue: item('oversold') }];
    const r = combine([
      { status: 'needs_review', reasons: why },
      { status: 'needs_review', reasons: why },
      { status: 'estimated', reasons: noFix('not shown') },
    ]);
    expect(r).toEqual({ status: 'needs_review', reasons: why });
  });

  it('has no reasons when nothing needs review', () => {
    expect(combine([{ status: 'confirmed' }, { status: 'estimated' }])).toEqual({
      status: 'estimated',
    });
  });

  it('a step that makes the figure Needs review adds its own reason', () => {
    const r = combine([{ status: 'confirmed' }], noFix('From 1 July 2027.'));
    expect(r).toEqual({ status: 'needs_review', reasons: noFix('From 1 July 2027.') });
  });

  it('the same Needs data item is one reason, matched by the key Needs data lists it by', () => {
    const a = { ...item('oversold'), activityId: 'x' };
    expect(issueKey(a)).toBe(issueKey({ ...a, message: 'other words' }));
    const reasons = uniqueReasons(
      [{ kind: 'issue', issue: a }],
      [{ kind: 'issue', issue: { ...a } }],
    );
    expect(reasons).toHaveLength(1);
  });

  it('the check finds a Needs review figure without a reason', () => {
    const result = { rows: [{ status: 'needs_review' }, { status: 'confirmed' }] };
    expect(unexplainedReviews(result)).toEqual(['.rows[0].status']);
  });

  it('the check wants each status explained by its own reasons field', () => {
    const why = noFix('Checked.');
    // A label reads amountsReasons and creditReasons on their own: general reasons don't do.
    const line = { status: 'confirmed', amountsStatus: 'needs_review', reasons: why };
    expect(unexplainedReviews(line)).toEqual(['(root).amountsStatus']);
    expect(unexplainedReviews({ ...line, amountsReasons: why })).toEqual([]);
    const year = { status: 'confirmed', trustCreditStatus: 'needs_review' };
    expect(unexplainedReviews(year)).toEqual(['(root).trustCreditStatus']);
  });
});

describe('capital gains say why they need review', () => {
  it('a sale with no price: its Needs data item, on the sale and on 18H', () => {
    const noPrice = act({ type: 'SELL', date: '2025-03-01', quantity: 10 });
    const r = compute([buy('2024-01-10', 10, 10), noPrice]);
    const year = r.years.find((y) => y.fy === 2025)!;
    expect(codes(year.disposals[0]!.reasons)).toEqual(['proceeds_unknown']);
    expect(codes(year.labels.find((l) => l.label === '18H')!.reasons)).toEqual([
      'proceeds_unknown',
    ]);
  });

  it('a sale from 1 July 2027 of units held on 30 June 2027 with no value for that day: its item (s 112-155)', () => {
    const r = compute([buy('2024-01-10', 10, 10), sell('2027-08-01', 10, 12)]);
    const sale = r.years.find((y) => y.fy === 2028)!.disposals[0]!;
    expect(codes(sale.reasons)).toEqual(['transition_value_missing']);
  });

  it('a transfer in with no history: the item asking for its opening parcels', () => {
    const r = compute([act({ type: 'TRANSFER_IN', date: '2024-01-10', quantity: 10 })]);
    expect(codes(r.parcels[0]!.reasons)).toEqual(['missing_opening_parcel']);
  });
});

describe('income says why it needs review', () => {
  const dividend = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70 });

  it('a dividend with no franking details: its item, on the payment and on 11S', () => {
    const r = compute([dividend]);
    const year = r.years.find((y) => y.fy === 2026)!;
    expect(codes(year.income[0]!.reasons)).toEqual(['dividend_without_franking']);
    expect(codes(year.labels.find((l) => l.label === '11S')!.reasons)).toEqual([
      'dividend_without_franking',
    ]);
  });

  it('details saved before the activity changed: the item saying so', () => {
    const r = compute([dividend], {
      annotations: [
        divAnn(dividend.id, {
          frankedAud: 70,
          unfrankedAud: 0,
          frankingCreditAud: 30,
          relatedPayment: 'none',
          fingerprint: 'old',
        }),
      ],
      fingerprint: activityFingerprint,
    });
    const line = r.years.find((y) => y.fy === 2026)!.income[0]!;
    expect(line.amountsStatus).toBe('needs_review');
    expect(codes(line.reasons)).toEqual(['annotation_stale']);
  });

  it('franked and unfranked amounts that do not add up: a new Needs data item for it', () => {
    const r = compute([dividend], {
      annotations: [
        divAnn(dividend.id, {
          frankedAud: 50,
          unfrankedAud: 0,
          frankingCreditAud: 21.43,
          relatedPayment: 'none',
          fingerprint: activityFingerprint(dividend),
        }),
      ],
      fingerprint: activityFingerprint,
    });
    const line = r.years.find((y) => y.fy === 2026)!.income[0]!;
    expect(codes(line.reasons)).toEqual(['dividend_amounts_mismatch']);
    expect(r.issues.map((i) => i.code)).toContain('dividend_amounts_mismatch');
  });
});

describe('franking credits and tax return labels say only their own reasons', () => {
  const label = (r: ReturnType<typeof compute>, id: string) =>
    r.years.find((y) => y.fy === 2026)!.labels.find((l) => l.label === id)!;
  const details = (a: TaxActivity, extra: Parameters<typeof divAnn>[1]) =>
    divAnn(a.id, { fingerprint: activityFingerprint(a), ...extra });

  it('a credit held up by its units’ purchase date names that, not the year’s related payments question (s 207-145)', () => {
    // Units transferred in with no purchase history, so the 45-day test can't be sure of their
    // dates. A related payment is made on this payment, so the test applies whatever the total.
    const moved = act({ type: 'TRANSFER_IN', date: '2025-01-10', quantity: 100 });
    const dividend = act({ type: 'DIVIDEND', date: '2025-10-15', amount: 70 });
    const r = compute([moved, dividend], {
      annotations: [
        details(dividend, {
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
    expect(line.creditStatus).toBe('needs_review');
    expect(codes(line.creditReasons)).toEqual(['missing_opening_parcel']);
    expect(codes(label(r, '11U').reasons)).toEqual(['missing_opening_parcel']);
  });

  it('a credit that doesn’t fit the franked amount: on 11U, not on 11S or 11T, which add up', () => {
    const dividend = act({ type: 'DIVIDEND', date: '2025-10-15', amount: 100 });
    const r = compute([buy('2024-01-10', 100, 10), dividend], {
      annotations: [
        details(dividend, {
          frankedAud: 70,
          unfrankedAud: 30,
          frankingCreditAud: 1,
          relatedPayment: 'none',
        }),
      ],
      fingerprint: activityFingerprint,
    });
    expect(label(r, '11S').status).toBe('confirmed');
    expect(label(r, '11T').status).toBe('confirmed');
    expect(label(r, '11U').status).toBe('needs_review');
    expect(codes(label(r, '11U').reasons)).toEqual(['franking_credit_mismatch']);
    const line = r.years.find((y) => y.fy === 2026)!.income[0]!;
    expect(codes(paymentReview(line).reasons)).toEqual(['franking_credit_mismatch']);
  });

  it('a credit that doesn’t fit says so while it waits on another answer too (s 202-60, s 207-145)', () => {
    const dividend = act({ type: 'DIVIDEND', date: '2025-10-15', amount: 70 });
    const reasons = (relatedPayment: 'made' | 'unknown') =>
      codes(
        label(
          compute([buy('2024-01-10', 100, 10), dividend], {
            annotations: [
              details(dividend, {
                frankedAud: 70,
                unfrankedAud: 0,
                frankingCreditAud: 1,
                relatedPayment,
              }),
            ],
            fingerprint: activityFingerprint,
          }),
          '11U',
        ).reasons,
      ).sort();
    expect(reasons('made')).toEqual(['ex_date_missing', 'franking_credit_mismatch']);
    expect(reasons('unknown')).toEqual(['franking_credit_mismatch', 'related_payment_unsure']);
  });

  it('11T lists what is wrong with the amounts, and 11U what holds up the credit', () => {
    // Franked $50 of a $70 payment: the amounts don't add up. A related payment is made and
    // there is no ex-dividend date, so the 45-day test (s 207-145) can't be done.
    const dividend = act({ type: 'DIVIDEND', date: '2025-10-15', amount: 70 });
    const r = compute([buy('2024-01-10', 100, 10), dividend], {
      annotations: [
        details(dividend, {
          frankedAud: 50,
          unfrankedAud: 0,
          frankingCreditAud: 21.43,
          relatedPayment: 'made',
        }),
      ],
      fingerprint: activityFingerprint,
    });
    expect(codes(label(r, '11T').reasons)).toEqual(['dividend_amounts_mismatch']);
    expect(codes(label(r, '11U').reasons)).toEqual(['ex_date_missing']);
  });
});

describe('reports say why they need review', () => {
  const usd = (date: string, close: number): PriceQuote => ({ date, close, currency: 'USD' });

  it('Unrealised CGT with no price: the holding and day, to look up in Wealthfolio', () => {
    const { parcels } = compute([buy('2024-01-10', 10, 10)]);
    const row = unrealisedReport(parcels, {}, '2026-06-30', { taxpayer: { entity: 'individual' } })
      .rows[0]!;
    expect(row.reasons).toEqual([
      expect.objectContaining({ kind: 'no_price', assetId: 'VAS', date: '2026-06-30' }),
    ]);
  });

  it('Unrealised CGT with a US dollar price and no rate: the missing exchange rate', () => {
    const { parcels } = compute([buy('2024-01-10', 10, 10)]);
    const prices = convertPrices({ VAS: [usd('2026-06-29', 10)] }, {});
    const row = unrealisedReport(parcels, prices, '2026-06-30', {
      taxpayer: { entity: 'individual' },
    }).rows[0]!;
    expect(row.reasons).toEqual([
      expect.objectContaining({ kind: 'no_rate', currency: 'USD', date: '2026-06-29' }),
    ]);
  });

  it('Performance links a sale with no price to its Needs data item, when given the items', () => {
    const noPrice = act({ type: 'SELL', date: '2025-03-01', quantity: 10 });
    const r = compute([buy('2024-01-10', 10, 10), noPrice]);
    const report = (issues?: Issue[]) =>
      performanceReport({
        activities: r.parcelInput.activities,
        income: [],
        statements: [],
        prices: {},
        start: null,
        end: '2025-06-30',
        ...(issues && { issues }),
      }).rows[0]!;
    expect(codes(report(r.issues).reasons)).toEqual(['proceeds_unknown']);
    // Without the items, the reason is the note itself.
    expect(codes(report().reasons)).toEqual(['no_fix']);
  });
});
