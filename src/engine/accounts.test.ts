import { describe, expect, it } from 'vitest';
import { confirmAccounts, EXCLUDED_TAXPAYER_ID } from './accounts';
import { computeTax } from './compute';
import { lockMatching } from './matching-locks';
import { addTaxpayer, assignAccount, defaultSettings, withAccounts } from './settings';
import { act, buy, divAnn, sell } from './test-helpers';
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
    const locked = lockMatching(two, 'default', '2025-06-30', '2026-12-27T00:00:00Z', activities);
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
});
