import { describe, expect, it } from 'vitest';
import {
  addTaxpayer,
  assignAccount,
  defaultSettings,
  removeTaxpayer,
  setCarriedLoss,
  setRelatedPayments,
  updateTaxpayer,
  withAccounts,
} from './settings';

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

  it('records and clears a related payments declaration (ITAA 1997 s 207-145)', () => {
    const s = setRelatedPayments(defaultSettings([]), 'default', 2026, true);
    expect(s.relatedPaymentsDeclaration).toEqual([{ taxpayerId: 'default', fy: 2026, noneMade: true }]);
    expect(setRelatedPayments(s, 'default', 2026, null).relatedPaymentsDeclaration).toEqual([]);
  });
});
