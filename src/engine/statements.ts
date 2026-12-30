// AMMA statements (attribution managed investment trust member annual statements):
// arithmetic checks, trust capital gains for the method statement, and matching
// statements to the payments they cover (design spec, "AMMA statements").
import type { GainItem } from './cgt';
import { roundCents } from './money';
import { becauseOf, combine, noFix, type Reviewed, withReasons } from './review';
import type {
  Annotation,
  DistributionAnnotation,
  DividendAnnotation,
  Issue,
  ReviewReason,
  StatementLabel,
  Status,
  TaxActivity,
} from './types';
import { fyLabel, fyRange } from './dates';
import { fingerprintMatches } from './fingerprint';
import { statementKey } from './keys';
import { type AmitDraft, amitDraftsNeeded, amitPosted } from './amit-adjustments';
import { agrees, costBaseAttributed, nzCreditInE, nzCreditLayout } from './nz-credit';
import { foreignTotalMissing, nzCreditConfirmed } from './statement-fields';
import {
  paymentChangesMessage,
  statementMovedAway,
  statementPaymentChanges,
  type StatementPaymentChanges,
} from './statement-moves';

/** First income year under the CGT rules that start on 1 July 2027 (FY 2027/28). */
export const FIRST_POST_2027_FY = 2028;

/** Statements round each line to the cent; allow a few cents across sums. */
const TOLERANCE = 0.05;

export type StatementCheckId =
  | 'net_cash'
  | 'net_capital_gain'
  | 'total_capital_gains'
  | 'attribution_total'
  | 'foreign_total'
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
  | 'foreignTotal'
  | 'exemptIncome'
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
  /**
   * Why it fails, when the other figures show it: the total foreign income leaves out a 20F
   * printed apart from 20E, or adds one that 20E already includes.
   */
  cause?: 'leaves_out_20f' | 'adds_20f';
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
export function checkStatement(
  s: DistributionAnnotation,
  payments: TaxActivity[],
): StatementCheck[] {
  const checks: StatementCheck[] = [];
  const { cash, labels, capitalGains: cg } = s;
  const add = (
    id: StatementCheckId,
    label: string,
    expected: number,
    actual: number,
    fields: StatementField[],
    vouches?: StatementField[],
  ) =>
    checks.push({
      id,
      label,
      expected: roundCents(expected),
      actual: roundCents(actual),
      ok: agrees(expected, actual),
      fields,
      ...(vouches && { vouches }),
    });
  const gainFields: StatementField[] = [
    'discounted',
    'otherMethod',
    ...(cg.discountedShownAs === 'post_discount' ? (['amitGrossUp'] as const) : []),
  ];
  const cfc = v(labels['19K']) !== 0 ? (['19K'] as const) : [];
  const attributedFields: StatementField[] = ['13U', '13C', '18H', ...cfc, '20E', 'nane'];

  if (cash.gross != null && cash.net != null) {
    add(
      'net_cash',
      'Net cash = gross cash − TFN − non-resident withholding',
      cash.gross - v(cash.tfnWithheld) - v(cash.nonResidentWithheld),
      cash.net,
      ['gross', 'tfnWithheld', 'nonResidentWithheld', 'net'],
    );
  }

  if (cg.discounted != null || cg.otherMethod != null) {
    const discountedAfter =
      cg.discountedShownAs === 'post_discount' ? v(cg.discounted) : v(cg.discounted) / 2;
    if (labels['18A'] != null)
      add(
        'net_capital_gain',
        '18A = discounted gains (after discount) + other method gains',
        discountedAfter + v(cg.otherMethod),
        labels['18A'],
        [...gainFields, '18A'],
      );
    if (labels['18H'] != null)
      add(
        'total_capital_gains',
        '18H = discounted gains grossed up + other method gains',
        grossedUpDiscounted(s) + v(cg.otherMethod),
        labels['18H'],
        [...gainFields, '18H'],
      );
  }

  // AMIT cost base net amount (ITAA 1997 s 104-107B): the excess of what was paid
  // (cash plus tax offsets) over what was attributed lowers the cost base, a
  // shortfall raises it. Rearranged: shortfall − excess = attributed − offsets − cash.
  // Where a statement prints 20F separately from 20E, the NZ franking credit is
  // attributed on top of 20E (see nzCreditInE).
  const { layout: nzLayout, fromForeignTotalOnly, foreignTotalWrong } = nzCreditLayout(s);
  const f = v(labels['20F']);
  const nzSeparate = nzLayout === 'separate' ? f : 0;
  const attributed = costBaseAttributed(s) + nzSeparate;
  // A blank 20F is a possible cause of a failed check only if a left-out NZ franking
  // credit could explain the gap: it would be short by the credit, which comes with an
  // NZ dividend in 20E and so is more than 0 and no more than 20E.
  const blank20FCouldExplain = (gap: number) =>
    f === 0 && gap > TOLERANCE && gap <= v(labels['20E']) + TOLERANCE;
  if (s.foreignTotal != null) {
    const expected = v(labels['20E']) + v(labels['19K']) + nzSeparate;
    const fields: StatementField[] = ['20E', ...cfc, 'foreignTotal'];
    // As with the attribution total: printed apart from 20E, 20F is part of this sum and a
    // pass confirms it; inside 20E, any 20F passes. With the layout read from this total alone,
    // a pass confirms neither the total nor 20E: the layout was the one that made it pass.
    // Where the other figures support the other layout, this total is the box to look at.
    add(
      'foreign_total',
      'Total foreign income = 20E + CFC income (+ 20F if shown apart)',
      expected,
      s.foreignTotal,
      foreignTotalWrong
        ? ['foreignTotal']
        : f !== 0 || blank20FCouldExplain(s.foreignTotal - expected)
          ? [...fields, '20F']
          : fields,
      fromForeignTotalOnly
        ? nzSeparate !== 0
          ? ['20F']
          : []
        : nzSeparate !== 0
          ? undefined
          : fields,
    );
    if (foreignTotalWrong)
      checks.at(-1)!.cause = nzLayout === 'separate' ? 'leaves_out_20f' : 'adds_20f';
  }
  if (s.attributionTotal != null) {
    // Exempt income is attributed, so it is in this total, though not in the AMIT balance.
    const total = attributed + v(s.exemptIncome);
    const totalFields: StatementField[] = [
      ...attributedFields,
      ...(s.exemptIncome != null ? (['exemptIncome'] as const) : []),
    ];
    // The layout is read from this same sum, so a pass confirms 20F only when 20F is
    // part of it (printed apart from 20E). With 20F inside 20E, any 20F passes.
    add(
      'attribution_total',
      'Attribution total = 13U + 13C + 18H + 19K + 20E (+ 20F if shown apart) + non-assessable non-exempt + exempt income',
      total,
      s.attributionTotal,
      [
        ...totalFields,
        ...(f !== 0 || blank20FCouldExplain(s.attributionTotal - total) ? (['20F'] as const) : []),
        'attributionTotal',
      ],
      nzSeparate !== 0 ? undefined : [...totalFields, 'attributionTotal'],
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
      [
        ...attributedFields,
        '13Q',
        '20O',
        ...(f !== 0 || blank20FCouldExplain(expected - actual) ? (['20F'] as const) : []),
        'gross',
        'excess',
        'shortfall',
      ],
      // Printed apart from 20E, 20F is added and taken off again, so this balance
      // passes whatever it is; only with 20F inside 20E does a pass confirm it.
      nzLayout === 'included'
        ? undefined
        : [...attributedFields, '13Q', '20O', 'gross', 'excess', 'shortfall'],
    );
  }

  // The layout these two used came from the total foreign income alone, so it could be what is wrong.
  if (fromForeignTotalOnly)
    for (const c of checks)
      if (!c.ok && (c.id === 'attribution_total' || c.id === 'amit_balance'))
        c.fields = [...c.fields, 'foreignTotal'];

  // An NZ franking credit comes with an NZ dividend, which is foreign income in 20E,
  // and is a fraction of it, so 20F can't be more than 20E however 20E is printed
  // (ITAA 1997 s 220-25; ATO Q20 Part E). A pass confirms neither figure.
  if (f !== 0) {
    add(
      'nz_credit_within_20e',
      '20F is no more than 20E (the credit comes with an NZ dividend in 20E)',
      Math.min(f, v(labels['20E'])),
      f,
      ['20E', '20F'],
      [],
    );
  }

  // The AMIT cost base net amount is one net figure (ITAA 1997 s 104-107B): an
  // excess or a shortfall, never both.
  if (v(s.amit.excess) > 0 && v(s.amit.shortfall) > 0) {
    add(
      'amit_one_side',
      'AMIT cost base net amount is an excess or a shortfall, not both',
      0,
      Math.min(v(s.amit.excess), v(s.amit.shortfall)),
      ['excess', 'shortfall'],
    );
  }

  if (cash.net != null) {
    const received = payments.reduce((t, p) => t + Math.abs(p.amount ?? 0), 0);
    add('payments', 'Net cash = payments recorded in Wealthfolio', cash.net, received, [
      'net',
      'payments',
    ]);
  }
  return checks;
}

/** The item for a statement whose 20F no check confirms, so 20E, 20M and 20F can't be confirmed. */
export function statement20fIssue(
  s: DistributionAnnotation,
  key: string,
  checks: StatementCheck[],
): Issue | undefined {
  if ((s.labels['20F'] ?? 0) === 0) return undefined;
  if (nzCreditConfirmed(checks) && nzCreditInE(s) !== 'unknown') return undefined;
  return {
    code: 'statement_20f_unconfirmed',
    assetId: s.assetId,
    accountId: s.accountId,
    fy: s.fy,
    annotationKey: key,
    message:
      fyLabel(s.fy) +
      ' annual tax statement: no check confirms its 20F (Australian franking credits from a New Zealand franking company), so 20E, 20M and 20F can’t be confirmed. Open it and enter what its "Not checked" list asks for: the total foreign income, the attribution total, or the gross cash and AMIT excess or shortfall.',
  };
}

/**
 * Payments are ticked with no net cash entered. The statement names its year but not its payments
 * (ITAA 1997 s 276-460), so its net cash, their total, is all that shows they are the right ones.
 */
export const netCashMissing = (s: DistributionAnnotation): boolean =>
  s.payments.length > 0 && s.cash.net == null;

/**
 * Saved status, downgraded to Needs review when any check fails, its payments can't be checked, or
 * the total foreign income was left out. `issuer`: whose statement it is, where known.
 */
export function statementStatus(
  s: DistributionAnnotation,
  checks: StatementCheck[],
  paymentsChanged: boolean,
  issuer?: string,
): Status {
  if (
    paymentsChanged ||
    netCashMissing(s) ||
    foreignTotalMissing(s, issuer) ||
    checks.some((c) => !c.ok)
  )
    return 'needs_review';
  return s.status;
}

/**
 * How sure a statement's franking credits (13Q, 20F) are, for the year's total of them. The total
 * foreign income is no part of 13Q, so missing or wrong it leaves them as they are. With a 20F it
 * can be what shows where that credit is, and when too high by what a 20F left out could explain, a
 * credit may be missing.
 */
export function statementCreditsStatus(
  st: Pick<StatementResult, 'statement' | 'checks' | 'paymentsChanged' | 'status' | 'reasons'>,
): Status {
  if (st.status !== 'needs_review' || v(st.statement.labels['20F']) !== 0) return st.status;
  // In review for something found after its own checks (another statement's payment, say).
  const other = (st.reasons ?? []).some(
    (r) =>
      r.kind !== 'issue' ||
      (r.issue.code !== 'statement_foreign_total_missing' &&
        r.issue.code !== 'statement_does_not_add_up'),
  );
  if (other) return st.status;
  const checks = st.checks.filter((c) => c.id !== 'foreign_total' || c.fields.includes('20F'));
  return statementStatus(st.statement, checks, st.paymentsChanged);
}

/** Trust gains for the s 102-5 method statement: discounted gains enter grossed up. */
export function trustGainItems(
  s: DistributionAnnotation,
  statement: Status | Reviewed,
): GainItem[] {
  const review = typeof statement === 'string' ? { status: statement } : statement;
  const ref = `AMMA ${s.assetId} ${s.fy}`;
  const items: GainItem[] = [];
  const discounted = grossedUpDiscounted(s);
  // Income years from 1 July 2027: the trustee reports gains in the categories of s 102-6
  // (s 115-235), which the add-on doesn't read from statements yet. No 50% discount, and
  // Needs review until it does (design spec, "Trusts and ETFs").
  const post2027 = s.fy >= FIRST_POST_2027_FY;
  const item = withReasons(
    combine(
      [review],
      post2027 &&
        noFix(
          'From 1 July 2027 trust statements give capital gains in categories (deferred gains, which keep the discount, and others), which the add-on does not read yet: check them with your tax agent.',
        ),
    ),
  );
  if (discounted > 0) {
    items.push({
      amount: discounted,
      discountable: !post2027,
      ...item,
      ref: `${ref} discounted`,
    });
  }
  if (v(s.capitalGains.otherMethod) > 0) {
    items.push({
      amount: v(s.capitalGains.otherMethod),
      discountable: false,
      ...item,
      ref: `${ref} other method`,
    });
  }
  return items;
}

/** Check every AMMA statement and raise its issues (design spec, "AMMA statements"). */
export function evaluateStatements(
  annotations: Annotation[],
  activities: TaxActivity[],
  activityById: Map<string, TaxActivity>,
  fyStart: string,
  fingerprint: ((a: TaxActivity) => string) | undefined,
  drafts: TaxActivity[],
  /** Whose statement a holding's is, where known. */
  issuerOf: (assetId: string) => string | undefined,
  {
    activities: recorded = activities,
    accountNames = {},
  }: { activities?: TaxActivity[]; accountNames?: Record<string, string> } = {},
): { statements: StatementResult[]; issues: Issue[] } {
  const issues: Issue[] = [];
  // Earliest year first, so an adjustment is matched to the oldest statement it fits.
  const claimedPosted = new Set<string>();
  const claimedDrafts = new Set<string>();
  const saved = annotations.filter((a): a is DistributionAnnotation => a.kind === 'distribution');
  const dividendAnnotations = new Map(
    annotations.flatMap((a) => (a.kind === 'dividend' ? [[a.activityId, a] as const] : [])),
  );
  const statements = [...saved]
    .sort((a, b) => a.fy - b.fy)
    .map((s): StatementResult => {
      const key = statementKey(s.accountId, s.assetId, s.fy);
      const payments = s.payments
        .map((p) => activityById.get(p.activityId))
        .filter((a): a is TaxActivity => a != null);
      const changes = statementPaymentChanges(s, {
        activities,
        activityById,
        recorded,
        statements: saved,
        dividendAnnotations,
        fyStart,
        fingerprint,
      });
      const paymentsChanged = changes != null;
      // The statement belongs elsewhere now, so nothing is added to the account it was in.
      const movedAway = statementMovedAway(changes, s);
      const checks = checkStatement(s, payments);
      const range = fyRange(s.fy, fyStart);
      const posted = amitPosted(s, activities, range, claimedPosted);
      const drafted = amitPosted(s, drafts, range, claimedDrafts);
      const currency = payments[0]?.currency ?? 'AUD';
      const amitDrafts = movedAway
        ? []
        : amitDraftsNeeded(s, posted, drafted, range.end, currency, fyLabel(s.fy));
      const ref = { assetId: s.assetId, accountId: s.accountId, fy: s.fy, annotationKey: key };
      const title = fyLabel(s.fy) + ' annual tax statement: ';
      if (checks.some((c) => !c.ok)) {
        issues.push({
          code: 'statement_does_not_add_up',
          ...ref,
          message: title + 'some figures do not add up.',
        });
      }
      if (netCashMissing(s)) {
        issues.push({
          code: 'statement_net_cash_missing',
          ...ref,
          message:
            title +
            'enter its net cash, which shows whether the payments ticked are the ones it covers.',
        });
      }
      if (foreignTotalMissing(s, issuerOf(s.assetId))) {
        issues.push({
          code: 'statement_foreign_total_missing',
          ...ref,
          message:
            title + 'enter its total foreign income (0 if none), which checks the 20E entered.',
        });
      }
      const nz = statement20fIssue(s, key, checks);
      if (nz) issues.push(nz);
      if (changes) {
        issues.push({
          code: 'statement_payments_changed',
          ...ref,
          message:
            title + paymentChangesMessage(changes, (id) => accountNames[id] ?? 'another account'),
        });
      }
      if (!movedAway && (!posted.excess || !posted.shortfall)) {
        issues.push({
          code: 'amit_adjustment_not_posted',
          ...ref,
          message:
            title +
            (v(s.amit.excess) > 0 && v(s.amit.shortfall) > 0
              ? 'it shows both an AMIT excess and a shortfall. A statement has one or the other: correct the figures before the cost base change can be added.'
              : amitDrafts.length === 0
                ? 'its AMIT cost base change is drafted in Wealthfolio. Approve the draft in Activities to post it.'
                : 'its AMIT cost base change is not in Wealthfolio yet, so later sales use the wrong cost base.'),
        });
      }
      const status = statementStatus(s, checks, paymentsChanged, issuerOf(s.assetId));
      const own = issues.filter(
        (i) =>
          i.annotationKey === key &&
          (i.code === 'statement_does_not_add_up' ||
            i.code === 'statement_net_cash_missing' ||
            i.code === 'statement_foreign_total_missing' ||
            i.code === 'statement_payments_changed'),
      );
      return {
        key,
        statement: s,
        symbol:
          payments[0]?.symbol ??
          activities.find((a) => a.assetId === s.assetId && a.symbol)?.symbol ??
          null,
        payments,
        checks,
        paymentsChanged,
        ...(changes && { changes }),
        amitPosted: posted,
        amitDrafted: drafted,
        amitDrafts,
        ...withReasons({
          status,
          reasons: own.length ? becauseOf(...own) : noFix('Saved as Needs review.'),
        }),
      };
    });
  return { statements, issues };
}

/** An AMMA statement after its checks (design spec, "AMMA statements"). */
export interface StatementResult {
  key: string;
  statement: DistributionAnnotation;
  /** The holding's name, from any of its activities: a statement can have no payment ticked. */
  symbol: string | null;
  /** Linked payments that still exist in Wealthfolio. */
  payments: TaxActivity[];
  checks: StatementCheck[];
  /** A linked payment changed or was deleted since the statement was saved. */
  paymentsChanged: boolean;
  /** What happened to them, when something did (statement-moves.ts). */
  changes?: StatementPaymentChanges;
  /** latestDate: when the matched adjustment is dated (a sale before it used the old cost base). */
  amitPosted: { excess: boolean; shortfall: boolean; latestDate?: string; ids?: string[] };
  /** A matching DRAFT activity exists in Wealthfolio, waiting to be posted. */
  amitDrafted: { excess: boolean; shortfall: boolean; ids?: string[] };
  /** Draft activities still to create for the AMIT cost base net amount. */
  amitDrafts: AmitDraft[];
  /** Entries for its account, holding and year that don't match it (adjustment-entries.ts). */
  others?: Issue[];
  /**
   * How sure the record dates sharing its AMIT cost base change between parcels are, only when
   * they are needed (record-dates.ts). Apart from `status`, which is about the statement's figures.
   */
  costBase?: Reviewed;
  /** Those record dates are missing or out of date, whatever else `costBase` waits on. */
  datesInDoubt?: boolean;
  status: Status;
  reasons?: ReviewReason[];
}
