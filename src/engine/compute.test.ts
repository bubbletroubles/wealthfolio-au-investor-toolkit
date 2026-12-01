import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { act, buy, divAnn, sell } from './test-helpers';
import type { AssetDefaults, Settings } from './types';
import { activityFingerprint } from './fingerprint';
import type { DistributionAnnotation, TaxActivity } from './types';

const etf: AssetDefaults = { assetId: 'VAS', structure: 'etf_amit' };
// A minimal synthetic annual tax statement.
const amma = (payments: TaxActivity[], extra: Partial<DistributionAnnotation> = {}): DistributionAnnotation => ({
  kind: 'distribution',
  accountId: 'acc1',
  assetId: 'VAS',
  fy: 2026,
  status: 'confirmed',
  updatedAt: '',
  labels: { '13U': 10 },
  capitalGains: { discountedShownAs: 'grossed_up' },
  cash: {},
  amit: {},
  payments: payments.map((p) => ({ activityId: p.id, fingerprint: activityFingerprint(p) })),
  ...extra,
});

const settings = (extra: Partial<Settings> = {}): Settings => ({
  schemaVersion: 1,
  taxpayers: [{ id: 'me', name: 'Me', entity: 'individual' }],
  accounts: [{ accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 }],
  matching: 'fifo_account',
  amitApportionment: 'record_date_weighted',
  cgtRules: { version: '2026.1', smsfDiscount: 1 / 3, withinCategoryLossOrder: 'largest_gain_first' },
  cpi: { source: 'abs' },
  carriedLosses: [],
  ...extra,
});

const label = (r: ReturnType<typeof computeTax>, fy: number, code: string) =>
  r.years.find((y) => y.fy === fy)!.labels.find((l) => l.label === code)!;

describe('computeTax', () => {
  it('splits results into one return per taxpayer by account, and leaves excluded accounts out', () => {
    const r = computeTax({
      activities: [
        buy('2024-01-10', 10, 10, { accountId: 'acc1' }),
        sell('2025-03-01', 10, 20, { accountId: 'acc1' }), // gain 100 for Me
        buy('2024-01-10', 10, 10, { accountId: 'acc2', assetId: 'X', symbol: 'X' }),
        sell('2025-03-01', 10, 40, { accountId: 'acc2', assetId: 'X', symbol: 'X' }), // gain 300 for Kid
        buy('2024-01-10', 10, 10, { accountId: 'acc3', assetId: 'Y', symbol: 'Y' }),
        sell('2025-03-01', 10, 90, { accountId: 'acc3', assetId: 'Y', symbol: 'Y' }), // excluded
      ],
      annotations: [],
      assetDefaults: [],
      settings: settings({
        taxpayers: [
          { id: 'me', name: 'Me', entity: 'individual' },
          { id: 'kid', name: 'Kid', entity: 'individual' },
        ],
        accounts: [
          { accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 },
          { accountId: 'acc2', taxpayerId: 'kid', ownershipPct: 100 },
          { accountId: 'acc3', taxpayerId: 'excluded', ownershipPct: 100 },
        ],
      }),
    });
    const year = (tp: string) => r.years.find((y) => y.fy === 2025 && y.taxpayer.id === tp)!;
    expect(year('me').labels.find((l) => l.label === '18H')!.amountAud).toBe(100);
    expect(year('kid').labels.find((l) => l.label === '18H')!.amountAud).toBe(300);
    expect(r.years.some((y) => y.taxpayer.id === 'excluded')).toBe(false);
    expect(r.parcels.some((p) => p.accountId === 'acc3')).toBe(false);
  });

  it('rolls an unused capital loss into the next year (s 102-15)', () => {
    const r = computeTax({
      activities: [
        buy('2023-01-10', 100, 10),
        sell('2024-03-01', 50, 4), // FY2024: loss 300
        sell('2025-03-01', 50, 30), // FY2025: gain 1000, discountable
      ],
      annotations: [],
      assetDefaults: [],
      settings: settings(),
    });
    expect(label(r, 2024, '18V').amountAud).toBe(300);
    // 1000 − 300 carried = 700, × 50% = 350.
    expect(label(r, 2025, '18A').amountAud).toBe(350);
    expect(label(r, 2025, '18H').amountAud).toBe(1000);
  });

  it('a carried-forward balance entered for a year overrides the roll-forward', () => {
    const r = computeTax({
      activities: [buy('2023-01-10', 100, 10), sell('2025-03-01', 100, 20)],
      annotations: [],
      assetDefaults: [],
      settings: settings({ carriedLosses: [{ taxpayerId: 'me', fy: 2025, amountAud: 200 }] }),
    });
    expect(label(r, 2025, '18A').amountAud).toBe(400);
  });

  it('small shareholder exemption confirms the credit when no related payments are declared (former ITAA 1936 s 160APHT; s 207-145)', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' });
    const r = computeTax({
      activities: [d],
      annotations: [divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 })],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
      settings: settings({ relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }] }),
    });
    expect(label(r, 2026, '11U')).toMatchObject({ amountAud: 300, status: 'confirmed' });
    expect(label(r, 2026, '11T').amountAud).toBe(700);
  });

  it('a credit with unknown related payments status stays Needs review (design spec, related payments rule)', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' });
    const r = computeTax({
      activities: [d],
      annotations: [divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 })],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
      settings: settings(),
    });
    expect(label(r, 2026, '11U').status).toBe('needs_review');
  });

  it('credits above $5,000 with no ex-dividend date stay Needs review: the 45-day rule needs it (s 207-145)', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 14000, id: 'd1' });
    const r = computeTax({
      activities: [d],
      annotations: [divAnn('d1', { frankedAud: 14000, unfrankedAud: 0, frankingCreditAud: 6000 })],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
      settings: settings({ relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }] }),
    });
    expect(label(r, 2026, '11U').status).toBe('needs_review');
  });

  it('TFN withheld in the activity tax field reaches 11V when the asset default says tfn', () => {
    const d = act({ type: 'DIVIDEND', date: '2026-03-01', amount: 53, tax: 47 });
    const r = computeTax({
      activities: [d],
      annotations: [],
      assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share', frankingPct: 0, taxFieldMeans: 'tfn' }],
      settings: settings(),
    });
    expect(label(r, 2026, '11V').amountAud).toBe(47);
    expect(label(r, 2026, '11S').amountAud).toBe(100);
  });

  it('an ETF distribution counts in the year its period ends and adds nothing to 11S/11T', () => {
    const etf: AssetDefaults = { assetId: 'VAS', structure: 'etf_amit' };
    const d = act({ type: 'DIVIDEND', date: '2026-07-16', amount: 88, id: 'd1' });
    const r = computeTax({
      activities: [d],
      annotations: [divAnn('d1', { periodEnd: '2026-06-30', recordDate: '2026-07-02' })],
      assetDefaults: [etf],
      settings: settings(),
    });
    expect(r.years.map((y) => y.fy)).toEqual([2026]);
    expect(label(r, 2026, '11S').amountAud).toBe(0);
  });

  it('works without settings, using one default individual taxpayer', () => {
    const r = computeTax({ activities: [buy('2023-01-10', 1, 10), sell('2024-03-01', 1, 20)], annotations: [], assetDefaults: [] });
    expect(r.years[0]!.taxpayer.entity).toBe('individual');
    expect(label(r, 2024, '18A').amountAud).toBe(5);
  });
});

describe('trust franking credits (13Q) follow the franking eligibility rules', () => {
  const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 14000 });
  const big = amma([pay], { labels: { '13C': 20000, '13Q': 6000 } });
  it('above the $5,000 small shareholder threshold (former ITAA 1936 s 160APHT) 13Q needs review', () => {
    const r = computeTax({
      activities: [pay],
      annotations: [big],
      assetDefaults: [etf],
      settings: settings({ relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }] }),
    });
    expect(label(r, 2026, '13Q').status).toBe('needs_review');
  });
  it('under the threshold with no related payments declared, 13Q follows the statement', () => {
    const small = amma([pay], { labels: { '13C': 70, '13Q': 21 } });
    const r = computeTax({
      activities: [pay],
      annotations: [small],
      assetDefaults: [etf],
      settings: settings({ relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }] }),
    });
    expect(label(r, 2026, '13Q').status).toBe('confirmed');
  });
});

describe('NZ franking credits (20F) follow the franking eligibility rules (ITAA 1997 s 220-25, s 207-145)', () => {
  const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 20 });
  // Synthetic: 20E 25 includes 20F 5; attribution total 25; AMIT 25 - 5 - cash 20 = 0.
  const nz = (labels: Partial<DistributionAnnotation['labels']>) =>
    amma([pay], { labels: { '20E': 25, '20M': 25, '20F': 5, ...labels }, attributionTotal: 25, cash: { gross: 20, net: 20 }, amit: { shortfall: 0 } });
  const declared = settings({ relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }] });

  it('20F counts toward the $5,000 small shareholder threshold (former ITAA 1936 s 160APHT)', () => {
    // 13Q 21 alone is under the threshold; 20F 5,000 takes the total over it.
    const over = amma([pay], { labels: { '13C': 70, '13Q': 21, '20E': 6000, '20M': 6000, '20F': 5000 }, attributionTotal: 6070 });
    const r = computeTax({ activities: [pay], annotations: [over], assetDefaults: [etf], settings: declared });
    expect(label(r, 2026, '13Q').status).toBe('needs_review');
    expect(label(r, 2026, '20F').status).toBe('needs_review');
  });

  it('under the threshold, 20F is Confirmed only with related payments declared', () => {
    const yes = computeTax({ activities: [pay], annotations: [nz({})], assetDefaults: [etf], settings: declared });
    expect(label(yes, 2026, '20F').status).toBe('confirmed');
    const no = computeTax({ activities: [pay], annotations: [nz({})], assetDefaults: [etf], settings: settings() });
    expect(label(no, 2026, '20F').status).toBe('needs_review');
  });

  it('a $0 13Q is not made Needs review by 20F credits alone', () => {
    const r = computeTax({ activities: [pay], annotations: [nz({})], assetDefaults: [etf], settings: settings() });
    expect(label(r, 2026, '13Q').status).toBe('confirmed');
  });
});

describe('CGT labels with a trust statement missing', () => {
  it('18H, 18A and 18V need review, since the trust gains are not in yet', () => {
    const r = computeTax({ activities: [act({ type: 'DIVIDEND', date: '2026-01-16', amount: 50 })], annotations: [], assetDefaults: [etf] });
    for (const code of ['18H', '18A', '18V']) expect(label(r, 2026, code).status).toBe('needs_review');
  });
});

describe('carried-forward losses and trust statements (s 102-15)', () => {
  it('a loss carried from a year whose trust gains are missing is not Confirmed in the next year', () => {
    const r = computeTax({
      activities: [
        buy('2024-01-10', 10, 20, { assetId: 'X', symbol: 'X' }),
        sell('2025-10-10', 10, 10, { assetId: 'X', symbol: 'X' }), // FY2026 loss 100
        act({ type: 'DIVIDEND', date: '2026-01-16', amount: 5 }), // VAS trust payment, no statement
        buy('2024-01-10', 10, 10, { assetId: 'Y', symbol: 'Y' }),
        sell('2026-10-10', 10, 30, { assetId: 'Y', symbol: 'Y' }), // FY2027 gain 200
      ],
      annotations: [],
      assetDefaults: [etf],
      settings: settings(),
    });
    expect(label(r, 2027, '18A').status).toBe('needs_review');
  });
});

describe('carried-forward losses and statements in review (s 102-15)', () => {
  it('a loss carried from a year whose statement does not add up is not Confirmed in the next year', () => {
    const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 5 });
    const r = computeTax({
      activities: [
        buy('2024-01-10', 10, 20, { assetId: 'X', symbol: 'X' }),
        sell('2025-10-10', 10, 10, { assetId: 'X', symbol: 'X' }), // FY2026 loss 100
        pay,
        buy('2024-01-10', 10, 10, { assetId: 'Y', symbol: 'Y' }),
        sell('2026-10-10', 10, 30, { assetId: 'Y', symbol: 'Y' }), // FY2027 gain 200
      ],
      // 18H 200 with no gains entered: the gain check fails, so the statement is in review.
      annotations: [amma([pay], { labels: { '13U': 5, '18H': 200 }, capitalGains: { discounted: 0, otherMethod: 0, discountedShownAs: 'grossed_up' } })],
      assetDefaults: [etf],
      settings: settings(),
    });
    expect(r.statements[0]!.status).toBe('needs_review');
    expect(label(r, 2027, '18A').status).toBe('needs_review');
  });
});

describe('one payment, one statement', () => {
  it('a payment listed on two statements (e.g. from an edited backup) leaves both in review', () => {
    const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 10 });
    const r = computeTax({
      activities: [pay],
      annotations: [amma([pay]), amma([pay], { accountId: 'acc1', assetId: 'VAS', fy: 2027 })],
      assetDefaults: [etf],
    });
    expect(r.statements.every((st) => st.status === 'needs_review')).toBe(true);
    expect(r.issues.some((i) => i.code === 'statement_payments_changed' && /also on another statement/.test(i.message))).toBe(true);
  });
});

describe('Needs data says why a year’s franking credits are Needs review (s 207-145)', () => {
  const pay = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 100 });
  const year = { activities: [pay], assetDefaults: [etf] };
  // A statement that adds up: 13U 10 + 13C 70 − 13Q 21 + 20E 41 = 100 cash.
  const st = (labels: DistributionAnnotation['labels']) => amma([pay], { labels, cash: { gross: 100, net: 100 } });

  it('no related payments answer for a year with trust franking credits: one item for that taxpayer and year', () => {
    const r = computeTax({ ...year, annotations: [st({ '13U': 10, '13C': 70, '13Q': 21, '20E': 41 })], settings: settings() });
    const item = r.issues.find((i) => i.code === 'related_payments_undeclared')!;
    expect(item).toMatchObject({ taxpayerId: 'me', fy: 2026 });
    expect(label(r, 2026, '13Q').status).toBe('needs_review');
  });

  it('answered: no item, and 13Q follows the statement', () => {
    const r = computeTax({
      ...year,
      annotations: [st({ '13U': 10, '13C': 70, '13Q': 21, '20E': 41 })],
      settings: settings({ relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }] }),
    });
    expect(r.issues.some((i) => i.code === 'related_payments_undeclared')).toBe(false);
    expect(r.issues.some((i) => i.code === 'trust_credits_over_threshold')).toBe(false);
  });

  it('trust credits over $5,000 (former ITAA 1936 s 160APHT; You and your shares 2026): an item explaining the 45-day rule isn’t checked for trust units', () => {
    const r = computeTax({
      ...year,
      annotations: [st({ '13U': 10, '13C': 70, '13Q': 6000, '20E': 41 })],
      settings: settings({ relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }] }),
    });
    expect(r.issues.find((i) => i.code === 'trust_credits_over_threshold')).toMatchObject({ taxpayerId: 'me', fy: 2026 });
    expect(label(r, 2026, '13Q').status).toBe('needs_review');
  });

  it('a 20F that no check confirms: an item on that statement', () => {
    // No attribution total, gross cash or AMIT figures: nothing can confirm 20F.
    const s = amma([pay], { labels: { '13U': 10, '20E': 5, '20F': 1 } });
    const r = computeTax({ ...year, annotations: [s], settings: settings({ relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }] }) });
    expect(r.issues.find((i) => i.code === 'statement_20f_unconfirmed')).toMatchObject({ accountId: 'acc1', assetId: 'VAS', fy: 2026 });
    expect(label(r, 2026, '20F').status).toBe('needs_review');
  });
});

describe('related payments answers per taxpayer and per payment (s 207-145)', () => {
  const twoTaxpayers = settings({
    taxpayers: [
      { id: 'me', name: 'Me', entity: 'individual' },
      { id: 'spouse', name: 'Spouse', entity: 'individual' },
    ],
    accounts: [
      { accountId: 'acc1', taxpayerId: 'me', ownershipPct: 100 },
      { accountId: 'acc2', taxpayerId: 'spouse', ownershipPct: 100 },
    ],
  });
  const share = [{ assetId: 'VAS', structure: 'ordinary_share' as const }];

  it('each taxpayer with an unanswered year gets their own item', () => {
    const r = computeTax({
      activities: [act({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' }), act({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd2', accountId: 'acc2' })],
      annotations: [divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 }), divAnn('d2', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 })],
      assetDefaults: share,
      settings: twoTaxpayers,
    });
    const items = r.issues.filter((i) => i.code === 'related_payments_undeclared').map((i) => i.taxpayerId).sort();
    expect(items).toEqual(['me', 'spouse']);
  });

  it('a credit with no answer points to the year’s question, not Settings', () => {
    const r = computeTax({
      activities: [act({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' })],
      annotations: [divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300 })],
      assetDefaults: share,
      settings: settings(),
    });
    const note = r.years.find((y) => y.fy === 2026)!.income[0]!.creditNote!;
    expect(note).toMatch(/Summary or in Needs data/);
    expect(note).not.toMatch(/Settings/);
  });

  it('a payment marked "Not sure" stays Needs review with its own item, whatever the year’s answer', () => {
    const r = computeTax({
      activities: [act({ type: 'DIVIDEND', date: '2026-03-01', amount: 700, id: 'd1' })],
      annotations: [divAnn('d1', { frankedAud: 700, unfrankedAud: 0, frankingCreditAud: 300, relatedPayment: 'unknown' })],
      assetDefaults: share,
      settings: settings({ relatedPaymentsDeclaration: [{ taxpayerId: 'me', fy: 2026, noneMade: true }] }),
    });
    expect(label(r, 2026, '11U').status).toBe('needs_review');
    expect(r.issues.some((i) => i.code === 'related_payment_unsure' && i.activityId === 'd1')).toBe(true);
    expect(r.issues.some((i) => i.code === 'related_payments_undeclared')).toBe(false);
    expect(r.years.find((y) => y.fy === 2026)!.income[0]!.creditNote).toMatch(/Not sure/);
  });
});
