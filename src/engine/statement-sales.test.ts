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

describe('units out of the statement’s account at 30 June (s 104-107B)', () => {
  const posted = act({
    type: 'ADJUSTMENT',
    subtype: 'RETURN_OF_CAPITAL',
    date: '2026-06-30',
    amount: 10,
  });
  const run = (moves: TaxActivity[], extra: TaxActivity[] = [], recordDate = '') =>
    computeTax({
      activities: [bought, paid, posted, ...moves, ...extra],
      annotations: [
        amma([paid], { amit: { excess: 10 } }),
        ...(recordDate ? [dated(recordDate)] : []),
      ],
      assetDefaults: [etf],
      settings: settings({ accounts }),
      fingerprint: activityFingerprint,
    });
  const open = (r: ReturnType<typeof run>, accountId: string) =>
    r.parcels.filter((p) => p.units > 0 && p.accountId === accountId && p.via.length > 0);

  it('are still marked after coming back once the year is over (s 104-107B)', () => {
    const moves = [
      ...move('2026-03-01', 'acc1', 'acc2', 50),
      ...move('2026-08-01', 'acc2', 'acc1', 50),
    ];
    expect(open(run(moves), 'acc1').map((p) => p.status)).toEqual(['needs_review']);
  });

  it('are still marked after coming back and leaving again (s 104-107B)', () => {
    const moves = [
      ...move('2026-03-01', 'acc1', 'acc2', 100),
      ...move('2026-08-01', 'acc2', 'acc1', 100),
      ...move('2026-09-01', 'acc1', 'acc3', 100),
    ];
    expect(open(run(moves), 'acc3').map((p) => p.status)).toEqual(['needs_review']);
  });

  // Back by 30 June they took a share, and Parcels already shows Needs review from that change's
  // own status. Whether units were back in time isn't worked out: with a record date missing or
  // out of date, any that left are to be checked.
  it('are marked even when back before 30 June (s 104-107B)', () => {
    const moves = [
      ...move('2026-03-01', 'acc1', 'acc2', 100),
      ...move('2026-05-01', 'acc2', 'acc1', 100),
    ];
    expect(open(run(moves), 'acc1').map((p) => p.status)).toEqual(['needs_review']);
    const known = run(moves, [], '2026-01-02');
    expect(open(known, 'acc1').map((p) => p.status)).toEqual(['confirmed']);
  });

  it('are marked when back again but away on an out-of-date record date (s 104-107B)', () => {
    // Away on the saved date, so they took no share; then the payment changed.
    const moves = [
      ...move('2026-03-01', 'acc1', 'acc2', 50),
      ...move('2026-05-01', 'acc2', 'acc1', 50),
    ];
    const r = computeTax({
      activities: [bought, { ...paid, amount: 101 }, posted, ...moves, sell('2026-09-01', 100, 10)],
      annotations: [amma([paid], { amit: { excess: 10 } }), dated('2026-04-02')],
      assetDefaults: [etf],
      settings: settings({ accounts }),
      fingerprint: activityFingerprint,
    });
    const back = r.years.flatMap((y) => y.disposals).filter((d) => d.via?.length);
    expect(back.map((d) => d.status)).toEqual(['needs_review']);
    expect(back[0]!.notes.join()).toContain('check its share');
  });

  it('aren’t marked for an unmatched entry when the record dates are known (s 104-107B)', () => {
    const extra = act({
      type: 'ADJUSTMENT',
      subtype: 'RETURN_OF_CAPITAL',
      date: '2026-06-30',
      amount: 3,
    });
    const r = run(move('2026-03-01', 'acc1', 'acc2', 50), [extra], '2026-01-02');
    expect(open(r, 'acc2').map((p) => p.status)).toEqual(['confirmed']);
  });

  it('have their sale marked after coming back within the year (s 104-107B)', () => {
    const moves = [
      ...move('2026-03-01', 'acc1', 'acc2', 100),
      ...move('2026-05-01', 'acc2', 'acc1', 100),
    ];
    const [line] = run(moves, [sell('2026-09-01', 100, 10)]).years.flatMap((y) => y.disposals);
    expect(line!.status).toBe('needs_review');
    expect(line!.notes.join()).toContain('check its share');
  });

  it('are marked when the way back straddles the year end (s 104-107B)', () => {
    const back = [
      act({ type: 'TRANSFER_OUT', date: '2026-06-30', quantity: 100, accountId: 'acc2' }),
      act({ type: 'TRANSFER_IN', date: '2026-07-01', quantity: 100, accountId: 'acc1' }),
    ].map((a) => ({ ...a, sourceGroupId: 'back' }));
    const moves = [...move('2026-03-01', 'acc1', 'acc2', 100), ...back];
    expect(open(run(moves), 'acc1').map((p) => p.status)).toEqual(['needs_review']);
  });

  it('are dated by the earlier leg of a transfer across the year end (s 104-107B)', () => {
    const legs = [
      act({ type: 'TRANSFER_IN', date: '2026-06-30', quantity: 100, accountId: 'acc2' }),
      act({ type: 'TRANSFER_OUT', date: '2026-07-01', quantity: 100, accountId: 'acc1' }),
    ].map((a) => ({ ...a, sourceGroupId: 'late' }));
    expect(open(run(legs), 'acc2').map((p) => p.status)).toEqual(['needs_review']);
  });

  it('are marked when the record date that left them out is out of date (s 104-107B)', () => {
    // Moved before the saved record date, so they took no share; then the payment changed.
    const moves = move('2026-03-01', 'acc1', 'acc2', 50);
    const sold = sell('2026-09-01', 50, 10, { accountId: 'acc2' });
    const r = computeTax({
      activities: [bought, { ...paid, amount: 101 }, posted, ...moves, sold],
      annotations: [amma([paid], { amit: { excess: 10 } }), dated('2026-04-02')],
      assetDefaults: [etf],
      settings: settings({ accounts }),
      fingerprint: activityFingerprint,
    });
    const [line] = r.years.flatMap((y) => y.disposals);
    expect(line!.status).toBe('needs_review');
    expect(line!.notes.join()).toContain('check its share');
  });
});
