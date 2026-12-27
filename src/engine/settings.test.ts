import { describe, expect, it } from 'vitest';
import {
  addTaxpayer,
  assignAccount,
  defaultSettings,
  removeTaxpayer,
  setCarriedLoss,
  setMatchingDefault,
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
    const s2 = assignAccount(updateTaxpayer(s1, id, { name: 'Sam' }), 'b', id);
    expect(s2.taxpayers.map((t) => t.name)).toEqual(['Me', 'Sam']);
    expect(s2.accounts.find((a) => a.accountId === 'b')?.taxpayerId).toBe(id);
  });

  it('a removed taxpayer’s id is never given to another', () => {
    const one = addTaxpayer(defaultSettings(['a']), 'Sam');
    const two = addTaxpayer(removeTaxpayer(one.settings, one.id), 'Alex');
    const three = addTaxpayer(removeTaxpayer(two.settings, two.id), 'Kim');
    expect(new Set([one.id, two.id, three.id]).size).toBe(3);
  });

  it('removing a taxpayer moves their accounts to the first one and drops their losses', () => {
    const { settings: s1, id } = addTaxpayer(defaultSettings(['a', 'b']), 'Child');
    const s2 = setCarriedLoss(assignAccount(s1, 'b', id), id, 2025, 100);
    const s3 = removeTaxpayer(s2, id);
    expect(s3.taxpayers.map((t) => t.id)).toEqual(['default']);
    expect(s3.accounts.find((a) => a.accountId === 'b')?.taxpayerId).toBe('default');
    expect(s3.carriedLosses).toEqual([]);
  });

  it('never removes the last taxpayer', () => {
    const s = defaultSettings(['a']);
    expect(removeTaxpayer(s, 'default')).toBe(s);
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
    const s2 = removeTaxpayer(setMatchingDefault(s1, id, 'lifo', '2026-06-01'), id);
    expect(s2.matchingDefaults).toEqual([]);
  });

  it('changing who an account belongs to applies the new taxpayer’s methods to its whole history', () => {
    const { settings: s1, id: sam } = addTaxpayer(defaultSettings(['a', 'b']), 'Sam');
    let s = setMatchingDefault(s1, 'default', 'minimise_cgt', '2020-01-01');
    s = setMatchingDefault(s, sam, 'lifo', '2020-01-01');
    const moved = assignAccount(s, 'a', sam);
    expect(defaultMethodFor(moved, 'a', '2021-06-01')).toBe('lifo');
    expect(defaultMethodFor(moved, 'b', '2021-06-01')).toBe('minimise_cgt');
    // A correction made by mistake is undone by choosing the first taxpayer again.
    expect(assignAccount(moved, 'a', 'default')).toEqual(s);
  });

  it('removing a taxpayer applies the first remaining one’s methods to their accounts’ history', () => {
    const { settings: s1, id: sam } = addTaxpayer(defaultSettings(['a']), 'Sam');
    let s = setMatchingDefault(assignAccount(s1, 'a', sam), sam, 'minimise_cgt', '2020-01-01');
    s = setMatchingDefault(s, 'default', 'lifo', '2020-01-01');
    expect(defaultMethodFor(removeTaxpayer(s, sam), 'a', '2021-06-01')).toBe('lifo');
  });

  it('refuses to move an account to a taxpayer that no longer exists', () => {
    expect(() => assignAccount(defaultSettings(['a']), 'a', 'gone')).toThrow(/no longer exists/);
  });

  it('records and clears a related payments declaration (ITAA 1997 s 207-145)', () => {
    const s = setRelatedPayments(defaultSettings([]), 'default', 2026, true);
    expect(s.relatedPaymentsDeclaration).toEqual([
      { taxpayerId: 'default', fy: 2026, noneMade: true },
    ]);
    expect(setRelatedPayments(s, 'default', 2026, null).relatedPaymentsDeclaration).toEqual([]);
  });
});
