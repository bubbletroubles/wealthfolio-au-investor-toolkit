// Returns of capital paid in cash, or to a company's shareholders (design spec, "Returns of
// capital"). The holders on the register at the record date are paid. Shares still owned at the
// payment have their cost base lowered (CGT event G1, ITAA 1997 s 104-135; E4, s 104-70, for a
// trust). Shares sold in between keep the right to the payment, which ends when it is paid: CGT
// event C2 (s 104-25), a gain of its own rather than a cost base change.
import { SUBTYPE_RETURN_OF_CAPITAL, stepOf } from './activity-steps';
import type { AmitWeighting } from './parcels';
import { fyOf } from './dates';
import { discountTest } from './discount';
import { datingReasons } from './parcel-reasons';
import { combine, type Reviewed, withReasons } from './review';
import type {
  AssetStructure,
  Disposal,
  DividendAnnotation,
  IsoDate,
  Issue,
  Parcel,
  TaxActivity,
} from './types';

/** The dates saved for a return of capital, if any, and how sure they are. */
export interface CapitalReturn {
  recordDate?: IsoDate;
  exDate?: IsoDate;
  review: Reviewed;
}

/** Whether the activity is a return of capital, however it was entered. */
export const isCapitalReturn = (a: TaxActivity): boolean =>
  stepOf(a) === 'cost' && a.subtype === SUBTYPE_RETURN_OF_CAPITAL;

/**
 * The returns of capital shared by who held the units at the record date. Not an AMIT change,
 * which is shared by its year's record dates, nor an adjustment on a holding with no type set,
 * which could be one.
 */
export function capitalReturns(
  activities: TaxActivity[],
  details: Map<string, DividendAnnotation>,
  amitWeighting: Map<string, AmitWeighting>,
  structureOf: (a: TaxActivity) => AssetStructure | 'unknown',
): Map<string, CapitalReturn> {
  const out = new Map<string, CapitalReturn>();
  for (const a of activities) {
    if (!isCapitalReturn(a) || amitWeighting.has(a.id)) continue;
    if (a.type === 'ADJUSTMENT' && structureOf(a) === 'unknown') continue;
    const saved = details.get(a.id);
    out.set(a.id, {
      ...(saved?.recordDate && { recordDate: saved.recordDate }),
      ...(saved?.exDate && { exDate: saved.exDate }),
      review:
        saved?.recordDate && saved.status === 'needs_review'
          ? combine([saved])
          : { status: 'confirmed' },
    });
  }
  return out;
}

/** A return of capital as the parcels weigh it: one record date, taking effect when it is paid. */
export const returnWeighting = (a: TaxActivity, r: CapitalReturn): AmitWeighting => ({
  fy: fyOf(a.date),
  fyStart: a.date,
  fyEnd: a.date,
  recordDates: [{ recordDate: r.recordDate!, ...(r.exDate && { exDate: r.exDate }) }],
  unitsSteady: true,
});

/** Asks for the record date, or for the ex-date when units changed just before it. */
export const returnDateIssue = (a: TaxActivity, needs: 'recordDate' | 'exDate'): Issue => ({
  code: 'return_record_date_missing',
  activityId: a.id,
  assetId: a.assetId,
  accountId: a.accountId,
  message:
    needs === 'recordDate'
      ? 'Enter the record date from the payment advice. Until then this return of capital is shared by the units held when it was paid, which is wrong for any bought or sold between the two dates.'
      : 'Your units changed in the days before this record date, so the exact ex-date decides which of them were paid: enter the ex-date to confirm it. It is usually one business day before the record date.',
});

/** No units to share it between: when it was paid, or at the record date entered. */
export const returnWithoutUnits = (a: TaxActivity, when: 'paid' | 'recordDate'): Issue => ({
  code: 'return_without_units',
  activityId: a.id,
  assetId: a.assetId,
  accountId: a.accountId,
  message:
    when === 'paid'
      ? 'You had no units left in this account when this return of capital was paid. If you sold them after its ex-date, enter its record date: the payment is then a capital gain.'
      : 'You had no units in this account at the record date entered for this return of capital: check the date.',
});

export const NOTE_RETURN_AFTER_SALE =
  'Return of capital paid after these units were sold: a separate capital gain (CGT event C2, s 104-25)';

/**
 * The gain on units sold after the ex-date and before the payment. The sale used the units' whole
 * cost base, so the right to be paid has none and all of the payment is a gain, when it is paid.
 * The 12 months for the discount run from the units' purchase (the ATO's class rulings on
 * returns of capital: CR 2025/17 paras 17-21, CR 2025/92 paras 18-22, CR 2026/20 paras 38-42).
 */
export function gainOnSoldUnits(
  a: TaxActivity,
  p: Parcel,
  amount: number,
  review: Reviewed,
  paidAfterSale: { saleId: string; exDate: IsoDate },
): Disposal {
  const dt = discountTest(p.acquired, a.date);
  return {
    activityId: a.id,
    kind: 'capital_return_excess',
    accountId: a.accountId,
    assetId: p.assetId,
    symbol: p.symbol,
    parcelId: p.id,
    ...(p.via.length > 0 && { via: p.via }),
    acquired: p.acquired,
    disposed: a.date,
    units: 0,
    proceeds: amount,
    costBase: 0,
    reducedCostBase: 0,
    gainOrLoss: amount,
    heldDays: dt.heldDays,
    discountEligible: dt.eligible,
    matching: null,
    paidAfterSale,
    ...withReasons(combine([review, p], datingReasons(dt, p.assetId))),
    notes: [NOTE_RETURN_AFTER_SALE],
  };
}
