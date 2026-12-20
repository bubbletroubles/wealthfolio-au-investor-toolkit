// Sold securities report (design spec, "Portfolio reports"): one financial year's CGT
// events per sale, built from the same disposals as the CGT
// schedule (one line per parcel there, one per sale here).
import type { TaxYearResult } from './compute';
import { roundCents } from './money';
import { combine, withReasons } from './review';
import type { DisposalKind, IsoDate, MatchingLabel, ReviewReason, Status } from './types';

export interface SoldSecuritiesFigures {
  proceeds: number;
  costBase: number;
  /** Gains on parcels held long enough for the discount (s 115-25), before the discount. */
  discountableGain: number;
  /** Gains that get no discount: held under 12 months, or sold from 1 July 2027. */
  otherGain: number;
  /** Capital losses (as a positive number). */
  loss: number;
}

export interface SoldSecurityRow extends SoldSecuritiesFigures {
  /** One CGT event: its kind, the sale it was made at (or its own activity) and its date. */
  id: string;
  activityId: string;
  kind: DisposalKind;
  date: IsoDate;
  accountId: string;
  assetId: string;
  symbol: string | null;
  units: number;
  parcels: number;
  matching: MatchingLabel | null;
  status: Status;
  /** Why it needs review, while it does (design spec, "Why a figure needs review"). */
  reasons?: ReviewReason[];
}

export interface SoldSecuritiesReport {
  fy: number;
  rows: SoldSecurityRow[];
  totals: SoldSecuritiesFigures & { status: Status; reasons?: ReviewReason[] };
}

/** One row per sale (design spec, "Sold securities report"). */
export function soldSecuritiesReport(year: TaxYearResult): SoldSecuritiesReport {
  const rows = new Map<string, SoldSecurityRow>();
  for (const d of year.disposals) {
    // An E10 line made at a sale carries the adjustment's activityId, which one adjustment
    // can share across sales on different days: each is its own CGT event (E10, s 104-107E).
    const id = `${d.kind}|${d.atSale ?? d.activityId}|${d.disposed}`;
    let r = rows.get(id);
    if (!r) {
      r = {
        id,
        activityId: d.activityId,
        kind: d.kind,
        date: d.disposed,
        accountId: d.accountId,
        assetId: d.assetId,
        symbol: d.symbol,
        units: 0,
        parcels: 0,
        matching: d.matching,
        status: 'confirmed',
        proceeds: 0,
        costBase: 0,
        discountableGain: 0,
        otherGain: 0,
        loss: 0,
      };
      rows.set(id, r);
    }
    r.units += d.units;
    r.parcels += 1;
    r.proceeds += d.proceeds;
    r.costBase += d.costBase;
    if (d.gainOrLoss > 0) {
      if (d.discountEligible) r.discountableGain += d.gainOrLoss;
      else r.otherGain += d.gainOrLoss;
    } else r.loss += -d.gainOrLoss;
    Object.assign(r, withReasons(combine([r, d])));
  }
  const keys: (keyof SoldSecuritiesFigures)[] = [
    'proceeds',
    'costBase',
    'discountableGain',
    'otherGain',
    'loss',
  ];
  const list = [...rows.values()]
    .map((r) => {
      for (const k of keys) r[k] = roundCents(r[k]);
      return r;
    })
    .sort((a, b) => a.date.localeCompare(b.date) || (a.symbol ?? '').localeCompare(b.symbol ?? ''));
  return {
    fy: year.fy,
    rows: list,
    totals: soldSecuritiesTotals(list),
  };
}

/** The total of some of the report's rows: all of them, or those a filter leaves on screen. */
export function soldSecuritiesTotals(rows: SoldSecurityRow[]): SoldSecuritiesReport['totals'] {
  const total = (k: keyof SoldSecuritiesFigures) => roundCents(rows.reduce((s, r) => s + r[k], 0));
  return {
    proceeds: total('proceeds'),
    costBase: total('costBase'),
    discountableGain: total('discountableGain'),
    otherGain: total('otherGain'),
    loss: total('loss'),
    ...withReasons(combine(rows)),
  };
}
