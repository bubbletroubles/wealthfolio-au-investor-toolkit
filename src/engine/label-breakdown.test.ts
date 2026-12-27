// What makes up each Summary label (design spec, "What makes up a label"). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { labelBreakdown } from './label-breakdown';
import { roundCents } from './money';
import {
  act,
  ammaStatement,
  buy,
  divAnn,
  etf,
  label,
  sell,
  settings,
  statementPaymentA,
  statementPaymentB,
  unexplainedReviews,
} from './test-helpers';
import type { AssetDefaults, Settings, TaxActivity } from './types';

const of = (symbol: string, accountId = 'acc1') => ({ assetId: symbol, symbol, accountId });
const shares = (...ids: string[]): AssetDefaults[] =>
  ids.map((assetId) => ({ assetId, structure: 'ordinary_share' }));
const twoAccounts = (extra: Partial<Settings> = {}) =>
  settings({
    accounts: ['acc1', 'acc2'].map((accountId) => ({
      accountId,
      taxpayerId: 'me',
      ownershipPct: 100,
    })),
    ...extra,
  });
const interest = (accountId: string, amount: number, tax = 0): TaxActivity =>
  act({
    type: 'INTEREST',
    date: '2025-12-31',
    amount,
    tax,
    accountId,
    assetId: null,
    symbol: null,
  });

/** Company dividends, a trust with a statement, interest, a foreign share, and sales. */
const everything = (extra: Partial<Settings> = {}) => {
  const coA = act({ type: 'DIVIDEND', date: '2025-10-01', amount: 70, ...of('CO') });
  const coB = act({ type: 'DIVIDEND', date: '2025-10-01', amount: 30, ...of('CO', 'acc2') });
  const oz = act({ type: 'DIVIDEND', date: '2025-11-01', amount: 20, ...of('OZ') });
  const nz = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 85, tax: 15, ...of('NZ') });
  return computeTax({
    activities: [
      buy('2024-01-10', 100, 10, of('CO')),
      buy('2024-01-10', 100, 10, of('CO', 'acc2')),
      buy('2024-01-10', 100, 10, of('OZ')),
      buy('2024-01-10', 100, 10, of('NZ')),
      buy('2024-01-10', 100, 10, of('VAS')),
      // Thirds of a cent: each part rounds on its own.
      buy('2024-02-10', 3, 33.335, of('SOLD')),
      sell('2025-09-01', 1, 50, of('SOLD')),
      sell('2025-09-02', 10, 15.005, of('CO')),
      sell('2025-09-03', 10, 6, of('OZ')),
      coA,
      coB,
      oz,
      nz,
      statementPaymentA,
      statementPaymentB,
      interest('acc1', 12.34, 1),
      interest('acc2', 5),
    ],
    annotations: [
      ammaStatement(),
      divAnn(coA.id, { frankedAud: 70, unfrankedAud: 0, frankingCreditAud: 30 }),
      divAnn(coB.id, { frankedAud: 20, unfrankedAud: 10, frankingCreditAud: 8.57 }),
      divAnn(oz.id, { frankedAud: 0, unfrankedAud: 20 }),
      divAnn(nz.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 100 }),
    ],
    assetDefaults: [etf, ...shares('CO', 'OZ', 'NZ', 'SOLD')],
    settings: twoAccounts(extra),
  });
};
const yearOf = (r: ReturnType<typeof computeTax>, fy = 2026) => r.years.find((y) => y.fy === fy)!;
const listed = (r: ReturnType<typeof computeTax>, code: string, shown?: (a: string) => boolean) =>
  labelBreakdown(yearOf(r), shown)
    .get(code)!
    .parts.map((p) => [p.symbol ?? p.accountId, p.amountAud]);

describe('what makes up a label', () => {
  it('adds up to the label to the cent, for every label that can be split', () => {
    const r = everything();
    const b = labelBreakdown(yearOf(r));
    for (const l of yearOf(r).labels.filter((x) => !['18A', '18V'].includes(x.label))) {
      const sum = roundCents(b.get(l.label)!.parts.reduce((t, p) => t + p.amountAud, 0));
      expect(sum, l.label).toBe(l.amountAud);
    }
  });

  it('lists a holding once, whichever accounts it is in, largest first', () => {
    expect(listed(everything(), '11S')).toEqual([
      ['OZ', 20],
      ['CO', 10],
    ]);
    expect(listed(everything(), '11T')).toEqual([['CO', 90]]);
  });

  it('lists interest by account (10L, 10M)', () => {
    expect(listed(everything(), '10L')).toEqual([
      ['acc1', 12.34],
      ['acc2', 5],
    ]);
    expect(listed(everything(), '10M')).toEqual([['acc1', 1]]);
  });

  it('splits 18H into gains, a trust’s included, with no line for a holding sold at a loss (s 102-5(1))', () => {
    const names = listed(everything(), '18H').map(([who]) => who);
    expect(names).toContain('VAS');
    expect(names).toContain('SOLD');
    expect(names).not.toContain('OZ');
  });

  it('shows only the chosen accounts, and leaves the label as it was', () => {
    const r = everything();
    const before = label(r, 2026, '11T').amountAud;
    expect(listed(r, '11T', (a) => a === 'acc2')).toEqual([['CO', 20]]);
    expect(listed(r, '10L', (a) => a === 'acc2')).toEqual([['acc2', 5]]);
    expect(label(r, 2026, '11T').amountAud).toBe(before);
  });

  it('lists a trust with no statement at $0, saying why the label needs review', () => {
    const r = computeTax({
      activities: [
        buy('2024-01-10', 10, 10),
        act({ type: 'DIVIDEND', date: '2026-01-16', amount: 50 }),
      ],
      annotations: [],
      assetDefaults: [etf],
      settings: settings(),
    });
    const [part, ...rest] = labelBreakdown(yearOf(r)).get('13U')!.parts;
    expect(part).toMatchObject({ symbol: 'VAS', amountAud: 0, status: 'needs_review' });
    expect(part!.reasons?.length).toBeGreaterThan(0);
    expect(rest).toEqual([]);
    expect(unexplainedReviews([...labelBreakdown(yearOf(r)).values()])).toEqual([]);
  });

  it('keeps each taxpayer’s holdings to themselves', () => {
    const r = everything({
      taxpayers: [
        { id: 'me', name: 'Me', entity: 'individual' },
        { id: 'sam', name: 'Sam', entity: 'individual' },
      ],
      accounts: [
        { accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 },
        { accountId: 'acc2', taxpayerId: 'sam', ownershipPct: 100 },
      ],
    });
    const parts = (id: string) =>
      labelBreakdown(r.years.find((y) => y.fy === 2026 && y.taxpayer.id === id)!).get('11T')!.parts;
    expect(parts('me').map((p) => p.amountAud)).toEqual([70]);
    expect(parts('sam').map((p) => p.amountAud)).toEqual([20]);
  });
});

describe('the working of a label that can’t be split', () => {
  const total = (steps: { amountAud: number }[]) =>
    roundCents(steps.reduce((t, s) => t + s.amountAud, 0));
  const working = (r: ReturnType<typeof computeTax>, code: string) =>
    labelBreakdown(yearOf(r)).get(code)!;

  for (const [what, carried] of [
    ['with none carried from earlier years', 0],
    ['with some of them used', 30],
    ['with more than the gains', 5000],
  ] as const)
    it(`18A and 18V: losses, then the discount, ${what} (s 102-5(1), s 102-10, s 102-15)`, () => {
      const r = everything({
        carriedLosses: carried ? [{ taxpayerId: 'me', fy: 2025, amountAud: carried }] : [],
      });
      const a = working(r, '18A');
      expect(a.parts).toEqual([]);
      expect(a.working[0]!.amountAud).toBe(label(r, 2026, '18H').amountAud);
      expect(total(a.working)).toBe(label(r, 2026, '18A').amountAud);
      const v = working(r, '18V');
      expect(v.working[0]!.amountAud).toBe(carried);
      expect(total(v.working)).toBe(label(r, 2026, '18V').amountAud);
    });

  it('20O: only over $1,000, from the tax paid to what is claimed (s 770-75(2))', () => {
    expect(working(everything(), '20O').working).toEqual([]);
    const paid = act({
      type: 'DIVIDEND',
      date: '2026-03-01',
      amount: 8500,
      tax: 1500,
      ...of('US'),
    });
    const r = computeTax({
      activities: [buy('2024-01-10', 100, 10, of('US')), paid],
      annotations: [
        divAnn(paid.id, { taxFieldMeans: 'foreign', frankedAud: 0, unfrankedAud: 10000 }),
      ],
      assetDefaults: shares('US'),
      settings: settings({
        foreignTaxClaim: [{ taxpayerId: 'me', fy: 2026, taxPaidAud: 1500, claimAud: 1200 }],
      }),
    });
    expect(label(r, 2026, '20O').amountAud).toBe(1200);
    const o = working(r, '20O');
    expect(o.parts.map((p) => p.amountAud)).toEqual([1500]);
    expect(o.working.map((s) => s.amountAud)).toEqual([1500, -300]);
  });
});
