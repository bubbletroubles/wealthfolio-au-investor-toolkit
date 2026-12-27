// myTax label totals for a taxpayer's year (design spec, "Tax return label summary (individual)").
import { notDueReview } from './income';
import type { NetCapitalGainResult } from './cgt';
import type { IncomeLine } from './franking';
import type { StatementResult } from './statements';
import { isTrustStructure, hasCredit } from './franking';
import { roundCents } from './money';
import { nzCreditConfirmed } from './statement-fields';
import { becauseOf, combine, noFix, type Reviewed, uniqueReasons, withReasons } from './review';
import { nzCreditInE, nzCreditShort20M, returnLabel20E } from './nz-credit';
import { statement20fIssue } from './statements';
import { worstStatus } from './status';
import { allowedTrustCredit, type TrustCreditLabel } from './trust-credits';
import type { Issue, ReviewReason, StatementLabel, Status, TrustCreditClaim } from './types';

export function buildLabels(
  cgt: NetCapitalGainResult,
  income: IncomeLine[],
  interest: { amountAud: number; tfnWithheldAud: number; status: Status }[],
  statements: StatementResult[],
  trustCredit: Status | Reviewed | undefined,
  /** The offset claimed for a year over $1,000 of foreign tax, given for the tax paid now. */
  foreignTaxClaimAud: (taxPaidAud: number) => number | undefined = () => undefined,
  /** The year's Needs data items, for the reasons a label needs review. */
  yearIssues: Issue[] = [],
  /** The trust franking credits claimed, where the holding period rule applies to them. */
  trustClaim?: TrustCreditClaim,
): LabelLine[] {
  const trustCreditStatus = typeof trustCredit === 'string' ? { status: trustCredit } : trustCredit;
  const amountsOf = (xs: IncomeLine[]): Reviewed[] =>
    xs.map((x) => ({ status: x.amountsStatus, reasons: x.amountsReasons ?? x.reasons }));
  const creditsOf = (xs: IncomeLine[]): Reviewed[] =>
    xs.map((x) => ({ status: x.creditStatus, reasons: x.creditReasons ?? x.reasons }));
  const company = income.filter((i) => !isTrustStructure(i.structure));
  // A directly held foreign share's dividend is assessable (ITAA 1936 s 44(1)(a)(i)), counted
  // with the foreign tax taken out of it, since tax applied on your behalf is received (ITAA
  // 1997 s 6-5(4); ATO question 20, Part E Step 1). It is foreign source income at 20E and 20M
  // (Part E Step 4, Part F), not at item 11, and the tax is the foreign income tax offset at
  // 20O (s 770-10(1); Part H Step 1). A franked part can only come from a New Zealand franking
  // company (s 220-25): the dividend goes at 20E and 20M with the rest (Part E), and the
  // Australian franking credit allowed at 20F, not 11U (Part G Step 1).
  const foreignShares = company.filter((i) => i.taxFieldMeans === 'foreign');
  const australian = company.filter((i) => i.taxFieldMeans !== 'foreign');
  const foreignDividends = foreignShares.reduce((t, i) => t + i.frankedAud + i.unfrankedAud, 0);
  const foreignStatus = foreignShares.length > 0 ? combine(amountsOf(foreignShares)) : undefined;
  const nzCredited = foreignShares.filter(hasCredit);
  const nzCredits = nzCredited.reduce((t, i) => t + i.eligibleCreditAud, 0);
  const foreignTax = foreignTaxPaid(income, statements);
  const overLimit = foreignTax > FITO_DE_MINIMIS_AUD;
  // Over $1,000 the claim is the taxpayer's answer, never more than the tax paid.
  const claim = overLimit ? foreignTaxClaimAud(foreignTax) : undefined;
  const fito = claim != null ? Math.min(foreignTax, claim) : foreignTax;
  const trustItems = income.filter((i) => isTrustStructure(i.structure));
  const linked = new Set(
    statements.flatMap((st) => st.statement.payments.map((p) => p.activityId)),
  );
  const unlinked = trustItems.filter((i) => !linked.has(i.activityId));
  // A year still running has no statements to enter yet: Estimated, not Needs review.
  const overdue = unlinked.filter((i) => !i.statementNotDue);
  const trustStatus = combine(
    [...statements, ...unlinked.filter((i) => i.statementNotDue).map(notDueReview)],
    overdue.length > 0 &&
      uniqueReasons(...overdue.map((i) => i.reasons ?? noFix('Annual tax statement not entered.'))),
  );
  const fromStatements = (label: StatementLabel) =>
    statements.reduce((t, st) => t + (st.statement.labels[label] ?? 0), 0);
  const trustCredits = (label: TrustCreditLabel) =>
    statements.reduce((t, st) => t + allowedTrustCredit(trustClaim, st, label), 0);
  // 20E and 20M go on the return without the NZ franking credit, which goes at 20F
  // (ATO, Supplementary tax return 2026 instructions, question 20, Part E).
  const foreignForReturn = (label: '20E' | '20M') =>
    statements.reduce((t, st) => t + returnLabel20E(st.statement, label), 0);
  const nzUnclear = statements.some((st) => nzCreditInE(st.statement) === 'unknown');
  const nz20MShort = statements.filter((st) => nzCreditShort20M(st.statement));
  // A 20F no check confirms is never Confirmed, nor the 20E and 20M it is taken off
  // (CLAUDE.md "Not tax advice": an unchecked figure is never presented as confirmed).
  const nzUnconfirmed = statements.some(
    (st) => (st.statement.labels['20F'] ?? 0) !== 0 && !nzCreditConfirmed(st.checks),
  );
  const nzItems = statements.flatMap(
    (st) => statement20fIssue(st.statement, st.key, st.checks) ?? [],
  );
  const nzReasons = nzItems.length
    ? becauseOf(...nzItems)
    : noFix('A New Zealand franking credit on an annual tax statement needs checking.');
  // Each cause on its own reasons: confirming 20F doesn't make a short 20M add up.
  const nzReview = (extra = false): Reviewed | undefined => {
    const reasons = [
      ...(nzUnclear || nzUnconfirmed ? nzReasons : []),
      // One per holding, naming it, so the panel lists it under that holding.
      ...uniqueReasons(
        ...(extra ? nz20MShort : []).map((st) =>
          noFix(
            "20M on an annual tax statement is less than its New Zealand franking credit: check the statement's 20M and 20F.",
            st.statement.assetId,
          ),
        ),
      ),
    ];
    return reasons.length ? { status: 'needs_review', reasons } : undefined;
  };
  const hasTrusts = trustItems.length > 0 || statements.length > 0;
  const hasForeign = hasTrusts || foreignShares.length > 0;

  const line = (
    label: string,
    description: string,
    amount: number,
    review: Reviewed,
  ): LabelLine => ({
    label,
    description,
    amountAud: roundCents(amount),
    ...withReasons(review),
  });
  const statusOf = (xs: IncomeLine[]) => combine(amountsOf(xs));
  const overLimitItem = yearIssues.find((i) => i.code === 'foreign_tax_over_limit');
  return [
    line(
      '10L',
      'Gross interest',
      interest.reduce((t, i) => t + i.amountAud, 0),
      combine(interest),
    ),
    line(
      '10M',
      'TFN amounts withheld from gross interest',
      interest.reduce((t, i) => t + i.tfnWithheldAud, 0),
      combine(interest),
    ),
    line(
      '11S',
      'Unfranked amount',
      australian.reduce((t, i) => t + i.unfrankedAud, 0),
      statusOf(australian),
    ),
    line(
      '11T',
      'Franked amount',
      australian.reduce((t, i) => t + i.frankedAud, 0),
      statusOf(australian),
    ),
    line(
      '11U',
      'Franking credit',
      australian.reduce((t, i) => t + i.eligibleCreditAud, 0),
      combine(creditsOf(australian)),
    ),
    line(
      '11V',
      'TFN amounts withheld from dividends',
      // TFN withheld is a credit wherever the dividend goes (the taxable income report agrees).
      company.reduce((t, i) => t + i.tfnWithheldAud, 0),
      statusOf([...australian, ...foreignShares.filter((i) => i.tfnWithheldAud > 0)]),
    ),
    ...(hasTrusts
      ? [
          // Partnerships and trusts, item 13 (AMMA Part A).
          line(
            '13U',
            'Share of net income from trusts (non-primary production)',
            fromStatements('13U'),
            trustStatus,
          ),
          line('13C', 'Franked distributions from trusts', fromStatements('13C'), trustStatus),
          line(
            '13Q',
            'Share of franking credits from franked dividends',
            trustCredits('13Q'),
            combine([trustStatus, fromStatements('13Q') !== 0 ? trustCreditStatus : undefined]),
          ),
          line(
            '13R',
            'Share of credit for TFN amounts withheld',
            fromStatements('13R'),
            trustStatus,
          ),
          line(
            '13A',
            'Share of credit for foreign resident withholding',
            fromStatements('13A'),
            trustStatus,
          ),
        ]
      : []),
    // Trust capital gains come from the statements, so a missing one leaves these in review.
    line(
      '18H',
      'Total current year capital gains',
      cgt.totalCurrentYearGains,
      combine([cgt, hasTrusts ? trustStatus : undefined]),
    ),
    line(
      '18A',
      'Net capital gain',
      cgt.netCapitalGain,
      combine([cgt, hasTrusts ? trustStatus : undefined]),
    ),
    line(
      '18V',
      'Net capital losses carried forward to later income years',
      cgt.lossesCarriedForward,
      combine([cgt, hasTrusts ? trustStatus : undefined]),
    ),
    // CFC income, item 19, only when a trust statement has some: kept apart from 20E there too.
    ...(fromStatements('19K') !== 0
      ? [line('19K', 'CFC income', fromStatements('19K'), trustStatus)]
      : []),
    ...(hasForeign
      ? [
          // Foreign source income and foreign assets or property, item 20: trust statements
          // and directly held foreign shares.
          line(
            '20E',
            'Assessable foreign source income',
            foreignForReturn('20E') + foreignDividends,
            combine([hasTrusts ? trustStatus : undefined, nzReview(), foreignStatus]),
          ),
          // 20F appears only with franking credits from a NZ franking company, through a fund
          // or held directly.
          ...(fromStatements('20F') !== 0 || nzCredited.length > 0
            ? [
                line(
                  '20F',
                  'Australian franking credits from a New Zealand franking company',
                  trustCredits('20F') + nzCredits,
                  combine(
                    [
                      ...(fromStatements('20F') !== 0 ? [trustStatus, trustCreditStatus] : []),
                      ...creditsOf(nzCredited),
                    ],
                    nzUnconfirmed && nzReasons,
                  ),
                ),
              ]
            : []),
          line(
            '20M',
            'Other net foreign source income',
            foreignForReturn('20M') + foreignDividends,
            combine([
              hasTrusts ? trustStatus : undefined,
              nzReview(nz20MShort.length > 0),
              foreignStatus,
            ]),
          ),
          line(
            '20O',
            'Foreign income tax offset',
            fito,
            combine(
              [hasTrusts ? trustStatus : undefined, foreignStatus],
              // Over $1,000 the offset is capped at a limit worked out from the whole return
              // (s 770-75(2); question 20 Part H Step 2): until the taxpayer says what they
              // claim, the year has an item asking.
              overLimit &&
                claim == null &&
                (overLimitItem
                  ? becauseOf(overLimitItem)
                  : noFix('Over $1,000 of foreign tax: say what you claim at 20O.')),
            ),
          ),
        ]
      : []),
  ];
}

/** Foreign tax that needs no offset limit worked out: up to $1,000 (s 770-75(2)(a), Note 1). */
export const FITO_DE_MINIMIS_AUD = 1000;

/** Foreign tax paid in the year: the statements' 20O and directly held foreign shares' tax. */
export function foreignTaxPaid(income: IncomeLine[], statements: StatementResult[]): number {
  return (
    statements.reduce((t, st) => t + (st.statement.labels['20O'] ?? 0), 0) +
    income
      .filter((i) => !isTrustStructure(i.structure) && i.taxFieldMeans === 'foreign')
      .reduce((t, i) => t + i.foreignTaxAud, 0)
  );
}

const statusOfItems = (xs: { amountsStatus: Status }[]) =>
  worstStatus(...xs.map((x) => x.amountsStatus));

/**
 * The first income year whose return the ATO hasn't published yet, with the CGT changes from
 * 1 July 2027 in it (Treasury Laws Amendment (Tax Reform No. 1) Act 2026). Raise it once the
 * add-on is checked against that year's return and instructions.
 */
export const FIRST_UNPUBLISHED_RETURN_FY = 2028;

/** Why 18H and 18A are Estimated for a year whose return isn't published. */
export const NOTE_RETURN_NOT_PUBLISHED =
  'The ATO has not published the tax return for this year yet. 18H and 18A follow the CGT rules from 1 July 2027 (deferred gains, no discount after 30 June 2027, indexation), but the return may ask for them differently.';

/**
 * 18H and 18A for a year from FIRST_UNPUBLISHED_RETURN_FY: at best Estimated, since the
 * return they go in isn't published (design spec, "CGT changes from 1 July 2027").
 */
export function estimateUnpublishedLabels(labels: LabelLine[], fy: number): LabelLine[] {
  if (fy < FIRST_UNPUBLISHED_RETURN_FY) return labels;
  return labels.map((l) =>
    l.label === '18H' || l.label === '18A'
      ? { ...l, status: worstStatus(l.status, 'estimated') }
      : l,
  );
}

export interface LabelLine {
  label: string;
  description: string;
  amountAud: number;
  status: Status;
  reasons?: ReviewReason[];
}
