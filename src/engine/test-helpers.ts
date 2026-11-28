// Synthetic fixtures only (CLAUDE.md, "Data privacy").
import type { DividendAnnotation, TaxActivity } from './types';

let seq = 0;

export function act(partial: Partial<TaxActivity> & Pick<TaxActivity, 'type' | 'date'>): TaxActivity {
  seq += 1;
  return {
    id: partial.id ?? `a${seq}`,
    accountId: 'acc1',
    assetId: 'VAS',
    symbol: 'VAS',
    subtype: null,
    quantity: null,
    unitPrice: null,
    amount: null,
    fee: null,
    tax: null,
    currency: 'AUD',
    fxRate: null,
    sourceGroupId: null,
    createdAt: `2000-01-01T00:00:${String(seq % 60).padStart(2, '0')}.${String(seq).padStart(6, '0')}Z`,
    notes: null,
    ...partial,
  };
}

export const buy = (date: string, quantity: number, unitPrice: number, extra: Partial<TaxActivity> = {}) =>
  act({ type: 'BUY', date, quantity, unitPrice, amount: quantity * unitPrice, fee: 0, ...extra });

export const sell = (date: string, quantity: number, unitPrice: number, extra: Partial<TaxActivity> = {}) =>
  act({ type: 'SELL', date, quantity, unitPrice, amount: quantity * unitPrice, fee: 0, ...extra });

export function divAnn(activityId: string, extra: Partial<DividendAnnotation> = {}): DividendAnnotation {
  return {
    kind: 'dividend',
    activityId,
    fingerprint: 'fp',
    status: 'confirmed',
    updatedAt: '2026-01-01T00:00:00Z',
    frankingCreditAud: 0,
    takenAs: 'cash',
    ...extra,
  };
}
