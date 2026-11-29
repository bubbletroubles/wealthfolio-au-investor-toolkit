// AMMA statements (attribution managed investment trust member annual statements):
// arithmetic checks, trust capital gains for the method statement, and matching
// statements to the payments they cover (design spec, "AMMA statements").
import type { GainItem } from './cgt';
import { attributeFy } from './income';
import { roundCents } from './money';
import { SUBTYPE_NOTIONAL_DISTRIBUTION, SUBTYPE_RETURN_OF_CAPITAL } from './parcels';
import type { DistributionAnnotation, DividendAnnotation, Status, TaxActivity } from './types';

/** Statements round each line to the cent; allow a few cents across sums. */
const TOLERANCE = 0.05;

export type StatementCheckId = 'net_cash' | 'net_capital_gain' | 'total_capital_gains' | 'amit_balance' | 'payments';

export interface StatementCheck {
  id: StatementCheckId;
  label: string;
  /** What the other figures say this should be. */
  expected: number;
  /** What the statement (or Wealthfolio) shows. */
  actual: number;
  ok: boolean;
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
  const add = (id: StatementCheckId, label: string, expected: number, actual: number) =>
    checks.push({
      id,
      label,
      expected: roundCents(expected),
      actual: roundCents(actual),
      ok: Math.abs(expected - actual) <= TOLERANCE,
    });
  const { cash, labels, capitalGains: cg } = s;

  if (cash.gross != null && cash.net != null) {
    add('net_cash', 'Net cash = gross cash − TFN − non-resident withholding', cash.gross - v(cash.tfnWithheld) - v(cash.nonResidentWithheld), cash.net);
  }

  if (cg.discounted != null || cg.otherMethod != null) {
    const discountedAfter = cg.discountedShownAs === 'post_discount' ? v(cg.discounted) : v(cg.discounted) / 2;
    if (labels['18A'] != null) add('net_capital_gain', '18A = discounted gains (after discount) + other method gains', discountedAfter + v(cg.otherMethod), labels['18A']);
    if (labels['18H'] != null) add('total_capital_gains', '18H = discounted gains grossed up + other method gains', grossedUpDiscounted(s) + v(cg.otherMethod), labels['18H']);
  }

  // AMIT cost base net amount (ITAA 1997 s 104-107B): the excess of what was paid
  // (cash plus tax offsets) over what was attributed lowers the cost base, a
  // shortfall raises it. Rearranged: shortfall − excess = attributed − offsets − cash.
  if (cash.gross != null && (s.amit.excess != null || s.amit.shortfall != null)) {
    const attributed = v(labels['13U']) + v(labels['13C']) + v(labels['18H']) + v(labels['20E']) + v(s.nane);
    add(
      'amit_balance',
      'AMIT shortfall − excess = attributed income − franking and foreign tax offsets − gross cash',
      attributed - v(labels['13Q']) - v(labels['20O']) - cash.gross,
      v(s.amit.shortfall) - v(s.amit.excess),
    );
  }

  if (cash.net != null) {
    const received = payments.reduce((t, p) => t + Math.abs(p.amount ?? 0), 0);
    add('payments', 'Net cash = payments recorded in Wealthfolio', cash.net, received);
  }
  return checks;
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
  if (discounted > 0) items.push({ amount: discounted, discountable: true, status, ref: `${ref} discounted` });
  if (v(s.capitalGains.otherMethod) > 0) items.push({ amount: v(s.capitalGains.otherMethod), discountable: false, status, ref: `${ref} other method` });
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
export function amitPosted(s: DistributionAnnotation, activities: TaxActivity[], fyStartDate: string): { excess: boolean; shortfall: boolean } {
  const found = (subtype: string, amount: number | undefined) =>
    !amount ||
    activities.some(
      (a) =>
        a.subtype === subtype &&
        a.accountId === s.accountId &&
        a.assetId === s.assetId &&
        a.date >= fyStartDate &&
        Math.abs(Math.abs(a.amount ?? 0) - amount) <= 0.01,
    );
  return { excess: found(SUBTYPE_RETURN_OF_CAPITAL, s.amit.excess), shortfall: found(SUBTYPE_NOTIONAL_DISTRIBUTION, s.amit.shortfall) };
}
