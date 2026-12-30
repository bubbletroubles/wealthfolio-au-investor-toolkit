// Sales against annual tax statements when units have moved between accounts (design spec,
// "States"; ITAA 1997 s 104-107B). Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { computeTax } from './compute';
import { activityFingerprint } from './fingerprint';
import { lockMatching } from './matching-locks';
import { previewSale } from './parcels';
import { act, amma, buy, divAnn, etf, sell, settings } from './test-helpers';
import type { TaxActivity } from './types';

const accounts = ['acc1', 'acc2', 'acc3'].map((accountId) => ({
  accountId,
  taxpayerId: 'me',
  ownershipPct: 100,
}));

const move = (date: string, from: string, to: string, quantity = 100): TaxActivity[] => [
  act({ type: 'TRANSFER_OUT', date, quantity, accountId: from, sourceGroupId: date }),
  act({ type: 'TRANSFER_IN', date, quantity, accountId: to, sourceGroupId: date }),
];

const bought = buy('2025-07-01', 100, 8);
const paid = act({ type: 'DIVIDEND', date: '2026-01-16', amount: 100 });

const dated = (recordDate: string) =>
  divAnn(paid.id, { fingerprint: activityFingerprint(paid), recordDate });

const saleStatus = (
  activities: TaxActivity[],
  { amit = { excess: 10 }, drafts = [] as TaxActivity[], recordDate = '' } = {},
) => {
  const r = computeTax({
    activities: [bought, paid, ...activities],
    annotations: [amma([paid], { amit }), ...(recordDate ? [dated(recordDate)] : [])],
    assetDefaults: [etf],
    settings: settings({ accounts }),
    fingerprint: activityFingerprint,
    draftActivities: drafts,
  });
  return r.years.flatMap((y) => y.disposals).map((d) => d.status);
};

describe('a sale of units moved from the account a statement is for (s 104-107B)', () => {
  const soldIn = (accountId: string) => sell('2026-09-01', 100, 10, { accountId });

  it('is Needs review while the cost base change is not posted, as in the old account', () => {
    expect(saleStatus([soldIn('acc1')])).toEqual(['needs_review']);
    expect(saleStatus([...move('2026-08-01', 'acc1', 'acc2'), soldIn('acc2')])).toEqual([
      'needs_review',
    ]);
  });

  it('is followed back through more than one move', () => {
    const moves = [...move('2026-08-01', 'acc1', 'acc2'), ...move('2026-08-15', 'acc2', 'acc3')];
    expect(saleStatus([...moves, soldIn('acc3')])).toEqual(['needs_review']);
  });

  it('is Needs review when sold in the new account during the statement year', () => {
    const sold = sell('2026-06-01', 100, 10, { accountId: 'acc2' });
    expect(saleStatus([...move('2026-03-01', 'acc1', 'acc2'), sold])).toEqual(['needs_review']);
  });

  it('is Needs review while a draft that doesn’t match the statement is left over', () => {
    const draft = act({
      type: 'ADJUSTMENT',
      subtype: 'RETURN_OF_CAPITAL',
      date: '2026-06-30',
      amount: 10,
    });
    const activities = [...move('2026-08-01', 'acc1', 'acc2'), soldIn('acc2')];
    expect(saleStatus(activities, { amit: { excess: 0 }, drafts: [draft] })).toEqual([
      'needs_review',
    ]);
  });

  it('is not marked for units moved before the statement year began', () => {
    const early = [buy('2024-07-01', 100, 8), ...move('2025-03-01', 'acc1', 'acc2')];
    const sold = sell('2026-09-01', 100, 10, { accountId: 'acc2' });
    expect(saleStatus([...early, sold])).toEqual(['confirmed']);
  });

  it('is not marked for units bought in the new account', () => {
    const own = buy('2025-07-01', 100, 8, { accountId: 'acc2' });
    expect(saleStatus([own, soldIn('acc2')])).toEqual(['confirmed']);
  });

  const posted = act({
    type: 'ADJUSTMENT',
    subtype: 'RETURN_OF_CAPITAL',
    date: '2026-06-30',
    amount: 10,
  });

  it('is not marked once the change is posted and the record date places the units', () => {
    for (const on of ['2026-03-01', '2026-08-01']) {
      const activities = [posted, ...move(on, 'acc1', 'acc2'), soldIn('acc2')];
      expect(saleStatus(activities, { recordDate: '2026-01-02' })).toEqual(['confirmed']);
    }
  });

  // Without it the posted change is spread by the units at 30 June, which the moved units are
  // no longer among: their share is missed.
  it('is Needs review when moved during the year while a record date is missing', () => {
    const activities = [posted, ...move('2026-03-01', 'acc1', 'acc2'), soldIn('acc2')];
    expect(saleStatus(activities)).toEqual(['needs_review']);
  });
});

describe('a moved sale in a locked period (design spec, "Locking past sales")', () => {
  const sold = sell('2026-09-01', 100, 10, { accountId: 'acc2' });
  const activities = [bought, paid, ...move('2026-08-01', 'acc1', 'acc2'), sold];
  const locked = lockMatching(
    settings({ accounts }),
    'me',
    '2027-06-30',
    '2026-12-01T00:00:00Z',
    activities,
  );
  const reasonsAfter = (held: TaxActivity[]) => {
    const r = computeTax({
      activities: held,
      annotations: [amma([paid], { amit: { excess: 10 } })],
      assetDefaults: [etf],
      settings: locked,
      fingerprint: activityFingerprint,
    });
    const lines = r.years.flatMap((y) => y.disposals);
    // The preview of the same lines ends the same way.
    expect(r.reviewSale(previewSale(r.parcelInput, sold.id, null).disposals)).toEqual(lines);
    return lines[0]!.reasons!.map((x) => (x.kind === 'issue' ? x.issue.code : x.kind));
  };

  it('keeps the statement’s reason while nothing changed since the lock', () => {
    const codes = reasonsAfter(activities);
    expect(codes).toContain('amit_adjustment_not_posted');
    expect(codes).not.toContain('locked_sales_changed');
  });

  it('has the lock’s reason beside it once the holding changed', () => {
    const codes = reasonsAfter([{ ...bought, unitPrice: 9, amount: 900 }, ...activities.slice(1)]);
    expect(codes).toContain('amit_adjustment_not_posted');
    expect(codes).toContain('locked_sales_changed');
  });
});

describe('unsold units moved before the record date of a distribution is known', () => {
  const posted = act({
    type: 'ADJUSTMENT',
    subtype: 'RETURN_OF_CAPITAL',
    date: '2026-06-30',
    amount: 10,
  });
  const held = (on: string, { recordDate = '', quantity = 100 } = {}) =>
    computeTax({
      activities: [bought, paid, posted, ...move(on, 'acc1', 'acc2', quantity)],
      annotations: [
        amma([paid], { amit: { excess: 10 } }),
        ...(recordDate ? [dated(recordDate)] : []),
      ],
      assetDefaults: [etf],
      settings: settings({ accounts }),
      fingerprint: activityFingerprint,
    }).parcels.filter((p) => p.units > 0 && p.accountId === 'acc2');

  it('are Needs review, saying a record date is missing', () => {
    for (const quantity of [100, 50]) {
      const [parcel] = held('2026-03-01', { quantity });
      expect(parcel!.status).toBe('needs_review');
      expect(parcel!.reasons!.map((r) => r.kind === 'issue' && r.issue.code)).toContain(
        'record_date_missing',
      );
    }
  });

  it('are Confirmed with the change applied once the record date is entered', () => {
    const [parcel] = held('2026-03-01', { recordDate: '2026-01-02' });
    expect(parcel).toMatchObject({ status: 'confirmed', costBase: 790 });
  });

  it('are not marked when moved after the statement’s year', () => {
    expect(held('2026-08-01')[0]!.status).toBe('confirmed');
  });
});
