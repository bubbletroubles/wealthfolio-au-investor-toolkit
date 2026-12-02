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
  | 'nz_credit_within_20e'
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
  /**
   * The figures a pass confirms, when not all of them: a figure the check uses but
   * whose value could be anything without the check failing is not confirmed by it.
   */
  vouches?: StatementField[];
}

/** A check that could not run because a figure it needs is blank. */
export interface UncheckedStatementCheck {
  id: StatementCheckId | 'nz_credit';
  label: string;
  /** What to enter so the check can run, naming only the blank figures. */
  need: string;
  /** The blank figures that would let it run (any one of a pair, such as excess or shortfall). */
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
 * Whether a statement's printed 20E already includes its 20F amount. The ATO's
 * question 20 instructions (Part E) keep Australian franking credits from a NZ
 * franking company out of label E and put them at label F (Part G). Some issuers
 * print 20E with the credit inside (iShares shows it as "Total foreign income"),
 * others without. The statement's own figures tell which: the attribution total, or
 * else the AMIT cost base balance, only adds up one way.
 */
export function nzCreditInE(s: DistributionAnnotation): 'included' | 'separate' | 'unknown' {
  const f = v(s.labels['20F']);
  if (f === 0) return 'separate';
  const base = v(s.labels['13U']) + v(s.labels['13C']) + v(s.labels['18H']) + v(s.labels['20E']) + v(s.nane);
  const near = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE;
  // 20E can only include the credit if it is at least as big.
  const canInclude = v(s.labels['20E']) >= f - TOLERANCE;
  if (s.attributionTotal != null) {
    if (canInclude && near(s.attributionTotal, base)) return 'included';
    if (near(s.attributionTotal, base + f)) return 'separate';
    // Matching neither, the attribution total is probably mistyped: try the AMIT balance.
  }
  if (s.cash.gross != null && (s.amit.excess != null || s.amit.shortfall != null)) {
    const net = v(s.amit.shortfall) - v(s.amit.excess);
    const offsets = v(s.labels['13Q']) + v(s.labels['20O']) + s.cash.gross;
    // Included: 20E carries the credit, so it comes off with the other offsets.
    if (canInclude && near(net, base - offsets - f)) return 'included';
    // Separate: the credit is attributed on top of 20E and comes off again, netting out.
    if (near(net, base - offsets)) return 'separate';
  }
  return 'unknown';
}

/**
 * 20E or 20M for the tax return: without the NZ franking credit, which goes at 20F
 * (ATO Q20 Part E). 20M is net of foreign deductions and losses, so it can be smaller
 * than the credit; it never goes below 0 (see nzCreditShort20M).
 */
export function returnLabel20E(s: DistributionAnnotation, label: '20E' | '20M'): number {
  const printed = v(s.labels[label]);
  return nzCreditInE(s) === 'included' ? Math.max(0, printed - v(s.labels['20F'])) : printed;
}

/**
 * With 20F inside 20E, a 20M smaller than 20F can't simply have the credit taken
 * off: how much of the credit 20M carries isn't on the statement.
 */
export function nzCreditShort20M(s: DistributionAnnotation): boolean {
  return nzCreditInE(s) === 'included' && v(s.labels['20M']) < v(s.labels['20F']) - TOLERANCE;
}

/**
 * Checks between the statement's own figures, and against the Wealthfolio payments
 * it covers. A check is skipped when the figures it needs are blank.
 */
export function checkStatement(s: DistributionAnnotation, payments: TaxActivity[]): StatementCheck[] {
  const checks: StatementCheck[] = [];
  const { cash, labels, capitalGains: cg } = s;
  const add = (id: StatementCheckId, label: string, expected: number, actual: number, fields: StatementField[], vouches?: StatementField[]) =>
    checks.push({
      id,
      label,
      expected: roundCents(expected),
      actual: roundCents(actual),
      ok: Math.abs(expected - actual) <= TOLERANCE,
      fields,
      ...(vouches && { vouches }),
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
  // Where a statement prints 20F separately from 20E, the NZ franking credit is
  // attributed on top of 20E (see nzCreditInE).
  const nzLayout = nzCreditInE(s);
  const f = v(labels['20F']);
  const nzSeparate = nzLayout === 'separate' ? f : 0;
  const attributed = v(labels['13U']) + v(labels['13C']) + v(labels['18H']) + v(labels['20E']) + v(s.nane) + nzSeparate;
  // A blank 20F is a possible cause of a failed check only if a left-out NZ franking
  // credit could explain the gap: it would be short by the credit, which comes with an
  // NZ dividend in 20E and so is more than 0 and no more than 20E.
  const blank20FCouldExplain = (gap: number) => f === 0 && gap > TOLERANCE && gap <= v(labels['20E']) + TOLERANCE;
  if (s.attributionTotal != null) {
    // The layout is read from this same sum, so a pass confirms 20F only when 20F is
    // part of it (printed apart from 20E). With 20F inside 20E, any 20F passes.
    add(
      'attribution_total',
      'Attribution total = 13U + 13C + 18H + 20E (+ 20F if shown apart) + non-assessable non-exempt',
      attributed,
      s.attributionTotal,
      [...attributedFields, ...(f !== 0 || blank20FCouldExplain(s.attributionTotal - attributed) ? (['20F'] as const) : []), 'attributionTotal'],
      nzSeparate !== 0 ? undefined : [...attributedFields, 'attributionTotal'],
    );
  }
  if (cash.gross != null && (s.amit.excess != null || s.amit.shortfall != null)) {
    const expected = attributed - v(labels['13Q']) - v(labels['20O']) - f - cash.gross;
    const actual = v(s.amit.shortfall) - v(s.amit.excess);
    add(
      'amit_balance',
      'AMIT shortfall − excess = attributed income − franking and foreign tax offsets − gross cash',
      // 20F: Australian franking credits from a New Zealand franking company. They are
      // grossed up into assessable income like any franking credit (ITAA 1997 s 220-25,
      // s 207-35), so it is attributed, either inside 20E or on top of it (see
      // nzCreditInE). Like 13Q and 20O it is not paid in cash, and comes off here.
      expected,
      actual,
      // Left out, the credit isn't taken off, so the expected figure is too high by it.
      [...attributedFields, '13Q', '20O', ...(f !== 0 || blank20FCouldExplain(expected - actual) ? (['20F'] as const) : []), 'gross', 'excess', 'shortfall'],
      // Printed apart from 20E, 20F is added and taken off again, so this balance
      // passes whatever it is; only with 20F inside 20E does a pass confirm it.
      nzLayout === 'included' ? undefined : [...attributedFields, '13Q', '20O', 'gross', 'excess', 'shortfall'],
    );
  }

  // An NZ franking credit comes with an NZ dividend, which is foreign income in 20E,
  // and is a fraction of it, so 20F can't be more than 20E however 20E is printed
  // (ITAA 1997 s 220-25; ATO Q20 Part E). A pass confirms neither figure.
  if (f !== 0) {
    add('nz_credit_within_20e', '20F is no more than 20E (the credit comes with an NZ dividend in 20E)', Math.min(f, v(labels['20E'])), f, ['20E', '20F'], []);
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
  const trusted = new Set(checks.filter((c) => c.ok).flatMap((c) => c.vouches ?? c.fields));
  const all = failing.flatMap((c) => c.fields);
  const narrowed = all.filter((f) => !trusted.has(f));
  return new Set(narrowed.length > 0 ? narrowed : all);
}

/**
 * Whether a passing check confirms 20F (see StatementCheck.vouches). A failing check
 * doesn't: it says something is wrong, not that 20F is right.
 */
export function nzCreditConfirmed(checks: StatementCheck[]): boolean {
  return checks.some((c) => c.ok && (c.vouches ?? c.fields).includes('20F'));
}

/**
 * Checks that could not run because a figure they need is blank, so a statement
 * whose checks all pass isn't shown as fully checked when it wasn't. Blank is often
 * right (not every statement prints an attribution total), so these are notes, not
 * failures. 20F is listed when no check confirms it: depending on how the statement
 * prints it, only the attribution total or only the AMIT balance can.
 */
export function uncheckedStatement(s: DistributionAnnotation, checks: StatementCheck[]): UncheckedStatementCheck[] {
  const { labels, cash, capitalGains: cg } = s;
  const out: UncheckedStatementCheck[] = [];
  const has = (id: StatementCheckId) => checks.some((c) => c.id === id);
  const enter = (parts: (string | false)[]) => `enter ${parts.filter(Boolean).join(' and ')}`;
  const blank = (...pairs: [StatementField, number | undefined][]) => pairs.filter(([, x]) => x == null).map(([f]) => f);

  if (!has('net_cash')) {
    out.push({
      id: 'net_cash',
      label: 'Net cash = gross cash − TFN − non-resident withholding',
      need: enter([cash.gross == null && 'the gross cash', cash.net == null && 'the net cash']),
      fields: blank(['gross', cash.gross], ['net', cash.net]),
    });
  }
  if (cg.discounted == null && cg.otherMethod == null && (labels['18A'] != null || labels['18H'] != null)) {
    out.push({
      id: 'net_capital_gain',
      label: '18A and 18H against the capital gains',
      need: 'enter the discounted or other method gains',
      fields: ['discounted', 'otherMethod'],
    });
  }
  const attribution: UncheckedStatementCheck | undefined = has('attribution_total')
    ? undefined
    : { id: 'attribution_total', label: 'Attribution total', need: 'enter the attribution total if the statement shows one', fields: ['attributionTotal'] };
  if (attribution) out.push(attribution);
  const amitEntered = s.amit.excess != null || s.amit.shortfall != null;
  const amit: UncheckedStatementCheck | undefined = has('amit_balance')
    ? undefined
    : {
        id: 'amit_balance',
        label: 'AMIT shortfall − excess against the other figures',
        need: enter([cash.gross == null && 'the gross cash', !amitEntered && 'the AMIT excess or shortfall (0 if neither)']),
        fields: [...blank(['gross', cash.gross]), ...(amitEntered ? [] : (['excess', 'shortfall'] as const))],
      };
  if (amit) out.push(amit);
  if (!has('payments')) {
    out.push({ id: 'payments', label: 'Net cash = payments recorded in Wealthfolio', need: 'enter the net cash', fields: ['net'] });
  }

  // 20F: with 20F inside 20E only the AMIT balance confirms it, printed apart only
  // the attribution total; when the layout can't be told yet, either would.
  if (v(labels['20F']) !== 0) {
    if (!nzCreditConfirmed(checks)) {
      const layout = nzCreditInE(s);
      const ways = [layout !== 'included' && attribution, layout !== 'separate' && amit].filter((w): w is UncheckedStatementCheck => !!w);
      out.push({
        id: 'nz_credit',
        label: '20F against the other figures',
        need:
          ways.length > 0
            ? ways.map((w) => w.need.replace(/ if the statement shows one$/, '')).join(', or ')
            : 'no figure entered confirms it; check it against the statement',
        fields: [...new Set(ways.flatMap((w) => w.fields))],
      });
    }
  }
  return out;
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
        ', from the ' + fyText + ' annual tax statement. Created by Australian Investor Toolkit.',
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
): { excess: boolean; shortfall: boolean; latestDate?: string; ids: string[] } {
  let latestDate: string | undefined;
  const ids: string[] = [];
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
      ids.push(hit.id);
      if (!latestDate || hit.date > latestDate) latestDate = hit.date;
    }
    return hit != null;
  };
  const excess = found(SUBTYPE_RETURN_OF_CAPITAL, s.amit.excess);
  const shortfall = found(SUBTYPE_NOTIONAL_DISTRIBUTION, s.amit.shortfall);
  return { excess, shortfall, ids, ...(latestDate && { latestDate }) };
}
