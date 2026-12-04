import { describe, expect, it } from 'vitest';
import {
  addTaxpayer,
  assignAccount,
  defaultSettings,
  removeTaxpayer,
  setCarriedLoss,
  setMatchingDefault,
  keepAccountMatching,
  setRelatedPayments,
  updateTaxpayer,
  withAccounts,
} from './settings';
import { defaultMethodFor } from './matching';

const TODAY = '2026-12-02';

describe('settings helpers', () => {
  it('defaults to one individual taxpayer owning every account outright', () => {
    const s = defaultSettings(['a', 'b']);
    expect(s.taxpayers).toEqual([{ id: 'default', name: 'Me', entity: 'individual' }]);
    expect(s.accounts.map((a) => [a.accountId, a.taxpayerId, a.ownershipPct])).toEqual([
      ['a', 'default', 100],
      ['b', 'default', 100],
    ]);
  });

  it('adds accounts created in Wealthfolio after settings were saved', () => {
    const s = withAccounts(defaultSettings(['a']), ['a', 'c']);
    expect(s.accounts.map((a) => a.accountId)).toEqual(['a', 'c']);
  });

  it('replaces and clears a carried-forward loss for a year (s 102-15)', () => {
    let s = setCarriedLoss(defaultSettings([]), 'default', 2025, 1200);
    s = setCarriedLoss(s, 'default', 2025, 800);
    expect(s.carriedLosses).toEqual([{ taxpayerId: 'default', fy: 2025, amountAud: 800 }]);
    expect(setCarriedLoss(s, 'default', 2025, null).carriedLosses).toEqual([]);
  });

  it('adds, renames and assigns accounts to a second taxpayer (one return per taxpayer)', () => {
    const { settings: s1, id } = addTaxpayer(defaultSettings(['a', 'b']), 'Child');
    const s2 = assignAccount(updateTaxpayer(s1, id, { name: 'Sam' }, TODAY), 'b', id, TODAY);
    expect(s2.taxpayers.map((t) => t.name)).toEqual(['Me', 'Sam']);
    expect(s2.accounts.find((a) => a.accountId === 'b')?.taxpayerId).toBe(id);
  });

  it('removing a taxpayer moves their accounts to the first one and drops their losses', () => {
    const { settings: s1, id } = addTaxpayer(defaultSettings(['a', 'b']), 'Child');
    const s2 = setCarriedLoss(assignAccount(s1, 'b', id, TODAY), id, 2025, 100);
    const s3 = removeTaxpayer(s2, id, TODAY);
    expect(s3.taxpayers.map((t) => t.id)).toEqual(['default']);
    expect(s3.accounts.find((a) => a.accountId === 'b')?.taxpayerId).toBe('default');
    expect(s3.carriedLosses).toEqual([]);
  });

  it('never removes the last taxpayer', () => {
    const s = defaultSettings(['a']);
    expect(removeTaxpayer(s, 'default', TODAY)).toBe(s);
  });

  it('a change of default matching method keeps earlier ones, so earlier sales keep their method; the same day replaces', () => {
    let s = setMatchingDefault(defaultSettings([]), 'default', 'minimise_cgt', '2026-01-01');
    s = setMatchingDefault(s, 'default', 'lifo', '2026-06-01');
    s = setMatchingDefault(s, 'default', 'maximise_gain', '2026-06-01');
    expect(s.matchingDefaults).toEqual([
      { taxpayerId: 'default', method: 'minimise_cgt', from: '2026-01-01' },
      { taxpayerId: 'default', method: 'maximise_gain', from: '2026-06-01' },
    ]);
  });

  it('removing a taxpayer drops their default matching method', () => {
    const { settings: s1, id } = addTaxpayer(defaultSettings(['a']), 'Child');
    const s2 = removeTaxpayer(setMatchingDefault(s1, id, 'lifo', '2026-06-01'), id, TODAY);
    expect(s2.matchingDefaults).toEqual([]);
  });

  it('moving an account to another taxpayer keeps its past sales’ methods; the new taxpayer’s default applies from the move', () => {
    const { settings: s1, id: sam } = addTaxpayer(defaultSettings(['a']), 'Sam');
    let s = setMatchingDefault(s1, 'default', 'minimise_cgt', '2026-01-01');
    s = setMatchingDefault(s, sam, 'lifo', '2020-01-01');
    const moved = assignAccount(s, 'a', sam, TODAY);
    expect(defaultMethodFor(moved, 'a', '2025-06-01')).toBe('fifo'); // before Me's first change
    expect(defaultMethodFor(moved, 'a', '2026-03-01')).toBe('minimise_cgt'); // Me's default then
    expect(defaultMethodFor(moved, 'a', TODAY)).toBe('lifo'); // Sam's from the move
  });

  it('removing a taxpayer keeps their accounts’ past sales on the methods they had', () => {
    const { settings: s1, id: a } = addTaxpayer(defaultSettings([]), 'A');
    let s = assignAccount(withAccounts(s1, ['x']), 'x', a, '2025-01-01');
    s = setMatchingDefault(s, a, 'minimise_cgt', '2026-01-01');
    const after = removeTaxpayer(s, a, TODAY);
    expect(after.accounts.find((x) => x.accountId === 'x')?.taxpayerId).toBe('default');
    expect(defaultMethodFor(after, 'x', '2026-03-01')).toBe('minimise_cgt');
    expect(defaultMethodFor(after, 'x', TODAY)).toBe('fifo');
  });

  it('moving an account twice keeps each earlier period’s method', () => {
    const { settings: s1, id: sam } = addTaxpayer(defaultSettings(['a']), 'Sam');
    let s = setMatchingDefault(s1, 'default', 'maximise_gain', '2026-01-01');
    s = assignAccount(s, 'a', sam, '2026-06-01');
    s = setMatchingDefault(s, sam, 'lifo', '2026-06-01');
    s = assignAccount(s, 'a', 'default', TODAY);
    expect(defaultMethodFor(s, 'a', '2026-03-01')).toBe('maximise_gain');
    expect(defaultMethodFor(s, 'a', '2026-08-01')).toBe('lifo');
    expect(defaultMethodFor(s, 'a', TODAY)).toBe('maximise_gain');
    // One run of ranges per account, joined where the method is the same.
    expect(
      keepAccountMatching(s, 'a', TODAY)
        .accountMatching!.filter((k) => k.accountId === 'a')
        .map((k) => [k.method, k.from, k.until]),
    ).toEqual([
      ['fifo', '0001-01-01', '2026-01-01'],
      ['maximise_gain', '2026-01-01', '2026-06-01'],
      ['lifo', '2026-06-01', TODAY],
    ]);
  });

  it('assigning an account to the taxpayer it already has changes nothing', () => {
    const s = defaultSettings(['a']);
    expect(assignAccount(s, 'a', 'default', TODAY).accountMatching).toBeUndefined();
  });

  it('records and clears a related payments declaration (ITAA 1997 s 207-145)', () => {
    const s = setRelatedPayments(defaultSettings([]), 'default', 2026, true);
    expect(s.relatedPaymentsDeclaration).toEqual([
      { taxpayerId: 'default', fy: 2026, noneMade: true },
    ]);
    expect(setRelatedPayments(s, 'default', 2026, null).relatedPaymentsDeclaration).toEqual([]);
  });
});
