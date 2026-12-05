// Performance report (design spec, "Portfolio reports"): capital gain, dividends and
// tax credits per holding over a period, from what was paid and received, so the
// figures can be checked against a broker or portfolio tracker. Not a tax calculation: AMIT
// cost base changes stay out of the capital gain (they change the tax cost base only).
import {
  feeOutsideValue,
  SUBTYPE_DRIP,
  SUBTYPE_RETURN_OF_CAPITAL,
  unitsValue,
} from './activity-steps';
import { effectiveDate, orderActivities } from './activity-order';
import { addDays } from './dates';
import type { IncomeLine } from './franking';
import { isZeroUnits, roundCents, UNIT_EPSILON } from './money';
import type { StatementResult } from './statements';
import { worstStatus } from './status';
import { pairTransfers } from './transfers';
import type { IsoDate, Status, TaxActivity } from './types';

export interface PriceQuote {
  date: IsoDate;
  close: number;
  currency: string;
}

/** A close more than this many days before the date is too old to value a holding with. */
export const PRICE_MAX_AGE_DAYS = 7;

/**
 * The close used to value a holding on a date: the last close on or before it (a weekend
 * or holiday falls back to the last trading day), not more than a week older, in AUD.
 */
export function closeOn(quotes: PriceQuote[] | undefined, date: IsoDate): number | null {
  if (!quotes) return null;
  const earliest = addDays(date, -PRICE_MAX_AGE_DAYS);
  let best: PriceQuote | null = null;
  for (const q of quotes) {
    if (q.date > date || q.date < earliest) continue;
    if (!Number.isFinite(q.close) || q.close <= 0) continue;
    if (q.currency && q.currency !== 'AUD') continue;
    if (!best || q.date > best.date) best = q;
  }
  return best ? best.close : null;
}

export interface PerformanceInput {
  /** POSTED activities in the accounts the report covers. */
  activities: TaxActivity[];
  /** Income lines for those accounts, from every year (they are placed by payment date here). */
  income: IncomeLine[];
  /** Annual tax statements for those accounts, from every year. */
  statements: StatementResult[];
  /** Price history per asset id. */
  prices: Record<string, PriceQuote[]>;
  /** First day of the period; null for since first purchase. */
  start: IsoDate | null;
  /** Last day of the period (today for a period still running). */
  end: IsoDate;
}

export interface PerformanceFigures {
  startValue: number;
  endValue: number;
  /** What was paid in the period: purchases with brokerage, DRP shares, transfers in from outside. */
  purchases: number;
  /** Sale proceeds after brokerage, and transfers out to outside. */
  proceeds: number;
  /** Cash returned as capital (DIVIDEND with subtype RETURN_OF_CAPITAL). */
  capitalReturns: number;
  /** endValue - startValue - purchases + proceeds + capitalReturns. */
  capitalGain: number;
  /** Cash dividends and distributions paid in the period, DRP included. */
  dividends: number;
  /** Franking credits: company credits, trust 13Q, and Australian franking credits from NZ companies (20F). */
  frankingCredits: number;
  /** Foreign tax paid for you: a company dividend's foreign tax withheld, a trust's 20O. */
  foreignTaxCredits: number;
  /** capitalGain + dividends + frankingCredits + foreignTaxCredits. */
  totalReturn: number;
}

export interface PerformanceRow extends PerformanceFigures {
  assetId: string;
  symbol: string | null;
  startUnits: number;
  endUnits: number;
  /** Each figure as a share of startValue + purchases; null when that is zero. */
  percent: {
    capitalGain: number;
    dividends: number;
    frankingCredits: number;
    foreignTaxCredits: number;
    totalReturn: number;
  } | null;
  status: Status;
  notes: string[];
}

export interface PerformanceReport {
  start: IsoDate | null;
  end: IsoDate;
  rows: PerformanceRow[];
  totals: PerformanceFigures & { percent: PerformanceRow['percent']; status: Status };
}

interface Acc {
  assetId: string;
  symbol: string | null;
  startUnits: number;
  endUnits: number;
  purchases: number;
  proceeds: number;
  capitalReturns: number;
  dividends: number;
  frankingCredits: number;
  foreignTaxCredits: number;
  touched: boolean;
  status: Status;
  notes: Set<string>;
}

const percentOf = (f: PerformanceFigures): PerformanceRow['percent'] => {
  const base = f.startValue + f.purchases;
  if (!(base > 0)) return null;
  return {
    capitalGain: f.capitalGain / base,
    dividends: f.dividends / base,
    frankingCredits: f.frankingCredits / base,
    foreignTaxCredits: f.foreignTaxCredits / base,
    totalReturn: f.totalReturn / base,
  };
};

/** The unit change an activity makes, given the units held just before it. */
function unitDelta(a: TaxActivity, held: number): number | null {
  const q = Math.abs(a.quantity ?? 0);
  switch (a.type) {
    case 'BUY':
    case 'TRANSFER_IN':
      return q;
    case 'DIVIDEND':
      return a.subtype === SUBTYPE_DRIP ? q : 0;
    case 'SELL':
    case 'TRANSFER_OUT':
      return -q;
    case 'SPLIT': {
      // SPLIT carries the ratio in amount (Wealthfolio R1.5), as in parcels.ts.
      const ratio = a.amount ?? a.quantity;
      return ratio != null && ratio > 0 ? held * ratio - held : null;
    }
    default:
      return 0;
  }
}

/**
 * Tax credits per income line: tax paid for the investor that comes back as a tax offset, so
 * it is part of the return.
 * - Franking credits: the tax offset equals the credit (s 207-20(2); s 207-45 through a trust); Australian franking credits from a New Zealand
 *   franking company work the same way (s 220-25, s 220-30; ATO supplementary tax return 2026
 *   instructions, question 20 Part G: label 20F).
 * - Foreign tax paid on income included in assessable income gives the foreign income tax
 *   offset (s 770-10(1)), including foreign tax paid on income that reaches the investor
 *   through a trust (s 770-130(3); ATO question 20 Part H: label 20O).
 * Companies: as entered on the payment. Trusts: the annual tax statement's 13Q + 20F and 20O,
 * spread over the statement's payments by their cash.
 */
function creditsByPayment(income: IncomeLine[], statements: StatementResult[]) {
  const trust = new Map<string, { franking: number; foreign: number; status: Status }>();
  for (const st of statements) {
    const labels = st.statement.labels;
    const franking = (labels['13Q'] ?? 0) + (labels['20F'] ?? 0);
    const foreign = labels['20O'] ?? 0;
    const cash = st.payments.reduce((s, p) => s + Math.abs(p.amount ?? 0), 0);
    for (const p of st.payments) {
      const share = cash > 0 ? Math.abs(p.amount ?? 0) / cash : 1 / st.payments.length;
      trust.set(p.id, { franking: franking * share, foreign: foreign * share, status: st.status });
    }
  }
  return (
    line: IncomeLine,
  ): { franking: number; foreign: number; status: Status; note?: string } => {
    if (line.structure === 'etf_amit' || line.structure === 'managed_fund') {
      const t = trust.get(line.activityId);
      if (t) return t;
      return {
        franking: 0,
        foreign: 0,
        status: 'needs_review',
        note: 'A distribution has no annual tax statement yet, so its franking and foreign tax credits are not counted.',
      };
    }
    return {
      franking: line.frankingCreditAud,
      foreign: line.foreignTaxAud,
      status: line.amountsStatus,
    };
  };
}

/** Capital gain, dividends and tax credits per holding over a period (design spec, "Performance report"). */
export function performanceReport(input: PerformanceInput): PerformanceReport {
  const { start, end, prices } = input;
  const pairs = pairTransfers(input.activities);
  const accs = new Map<string, Acc>();
  const acc = (assetId: string, symbol: string | null): Acc => {
    let a = accs.get(assetId);
    if (!a) {
      a = {
        assetId,
        symbol,
        startUnits: 0,
        endUnits: 0,
        purchases: 0,
        proceeds: 0,
        capitalReturns: 0,
        dividends: 0,
        frankingCredits: 0,
        foreignTaxCredits: 0,
        touched: false,
        status: 'confirmed',
        notes: new Set(),
      };
      accs.set(assetId, a);
    }
    if (!a.symbol && symbol) a.symbol = symbol;
    return a;
  };
  const review = (a: Acc, note: string) => {
    a.status = 'needs_review';
    a.notes.add(note);
  };
  const inPeriod = (d: IsoDate) => d <= end && (start == null || d >= start);

  // The parcels' order and dates (activity-order.ts), so units agree with the Parcels tab:
  // a paired transfer takes effect on its pair's departure and arrival dates.
  const dateOf = (a: TaxActivity) => effectiveDate(a, pairs);
  const sorted = orderActivities(input.activities, pairs).filter((a) => dateOf(a) <= end);

  // Units are counted per account and holding, since a SPLIT applies to the units in its
  // own account only; the row adds them up per holding.
  const held = new Map<string, number>();
  for (const a of sorted) {
    const h = acc(a.assetId!, a.symbol);
    const date = dateOf(a);
    const key = `${a.accountId}|${a.assetId}`;
    const before = held.get(key) ?? 0;
    const delta = unitDelta(a, before);
    if (delta == null) review(h, `A split on ${a.date} has no usable ratio.`);
    else {
      // More units leaving than the account holds: the history is incomplete, as the
      // parcels also find (unmatched sale units are Needs review there).
      if (delta < 0 && before + delta < -UNIT_EPSILON)
        review(
          h,
          `${a.type === 'SELL' ? 'A sale' : 'A transfer out'} on ${a.date} takes more units than the account holds: the history before it is incomplete.`,
        );
      held.set(key, before + delta);
      h.endUnits += delta;
    }
    if (start != null && date < start) {
      h.startUnits = h.endUnits;
      continue;
    }
    if (!inPeriod(date)) continue;
    if (a.currency && a.currency !== 'AUD')
      review(h, `An activity on ${a.date} is not in AUD; foreign currency is not converted yet.`);
    const value = unitsValue(a);
    const paired = pairs.has(a.id);
    switch (a.type) {
      case 'BUY':
      case 'TRANSFER_IN':
        h.touched = true;
        if (a.type === 'TRANSFER_IN' && paired) break;
        if (value == null)
          review(
            h,
            `${a.type === 'BUY' ? 'A purchase' : 'A transfer in'} on ${a.date} has no price or amount.`,
          );
        else h.purchases += value + feeOutsideValue(a);
        break;
      case 'SELL':
      case 'TRANSFER_OUT':
        h.touched = true;
        if (a.type === 'TRANSFER_OUT' && paired) break;
        if (value == null)
          review(
            h,
            `${a.type === 'SELL' ? 'A sale' : 'A transfer out'} on ${a.date} has no price or amount.`,
          );
        else h.proceeds += value - feeOutsideValue(a);
        break;
      case 'DIVIDEND':
        h.touched = true;
        if (a.subtype === SUBTYPE_DRIP) {
          if (value == null) review(h, `A DRP on ${a.date} has no value.`);
          else h.purchases += value;
        } else if (a.subtype === SUBTYPE_RETURN_OF_CAPITAL) {
          h.capitalReturns += Math.abs(a.amount ?? 0);
        }
        break;
      default:
        break;
    }
  }
  if (start == null) for (const h of accs.values()) h.startUnits = 0;

  const credit = creditsByPayment(input.income, input.statements);
  for (const line of input.income) {
    if (!line.assetId || !inPeriod(line.paymentDate)) continue;
    const h = acc(line.assetId, line.symbol);
    h.touched = true;
    h.dividends += line.cashAud;
    const c = credit(line);
    h.frankingCredits += c.franking;
    h.foreignTaxCredits += c.foreign;
    h.status = worstStatus(h.status, c.status);
    if (c.note) h.notes.add(c.note);
  }

  const valueOn = (h: Acc, units: number, date: IsoDate): number => {
    if (isZeroUnits(units)) return 0;
    const close = closeOn(prices[h.assetId], date);
    if (close == null) {
      review(
        h,
        `No price on or within ${PRICE_MAX_AGE_DAYS} days before ${date}, so the holding is valued at $0.`,
      );
      return 0;
    }
    return units * close;
  };

  const rows: PerformanceRow[] = [];
  for (const h of accs.values()) {
    if (!h.touched && isZeroUnits(h.startUnits) && isZeroUnits(h.endUnits)) continue;
    const startValue = start == null ? 0 : valueOn(h, h.startUnits, addDays(start, -1));
    const endValue = valueOn(h, h.endUnits, end);
    const capitalGain = endValue - startValue - h.purchases + h.proceeds + h.capitalReturns;
    const f: PerformanceFigures = {
      startValue: roundCents(startValue),
      endValue: roundCents(endValue),
      purchases: roundCents(h.purchases),
      proceeds: roundCents(h.proceeds),
      capitalReturns: roundCents(h.capitalReturns),
      capitalGain: roundCents(capitalGain),
      dividends: roundCents(h.dividends),
      frankingCredits: roundCents(h.frankingCredits),
      foreignTaxCredits: roundCents(h.foreignTaxCredits),
      totalReturn: roundCents(capitalGain + h.dividends + h.frankingCredits + h.foreignTaxCredits),
    };
    rows.push({
      ...f,
      assetId: h.assetId,
      symbol: h.symbol,
      startUnits: h.startUnits,
      endUnits: h.endUnits,
      percent: percentOf(f),
      status: h.status,
      notes: [...h.notes],
    });
  }
  rows.sort((a, b) => (a.symbol ?? a.assetId).localeCompare(b.symbol ?? b.assetId));

  const total = (k: keyof PerformanceFigures) => roundCents(rows.reduce((s, r) => s + r[k], 0));
  const totals: PerformanceFigures = {
    startValue: total('startValue'),
    endValue: total('endValue'),
    purchases: total('purchases'),
    proceeds: total('proceeds'),
    capitalReturns: total('capitalReturns'),
    capitalGain: total('capitalGain'),
    dividends: total('dividends'),
    frankingCredits: total('frankingCredits'),
    foreignTaxCredits: total('foreignTaxCredits'),
    totalReturn: total('totalReturn'),
  };
  return {
    start,
    end,
    rows,
    totals: {
      ...totals,
      percent: percentOf(totals),
      status: worstStatus(...rows.map((r) => r.status)),
    },
  };
}
