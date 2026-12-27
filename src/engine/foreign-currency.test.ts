// Foreign currency: purchases and sales are converted to AUD; anything else not in AUD is used as
// entered and never Confirmed.
// Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { incomeItem } from './income';
import {
  conversionText,
  currenciesToConvert,
  majorCurrency,
  rateOn,
  type ForeignExchange,
} from './foreign-currency';
import { activityFingerprint } from './fingerprint';
import { buildParcels } from './parcels';
import { performanceReport } from './performance';
import { cgtScheduleReport, costBaseRegisterReport } from './reports';
import type { ReportContext } from './reports-csv';
import { act, buy, divAnn, sell } from './test-helpers';
import type { AssetDefaults, TaxActivity } from './types';

const share: AssetDefaults = { assetId: 'CBA', structure: 'ordinary_share' };
const label = (r: ReturnType<typeof computeTax>, fy: number, code: string) =>
  r.years.find((y) => y.fy === fy)!.labels.find((l) => l.label === code)!;

const performance = (activities: TaxActivity[]) =>
  performanceReport({
    activities,
    income: [],
    statements: [],
    prices: {},
    start: null,
    end: '2025-06-30',
  }).rows[0]!;

describe('foreign income and transfers from outside are not converted, so never Confirmed AUD', () => {
  it('USD interest makes 10L Needs review and raises an item', () => {
    const r = computeTax({
      activities: [act({ type: 'INTEREST', date: '2026-01-31', amount: 50, currency: 'USD' })],
      annotations: [],
      assetDefaults: [],
    });
    expect(label(r, 2026, '10L').status).toBe('needs_review');
    expect(r.issues.some((i) => i.code === 'non_aud_currency')).toBe(true);
  });
  it('AUD interest stays Confirmed', () => {
    const r = computeTax({
      activities: [act({ type: 'INTEREST', date: '2026-01-31', amount: 50 })],
      annotations: [],
      assetDefaults: [],
    });
    expect(label(r, 2026, '10L').status).toBe('confirmed');
  });
  it('a USD dividend reconciled against its details still needs review', () => {
    const a = act({
      type: 'DIVIDEND',
      date: '2026-01-31',
      assetId: 'CBA',
      amount: 100,
      currency: 'USD',
    });
    const item = incomeItem(a, divAnn(a.id, { frankedAud: 0, unfrankedAud: 100 }), share);
    expect(item.amountsStatus).toBe('needs_review');
    expect(item.issues.some((i) => i.code === 'non_aud_currency')).toBe(true);
  });

  it('a USD transfer in from outside is Needs review: its amount is the cost', () => {
    const activities = [
      act({ type: 'TRANSFER_IN', date: '2025-03-02', quantity: 10, amount: 500, currency: 'USD' }),
    ];
    const r = buildParcels({ activities });
    expect(r.parcels[0]!.status).toBe('needs_review');
    expect(r.issues.some((i) => i.code === 'non_aud_currency')).toBe(true);
    expect(performance(activities).status).toBe('needs_review');
  });
});

describe('splits and transfers between own accounts have no amount to convert', () => {
  it('a USD split keeps the cost base and its status (s 112-25)', () => {
    const activities = [
      buy('2024-01-10', 10, 10),
      act({ type: 'SPLIT', date: '2024-06-03', amount: 10, currency: 'USD' }),
    ];
    const r = buildParcels({ activities });
    expect(r.issues).toEqual([]);
    expect(r.parcels[0]).toMatchObject({ units: 100, costBase: 100, status: 'confirmed' });
    expect(performance(activities).notes.join()).not.toContain('not in AUD');
  });

  it('a USD transfer between own accounts keeps the cost base and its status, with no CGT event', () => {
    const activities = [
      buy('2020-01-10', 10, 10, { accountId: 'A' }),
      act({
        type: 'TRANSFER_OUT',
        date: '2025-03-01',
        accountId: 'A',
        quantity: 10,
        currency: 'USD',
      }),
      act({
        type: 'TRANSFER_IN',
        date: '2025-03-02',
        accountId: 'B',
        quantity: 10,
        currency: 'USD',
      }),
    ];
    const r = buildParcels({ activities });
    expect(r.issues).toEqual([]);
    expect(r.parcels.find((p) => p.accountId === 'B')).toMatchObject({
      costBase: 100,
      status: 'confirmed',
    });
    expect(performance(activities).notes.join()).not.toContain('not in AUD');
  });
});

describe('currency codes (as Wealthfolio matches them)', () => {
  it('pence and other quote units match in any letter case, but GBP is pounds', () => {
    for (const code of ['GBp', 'GBX', 'gbx', ' Gbx '])
      expect(majorCurrency(code)).toEqual({ currency: 'GBP', perUnit: 0.01 });
    expect(majorCurrency('ZAc')).toEqual({ currency: 'ZAR', perUnit: 0.01 });
    expect(majorCurrency('kwf')).toEqual({ currency: 'KWD', perUnit: 0.001 });
    for (const code of ['GBP', 'gbp'])
      expect(majorCurrency(code)).toEqual({ currency: 'GBP', perUnit: 1 });
  });

  it('a trade in aud is in Australian dollars, so a rate saved on it is not applied', () => {
    const trade = buy('2024-01-10', 10, 100, { currency: 'aud', fxRate: 1.5 });
    const r = compute([trade], fx());
    expect(currenciesToConvert([trade])).toEqual([]);
    expect(r.parcels[0]).toMatchObject({ costBase: 1000, status: 'confirmed' });
    expect(r.issues).toEqual([]);
    // Kept as entered, so the fingerprint of saved details doesn't change.
    expect(r.parcelInput.activities[0]!.currency).toBe('aud');
  });

  it('interest in aud stays Confirmed', () => {
    const r = compute([act({ type: 'INTEREST', date: '2026-01-31', amount: 50, currency: 'aud' })]);
    expect(label(r, 2026, '10L').status).toBe('confirmed');
    expect(r.issues.some((i) => i.code === 'non_aud_currency')).toBe(false);
  });

  it('the rate saved on a trade is used in an account whose currency is aud', () => {
    const rates = { USD: [{ date: '2024-01-10', rate: 1.5 }] };
    const trade = buy('2024-01-10', 10, 100, { currency: 'USD', fxRate: 1.52 });
    const r = compute([trade], fx(rates, { acc1: 'aud' }));
    expect(r.parcels[0]).toMatchObject({ costBase: 1520, status: 'confirmed' });
  });

  it('a trade in pence typed as gbx is not converted as pounds', () => {
    const r = compute([buy('2024-01-10', 100, 250, { currency: 'gbx', fxRate: 1.9 })], fx());
    expect(r.parcels[0]!.costBase).toBeCloseTo(475);
  });
});

const fx = (
  rates: ForeignExchange['rates'] = {},
  accountCurrency: ForeignExchange['accountCurrency'] = { acc1: 'AUD' },
): ForeignExchange => ({ rates, accountCurrency });

const compute = (activities: TaxActivity[], rates?: ForeignExchange) =>
  computeTax({ activities, annotations: [], assetDefaults: [], ...(rates && { fx: rates }) });

describe('foreign currency trades in AUD at the rate on the trade date (s 960-50(6) item 5)', () => {
  const usd = { currency: 'USD', fee: 10 };
  const rates = fx({
    USD: [
      { date: '2024-01-10', rate: 1.5 },
      { date: '2025-03-03', rate: 1.6 },
    ],
  });

  it('each amount is converted before the gain is worked out (s 960-50(4))', () => {
    const r = compute([buy('2024-01-10', 10, 100, usd), sell('2025-03-03', 10, 100, usd)], rates);
    const d = r.years.find((y) => y.fy === 2025)!.disposals[0]!;
    // Cost US$1,010 at 1.5; proceeds US$990 at 1.6. A loss in US dollars is a gain in AUD.
    expect(d.costBase).toBeCloseTo(1515);
    expect(d.proceeds).toBeCloseTo(1584);
    expect(d.gainOrLoss).toBeCloseTo(69);
    expect(d.status).toBe('estimated');
  });

  it('a trade with only an amount is converted too', () => {
    const r = compute(
      [act({ type: 'BUY', date: '2024-01-10', quantity: 10, amount: 1000, currency: 'USD' })],
      rates,
    );
    expect(r.parcels[0]!.costBase).toBeCloseTo(1500);
  });

  it('the rate saved on the trade is used, and is Confirmed when close to the market rate', () => {
    const r = compute([buy('2024-01-10', 10, 100, { ...usd, fxRate: 1.52 })], rates);
    expect(r.parcels[0]!.costBase).toBeCloseTo(1010 * 1.52);
    expect(r.parcels[0]!.status).toBe('confirmed');
    expect(r.issues).toEqual([]);
  });

  it('a saved rate more than 5% from the market rate (here entered upside down) is Needs review', () => {
    const r = compute([buy('2024-01-10', 10, 100, { ...usd, fxRate: 0.6667 })], rates);
    expect(r.parcels[0]!.status).toBe('needs_review');
    const issue = r.issues.find((i) => i.code === 'fx_rate_check')!;
    expect(issue.message).toContain("Wealthfolio's rate for 2024-01-10 is 1.5, more than 5% away");
  });

  it('a saved rate exactly 5% from the market rate is Confirmed, and any further is not', () => {
    const status = (fxRate: number, rate: number) =>
      compute(
        [buy('2024-01-10', 10, 100, { ...usd, fxRate })],
        fx({ USD: [{ date: '2024-01-10', rate }] }),
      ).parcels[0]!.status;
    expect(status(1.05, 1)).toBe('confirmed');
    expect(status(0.95, 1)).toBe('confirmed');
    expect(status(1.575, 1.5)).toBe('confirmed');
    expect(status(1.0501, 1)).toBe('needs_review');
    expect(status(0.9499, 1)).toBe('needs_review');
  });

  it('a saved rate with no market rate to compare with is Estimated', () => {
    const r = compute([buy('2024-01-10', 10, 100, { ...usd, fxRate: 1.52 })], fx());
    expect(r.parcels[0]!.status).toBe('estimated');
    expect(conversionText(r.parcels[0]!.converted!)).toContain('no rate near that day');
  });

  it("a saved rate in an account that isn't in AUD is to that account's currency, so it is not used", () => {
    const trade = buy('2024-01-10', 10, 100, { ...usd, fxRate: 0.8 });
    const r = compute([trade], { ...rates, accountCurrency: { acc1: 'GBP' } });
    expect(r.parcels[0]!.costBase).toBeCloseTo(1515);
    expect(r.parcels[0]!.converted?.source).toBe('wealthfolio');
  });

  it('with no rate at all, amounts stay as entered and Needs review', () => {
    for (const given of [undefined, fx()]) {
      const r = compute([buy('2024-01-10', 10, 100, usd)], given);
      expect(r.parcels[0]!.costBase).toBe(1010);
      expect(r.parcels[0]!.status).toBe('needs_review');
      expect(r.issues.map((i) => i.code)).toEqual(['non_aud_currency']);
    }
  });

  it('trades before 1 July 2003 are Needs review, whatever the rate (s 960-55(1), s 775-155)', () => {
    const at = (date: string) =>
      compute([buy(date, 10, 100, { ...usd, fxRate: 1.5 })], fx({ USD: [{ date, rate: 1.5 }] }))
        .parcels[0]!;
    expect(at('2003-06-30').status).toBe('needs_review');
    expect(at('2003-06-30').costBase).toBeCloseTo(1515);
    expect(at('2003-07-01').status).toBe('confirmed');
  });

  it('prices in pence are hundredths of a pound', () => {
    const trade = buy('2024-01-10', 10, 250, { currency: 'GBp' });
    expect(currenciesToConvert([trade])).toEqual(['GBP']);
    const r = compute([trade], fx({ GBP: [{ date: '2024-01-10', rate: 2 }] }));
    expect(r.parcels[0]!.costBase).toBeCloseTo(50);
  });

  it('a rate saved on a trade in pence is for the pound, as Wealthfolio applies it', () => {
    const trade = buy('2024-01-10', 10, 250, { currency: 'GBp', fxRate: 1.9 });
    const r = compute([trade], fx({ GBP: [{ date: '2024-01-10', rate: 1.91 }] }));
    expect(r.parcels[0]!.costBase).toBeCloseTo(47.5);
    expect(r.parcels[0]!.status).toBe('confirmed');
    expect(conversionText(r.parcels[0]!.converted!)).toContain('Converted from GBP at 1.9 ');
  });

  it('AUD trades are left alone and need no rates', () => {
    const trade = buy('2024-01-10', 10, 100, { fxRate: 1.5 });
    expect(currenciesToConvert([trade])).toEqual([]);
    const r = compute([trade], rates);
    expect(r.parcels[0]!).toMatchObject({ costBase: 1000, status: 'confirmed' });
    expect(r.parcels[0]!.converted).toBeUndefined();
  });

  it('converting a trade does not make details saved for it look changed', () => {
    const s = sell('2025-03-03', 10, 100, usd);
    const r = computeTax({
      activities: [buy('2024-01-10', 10, 100, { ...usd, id: 'b' }), s],
      annotations: [
        {
          kind: 'parcel_selection',
          activityId: s.id,
          fingerprint: activityFingerprint(s),
          status: 'confirmed',
          updatedAt: '',
          picks: [{ parcelId: 'p_b', units: 10 }],
        },
      ],
      assetDefaults: [],
      fingerprint: activityFingerprint,
      fx: rates,
    });
    expect(r.integrity.stale.size).toBe(0);
  });

  it('the performance report uses the same AUD amounts, with the rate in its notes', () => {
    const r = compute([buy('2024-01-10', 10, 100, usd), sell('2025-03-03', 10, 100, usd)], rates);
    const row = performanceReport({
      activities: r.parcelInput.activities,
      income: [],
      statements: [],
      prices: {},
      start: null,
      end: '2025-06-30',
    }).rows[0]!;
    expect(row.capitalGain).toBeCloseTo(69);
    expect(row.status).toBe('estimated');
    expect(row.notes.join(' ')).toContain(
      "1.5 Australian dollars, Wealthfolio's rate for 2024-01-10",
    );
  });

  it('the CSV files record the rate used and its source', () => {
    const ctx: ReportContext = {
      accountName: () => 'Broker',
      generatedAt: '2026-01-01',
      footer: [],
    };
    const r = compute([buy('2024-01-10', 20, 100, usd), sell('2025-03-03', 10, 100, usd)], rates);
    const year = r.years.find((y) => y.fy === 2025)!;
    const schedule = cgtScheduleReport(year, ctx).csv;
    expect(schedule).toContain('Cost: Converted from USD at 1.5');
    expect(schedule).toContain('Proceeds: Converted from USD at 1.6');
    expect(costBaseRegisterReport(year, r.parcels, ctx, '2026-11-30').csv).toContain(
      'Converted from USD at 1.5',
    );
  });
});

describe("Wealthfolio's rate for a day", () => {
  const rates = [
    { date: '2024-01-05', rate: 1.5 },
    { date: '2024-01-20', rate: 1.7 },
  ];
  it('is the last on or before it, up to 7 days old, never a later one', () => {
    expect(rateOn(rates, '2024-01-05')?.rate).toBe(1.5);
    expect(rateOn(rates, '2024-01-12')?.rate).toBe(1.5);
    expect(rateOn(rates, '2024-01-13')).toBeNull();
    expect(rateOn(rates, '2024-01-04')).toBeNull();
  });
});
