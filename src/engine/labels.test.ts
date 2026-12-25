// myTax labels for a year (design spec, "Tax return label summary (individual)"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { taxableIncomeReport } from './taxable-income';
import {
  act,
  ammaStatement,
  buy,
  divAnn,
  etf,
  label,
  settings,
  statementPaymentA,
  statementPaymentB,
} from './test-helpers';
import type { AssetDefaults } from './types';

describe('CGT labels with a trust statement missing', () => {
  it('18H, 18A and 18V need review, since the trust gains are not in yet', () => {
    const r = computeTax({
      activities: [act({ type: 'DIVIDEND', date: '2026-01-16', amount: 50 })],
      annotations: [],
      assetDefaults: [etf],
    });
    for (const code of ['18H', '18A', '18V'])
      expect(label(r, 2026, code).status).toBe('needs_review');
  });
});

describe('CFC income on a trust statement (tax return item 19, label K)', () => {
  const run = (labels: object) =>
    computeTax({
      activities: [statementPaymentA, statementPaymentB],
      annotations: [ammaStatement({ labels: { ...ammaStatement().labels, ...labels } })],
      assetDefaults: [etf],
      settings: settings(),
    });
  const year = (r: ReturnType<typeof run>) => r.years.find((y) => y.fy === 2026)!;

  it('goes at 19K, apart from 20E, shown only when there is some', () => {
    const some = run({ '19K': 7 });
    expect(label(some, 2026, '19K').amountAud).toBe(7);
    expect(label(some, 2026, '20E').amountAud).toBe(40);
    for (const labels of [{}, { '19K': 0 }])
      expect(year(run(labels)).labels.some((l) => l.label === '19K')).toBe(false);
  });

  it('has its own figure in the taxable income report, never added to 20E', () => {
    const report = taxableIncomeReport(year(run({ '19K': 7 })));
    for (const figures of [report.rows[0], report.totals])
      expect(figures).toMatchObject({ foreignIncome: 40, cfcIncome: 7 });
  });
});

describe('a directly held foreign share (ITAA 1936 s 44(1)(a)(i); ITAA 1997 s 6-5(4), s 770-10(1); ATO question 20)', () => {
  const fph = { assetId: 'FPH', symbol: 'FPH' };
  const bhp = { assetId: 'BHP', symbol: 'BHP' };
  const defaults: AssetDefaults[] = [
    { assetId: 'FPH', structure: 'ordinary_share' },
    { assetId: 'BHP', structure: 'ordinary_share' },
  ];
  // $85 paid after $15 of foreign tax: a $100 dividend, all unfranked.
  const foreign = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 85, tax: 15, ...fph });
  const local = act({ type: 'DIVIDEND', date: '2026-03-02', amount: 40, ...bhp });
  const run = () =>
    computeTax({
      activities: [buy('2025-01-01', 10, 10, fph), buy('2025-01-01', 10, 10, bhp), foreign, local],
      annotations: [
        divAnn(foreign.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 100 }),
        divAnn(local.id, { frankedAud: 0, unfrankedAud: 40 }),
      ],
      assetDefaults: defaults,
    });

  it('puts the dividend at 20E and 20M, grossed up by its foreign tax, and the tax at 20O, not at 11S (s 6-5(4), s 770-10(1); question 20 Parts E, F, H)', () => {
    const r = run();
    expect(label(r, 2026, '11S').amountAud).toBe(40);
    expect(label(r, 2026, '20E').amountAud).toBe(100);
    expect(label(r, 2026, '20M').amountAud).toBe(100);
    expect(label(r, 2026, '20O').amountAud).toBe(15);
    expect(label(r, 2026, '20E').status).toBe('confirmed');
  });

  it('agrees with the taxable income report on unfranked and foreign income (s 770-10(1))', () => {
    const r = run();
    const rows = taxableIncomeReport(r.years.find((y) => y.fy === 2026)!).rows;
    const sum = (f: (x: (typeof rows)[number]) => number) => rows.reduce((t, x) => t + f(x), 0);
    expect(label(r, 2026, '11S').amountAud).toBe(sum((x) => x.unfranked));
    expect(label(r, 2026, '20E').amountAud).toBe(sum((x) => x.foreignIncome));
    expect(label(r, 2026, '20O').amountAud).toBe(sum((x) => x.foreignTaxOffset));
  });

  it('shows item 20 only when there is foreign income, from a share or a trust (s 770-10(1))', () => {
    const r = computeTax({
      activities: [buy('2025-01-01', 10, 10, bhp), local],
      annotations: [divAnn(local.id, { frankedAud: 0, unfrankedAud: 40 })],
      assetDefaults: defaults,
    });
    const codes = r.years.find((y) => y.fy === 2026)!.labels.map((l) => l.label);
    expect(codes).not.toContain('20E');
  });

  it('puts a New Zealand franking company dividend at 20E and 20M whole, and its Australian franking credit at 20F, not 11T and 11U (s 220-25; question 20 Parts E, G)', () => {
    // $95 paid after $5 of NZ withholding: a $100 dividend, $70 franked with a $30 credit.
    const nz = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 95, tax: 5, ...fph });
    const r = computeTax({
      activities: [buy('2025-01-01', 10, 10, fph), nz],
      annotations: [
        divAnn(nz.id, {
          taxFieldMeans: 'foreign',
          frankedAud: 70,
          unfrankedAud: 30,
          frankingCreditAud: 30,
        }),
      ],
      assetDefaults: defaults,
    });
    expect(label(r, 2026, '11T').amountAud).toBe(0);
    expect(label(r, 2026, '11U').amountAud).toBe(0);
    expect(label(r, 2026, '20E').amountAud).toBe(100);
    expect(label(r, 2026, '20M').amountAud).toBe(100);
    expect(label(r, 2026, '20F').amountAud).toBe(30);
    expect(label(r, 2026, '20O').amountAud).toBe(5);
  });

  it('shows 20F as Needs review when a New Zealand dividend’s credit is wrongly saved as 0 (s 220-25)', () => {
    const nz = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 95, tax: 5, ...fph });
    const with20F = (frankedAud: number) =>
      computeTax({
        activities: [buy('2025-01-01', 10, 10, fph), nz],
        annotations: [
          divAnn(nz.id, {
            taxFieldMeans: 'foreign',
            frankedAud,
            unfrankedAud: 100 - frankedAud,
            frankingCreditAud: 0,
          }),
        ],
        assetDefaults: defaults,
      })
        .years.find((y) => y.fy === 2026)!
        .labels.find((l) => l.label === '20F');
    expect(with20F(70)).toMatchObject({ amountAud: 0, status: 'needs_review' });
    // With nothing franked, no credit is right, and there is no 20F to show.
    expect(with20F(0)).toBeUndefined();
  });

  it('keeps 11S as certain as the Australian dividends in it, whatever the foreign ones are (s 44(1)(a)(i))', () => {
    // The foreign dividend has no franking details, so it is Needs review; BHP is Confirmed.
    const r = computeTax({
      activities: [buy('2025-01-01', 10, 10, fph), buy('2025-01-01', 10, 10, bhp), foreign, local],
      annotations: [
        divAnn(foreign.id, { taxFieldMeans: 'foreign' }),
        divAnn(local.id, { frankedAud: 0, unfrankedAud: 40 }),
      ],
      assetDefaults: defaults,
    });
    expect(label(r, 2026, '20E').status).toBe('needs_review');
    expect(label(r, 2026, '11S').status).toBe('confirmed');
  });

  it('makes 20O Needs review over $1,000 of foreign tax, with an item to claim $1,000 or work out the limit (s 770-75(2); question 20 Part H)', () => {
    const run = (tax: number) => {
      const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 10000 - tax, tax, ...fph });
      return computeTax({
        activities: [buy('2025-01-01', 10, 10, fph), div],
        annotations: [
          divAnn(div.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 10000 }),
        ],
        assetDefaults: defaults,
      });
    };
    const over = run(1500);
    expect(label(over, 2026, '20O').amountAud).toBe(1500);
    expect(label(over, 2026, '20O').status).toBe('needs_review');
    expect(over.issues.filter((i) => i.code === 'foreign_tax_over_limit')).toHaveLength(1);
    const atLimit = run(1000);
    expect(label(atLimit, 2026, '20O').status).toBe('confirmed');
    expect(atLimit.issues.some((i) => i.code === 'foreign_tax_over_limit')).toBe(false);
  });

  it('puts the answer at 20O over $1,000, $1,000 or a worked-out limit, never more than the tax paid, and confirms it (s 770-75(2); question 20 Part H Step 2)', () => {
    const run = (claimAud: number, taxPaidAud = 1500) => {
      const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 8500, tax: 1500, ...fph });
      return computeTax({
        activities: [buy('2025-01-01', 10, 10, fph), div],
        annotations: [
          divAnn(div.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 10000 }),
        ],
        assetDefaults: defaults,
        settings: settings({
          foreignTaxClaim: [{ taxpayerId: 'me', fy: 2026, claimAud, taxPaidAud }],
        }),
      });
    };
    for (const [claim, at20O] of [
      [1000, 1000],
      [1234.5, 1234.5],
      [2000, 1500],
    ]) {
      const r = run(claim!);
      expect(label(r, 2026, '20O').amountAud).toBe(at20O);
      expect(label(r, 2026, '20O').status).toBe('confirmed');
      expect(r.issues.some((i) => i.code === 'foreign_tax_over_limit')).toBe(false);
    }
  });

  it('asks again when the foreign tax changes after the answer, since the limit depends on it (s 770-75(2))', () => {
    const run = (claimAud: number, taxPaidAud: number) => {
      const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 8500, tax: 1500, ...fph });
      return computeTax({
        activities: [buy('2025-01-01', 10, 10, fph), div],
        annotations: [
          divAnn(div.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 10000 }),
        ],
        assetDefaults: defaults,
        settings: settings({
          foreignTaxClaim: [{ taxpayerId: 'me', fy: 2026, claimAud, taxPaidAud }],
        }),
      });
    };
    // The answer was given when the year had $1,200 of foreign tax; it now has $1,500.
    const r = run(1000, 1200);
    expect(label(r, 2026, '20O').amountAud).toBe(1500);
    expect(label(r, 2026, '20O').status).toBe('needs_review');
    const issue = r.issues.find((i) => i.code === 'foreign_tax_over_limit')!;
    expect(issue.amountAud).toBe(1500);
    expect(issue.message).toMatch(/was for \$1,200\.00 of foreign tax, which has changed/);
  });

  it('ignores an old answer once the foreign tax it knows of is $1,000 or less, taking no limit to apply (s 770-75(2)(a))', () => {
    // The answer was a $500 limit for $1,500 of tax; a correction leaves $900.
    const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 9100, tax: 900, ...fph });
    const r = computeTax({
      activities: [buy('2025-01-01', 10, 10, fph), div],
      annotations: [
        divAnn(div.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 10000 }),
      ],
      assetDefaults: defaults,
      settings: settings({
        foreignTaxClaim: [{ taxpayerId: 'me', fy: 2026, claimAud: 500, taxPaidAud: 1500 }],
      }),
    });
    expect(label(r, 2026, '20O').amountAud).toBe(900);
    expect(label(r, 2026, '20O').status).toBe('confirmed');
    expect(r.issues.some((i) => i.code === 'foreign_tax_over_limit')).toBe(false);
  });

  it('applies an answer again when the foreign tax returns to the amount it was given for', () => {
    // The same as the answer above, with the tax back at $1,500.
    const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 8500, tax: 1500, ...fph });
    const r = computeTax({
      activities: [buy('2025-01-01', 10, 10, fph), div],
      annotations: [
        divAnn(div.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 10000 }),
      ],
      assetDefaults: defaults,
      settings: settings({
        foreignTaxClaim: [{ taxpayerId: 'me', fy: 2026, claimAud: 500, taxPaidAud: 1500 }],
      }),
    });
    expect(label(r, 2026, '20O').amountAud).toBe(500);
    expect(label(r, 2026, '20O').status).toBe('confirmed');
  });

  it('counts TFN withheld recorded on a foreign dividend at 11V, as the taxable income report does', () => {
    const div = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 85, tax: 15, ...fph });
    const r = computeTax({
      activities: [buy('2025-01-01', 10, 10, fph), div],
      annotations: [
        divAnn(div.id, {
          taxFieldMeans: 'foreign',
          frankedAud: 0,
          unfrankedAud: 100,
          tfnWithheldAud: 10,
        }),
      ],
      assetDefaults: defaults,
    });
    const report = taxableIncomeReport(r.years.find((y) => y.fy === 2026)!);
    expect(label(r, 2026, '11V').amountAud).toBe(10);
    expect(report.rows.find((x) => x.symbol === 'FPH')!.tfnWithheld).toBe(10);
  });
});
