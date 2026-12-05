// Taxable income report (design spec, "Portfolio reports"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { taxableIncomeReport } from './taxable-income';
import {
  act,
  ammaStatement,
  buy,
  divAnn,
  etf,
  settings,
  statementPaymentA,
  statementPaymentB,
} from './test-helpers';
import type { AssetDefaults } from './types';

describe('taxableIncomeReport', () => {
  const bhp = { assetId: 'BHP', symbol: 'BHP' };
  const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 70, ...bhp });
  const other = act({
    type: 'DIVIDEND',
    date: '2026-04-01',
    amount: 30,
    assetId: 'IOZ',
    symbol: 'IOZ',
  });
  const defaults: AssetDefaults[] = [
    etf,
    { assetId: 'BHP', structure: 'ordinary_share' },
    { assetId: 'IOZ', structure: 'etf_amit' },
  ];
  const r = computeTax({
    activities: [
      buy('2025-01-01', 100, 10),
      buy('2025-01-01', 10, 10, bhp),
      buy('2025-01-01', 10, 10, { assetId: 'IOZ', symbol: 'IOZ' }),
      div,
      other,
      statementPaymentA,
      statementPaymentB,
    ],
    annotations: [
      divAnn(div.id, { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 30 }),
      ammaStatement(),
    ],
    assetDefaults: defaults,
    settings: settings(),
  });
  const report = taxableIncomeReport(r.years.find((y) => y.fy === 2026)!);
  const row = (s: string) => report.rows.find((x) => x.symbol === s)!;

  it('takes company dividends and the franking credit allowed after the 45-day rule from the payment (s 207-145(1)(a), former ITAA 1936 s 160APHO)', () => {
    const b = row('BHP');
    expect(b.kind).toBe('company');
    expect(b.cash).toBe(70);
    expect(b.franked).toBe(70);
    expect(b.frankingCredits).toBe(30);
  });

  it('takes a trust holding from its annual tax statement labels (13U, 13C, 13Q, 18H, 20E, 20O)', () => {
    const v = row('VAS');
    expect(v.kind).toBe('trust');
    expect(v.cash).toBe(200);
    expect(v.trustIncome).toBe(50);
    expect(v.trustFranked).toBe(70);
    expect(v.frankingCredits).toBe(21);
    expect(v.capitalGains).toBe(70);
    expect(v.foreignIncome).toBe(40);
    expect(v.foreignTaxOffset).toBe(4);
    expect(v.amitShortfall).toBe(10);
  });

  it('marks a trust with no statement for the year Needs review', () => {
    const i = row('IOZ');
    expect(i.status).toBe('needs_review');
    expect(i.notes.join(' ')).toMatch(/No annual tax statement/);
    expect(report.totals.status).toBe('needs_review');
  });

  it('adds the rows into the totals', () => {
    expect(report.totals.cash).toBe(300);
    expect(report.totals.frankingCredits).toBe(51);
  });
});

describe('taxableIncomeReport: per account, foreign dividends and withholding', () => {
  const ioz = { assetId: 'IOZ', symbol: 'IOZ' };
  const nz = { assetId: 'FPH', symbol: 'FPH' };
  const defaults: AssetDefaults[] = [
    etf,
    { assetId: 'IOZ', structure: 'etf_amit' },
    { assetId: 'FPH', structure: 'ordinary_share' },
  ];
  const twoAccounts = settings({
    accounts: [
      { accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 },
      { accountId: 'acc2', taxpayerId: 'me', ownershipPct: 100 },
    ],
  });
  const year = (activities: Parameters<typeof computeTax>[0]['activities'], annotations = []) =>
    taxableIncomeReport(
      computeTax({
        activities,
        annotations,
        assetDefaults: defaults,
        settings: twoAccounts,
      }).years.find((y) => y.fy === 2026)!,
    );

  it('marks a trust Needs review when one of the two accounts holding it has no statement (design spec, "Taxable income report")', () => {
    const second = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 50, accountId: 'acc2' });
    const r = taxableIncomeReport(
      computeTax({
        activities: [
          buy('2025-01-01', 100, 10),
          buy('2025-01-01', 100, 10, { accountId: 'acc2' }),
          statementPaymentA,
          statementPaymentB,
          second,
        ],
        annotations: [ammaStatement()],
        assetDefaults: defaults,
        settings: twoAccounts,
      }).years.find((y) => y.fy === 2026)!,
    );
    const v = r.rows.find((x) => x.symbol === 'VAS')!;
    expect(v.cash).toBe(250);
    expect(v.status).toBe('needs_review');
    expect(v.notes.join(' ')).toMatch(/An account paid distributions/);
  });

  it('reports a foreign company dividend at 20E with its foreign tax at 20O, not as unfranked (s 770-10)', () => {
    const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 85, tax: 15, ...nz });
    const r = taxableIncomeReport(
      computeTax({
        activities: [buy('2025-01-01', 10, 10, nz), div],
        annotations: [divAnn(div.id, { taxFieldMeans: 'foreign' })],
        assetDefaults: defaults,
        settings: twoAccounts,
      }).years.find((y) => y.fy === 2026)!,
    );
    const f = r.rows.find((x) => x.symbol === 'FPH')!;
    expect(f.foreignIncome).toBe(100);
    expect(f.foreignTaxOffset).toBe(15);
    expect(f.unfranked).toBe(0);
  });

  it('reports a foreign company dividend with no foreign tax taken at 20E, by what the tax field means (s 770-10)', () => {
    const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 100, tax: 0, ...nz });
    const r = taxableIncomeReport(
      computeTax({
        activities: [buy('2025-01-01', 10, 10, nz), div],
        annotations: [divAnn(div.id, { taxFieldMeans: 'foreign' })],
        assetDefaults: defaults,
        settings: twoAccounts,
      }).years.find((y) => y.fy === 2026)!,
    );
    const f = r.rows.find((x) => x.symbol === 'FPH')!;
    expect(f.foreignIncome).toBe(100);
    expect(f.foreignTaxOffset).toBe(0);
    expect(f.unfranked).toBe(0);
  });

  it('makes a trust row with 13Q no more certain than label 13Q: Needs review until the related payments declaration is made (s 207-145(1)(a))', () => {
    const run = (extra: Parameters<typeof settings>[0]) =>
      computeTax({
        activities: [buy('2025-01-01', 100, 10), statementPaymentA, statementPaymentB],
        annotations: [ammaStatement()],
        assetDefaults: [etf],
        settings: settings(extra),
      }).years.find((y) => y.fy === 2026)!;
    const label13Q = (y: ReturnType<typeof run>) => y.labels.find((l) => l.label === '13Q')!.status;
    const undeclared = run({});
    expect(label13Q(undeclared)).toBe('needs_review');
    expect(taxableIncomeReport(undeclared).rows[0]!.status).toBe('needs_review');
    const declared = run({
      relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }],
    });
    expect(label13Q(declared)).not.toBe('needs_review');
    expect(taxableIncomeReport(declared).rows[0]!.status).toBe(label13Q(declared));
  });

  it('shows the TFN withheld from trust payments when no statement is entered (TAA 1953 Sch 1 s 12-140)', () => {
    const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 53, tax: 47, ...ioz });
    const r = year([buy('2025-01-01', 10, 10, ioz), div]);
    const i = r.rows.find((x) => x.symbol === 'IOZ')!;
    expect(i.tfnWithheld).toBe(47);
    expect(i.status).toBe('needs_review');
  });
});
