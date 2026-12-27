// Performance report (design spec, "Portfolio reports"): capital gain, dividends and
// tax credits per holding over a period, from what was paid and received, so the
// figures can be checked against a broker or portfolio tracker. Not a tax calculation: AMIT
// cost base changes stay out of the capital gain (they change the tax cost base only).
import { notDueReview } from './income';
import {
  feeOutsideValue,
  SUBTYPE_DRIP,
  SUBTYPE_RETURN_OF_CAPITAL,
  unitDelta,
  unitsValue,
} from './activity-steps';
import { addDays } from './dates';
import { conversionText, isUnconverted } from './foreign-currency';
import type { IncomeLine } from './franking';
import { isZeroUnits, roundCents, UNIT_EPSILON } from './money';
import {
  closeLookup,
  missingPriceReason,
  PRICE_MAX_AGE_DAYS,
  priceText,
  type PriceQuote,
} from './prices';
import { becauseOf, combine, noFix, uniqueReasons, withReasons } from './review';
import type { StatementResult } from './statements';
import type { UnknownOwners } from './new-accounts';
import { worstStatus } from './status';
import { pairTransfers } from './transfers';
import type { IsoDate, Issue, ReviewReason, Status, TaxActivity } from './types';
import {
  type DatedStep,
  type HoldingHistory,
  oldPriceLookup,
  oldPriceText,
  payoutLookup,
  stepsOf,
} from './unpriced';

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
  /** The holdings in all the taxpayer's accounts, when the report covers only some of them. */
  history?: HoldingHistory;
  /** Needs data items, so a row in review links to the ones for its activities. */
  issues?: Issue[];
  /** New accounts a holding's figures wait on: the units may have come from another taxpayer's. */
  ownersOf?: UnknownOwners;
}

export interface PerformanceFigures {
  startValue: number;
  endValue: number;
  /** What was paid in the period: purchases with brokerage, DRP shares, transfers in from outside. */
  purchases: number;
  /** The part of purchases that was dividends reinvested (DRP shares), not new money. */
  reinvested: number;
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
  /** Whether the units held at the end could be valued: false when there is no price for them. */
  endPriced: boolean;
  /** Each figure as a share of startValue + purchases; null when that is zero. */
  percent: {
    capitalGain: number;
    dividends: number;
    frankingCredits: number;
    foreignTaxCredits: number;
    totalReturn: number;
  } | null;
  status: Status;
  /** Why it needs review, while it does (design spec, "Why a figure needs review"). */
  reasons?: ReviewReason[];
  notes: string[];
}

export interface PerformanceReport {
  start: IsoDate | null;
  end: IsoDate;
  rows: PerformanceRow[];
  totals: PerformanceFigures & {
    percent: PerformanceRow['percent'];
    status: Status;
    reasons?: ReviewReason[];
  };
}

interface Acc {
  assetId: string;
  symbol: string | null;
  startUnits: number;
  endUnits: number;
  purchases: number;
  reinvested: number;
  proceeds: number;
  capitalReturns: number;
  dividends: number;
  frankingCredits: number;
  foreignTaxCredits: number;
  touched: boolean;
  status: Status;
  reasons: ReviewReason[];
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
  const trust = new Map<
    string,
    { franking: number; foreign: number; status: Status; reasons?: ReviewReason[] }
  >();
  for (const st of statements) {
    const labels = st.statement.labels;
    const franking = (labels['13Q'] ?? 0) + (labels['20F'] ?? 0);
    const foreign = labels['20O'] ?? 0;
    const cash = st.payments.reduce((s, p) => s + Math.abs(p.amount ?? 0), 0);
    for (const p of st.payments) {
      const share = cash > 0 ? Math.abs(p.amount ?? 0) / cash : 1 / st.payments.length;
      trust.set(p.id, {
        franking: franking * share,
        foreign: foreign * share,
        status: st.status,
        reasons: st.reasons,
      });
    }
  }
  return (
    line: IncomeLine,
  ): {
    franking: number;
    foreign: number;
    status: Status;
    reasons?: ReviewReason[];
    note?: string;
  } => {
    if (line.structure === 'etf_amit' || line.structure === 'managed_fund') {
      const t = trust.get(line.activityId);
      if (t) return t;
      return {
        franking: 0,
        foreign: 0,
        ...(line.statementNotDue
          ? notDueReview(line)
          : { status: 'needs_review' as const, reasons: line.reasons }),
        note: line.statementNotDue
          ? 'Distributions since the last 30 June have no annual tax statement until after the year ends, so their franking and foreign tax credits are not counted yet.'
          : 'A distribution has no annual tax statement yet, so its franking and foreign tax credits are not counted.',
      };
    }
    return {
      franking: line.frankingCreditAud,
      foreign: line.foreignTaxAud,
      ...combine([
        { status: line.amountsStatus, reasons: line.amountsReasons ?? line.reasons },
        line.creditReview,
      ]),
    };
  };
}

/** Capital gain, dividends and tax credits per holding over a period (design spec, "Performance report"). */
export function performanceReport(input: PerformanceInput): PerformanceReport {
  return preparePerformance(input).reportTo(input.end);
}

/**
 * The report for one start and many end dates (the chart's points): pairing, ordering and
 * price sorting are done once, and each end date only adds up.
 */
export function preparePerformance(input: Omit<PerformanceInput, 'end'>): {
  /** The first day anything the report counts happened: a purchase, transfer, or payment. */
  first: IsoDate | undefined;
  reportTo: (end: IsoDate) => PerformanceReport;
} {
  const pairs = pairTransfers(input.activities);
  // The parcels' order and dates (activity-order.ts), so units agree with the Parcels tab:
  // a paired transfer takes effect on its pair's departure and arrival dates.
  const steps = stepsOf(input.activities, pairs);
  const credit = creditsByPayment(input.income, input.statements);
  const close = closeLookup(input.prices);
  const unpriced = {
    payout: payoutLookup(input, steps, input.history?.activities),
    oldPrice: oldPriceLookup({ ...(input.history ?? input), prices: input.prices }),
  };
  let first = steps[0]?.date;
  for (const line of input.income)
    if (line.assetId && (first == null || line.paymentDate < first)) first = line.paymentDate;
  return {
    first,
    reportTo: (end) => reportTo(input, end, steps, credit, close, unpriced),
  };
}

function reportTo(
  input: Omit<PerformanceInput, 'end'>,
  end: IsoDate,
  steps: DatedStep[],
  credit: ReturnType<typeof creditsByPayment>,
  closeAt: ReturnType<typeof closeLookup>,
  unpriced: {
    payout: ReturnType<typeof payoutLookup>;
    oldPrice: ReturnType<typeof oldPriceLookup>;
  },
): PerformanceReport {
  const { start } = input;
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
        reinvested: 0,
        proceeds: 0,
        capitalReturns: 0,
        dividends: 0,
        frankingCredits: 0,
        foreignTaxCredits: 0,
        touched: false,
        status: 'confirmed',
        reasons: [],
        notes: new Set(),
      };
      accs.set(assetId, a);
    }
    if (!a.symbol && symbol) a.symbol = symbol;
    return a;
  };
  /** Marks a row Needs review, with the Needs data item for the activity when there is one. */
  const review = (
    a: Acc,
    note: string,
    item?: { codes: Issue['code'][]; activityId: string } | ReviewReason,
  ) => {
    a.status = 'needs_review';
    a.notes.add(note);
    const found =
      item && 'codes' in item
        ? input.issues?.filter(
            (i) => item.codes.includes(i.code) && i.activityId === item.activityId,
          )
        : undefined;
    a.reasons = uniqueReasons(
      a.reasons,
      found?.length
        ? becauseOf(...found)
        : item && 'kind' in item
          ? [item]
          : noFix(note, a.assetId),
    );
  };
  const about = (codes: Issue['code'][], a: TaxActivity) => ({ codes, activityId: a.id });
  /** Units or trades of an account that may be someone else's (new-accounts.ts). */
  const reviewOwner = (h: Acc, accountId: string, on: IsoDate) => {
    for (const issue of input.ownersOf?.(accountId, h.assetId, on) ?? [])
      review(h, 'Includes a new account: say whose tax return it belongs to.', {
        kind: 'issue',
        issue,
      });
  };
  const inPeriod = (d: IsoDate) => d <= end && (start == null || d >= start);

  // Units are counted per account and holding, since a SPLIT applies to the units in its
  // own account only; the row adds them up per holding.
  const held = new Map<string, number>();
  for (const { a, date, paired } of steps) {
    if (date > end) break;
    const h = acc(a.assetId!, a.symbol);
    const key = `${a.accountId}|${a.assetId}`;
    const before = held.get(key) ?? 0;
    const delta = unitDelta(a, before);
    if (delta == null)
      review(h, `A split on ${a.date} has no usable ratio.`, about(['split_without_ratio'], a));
    else {
      // More units leaving than the account holds: the history is incomplete, as the
      // parcels also find (unmatched sale units are Needs review there).
      if (delta < 0 && before + delta < -UNIT_EPSILON)
        review(
          h,
          `${a.type === 'SELL' ? 'A sale' : 'A transfer out'} on ${a.date} takes more units than the account holds: the history before it is incomplete.`,
          about(['oversold'], a),
        );
      held.set(key, before + delta);
      h.endUnits += delta;
    }
    if (start != null && date < start) {
      h.startUnits = h.endUnits;
      continue;
    }
    if (!inPeriod(date)) continue;
    reviewOwner(h, a.accountId, date);
    if (isUnconverted(a, paired))
      review(
        h,
        `An activity on ${a.date} is not in AUD and could not be converted.`,
        about(['non_aud_currency'], a),
      );
    if (a.converted) {
      const note = `${a.type === 'SELL' ? 'Sale' : 'Purchase'} on ${a.date}: ${conversionText(a.converted)}`;
      if (a.converted.status === 'needs_review') review(h, note, about(['fx_rate_check'], a));
      else {
        h.status = worstStatus(h.status, a.converted.status);
        if (a.converted.status !== 'confirmed') h.notes.add(note);
      }
    }
    const value = unitsValue(a);
    switch (a.type) {
      case 'BUY':
      case 'TRANSFER_IN':
        h.touched = true;
        if (a.type === 'TRANSFER_IN' && paired) break;
        if (value == null)
          review(
            h,
            `${a.type === 'BUY' ? 'A purchase' : 'A transfer in'} on ${a.date} has no price or amount.`,
            about(['cost_base_unknown', 'missing_opening_parcel'], a),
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
            about(['proceeds_unknown', 'transfer_unpaired'], a),
          );
        else h.proceeds += value - feeOutsideValue(a);
        break;
      case 'DIVIDEND':
        h.touched = true;
        if (a.subtype === SUBTYPE_DRIP) {
          if (value == null)
            review(h, `A DRP on ${a.date} has no value.`, about(['cost_base_unknown'], a));
          else {
            h.purchases += value;
            h.reinvested += value;
          }
        } else if (a.subtype === SUBTYPE_RETURN_OF_CAPITAL) {
          h.capitalReturns += Math.abs(a.amount ?? 0);
        }
        break;
      default:
        break;
    }
  }
  // Held all through the period, with no trade in it.
  for (const [key, units] of held) {
    const [accountId, assetId] = key.split('|') as [string, string];
    if (Math.abs(units) > UNIT_EPSILON) reviewOwner(accs.get(assetId)!, accountId, end);
  }
  if (start == null) for (const h of accs.values()) h.startUnits = 0;

  for (const line of input.income) {
    if (!line.assetId || !inPeriod(line.paymentDate)) continue;
    const h = acc(line.assetId, line.symbol);
    h.touched = true;
    h.dividends += line.cashAud;
    const c = credit(line);
    h.frankingCredits += c.franking;
    h.foreignTaxCredits += c.foreign;
    if (c.status === 'needs_review')
      h.reasons = uniqueReasons(
        h.reasons,
        c.reasons ?? noFix(c.note ?? 'A payment needs review.', h.assetId),
      );
    h.status = worstStatus(h.status, c.status);
    if (c.note) h.notes.add(c.note);
  }

  /**
   * The units' value with no recent price (design spec, "Holdings with no recent price"): what they
   * went on to pay if since sold, else the last price. Null when neither is known.
   */
  const valueWithoutPrice = (h: Acc, units: number, date: IsoDate): number | null => {
    const last = unpriced.oldPrice(h.assetId, date);
    const outdated = last && 'since' in last ? last : null;
    const reason = missingPriceReason(input.prices[h.assetId], h.assetId, date, outdated);
    const paid = reason.kind === 'no_rate' ? null : unpriced.payout(h.assetId, date);
    if (paid != null) {
      h.notes.add(
        `${start != null && date < start ? `It was held when this period starts, so it needs a value on ${date}. ` : ''}It had no market price on or within ${PRICE_MAX_AGE_DAYS} days before ${date}, so its value then is an estimate: the $${paid.amount.toFixed(2)} it went on to pay until it was sold.`,
      );
      for (const a of paid.doubtful)
        review(
          h,
          `${a.type === 'SELL' ? 'Sale' : 'Purchase'} on ${a.date}: ${conversionText(a.converted!)}`,
          about(['fx_rate_check'], a),
        );
      return paid.amount;
    }
    if (last && 'close' in last) {
      h.notes.add(oldPriceText(last, date));
      if (last.converted) h.notes.add(priceText(last));
      return units * last.close;
    }
    review(h, `${reason.message} The holding is valued at $0.`, reason);
    return null;
  };

  /** The units' value, or null (Needs review) when there is nothing to value them by. */
  const valueOn = (h: Acc, units: number, date: IsoDate): number | null => {
    if (isZeroUnits(units)) return 0;
    const close = closeAt(h.assetId, date);
    if (close == null) {
      const value = valueWithoutPrice(h, units, date);
      if (value != null) h.status = worstStatus(h.status, 'estimated');
      return value;
    }
    // At a daily market rate: never better than Estimated.
    if (close.converted) {
      h.status = worstStatus(h.status, 'estimated');
      h.notes.add(priceText(close));
    }
    return units * close.close;
  };

  const rows: PerformanceRow[] = [];
  for (const h of accs.values()) {
    if (!h.touched && isZeroUnits(h.startUnits) && isZeroUnits(h.endUnits)) continue;
    const startValue = start == null ? 0 : (valueOn(h, h.startUnits, addDays(start, -1)) ?? 0);
    const valued = valueOn(h, h.endUnits, end);
    const endValue = valued ?? 0;
    const capitalGain = endValue - startValue - h.purchases + h.proceeds + h.capitalReturns;
    const f: PerformanceFigures = {
      startValue: roundCents(startValue),
      endValue: roundCents(endValue),
      purchases: roundCents(h.purchases),
      reinvested: roundCents(h.reinvested),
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
      endPriced: valued != null,
      percent: percentOf(f),
      ...withReasons({ status: h.status, reasons: h.reasons }),
      notes: [...h.notes],
    });
  }
  rows.sort((a, b) => (a.symbol ?? a.assetId).localeCompare(b.symbol ?? b.assetId));

  return { start, end, rows, totals: performanceTotals(rows) };
}

/** The total of some of a report's rows: all of them, or those a filter leaves on screen. */
export function performanceTotals(rows: PerformanceRow[]): PerformanceReport['totals'] {
  const total = (k: keyof PerformanceFigures) => roundCents(rows.reduce((s, r) => s + r[k], 0));
  const totals: PerformanceFigures = {
    startValue: total('startValue'),
    endValue: total('endValue'),
    purchases: total('purchases'),
    reinvested: total('reinvested'),
    proceeds: total('proceeds'),
    capitalReturns: total('capitalReturns'),
    capitalGain: total('capitalGain'),
    dividends: total('dividends'),
    frankingCredits: total('frankingCredits'),
    foreignTaxCredits: total('foreignTaxCredits'),
    totalReturn: total('totalReturn'),
  };
  return { ...totals, percent: percentOf(totals), ...withReasons(combine(rows)) };
}
