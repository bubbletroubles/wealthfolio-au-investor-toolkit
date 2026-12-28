import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { creditMismatch, frankingCreditFor } from './franking';
import { attributeFy, incomeItem, paymentReview } from './income';
import { act, buy, divAnn } from './test-helpers';
import type { AssetDefaults, DividendAnnotation } from './types';

const etf: AssetDefaults = { assetId: 'VAS', structure: 'etf_amit' };
const share: AssetDefaults = { assetId: 'VAS', structure: 'ordinary_share', frankingPct: 1 };

describe('franking credit gross-up (ITAA 1997 s 202-60 maximum franking credit)', () => {
  it('$70 fully franked at 30% carries a $30 credit', () => {
    expect(frankingCreditFor(70, 0.3)).toBe(30);
  });
  it('$75 fully franked at 25% (base rate entity) carries a $25 credit', () => {
    expect(frankingCreditFor(75, 0.25)).toBe(25);
  });
});

describe('a saved franking credit has to fit the franked amount (ITAA 1997 s 202-60)', () => {
  it.each([
    [30, '2026-03-01', true],
    [23.33, '2026-03-01', true], // 25%
    [24.59, '2021-03-01', true], // 26%, 2020-21
    [26.55, '2019-03-01', true], // 27.5%, to 2019-20
    [26.55, '2026-03-01', false],
    [23.33, '2015-03-01', false], // before there was a lower rate
    [36.06, '2001-03-01', true], // 34%: rates this old aren't checked
    [29.96, '2026-03-01', true], // rounding
    [29.9, '2026-03-01', false],
    [1, '2026-03-01', false],
    [0, '2026-03-01', false],
  ])('%s dollars on 70 franked, paid %s: %s', (credit, paid, fits) => {
    expect(creditMismatch(credit, 70, paid) == null).toBe(fits);
  });
  it('per-share rounding on a large credit is let go', () => {
    expect(creditMismatch(6005, 14000, '2026-03-01')).toBeUndefined();
    expect(creditMismatch(6010, 14000, '2026-03-01')).toBeDefined();
  });
  it('each rate starts and ends on its own payment dates', () => {
    const fits = (credit: number, paid: string) => creditMismatch(credit, 70, paid) == null;
    const [at275, at26, at25, wrong] = [26.55, 24.59, 23.33, 1];
    // Unchecked until 1 July 2002, as older rates applied.
    expect([fits(wrong, '2002-06-30'), fits(wrong, '2002-07-01')]).toEqual([true, false]);
    expect([fits(at275, '2015-11-30'), fits(at275, '2015-12-01')]).toEqual([false, true]);
    expect([fits(at275, '2021-06-30'), fits(at275, '2021-07-01')]).toEqual([true, false]);
    expect([fits(at26, '2019-11-30'), fits(at26, '2019-12-01')]).toEqual([false, true]);
    expect([fits(at26, '2022-06-30'), fits(at26, '2022-07-01')]).toEqual([true, false]);
    expect([fits(at25, '2020-11-30'), fits(at25, '2020-12-01')]).toEqual([false, true]);
  });
  it('is checked against the holding’s usual franking % when the amounts are left to it', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd1' });
    const item = (frankingCreditAud: number) =>
      incomeItem(a, divAnn('d1', { frankingCreditAud }), share);
    expect(paymentReview(item(300)).status).toBe('needs_review');
    expect(item(300).issues.map((i) => i.code)).toEqual(['franking_credit_mismatch']);
    expect(paymentReview(item(30)).status).toBe('estimated');
  });
  it('names the 27.5% rate as such', () => {
    const a = act({ type: 'DIVIDEND', date: '2019-03-01', amount: 70, id: 'd1' });
    const r = incomeItem(
      a,
      divAnn('d1', { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 25.55 }),
      share,
    );
    expect(r.issues[0]!.message).toContain('or $26.55 at a 27.5% company tax rate:');
  });
  it('what is expected: at each rate it could be, or the company’s when that is known', () => {
    const rates = (...args: Parameters<typeof creditMismatch>) =>
      creditMismatch(...args)!.map((e) => e.rate);
    expect(rates(25.55, 70, '2019-03-01')).toEqual([0.3, 0.275]);
    expect(rates(1, 70, '2026-03-01')).toEqual([0.3, 0.25]);
    expect(rates(1, 70, '2026-03-01', 0.25)).toEqual([0.25]);
  });
  it('one that doesn’t is Needs review, with an item saying what is expected', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd1' });
    const r = incomeItem(
      a,
      divAnn('d1', { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 1 }),
      share,
    );
    expect(r).toMatchObject({
      frankingCreditAud: 1,
      amountsStatus: 'confirmed',
      creditReview: { status: 'needs_review' },
    });
    expect(paymentReview(r).status).toBe('needs_review');
    expect(r.issues.map((i) => i.code)).toEqual(['franking_credit_mismatch']);
    expect(r.issues[0]!.message).toContain(
      '$70.00 franked carries $30.00 at a 30% company tax rate or $23.33 at a 25% company tax rate:',
    );
  });
});

describe('financial year attribution (design spec; ITAA 1936 s 97, ITAA 1997 s 276-80)', () => {
  const july = act({ type: 'DIVIDEND', date: '2026-07-16' });

  it('company dividend belongs to the year it is paid', () => {
    const r = attributeFy(act({ type: 'DIVIDEND', date: '2026-07-03' }), 'ordinary_share', {
      periodEnd: '2026-06-30',
    });
    expect(r).toMatchObject({ fy: 2027, status: 'confirmed' });
  });
  it('trust distribution for the period ending 30 June 2026 is FY 2025/26 although record date and payment are in July', () => {
    const r = attributeFy(july, 'etf_amit', { periodEnd: '2026-06-30', recordDate: '2026-07-02' });
    expect(r).toMatchObject({ fy: 2026, status: 'confirmed' });
    expect(r.note).toBeUndefined();
  });
  it('no period end: a record date up to 10 July is the June period’s, a later one the new year’s', () => {
    // Issuers' 30 June periods had record dates of 30 June to 6 July 2026. A mid-month fund's July
    // distribution had one of 15 July 2025, paid 13 August 2025.
    const fy = (recordDate: string, date: string) =>
      attributeFy({ ...july, date }, 'etf_amit', { recordDate });
    expect(fy('2026-07-06', '2026-07-17')).toMatchObject({ fy: 2026, status: 'estimated' });
    expect(fy('2026-06-30', '2026-08-27')).toMatchObject({ fy: 2026, status: 'estimated' });
    expect(fy('2026-07-10', '2026-07-20').fy).toBe(2026);
    expect(fy('2026-07-11', '2026-07-20').fy).toBe(2027);
    expect(fy('2025-07-15', '2025-08-13')).toMatchObject({ fy: 2026, status: 'estimated' });
  });

  it('no period end, early-July record date: previous year, Estimated', () => {
    const r = attributeFy(july, 'etf_amit', { recordDate: '2026-07-02' });
    expect(r).toMatchObject({ fy: 2026, status: 'estimated' });
    expect(r.note).toContain('taken as the June period');
  });
  it('no period end, later record date: year of the record date, Estimated', () => {
    const r = attributeFy(act({ type: 'DIVIDEND', date: '2026-10-16' }), 'etf_amit', {
      recordDate: '2026-10-02',
    });
    expect(r).toMatchObject({ fy: 2027, status: 'estimated' });
  });
  it('no dates, paid late in July (Vanguard pays 16-20 July): previous year, Estimated', () => {
    expect(
      attributeFy(act({ type: 'DIVIDEND', date: '2026-07-20' }), 'etf_amit', undefined),
    ).toMatchObject({
      fy: 2026,
      status: 'estimated',
    });
  });
  it('no dates, paid outside July: year of payment, Estimated', () => {
    expect(
      attributeFy(act({ type: 'DIVIDEND', date: '2026-01-19' }), 'etf_amit', undefined),
    ).toMatchObject({
      fy: 2026,
      status: 'estimated',
    });
  });
});

describe('dividend amounts', () => {
  it('a statement figure wins over the calculated credit', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd1' });
    const r = incomeItem(
      a,
      divAnn('d1', { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 29.99 }),
      share,
    );
    expect(r.frankingCreditAud).toBe(29.99);
    expect(r.amountsStatus).toBe('confirmed');
  });
  it('per-asset franking default fills in an unannotated dividend as Estimated', () => {
    const r = incomeItem(
      act({ type: 'DIVIDEND', date: '2026-03-01', amount: 140 }),
      undefined,
      share,
    );
    expect(r).toMatchObject({ frankedAud: 140, frankingCreditAud: 60, amountsStatus: 'estimated' });
  });
  it('a dividend with no franking details is Needs review', () => {
    const r = incomeItem(act({ type: 'DIVIDEND', date: '2026-03-01', amount: 50 }), undefined, {
      assetId: 'VAS',
      structure: 'ordinary_share',
    });
    expect(r.amountsStatus).toBe('needs_review');
    expect(r.issues.map((i) => i.code)).toContain('dividend_without_franking');
  });
  it('franked + unfranked must equal cash plus amounts withheld', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, id: 'd2' });
    const r = incomeItem(
      a,
      divAnn('d2', { frankedAud: 7, unfrankedAud: 0, frankingCreditAud: 3 }),
      share,
    );
    expect(r.amountsStatus).toBe('needs_review');
  });
  it('an unfranked amount left blank is not taken as the rest: Needs review, with the same figures', () => {
    const a = act({ type: 'DIVIDEND', date: '2025-09-26', amount: 65.34, id: 'd3' });
    const item = (extra: Partial<DividendAnnotation>) =>
      incomeItem(a, divAnn('d3', { frankingCreditAud: undefined, ...extra }), {
        assetId: 'VAS',
        structure: 'ordinary_share',
      });
    const short = item({ frankedAud: 18.5 });
    expect(short).toMatchObject({
      frankedAud: 18.5,
      unfrankedAud: 46.84,
      amountsStatus: 'needs_review',
      amountsOff: { expectedAud: 65.34, enteredAud: 18.5 },
    });
    expect(short.issues[0]!.message).toContain(
      '$46.84 less than Wealthfolio shows, counting any tax taken out, with the unfranked amount left blank',
    );
    // Entered, or with nothing left over, it is Confirmed.
    expect(item({ frankedAud: 18.5, unfrankedAud: 46.84 }).amountsStatus).toBe('confirmed');
    const whole = item({ frankedAud: 65.34 });
    expect(whole.amountsStatus).toBe('confirmed');
    expect(whole.amountsOff).toBeUndefined();
  });
  it('trust distributions are taxed on the AMMA, not the cash: no franking from the payment', () => {
    const r = incomeItem(act({ type: 'DIVIDEND', date: '2026-07-16', amount: 88 }), undefined, etf);
    expect(r).toMatchObject({
      frankedAud: 0,
      unfrankedAud: 0,
      frankingCreditAud: 0,
      amountsStatus: 'needs_review',
    });
  });
});

describe('activity tax field (design spec, "Franking credits and dividends": an amount withheld, not a label)', () => {
  const taxed = (id: string) =>
    act({ type: 'DIVIDEND', date: '2026-03-01', amount: 53, tax: 47, id });

  it("'tfn' on a company dividend is TFN withheld (11V), and the gross includes it", () => {
    const r = incomeItem(taxed('t1'), undefined, {
      ...share,
      frankingPct: 0,
      taxFieldMeans: 'tfn',
    });
    expect(r).toMatchObject({
      tfnWithheldAud: 47,
      foreignTaxAud: 0,
      unfrankedAud: 100,
      amountsStatus: 'estimated',
    });
  });
  it("'foreign' is foreign tax, not TFN", () => {
    const r = incomeItem(taxed('t2'), undefined, {
      ...share,
      frankingPct: 0,
      taxFieldMeans: 'foreign',
    });
    expect(r).toMatchObject({ tfnWithheldAud: 0, foreignTaxAud: 47 });
  });
  it('the annotation overrides the asset default', () => {
    const r = incomeItem(taxed('t3'), divAnn('t3', { taxFieldMeans: 'non_resident' }), {
      ...share,
      frankingPct: 0,
      taxFieldMeans: 'tfn',
    });
    expect(r).toMatchObject({ tfnWithheldAud: 0, nonResidentWithheldAud: 47 });
  });
  it('unstated, AUD: inferred as TFN withholding (TAA 1953 Sch 1 s 12-140), Estimated', () => {
    const r = incomeItem(taxed('t4'), undefined, { ...share, frankingPct: 0 });
    expect(r).toMatchObject({
      taxWithheldAud: 47,
      tfnWithheldAud: 47,
      amountsStatus: 'estimated',
      taxFieldMeans: 'tfn',
    });
    expect(r.issues.map((i) => i.code)).toContain('tax_field_inferred');
  });
  it('unstated, AUD typed as aud: TFN withholding, not foreign tax', () => {
    const r = incomeItem({ ...taxed('t9'), currency: 'aud' }, undefined, {
      ...share,
      frankingPct: 0,
    });
    expect(r).toMatchObject({ foreignTaxAud: 0, tfnWithheldAud: 47, amountsStatus: 'estimated' });
    expect(r.issues.some((i) => i.code === 'non_aud_currency')).toBe(false);
  });
  it('unstated, foreign currency: inferred as foreign tax', () => {
    const r = incomeItem({ ...taxed('t7'), currency: 'USD' }, undefined, {
      ...share,
      frankingPct: 0,
    });
    expect(r).toMatchObject({ foreignTaxAud: 47, tfnWithheldAud: 0 });
  });
  it('trust payments ask nothing about the tax field: the AMMA has 13R', () => {
    const r = incomeItem(taxed('t9'), undefined, etf);
    expect(r.issues.map((i) => i.code)).not.toContain('tax_field_inferred');
  });
  it('a trust payment linked to a statement takes its year and status', () => {
    const r = incomeItem(
      act({ type: 'DIVIDEND', date: '2026-07-16', amount: 88 }),
      undefined,
      etf,
      {
        statementFy: 2026,
        statementStatus: 'confirmed',
      },
    );
    expect(r).toMatchObject({ fy: 2026, fyStatus: 'confirmed', amountsStatus: 'confirmed' });
  });
  it("'none' is ignored for labels without a review flag", () => {
    const r = incomeItem(taxed('t5'), undefined, {
      ...share,
      frankingPct: 0,
      taxFieldMeans: 'none',
    });
    expect(r).toMatchObject({ tfnWithheldAud: 0, foreignTaxAud: 0, amountsStatus: 'estimated' });
  });
  it('a franking statement reconciles against cash plus the tax field', () => {
    const r = incomeItem(
      taxed('t6'),
      divAnn('t6', {
        frankedAud: 0,
        unfrankedAud: 100,
        frankingCreditAud: 0,
        taxFieldMeans: 'tfn',
      }),
      share,
    );
    expect(r.amountsStatus).toBe('confirmed');
  });
});

describe('dividends: a non-tax amount in the tax field', () => {
  it('is not added to the gross dividend', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-01-31', assetId: 'CBA', amount: 53, tax: 47 });
    const item = incomeItem(a, divAnn(a.id, { taxFieldMeans: 'none' }), {
      ...share,
      frankingPct: 0,
    });
    expect(item.unfrankedAud).toBe(53);
  });
  it('a franking credit copied from the statement wins over the default %', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-01-31', assetId: 'CBA', amount: 70 });
    const ann = { ...divAnn(a.id), frankingCreditAud: 29.99 };
    expect(incomeItem(a, ann, { ...share, frankingPct: 1 }).frankingCreditAud).toBe(29.99);
  });
});

describe('trust payment year', () => {
  it('a period end saved on details whose activity changed needs review', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-07-16', amount: 10 });
    expect(
      attributeFy(a, 'etf_amit', { periodEnd: '2026-06-30', status: 'needs_review' }).status,
    ).toBe('needs_review');
  });
  it('an estimated year says how it was estimated', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-07-16', amount: 10 });
    const r = attributeFy(a, 'etf_amit', undefined);
    expect(r.fy).toBe(2026);
    expect(r.note).toContain('paid in July');
    expect(incomeItem(a, undefined, etf).fyNote).toBe(r.note);
  });
});

describe('saved franking credit on changed details', () => {
  it('keeps the review status of the details it came from', () => {
    const a = act({ type: 'DIVIDEND', date: '2026-01-31', assetId: 'CBA', amount: 140 });
    const ann = { ...divAnn(a.id), frankingCreditAud: 29.99, status: 'needs_review' as const };
    expect(incomeItem(a, ann, { ...share, frankingPct: 1 }).amountsStatus).toBe('needs_review');
  });
});

describe('saved details on a payment using the usual franking % (CLAUDE.md, fingerprints)', () => {
  const pay = act({ type: 'DIVIDEND', date: '2025-09-15', amount: 70 });
  const share: AssetDefaults = { assetId: 'VAS', structure: 'ordinary_share', frankingPct: 1 };
  for (const [name, saved] of [
    ['an ex-date', { exDate: '2025-09-01' }],
    ['a related-payment answer', { relatedPayments: 'none' }],
    ['a tax type', { taxTreatment: 'tfn' }],
  ] as const)
    it(`only ${name} saved, then the activity changed: Needs review`, () => {
      const annotation = divAnn(pay.id, {
        ...saved,
        frankingCreditAud: undefined,
        fingerprint: 'old',
      });
      const r = computeTax({
        activities: [buy('2025-01-10', 10, 5), pay],
        annotations: [annotation],
        assetDefaults: [share],
        fingerprint: activityFingerprint,
      });
      const income = r.years.find((y) => y.fy === 2026)!.income[0]!;
      expect(income.amountsStatus).toBe('needs_review');
      expect(income.reasons?.length).toBeGreaterThan(0);
    });
});
