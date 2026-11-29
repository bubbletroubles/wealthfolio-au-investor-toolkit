// AMMA statements (attribution managed investment trust member annual statements):
// arithmetic checks, trust capital gains for the method statement, and matching
// statements to the payments they cover (design spec, "AMMA statements").
import type { GainItem } from './cgt';
import { attributeFy } from './income';
import { roundCents } from './money';
import { SUBTYPE_NOTIONAL_DISTRIBUTION, SUBTYPE_RETURN_OF_CAPITAL } from './parcels';
import type { DistributionAnnotation, DividendAnnotation, StatementLabel, Status, TaxActivity } from './types';

/** First income year under the CGT rules that start on 1 July 2027 (FY 2027/28). */
export const FIRST_POST_2027_FY = 2028;

/** Statements round each line to the cent; allow a few cents across sums. */
const TOLERANCE = 0.05;

export type StatementCheckId =
  | 'net_cash'
  | 'net_capital_gain'
  | 'total_capital_gains'
  | 'attribution_total'
  | 'amit_balance'
  | 'amit_one_side'
  | 'payments';

/** A figure typed from the statement (Part A labels plus the Part B fields), or the ticked payments. */
export type StatementField =
  | StatementLabel
  | 'discounted'
  | 'otherMethod'
  | 'amitGrossUp'
  | 'gross'
  | 'attributionTotal'
  | 'tfnWithheld'
  | 'nonResidentWithheld'
  | 'net'
  | 'nane'
  | 'excess'
  | 'shortfall'
  | 'payments';

export interface StatementCheck {
  id: StatementCheckId;
  label: string;
  /** What the other figures say this should be. */
  expected: number;
  /** What the statement (or Wealthfolio) shows. */
  actual: number;
  ok: boolean;
  /** The figures the check uses. */
  fields: StatementField[];
}

const v = (n: number | undefined) => n ?? 0;

/**
 * How the statement shows discounted gains, read from the AMIT gross-up line.
 * Statements that show discounted gains after the trust's 50% discount add an
 * "AMIT CGT gross up amount" line to restore it (Vanguard); statements that show
 * them before the discount have no such line (s 115-215(3); ATO, Guide to capital
 * gains tax 2025, "Distributions from managed funds"). If a gross-up line is
 * missed by mistake, the 18A/18H checks fail, so nothing is lost by not asking.
 */
export function discountStyleFrom(amitGrossUp: number | undefined): 'post_discount' | 'grossed_up' {
  return (amitGrossUp ?? 0) > 0 ? 'post_discount' : 'grossed_up';
}

/** Grossed-up discounted gain: what the trust made before its 50% discount (s 115-215(3)). */
export function grossedUpDiscounted(s: DistributionAnnotation): number {
  const cg = s.capitalGains;
  if (cg.discountedShownAs === 'grossed_up') return v(cg.discounted);
  return v(cg.discounted) + (cg.amitGrossUp ?? v(cg.discounted));
}

/**
 * Checks between the statement's own figures, and against the Wealthfolio payments
 * it covers. A check is skipped when the figures it needs are blank.
 */
export function checkStatement(s: DistributionAnnotation, payments: TaxActivity[]): StatementCheck[] {
  const checks: StatementCheck[] = [];
  const { cash, labels, capitalGains: cg } = s;
  const add = (id: StatementCheckId, label: string, expected: number, actual: number, fields: StatementField[]) =>
    checks.push({
      id,
      label,
      expected: roundCents(expected),
      actual: roundCents(actual),
      ok: Math.abs(expected - actual) <= TOLERANCE,
      fields,
    });
  const gainFields: StatementField[] = ['discounted', 'otherMethod', ...(cg.discountedShownAs === 'post_discount' ? (['amitGrossUp'] as const) : [])];
  const attributedFields: StatementField[] = ['13U', '13C', '18H', '20E', 'nane'];

  if (cash.gross != null && cash.net != null) {
    add('net_cash', 'Net cash = gross cash − TFN − non-resident withholding', cash.gross - v(cash.tfnWithheld) - v(cash.nonResidentWithheld), cash.net, [
      'gross',
      'tfnWithheld',
      'nonResidentWithheld',
      'net',
    ]);
  }

  if (cg.discounted != null || cg.otherMethod != null) {
    const discountedAfter = cg.discountedShownAs === 'post_discount' ? v(cg.discounted) : v(cg.discounted) / 2;
    if (labels['18A'] != null) add('net_capital_gain', '18A = discounted gains (after discount) + other method gains', discountedAfter + v(cg.otherMethod), labels['18A'], [...gainFields, '18A']);
    if (labels['18H'] != null) add('total_capital_gains', '18H = discounted gains grossed up + other method gains', grossedUpDiscounted(s) + v(cg.otherMethod), labels['18H'], [...gainFields, '18H']);
  }

  // AMIT cost base net amount (ITAA 1997 s 104-107B): the excess of what was paid
  // (cash plus tax offsets) over what was attributed lowers the cost base, a
  // shortfall raises it. Rearranged: shortfall − excess = attributed − offsets − cash.
  const attributed = v(labels['13U']) + v(labels['13C']) + v(labels['18H']) + v(labels['20E']) + v(s.nane);
  if (s.attributionTotal != null) {
    add('attribution_total', 'Attribution total = 13U + 13C + 18H + 20E + non-assessable non-exempt', attributed, s.attributionTotal, [
      ...attributedFields,
      'attributionTotal',
    ]);
  }
  if (cash.gross != null && (s.amit.excess != null || s.amit.shortfall != null)) {
    add(
      'amit_balance',
      'AMIT shortfall − excess = attributed income − franking and foreign tax offsets − gross cash',
      attributed - v(labels['13Q']) - v(labels['20O']) - cash.gross,
      v(s.amit.shortfall) - v(s.amit.excess),
      [...attributedFields, '13Q', '20O', 'gross', 'excess', 'shortfall'],
    );
  }

  // The AMIT cost base net amount is one net figure (ITAA 1997 s 104-107B): an
  // excess or a shortfall, never both.
  if (v(s.amit.excess) > 0 && v(s.amit.shortfall) > 0) {
    add('amit_one_side', 'AMIT cost base net amount is an excess or a shortfall, not both', 0, Math.min(v(s.amit.excess), v(s.amit.shortfall)), [
      'excess',
      'shortfall',
    ]);
  }

  if (cash.net != null) {
    const received = payments.reduce((t, p) => t + Math.abs(p.amount ?? 0), 0);
    add('payments', 'Net cash = payments recorded in Wealthfolio', cash.net, received, ['net', 'payments']);
  }
  return checks;
}

/**
 * Figures to look at when checks fail: those used by a failing check and by no
 * passing one (a figure that makes another check add up is probably right). If
 * every such figure is also in a passing check, all the failing checks' figures.
 */
export function suspectFields(checks: StatementCheck[]): Set<StatementField> {
  const failing = checks.filter((c) => !c.ok);
  if (failing.length === 0) return new Set();
  const trusted = new Set(checks.filter((c) => c.ok).flatMap((c) => c.fields));
  const all = failing.flatMap((c) => c.fields);
  const narrowed = all.filter((f) => !trusted.has(f));
  return new Set(narrowed.length > 0 ? narrowed : all);
}

/**
 * A difference that divides by 9 (in cents) is the classic sign of two digits
 * swapped when copying, e.g. 18.31 typed as 18.13 is off by 0.18.
 */
export function looksTransposed(difference: number): boolean {
  const cents = Math.round(Math.abs(difference) * 100);
  return cents > 0 && cents % 9 === 0;
}

/** Saved status, downgraded to Needs review when any check fails. */
export function statementStatus(s: DistributionAnnotation, checks: StatementCheck[], paymentsChanged: boolean): Status {
  if (paymentsChanged || checks.some((c) => !c.ok)) return 'needs_review';
  return s.status;
}

/** Trust gains for the s 102-5 method statement: discounted gains enter grossed up. */
export function trustGainItems(s: DistributionAnnotation, status: Status): GainItem[] {
  const ref = `AMMA ${s.assetId} ${s.fy}`;
  const items: GainItem[] = [];
  const discounted = grossedUpDiscounted(s);
  // Income years from 1 July 2027 fall under the post-2027 CGT rules, not applied
  // yet: no 50% discount, and Needs review (as for sales on or after that date).
  const post2027 = s.fy >= FIRST_POST_2027_FY;
  if (discounted > 0) {
    items.push({
      amount: discounted,
      discountable: !post2027,
      status: post2027 ? 'needs_review' : status,
      ref: `${ref} discounted`,
    });
  }
  if (v(s.capitalGains.otherMethod) > 0) {
    items.push({ amount: v(s.capitalGains.otherMethod), discountable: false, status: post2027 ? 'needs_review' : status, ref: `${ref} other method` });
  }
  return items;
}

/**
 * Payments a new statement probably covers: trust distributions for the holding in
 * the account whose estimated year is the statement's year (the July payment
 * belongs to the June period), and not already on another statement.
 */
export function suggestPayments(input: {
  accountId: string;
  assetId: string;
  fy: number;
  activities: TaxActivity[];
  dividendAnnotations: Map<string, DividendAnnotation>;
  linkedElsewhere: Set<string>;
  fyStart?: string;
}): TaxActivity[] {
  return input.activities.filter(
    (a) =>
      a.type === 'DIVIDEND' &&
      a.subtype !== SUBTYPE_RETURN_OF_CAPITAL &&
      a.accountId === input.accountId &&
      a.assetId === input.assetId &&
      !input.linkedElsewhere.has(a.id) &&
      attributeFy(a, 'etf_amit', input.dividendAnnotations.get(a.id), { fyStart: input.fyStart }).fy === input.fy,
  );
}

/**
 * Whether the statement's AMIT cost base change is already in Wealthfolio as an
 * adjustment for the same account and holding, of the same amount, dated after the
 * income year started (design spec: the add-on links an existing adjustment instead
 * of drafting a duplicate). Matching and drafting proper come with the draft step.
 */
/**
 * A DRAFT ADJUSTMENT activity for Wealthfolio, created from an AMMA's AMIT cost
 * base net amount. The user reviews and posts it in Wealthfolio; the add-on never
 * posts it itself (CLAUDE.md, "Core rules").
 */
export interface AmitDraft {
  accountId: string;
  assetId: string;
  /** NOTIONAL_DISTRIBUTION raises the cost base (shortfall); RETURN_OF_CAPITAL lowers it (excess). */
  subtype: typeof SUBTYPE_RETURN_OF_CAPITAL | typeof SUBTYPE_NOTIONAL_DISTRIBUTION;
  amount: number;
  /** Last day of the statement's income year. */
  date: string;
  currency: string;
  comment: string;
  /** Which side of the AMIT net amount it records. */
  side: 'excess' | 'shortfall';
}

/**
 * Draft activities still needed for a statement's AMIT cost base net amount.
 * ITAA 1997 s 104-107B: an AMIT cost base net amount — excess reduces the cost
 * base, a shortfall increases it, for the income year. The draft is dated the
 * last day of that year. Sides already posted or drafted in Wealthfolio are skipped.
 */
export function amitDraftsNeeded(
  s: DistributionAnnotation,
  posted: { excess: boolean; shortfall: boolean },
  drafted: { excess: boolean; shortfall: boolean },
  fyEnd: string,
  currency: string,
  fyText: string,
): AmitDraft[] {
  const out: AmitDraft[] = [];
  if ((s.amit.excess ?? 0) > 0 && (s.amit.shortfall ?? 0) > 0) return out;
  const add = (side: 'excess' | 'shortfall', amount: number | undefined) => {
    if (!amount || posted[side] || drafted[side]) return;
    out.push({
      accountId: s.accountId,
      assetId: s.assetId,
      subtype: side === 'excess' ? SUBTYPE_RETURN_OF_CAPITAL : SUBTYPE_NOTIONAL_DISTRIBUTION,
      amount: roundCents(amount),
      date: fyEnd,
      currency,
      side,
      comment:
        'AMIT cost base net amount - ' +
        (side === 'excess' ? 'excess (reduce cost base)' : 'shortfall (increase cost base)') +
        ', from the ' + fyText + ' annual tax statement. Created by Australian Tax Tracker.',
    });
  };
  add('excess', s.amit.excess);
  add('shortfall', s.amit.shortfall);
  return out;
}

/** Months after the income year in which a matching adjustment still counts (statements arrive July to September). */
export const AMIT_MATCH_MONTHS_AFTER = 6;

/**
 * Whether each side of a statement's AMIT cost base net amount is in Wealthfolio:
 * an ADJUSTMENT with the matching subtype, account, holding and amount, dated in
 * the statement's year or up to AMIT_MATCH_MONTHS_AFTER months after it. Each
 * activity counts for one statement only: `claimed` holds ids already matched
 * (call in year order, earliest first), and matches are added to it.
 */
export function amitPosted(
  s: DistributionAnnotation,
  activities: TaxActivity[],
  range: { start: string; end: string },
  claimed: Set<string> = new Set(),
): { excess: boolean; shortfall: boolean; latestDate?: string } {
  let latestDate: string | undefined;
  const [y, m, d] = range.end.split('-').map(Number) as [number, number, number];
  const lastDate = new Date(Date.UTC(y, m - 1 + AMIT_MATCH_MONTHS_AFTER, d)).toISOString().slice(0, 10);
  const found = (subtype: string, amount: number | undefined) => {
    if (!amount) return true;
    const hit = activities.find(
      (a) =>
        !claimed.has(a.id) &&
        a.type === 'ADJUSTMENT' &&
        a.subtype === subtype &&
        a.accountId === s.accountId &&
        a.assetId === s.assetId &&
        a.date >= range.start &&
        a.date <= lastDate &&
        Math.abs(Math.abs(a.amount ?? 0) - amount) <= 0.01,
    );
    if (hit) {
      claimed.add(hit.id);
      if (!latestDate || hit.date > latestDate) latestDate = hit.date;
    }
    return hit != null;
  };
  const excess = found(SUBTYPE_RETURN_OF_CAPITAL, s.amit.excess);
  const shortfall = found(SUBTYPE_NOTIONAL_DISTRIBUTION, s.amit.shortfall);
  return { excess, shortfall, ...(latestDate && { latestDate }) };
}
