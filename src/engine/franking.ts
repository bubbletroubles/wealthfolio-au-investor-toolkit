import { roundCents } from './money';
import { statementCreditsStatus, type StatementResult } from './statements';
import { type HoldingPeriodResult, holdingPeriodTest } from './holding-period';
import type { IncomeItem } from './income';
import { combine, type Reviewed, uniqueReasons } from './review';
import { worstStatus } from './status';
import { trustCreditClaimFor } from './trust-credits';
import type {
  DividendAnnotation,
  EntityType,
  IsoDate,
  Issue,
  OpeningParcel,
  ReviewReason,
  Settings,
  Status,
  TaxActivity,
} from './types';

/**
 * Franking credit on a fully franked amount at company tax rate t:
 * credit = franked × t / (1 − t). This is the maximum franking credit
 * (ITAA 1997 s 202-60) for a distribution franked at 100%.
 */
export function frankingCreditFor(frankedAud: number, companyTaxRate: 0.3 | 0.25 = 0.3): number {
  return roundCents((frankedAud * companyTaxRate) / (1 - companyTaxRate));
}

/**
 * Company tax rates and the payment dates they can apply to: 30% since 2001-02, or a base rate
 * entity's, 27.5% to 2019-20, 26% in 2020-21 and 25% since (ATO, "Changes to company tax rates").
 * A company's own income year can start up to seven months before 1 July or end months after 30 June,
 * so the dates are wider than the years.
 */
const FRANKING_RATES = [
  { rate: 0.3, from: '2001-01-01', before: '9999' },
  { rate: 0.25, from: '2020-12-01', before: '9999' },
  { rate: 0.26, from: '2019-12-01', before: '2022-07-01' },
  { rate: 0.275, from: '2015-12-01', before: '2021-07-01' },
];
/** Dividends before this can have been franked at older rates (34%, 36%), so aren't checked. */
const RATES_KNOWN_FROM = '2002-07-01';

/** A tax rate for a sentence: 0.275 × 100 isn't exactly 27.5. */
export const ratePercent = (rate: number) => `${Number((rate * 100).toFixed(1))}%`;

export interface ExpectedCredit {
  rate: number;
  creditAud: number;
}

/**
 * What a credit copied from a statement should have been, when it fits the franked amount at none of
 * the rates it can have been franked at (ITAA 1997 s 202-60); undefined when it fits. Registries
 * round per share, so a few cents, or 0.1% of a large credit, is let go. `rate` is the company's,
 * when the user has said.
 */
export function creditMismatch(
  creditAud: number,
  frankedAud: number,
  paid: IsoDate,
  rate?: number,
): ExpectedCredit[] | undefined {
  if (paid < RATES_KNOWN_FROM) return undefined;
  const expected = FRANKING_RATES.filter((r) => paid >= r.from && paid < r.before).map((r) => ({
    rate: r.rate,
    creditAud: roundCents((frankedAud * r.rate) / (1 - r.rate)),
  }));
  const fits = expected.some(
    (e) => Math.abs(creditAud - e.creditAud) <= Math.max(0.05, e.creditAud * 0.001) + 1e-9,
  );
  if (fits) return undefined;
  if (frankedAud === 0) return expected.slice(0, 1);
  const said = expected.filter((e) => e.rate === rate);
  return said.length > 0 ? said : expected;
}

/** Small shareholder exemption threshold: total franking tax offsets of $5,000 or less
 * (former ITAA 1936 s 160APHT, applied by ITAA 1997 s 207-145). */
export const SMALL_SHAREHOLDER_THRESHOLD_AUD = 5000;

/** A payment with a franking credit, or one saved as 0 that its franked amount says should be more. */
export const hasCredit = (i: IncomeItem) => i.frankingCreditAud > 0 || i.creditReview != null;

/** ETFs and managed funds are trusts: their franking credits come from the annual tax statement. */
export const isTrustStructure = (s: string) => s === 'etf_amit' || s === 'managed_fund';

/** Up to three names for a sentence. */
const namesText = (names: string[]) =>
  names.slice(0, 3).join(', ') + (names.length > 3 ? ` and ${names.length - 3} more` : '');

/** Units for a sentence: up to 6 decimal places, without floating-point noise. */
const unitsText = (n: number) => String(Number(n.toFixed(6)));

/**
 * Franking credit eligibility. The small shareholder exemption (total franking
 * offsets of $5,000 or less, former ITAA 1936 s 160APHT) waives the holding period
 * test but not the related payments rule (ITAA 1997 s 207-145; design spec,
 * "45-day holding period rule"). Where the test applies, a credit on units that fail
 * it is left out of 11U (s 207-145(1)(a)).
 */
export function applyFrankingRules(
  items: IncomeItem[],
  statements: StatementResult[],
  annotations: Map<string, DividendAnnotation>,
  settings: Settings | undefined,
  taxpayerId: string,
  fy: number,
  holding: {
    activities: TaxActivity[];
    openingParcels: OpeningParcel[];
    asOf: string;
    entity: EntityType;
  },
): { lines: IncomeLine[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const lines = frankingLines(
    items,
    statements,
    annotations,
    settings,
    taxpayerId,
    fy,
    holding.entity,
    (i, secondary) => {
      const exDate = annotations.get(i.activityId)?.exDate;
      if (!i.assetId) {
        issues.push({
          code: 'dividend_without_holding',
          activityId: i.activityId,
          accountId: i.accountId,
          fy,
          message:
            'This payment has no holding in Wealthfolio, so the 45-day holding period rule can’t be checked: add the holding to the activity in Wealthfolio.',
        });
        return null;
      }
      if (!exDate) {
        issues.push({
          code: 'ex_date_missing',
          activityId: i.activityId,
          assetId: i.assetId,
          accountId: i.accountId,
          fy,
          message:
            'Enter the ex-dividend date from the payment advice: the 45-day holding period rule applies to this franking credit.',
        });
        return null;
      }
      const result = holdingPeriodTest({
        activities: holding.activities,
        openingParcels: holding.openingParcels,
        accountId: i.accountId,
        assetId: i.assetId,
        exDate,
        secondary,
        asOf: holding.asOf,
      });
      if (result.outcome === 'no_units') {
        issues.push({
          code: 'holding_period_no_units',
          activityId: i.activityId,
          assetId: i.assetId,
          accountId: i.accountId,
          fy,
          message:
            'No units of this holding were held in any of your accounts on the ex-dividend date: check the date and the trades in Wealthfolio.',
        });
      }
      return result;
    },
  );
  return { lines, issues };
}

/**
 * The franking credits that decide the small shareholder exemption (former ITAA 1936
 * s 160APHT(1)(b): credits that "do not exceed $5000"), and how certain that total is.
 * Trust franking credits count too: 13Q, and 20F, since Part 3-6 applies to an NZ
 * franking company as if it were Australian (ITAA 1997 s 220-25).
 */
export function smallShareholderTotal(
  items: IncomeItem[],
  statements: StatementResult[],
): {
  totalCredits: number;
  exemptionStatus: Status | undefined;
  /** The holdings whose credits could still change, which make it uncertain. */
  unsure: string[];
} {
  const companyItems = items.filter((i) => !isTrustStructure(i.structure));
  const totalCredits =
    companyItems.reduce((t, i) => t + i.frankingCreditAud, 0) +
    statements.reduce(
      (t, st) => t + (st.statement.labels['13Q'] ?? 0) + (st.statement.labels['20F'] ?? 0),
      0,
    );
  // The total decides whether the 45-day rule applies, so a credit relying on the
  // exemption is only as certain as the figures in that total: a statement in review or
  // an estimated dividend could move it over $5,000.
  // Only the figures that are credit amounts: statements with 13Q or 20F, and dividends
  // with a credit (a statement in review for another reason doesn't move the total).
  const names = [
    ...statements
      .filter(
        (st) => (st.statement.labels['13Q'] ?? 0) !== 0 || (st.statement.labels['20F'] ?? 0) !== 0,
      )
      .filter((st) => statementCreditsStatus(st) !== 'confirmed')
      .map((st) => st.symbol ?? st.statement.assetId),
    ...companyItems
      .filter(hasCredit)
      .filter((c) => worstStatus(c.amountsStatus, c.creditReview?.status) !== 'confirmed')
      .map((c) => c.symbol ?? c.assetId ?? 'a payment'),
  ];
  const unsure = [...new Set(names)];
  return {
    totalCredits,
    exemptionStatus: unsure.length === 0 ? undefined : 'estimated',
    unsure,
  };
}

/**
 * Whether the 45-day holding period rule applies to the year's trust credits. Only individuals get
 * the small shareholder exemption (former ITAA 1936 s 160APHT(1)(a)).
 */
export const holdingRuleCoversTrusts = (
  items: IncomeItem[],
  statements: StatementResult[],
  entity: EntityType,
): boolean =>
  entity !== 'individual' ||
  smallShareholderTotal(items, statements).totalCredits > SMALL_SHAREHOLDER_THRESHOLD_AUD;

export function frankingLines(
  items: IncomeItem[],
  statements: StatementResult[],
  annotations: Map<string, DividendAnnotation>,
  settings: Settings | undefined,
  taxpayerId: string,
  fy: number,
  entity: EntityType,
  test: (i: IncomeItem, secondary: boolean) => HoldingPeriodResult | null,
): IncomeLine[] {
  const { totalCredits, exemptionStatus, unsure } = smallShareholderTotal(items, statements);
  const linked = new Set(
    statements.flatMap((st) => st.statement.payments.map((p) => p.activityId)),
  );
  // A trust payment without its statement may hide credits that break the threshold.
  const trustsMissing = items.some(
    (i) => isTrustStructure(i.structure) && !linked.has(i.activityId),
  );
  const declaration = settings?.relatedPaymentsDeclaration?.find(
    (d) => d.taxpayerId === taxpayerId && d.fy === fy,
  );
  // The exemption is for individuals only, with credits that "do not exceed $5000"
  // (former ITAA 1936 s 160APHT(1)(a), (b)).
  const exemptionApplies =
    entity === 'individual' && totalCredits <= SMALL_SHAREHOLDER_THRESHOLD_AUD;

  /** The credit's status with its own reasons (design spec, "Why a figure needs review"). */
  const credit = (...figures: Reviewed[]) => {
    const r = combine(figures);
    return {
      creditStatus: r.status,
      ...(r.status === 'needs_review' && { creditReasons: r.reasons ?? [] }),
    };
  };
  return items.map((i): IncomeLine => {
    const base = { ...i, eligibleCreditAud: i.frankingCreditAud, holdingPeriod: null };
    const amounts = combine([
      { status: i.amountsStatus, reasons: i.amountsReasons },
      i.creditReview,
    ]);
    // A credit waiting on an answer still says it is in a foreign currency, as the credit is in
    // that currency too, or that it doesn't fit the franked amount. Its other amount reasons stay with the amounts (11T), not what holds it up.
    const ofCredit = uniqueReasons(
      i.creditReview?.reasons,
      (i.amountsReasons ?? []).filter(
        (r) => r.kind === 'issue' && r.issue.code === 'non_aud_currency',
      ),
    );
    const waiting = ofCredit.length ? { creditReasons: ofCredit } : {};
    if (i.frankingCreditAud === 0) return { ...base, ...credit(amounts), creditNote: null };
    const own = annotations.get(i.activityId)?.relatedPayment;
    const related = own ?? (declaration?.noneMade ? 'none' : 'unknown');
    if (related === 'unknown') {
      return {
        ...base,
        creditStatus: 'needs_review',
        ...waiting,
        creditAwaits: own === 'unknown' ? 'related_payment_unsure' : 'related_payments_undeclared',
        creditNote:
          own === 'unknown'
            ? 'Related payments marked "Not sure" on this payment: change it in the payment’s details (Income → Edit).'
            : 'No related payments answer for the year: answer it on the Summary or in Needs data.',
      };
    }
    if (related === 'none' && exemptionApplies) {
      return {
        ...base,
        ...credit(amounts, {
          status: worstStatus(trustsMissing ? 'estimated' : undefined, exemptionStatus),
        }),
        creditNote: trustsMissing
          ? 'Small shareholder exemption assumed; trust franking credits from statements not yet entered are not counted toward the $5,000 limit.'
          : unsure.length > 0
            ? `Small shareholder exemption assumed: the year’s franking credits could still change, as ${namesText(unsure)} ${unsure.length > 1 ? 'need' : 'needs'} checking, and the 45-day rule applies if they go over $5,000.`
            : 'Small shareholder exemption applies, so the 45-day holding period rule is not applied.',
      };
    }
    // Above the threshold (primary period), or a related payment made, where the
    // exemption never helps (secondary period; s 207-145; You and your shares 2026,
    // "Related payments rule").
    const secondary = related === 'made';
    const result = test(i, secondary);
    const period = secondary
      ? '45 days either side of the ex-dividend date (related payment made)'
      : '45 days';
    if (!result) {
      return {
        ...base,
        creditStatus: 'needs_review',
        ...waiting,
        creditAwaits: i.assetId ? 'ex_date_missing' : 'dividend_without_holding',
        creditNote: i.assetId
          ? 'Ex-dividend date needed for the 45-day holding period rule.'
          : 'No holding on this payment in Wealthfolio, so the 45-day rule can’t be checked.',
      };
    }
    if (result.outcome === 'no_units') {
      return {
        ...base,
        holdingPeriod: result,
        creditStatus: 'needs_review',
        ...waiting,
        creditAwaits: 'holding_period_no_units',
        creditNote: 'No units held on the ex-dividend date: check the date.',
      };
    }
    const eligible = roundCents((i.frankingCreditAud * result.qualifyingUnits) / result.unitsAtEx);
    const pendingNote = result.pending
      ? ' Units are still inside the 45 days: selling them now would change this.'
      : '';
    const note =
      result.outcome === 'pass'
        ? `Held for ${period}: credit allowed.${pendingNote}`
        : result.outcome === 'fail'
          ? `Not held for ${period}: the credit is left out of 11U.`
          : `Only ${unitsText(result.qualifyingUnits)} of ${unitsText(result.unitsAtEx)} units were held for ${period}: the credit on the rest is left out of 11U.${pendingNote}`;
    return {
      ...base,
      eligibleCreditAud: eligible,
      holdingPeriod: result,
      // An estimated purchase date (an opening parcel) makes the result an estimate too.
      ...credit(
        amounts,
        { status: result.pending ? 'estimated' : 'confirmed' },
        { status: result.acquisitionStatus, reasons: result.acquisitionReasons },
      ),
      creditNote: note,
    };
  });
}

/**
 * Status of trust franking credits (13Q): the same eligibility rules as company
 * credits. Above the $5,000 small shareholder threshold (former ITAA 1936
 * s 160APHT, applied by ITAA 1997 s 207-145) the 45-day holding period test
 * applies, which is not checked yet; with related payments undeclared the
 * credit can't be confirmed either. Under the threshold only on estimated figures,
 * the credit is Estimated.
 */
export function trustFrankingStatus(
  items: IncomeItem[],
  statements: StatementResult[],
  settings: Settings | undefined,
  taxpayerId: string,
  fy: number,
  entity: EntityType,
): Status | undefined {
  // Australian franking credits from a NZ franking company (20F) are franking credits
  // like any other: Part 3-6 applies to an NZ franking company as if it were an
  // Australian resident (ITAA 1997 s 220-25), so a beneficiary gets the gross-up and
  // tax offset (s 207-35, 207-45) only as a qualified person (s 207-145, 207-150). So
  // they count toward the threshold and follow the same rules as 13Q.
  const trustCredits = statements.reduce(
    (t, st) => t + (st.statement.labels['13Q'] ?? 0) + (st.statement.labels['20F'] ?? 0),
    0,
  );
  if (trustCredits === 0) return undefined;
  const { exemptionStatus } = smallShareholderTotal(items, statements);
  const declaration = settings?.relatedPaymentsDeclaration?.find(
    (d) => d.taxpayerId === taxpayerId && d.fy === fy,
  );
  // Without it the rule applies to the units held, and the taxpayer says what they can claim.
  if (holdingRuleCoversTrusts(items, statements, entity))
    return declaration?.noneMade &&
      trustCreditClaimFor(settings, taxpayerId, fy, statements).current
      ? 'confirmed'
      : 'needs_review';
  // Under the threshold only on an estimate: Estimated, as for company credits in 11U.
  return declaration?.noneMade ? exemptionStatus : 'needs_review';
}

export interface IncomeLine extends IncomeItem {
  /** Status of the franking credit after the holding period and related payments rules. */
  creditStatus: Status;
  creditNote: string | null;
  /**
   * Why the franking credit alone needs review, while it does: what a label made of credits
   * lists (design spec, "Why a figure needs review"). Items from Needs data are linked by the
   * year (explainCredits).
   */
  creditReasons?: ReviewReason[];
  /** The Needs data item that holds the credit up, for the year to link: one per payment, or the year's. */
  creditAwaits?:
    | 'related_payment_unsure'
    | 'related_payments_undeclared'
    | 'dividend_without_holding'
    | 'ex_date_missing'
    | 'holding_period_no_units';
  /** The franking credit after the holding period rule: what goes in 11U. */
  eligibleCreditAud: number;
  /** The 45-day test, when it applied. */
  holdingPeriod: HoldingPeriodResult | null;
}
