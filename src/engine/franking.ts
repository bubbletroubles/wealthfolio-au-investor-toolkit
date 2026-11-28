import { roundCents } from './money';

/**
 * Franking credit on a fully franked amount at company tax rate t:
 * credit = franked × t / (1 − t). This is the maximum franking credit
 * (ITAA 1997 s 202-60) for a distribution franked at 100%.
 */
export function frankingCreditFor(frankedAud: number, companyTaxRate: 0.3 | 0.25 = 0.3): number {
  return roundCents((frankedAud * companyTaxRate) / (1 - companyTaxRate));
}

/** Small shareholder exemption threshold: total franking tax offsets of $5,000 or less
 * (former ITAA 1936 s 160APHT, applied by ITAA 1997 s 207-145). */
export const SMALL_SHAREHOLDER_THRESHOLD_AUD = 5000;
