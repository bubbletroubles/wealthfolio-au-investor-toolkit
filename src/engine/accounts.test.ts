import { describe, expect, it } from 'vitest';
import { confirmAccounts, EXCLUDED_TAXPAYER_ID } from './accounts';
import { computeTax } from './compute';
import { lockMatching } from './matching-locks';
import { performanceReport } from './performance';
import { addTaxpayer, assignAccount, defaultSettings, withAccounts } from './settings';
import { act, amma, buy, divAnn, sell } from './test-helpers';
import type { ReviewReason, Settings } from './types';

// acc1 was there at setup; acc2 came later.
const inAcc2 = { accountId: 'acc2' };
const activities = [
  buy('2024-01-10', 100, 10),
  buy('2024-01-10', 100, 10, inAcc2),
  sell('2025-08-01', 40, 15, inAcc2),
  act({ type: 'DIVIDEND', date: '2025-10-15', amount: 70, ...inAcc2 }),
  act({ type: 'INTEREST', date: '2025-11-15', amount: 5, assetId: null, ...inAcc2 }),
];
const one = confirmAccounts(defaultSettings(['acc1']), ['acc1']);
const { settings: two, id: sam } = addTaxpayer(one, 'Sam');
const run = (settings: Settings, acts = activities) =>
  computeTax({
    activities: acts,
    annotations: [],
    assetDefaults: [{ assetId: 'VAS', structure: 'ordinary_share' }],
    settings,
  });
const asked = (settings: Settings, acts = activities) =>
  run(settings, acts)
    .issues.filter((i) => i.code === 'account_new' || i.code === 'account_owner_unknown')
    .map((i) => [i.code, i.accountId]);
/** The kinds of figure held up by not knowing whose the account is. */
const heldUp = (settings: Settings) => {
  const r = run(settings);
  const y = r.years.find((x) => x.fy === 2026)!;
  const because = (x: { reasons?: { kind: string }[] }) =>
    (x.reasons ?? []).some(
      (z) =>
        z.kind === 'issue' &&
        'issue' in z &&
        (z.issue as { code: string }).code === 'account_owner_unknown',
    );
  return {
    sale: y.disposals.some(because),
    gain: because(y.cgt),
    payment: y.income.some(because),
    interest: y.interest.some(because),
    parcel: r.parcels.filter((p) => p.accountId === 'acc2').every(because),
    otherAccount: r.parcels.filter((p) => p.accountId === 'acc1').some(because),
    labels: y.labels.filter(because).map((l) => l.label),
  };
};

describe('an account added after the first setup (design spec, "Taxpayers and filters")', () => {
  it('is asked about once it has a transaction; with one taxpayer no figure is marked', () => {
    expect(asked(one, activities.slice(0, 1))).toEqual([]);
    expect(asked(one)).toEqual([['account_new', 'acc2']]);
    expect(heldUp(one)).toMatchObject({ sale: false, payment: false, parcel: false, labels: [] });
  });

  it('with several taxpayers, makes every figure from it Needs review, as it could be anyone’s', () => {
    expect(asked(two)).toEqual([['account_owner_unknown', 'acc2']]);
    const { labels, ...rest } = heldUp(two);
    expect(rest).toEqual({
      sale: true,
      gain: true,
      payment: true,
      interest: true,
      parcel: true,
      otherAccount: false,
    });
    expect(labels).toEqual(expect.arrayContaining(['10L', '18H', '18A', '11S']));
  });

  it('is asked about for each account, when several are added', () => {
    const third = [...activities, buy('2025-01-10', 5, 10, { accountId: 'acc3' })];
    expect(asked(two, third)).toEqual([
      ['account_owner_unknown', 'acc2'],
      ['account_owner_unknown', 'acc3'],
    ]);
    expect(asked(one, third).map(([, id]) => id)).toEqual(['acc2', 'acc3']);
  });

  it('has to be answered before anyone’s sales are locked in a period with its transactions', () => {
    const lock = (
      s: Settings,
      { who = 'default', through = '2026-06-30', acts = activities } = {},
    ) => lockMatching(s, who, through, '2026-12-01T00:00:00Z', acts);
    expect(() => lock(one)).toThrow(/new account has transactions/);
    expect(() => lock(two)).toThrow(/new account has transactions/);
    // It counts under the first taxpayer meanwhile, but may be the other's.
    expect(() => lock(two, { who: sam })).toThrow(/new account has transactions/);
    expect(() => lock(one, { through: '2000-06-30' })).not.toThrow();
    expect(() => lock(confirmAccounts(one, ['acc2']))).not.toThrow();
    // A transfer that takes effect in the period, though its new account's leg is dated after it.
    const move = { quantity: 50, unitPrice: 10, sourceGroupId: 'g' };
    const moved = [
      act({ type: 'TRANSFER_OUT', date: '2025-07-02', ...move, ...inAcc2 }),
      act({ type: 'TRANSFER_IN', date: '2025-06-30', ...move }),
    ];
    expect(() => lock(one, { through: '2025-06-30', acts: moved })).toThrow(/new account/);
    expect(() => lock(one, { through: '2025-06-29', acts: moved })).not.toThrow();
    // Paired without accounts left out, as the calculation pairs them.
    const unlinked = { ...move, sourceGroupId: null };
    const acts = [
      act({ type: 'TRANSFER_IN', date: '2025-07-02', ...unlinked, accountId: 'acc3' }),
      act({ type: 'TRANSFER_IN', date: '2025-06-30', ...unlinked }),
      act({ type: 'TRANSFER_OUT', date: '2025-07-02', ...unlinked, ...inAcc2 }),
    ];
    const without = assignAccount(one, 'acc3', EXCLUDED_TAXPAYER_ID);
    expect(() => lock(without, { through: '2025-06-30', acts })).toThrow(/new account/);
  });

  it('is settled by choosing its owner, confirming the one shown, or leaving it out', () => {
    const all = withAccounts(two, ['acc1', 'acc2']);
    for (const s of [
      assignAccount(all, 'acc2', sam),
      confirmAccounts(all, ['acc2']),
      assignAccount(all, 'acc2', EXCLUDED_TAXPAYER_ID),
    ])
      expect(asked(s)).toEqual([]);
    expect(heldUp(confirmAccounts(all, ['acc2'])).sale).toBe(false);
  });

  it('stays asked about when other settings are saved, which lists the account without an answer', () => {
    expect(asked(withAccounts(two, ['acc1', 'acc2']))).toEqual([['account_owner_unknown', 'acc2']]);
  });

  it('is not asked about one by one before the first setup, which asks about every account', () => {
    expect(asked(defaultSettings(['acc1']))).toEqual([]);
  });

  it('a holding bought in an account already confirmed asks nothing about whose it is', () => {
    const more = [activities[0]!, buy('2026-01-10', 5, 20, { assetId: 'NEW', symbol: 'NEW' })];
    expect(asked(two, more)).toEqual([]);
  });

  it('can be given to its owner or left out while the first taxpayer has a lock, which was never on it', () => {
    // Locked before the account was added: a lock isn't taken with its transactions unanswered.
    const before = activities.filter((a) => a.accountId === 'acc1');
    const locked = lockMatching(two, 'default', '2025-06-30', '2026-12-27T00:00:00Z', before);
    const all = withAccounts(locked, ['acc1', 'acc2']);
    expect(assignAccount(all, 'acc2', sam).confirmedAccounts).toEqual(['acc1', 'acc2']);
    expect(() => assignAccount(all, 'acc2', EXCLUDED_TAXPAYER_ID)).not.toThrow();
    expect(() => assignAccount(all, 'acc1', sam)).toThrow(/locked/);
    // Once answered, the account is held by its taxpayer's lock like any other.
    expect(() => assignAccount(confirmAccounts(all, ['acc2']), 'acc2', sam)).toThrow(/locked/);
  });
});

describe('figures in other accounts that depend on a new account, with several taxpayers', () => {
  const unknown = (x: { reasons?: ReviewReason[] }) =>
    (x.reasons ?? []).some((r) => r.kind === 'issue' && r.issue.code === 'account_owner_unknown');

  it('sales and parcels are Needs review from the day its units arrive, not before', () => {
    const move = { date: '2025-09-01', quantity: 50, unitPrice: 10, sourceGroupId: 'g' };
    const r = run(two, [
      buy('2024-01-10', 100, 10),
      buy('2024-01-10', 100, 10, inAcc2),
      sell('2025-08-01', 10, 15, { id: 'before' }),
      act({ type: 'TRANSFER_OUT', ...move, ...inAcc2 }),
      act({ type: 'TRANSFER_IN', ...move }),
      sell('2025-10-01', 10, 15, { id: 'after' }),
    ]);
    const sale = (id: string) =>
      r.years.flatMap((y) => y.disposals).find((d) => d.activityId === id)!;
    expect(unknown(sale('before'))).toBe(false);
    expect(unknown(sale('after'))).toBe(true);
    expect(r.parcels.filter((p) => p.accountId === 'acc1').every(unknown)).toBe(true);
  });

  it('a credit the 45-day test decided is Needs review if the new account traded that holding (former s 160APHO)', () => {
    const dividend = (assetId: string) =>
      act({ id: assetId, type: 'DIVIDEND', date: '2025-10-15', amount: 14000, assetId });
    const both = ['VAS', 'CBA'].flatMap((assetId) => [
      buy('2024-01-10', 100, 10, { assetId }),
      dividend(assetId),
    ]);
    const acts = [...both, buy('2025-09-20', 100, 10, inAcc2)];
    const r = computeTax({
      activities: acts,
      annotations: both
        .filter((a) => a.type === 'DIVIDEND')
        .map((a) =>
          divAnn(a.id, {
            frankedAud: 14000,
            unfrankedAud: 0,
            frankingCreditAud: 6000,
            exDate: '2025-10-01',
            relatedPayment: 'none',
          }),
        ),
      assetDefaults: ['VAS', 'CBA'].map((assetId) => ({ assetId, structure: 'ordinary_share' })),
      settings: two,
    });
    const line = (id: string) => r.years.flatMap((y) => y.income).find((i) => i.activityId === id)!;
    expect(line('VAS').holdingPeriod).not.toBeNull();
    expect(line('VAS').creditStatus).toBe('needs_review');
    expect(unknown({ reasons: line('VAS').creditReasons })).toBe(true);
    // Its cash amounts don't depend on the test, and the new account never held CBA.
    expect(line('VAS').amountsStatus).toBe('confirmed');
    expect(line('CBA').creditStatus).toBe('confirmed');
  });

  it('rows of the Performance report are Needs review while they count its units or trades', () => {
    const move = { date: '2025-09-01', quantity: 50, unitPrice: 10, sourceGroupId: 'g' };
    const acts = [
      buy('2024-01-10', 100, 10),
      buy('2024-01-10', 100, 10, { assetId: 'CBA', symbol: 'CBA' }),
      buy('2024-01-10', 50, 10, inAcc2),
      act({ type: 'TRANSFER_OUT', ...move, ...inAcc2 }),
      act({ type: 'TRANSFER_IN', ...move }),
    ];
    const { ownersOf } = run(two, acts);
    const statuses = (start: string | null, end: string, accountId?: string) => {
      const covered = acts.filter((a) => !accountId || a.accountId === accountId);
      const quote = [start, end].flatMap((date) => (date ? [{ date, close: 12 }] : []));
      const r = performanceReport({
        activities: covered,
        income: [],
        statements: [],
        prices: { VAS: quote, CBA: quote } as never,
        start,
        end,
        ownersOf,
      });
      return Object.fromEntries(r.rows.map((x) => [x.assetId, unknown(x)]));
    };
    // Bought in the period, held all through it, and moved to the other account.
    expect(statuses(null, '2025-06-30')).toEqual({ VAS: true, CBA: false });
    expect(statuses('2024-07-01', '2025-06-30')).toEqual({ VAS: true, CBA: false });
    expect(statuses('2025-10-01', '2025-12-31', 'acc1')).toEqual({ VAS: true, CBA: false });
    // The confirmed account alone, before the units came.
    expect(statuses(null, '2025-06-30', 'acc1')).toEqual({ VAS: false, CBA: false });
  });

  describe('the $5,000 small shareholder exemption (former s 160APHT(1)(b))', () => {
    // CBA in acc1, held too briefly to pass the 45-day test; VAS in the new account.
    const creditsOf = (known: number, added: number, settings = two) => {
      const paid = (id: string, credit: number, accountId: string) => ({
        activity: act({
          id,
          type: 'DIVIDEND',
          date: '2025-10-15',
          amount: (credit * 7) / 3,
          assetId: id,
          accountId,
        }),
        details: divAnn(id, {
          frankedAud: (credit * 7) / 3,
          unfrankedAud: 0,
          frankingCreditAud: credit,
          exDate: '2025-10-01',
          relatedPayment: 'none',
        }),
      });
      const both = [paid('CBA', known, 'acc1'), paid('VAS', added, 'acc2')];
      const r = computeTax({
        activities: [
          buy('2025-09-20', 100, 10, { assetId: 'CBA' }),
          sell('2025-10-05', 100, 10, { assetId: 'CBA' }),
          buy('2024-01-10', 100, 10, inAcc2),
          ...both.map((x) => x.activity),
        ],
        annotations: both.map((x) => x.details),
        assetDefaults: ['VAS', 'CBA'].map((assetId) => ({ assetId, structure: 'ordinary_share' })),
        settings,
      });
      const cba = r.years.flatMap((y) => y.income).find((i) => i.activityId === 'CBA')!;
      return [cba.creditStatus === 'needs_review', unknown({ reasons: cba.creditReasons })];
    };

    it('a credit is Needs review when the new account’s credits take the year over it', () => {
      expect(creditsOf(3000, 3000)).toEqual([true, true]);
    });

    it('but not when the total is within it, exactly at it, or over it, either way', () => {
      expect(creditsOf(3000, 1500)).toEqual([false, false]);
      expect(creditsOf(3000, 2000)).toEqual([false, false]);
      expect(creditsOf(6000, 3000)).toEqual([false, false]);
    });

    it('also for the other taxpayer, whose year goes over it if the account is theirs', () => {
      const cbaIsSams = assignAccount(two, 'acc1', sam);
      expect(creditsOf(3000, 3000, cbaIsSams)).toEqual([true, true]);
      expect(creditsOf(3000, 1500, cbaIsSams)).toEqual([false, false]);
    });

    it('and for a trust’s credits, which count towards it (13Q)', () => {
      const pay = act({
        id: 'etf',
        type: 'DIVIDEND',
        date: '2025-10-15',
        amount: 100,
        assetId: 'ETF',
      });
      const theirs = act({
        id: 'd',
        type: 'DIVIDEND',
        date: '2025-10-15',
        amount: 7000,
        ...inAcc2,
      });
      const r = computeTax({
        activities: [
          buy('2024-01-10', 100, 10, { assetId: 'ETF' }),
          buy('2024-01-10', 100, 10, inAcc2),
          pay,
          theirs,
        ],
        annotations: [
          amma([pay], { assetId: 'ETF', labels: { '13U': 100, '13Q': 3000 } }),
          divAnn('d', { frankedAud: 7000, unfrankedAud: 0, frankingCreditAud: 3000 }),
        ],
        assetDefaults: [
          { assetId: 'ETF', structure: 'etf_amit' },
          { assetId: 'VAS', structure: 'ordinary_share' },
        ],
        settings: two,
      });
      const y = r.years.find((x) => x.fy === 2026)!;
      expect(y.trustCreditStatus).toBe('needs_review');
      expect(unknown({ reasons: y.trustCreditReasons })).toBe(true);
    });
  });
});
