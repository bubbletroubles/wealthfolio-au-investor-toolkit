// myTax label totals for a taxpayer's year (design spec, "Tax return label summary (individual)").
import type { NetCapitalGainResult } from './cgt';
import type { IncomeLine } from './franking';
import type { StatementResult } from './statements';
import { isTrustStructure } from './franking';
import { roundCents } from './money';
import { nzCreditConfirmed } from './statement-fields';
import { nzCreditInE, nzCreditShort20M, returnLabel20E } from './statements';
import { worstStatus } from './status';
import type { StatementLabel, Status } from './types';

export function buildLabels(
  cgt: NetCapitalGainResult,
  income: IncomeLine[],
  interest: { amountAud: number; tfnWithheldAud: number; status: Status }[],
  statements: StatementResult[],
  trustCreditStatus: Status | undefined,
  /** The offset claimed for a year over $1,000 of foreign tax, given for the tax paid now. */
  foreignTaxClaimAud: (taxPaidAud: number) => number | undefined = () => undefined,
): LabelLine[] {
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
  const foreignStatus = foreignShares.length > 0 ? statusOfItems(foreignShares) : undefined;
  const nzCredited = foreignShares.filter((i) => i.frankingCreditAud > 0);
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
  const trustStatus = worstStatus(
    ...statements.map((st) => st.status),
    trustItems.some((i) => !linked.has(i.activityId)) ? 'needs_review' : undefined,
  );
  const fromStatements = (label: StatementLabel) =>
    statements.reduce((t, st) => t + (st.statement.labels[label] ?? 0), 0);
  // 20E and 20M go on the return without the NZ franking credit, which goes at 20F
  // (ATO, Supplementary tax return 2026 instructions, question 20, Part E).
  const foreignForReturn = (label: '20E' | '20M') =>
    statements.reduce((t, st) => t + returnLabel20E(st.statement, label), 0);
  const nzUnclear = statements.some((st) => nzCreditInE(st.statement) === 'unknown');
  const nz20MShort = statements.some((st) => nzCreditShort20M(st.statement));
  // A 20F no check confirms is never Confirmed, nor the 20E and 20M it is taken off
  // (CLAUDE.md "Not tax advice": an unchecked figure is never presented as confirmed).
  const nzUnconfirmed = statements.some(
    (st) => (st.statement.labels['20F'] ?? 0) !== 0 && !nzCreditConfirmed(st.checks),
  );
  const nzReview = (extra = false) =>
    nzUnclear || nzUnconfirmed || extra ? 'needs_review' : undefined;
  const hasTrusts = trustItems.length > 0 || statements.length > 0;
  const hasForeign = hasTrusts || foreignShares.length > 0;

  const line = (label: string, description: string, amount: number, status: Status): LabelLine => ({
    label,
    description,
    amountAud: roundCents(amount),
    status,
  });
  const statusOf = (xs: { amountsStatus: Status }[]) =>
    worstStatus(...xs.map((x) => x.amountsStatus));
  return [
    line(
      '10L',
      'Gross interest',
      interest.reduce((t, i) => t + i.amountAud, 0),
      worstStatus(...interest.map((i) => i.status)),
    ),
    line(
      '10M',
      'TFN amounts withheld from gross interest',
      interest.reduce((t, i) => t + i.tfnWithheldAud, 0),
      worstStatus(...interest.map((i) => i.status)),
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
      worstStatus(...australian.map((i) => i.creditStatus)),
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
            fromStatements('13Q'),
            worstStatus(trustStatus, fromStatements('13Q') !== 0 ? trustCreditStatus : undefined),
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
      worstStatus(cgt.status, hasTrusts ? trustStatus : undefined),
    ),
    line(
      '18A',
      'Net capital gain',
      cgt.netCapitalGain,
      worstStatus(cgt.status, hasTrusts ? trustStatus : undefined),
    ),
    line(
      '18V',
      'Net capital losses carried forward to later income years',
      cgt.lossesCarriedForward,
      worstStatus(cgt.status, hasTrusts ? trustStatus : undefined),
    ),
    ...(hasForeign
      ? [
          // Foreign source income and foreign assets or property, item 20: trust statements
          // and directly held foreign shares.
          line(
            '20E',
            'Assessable foreign source income',
            foreignForReturn('20E') + foreignDividends,
            worstStatus(hasTrusts ? trustStatus : undefined, nzReview(), foreignStatus),
          ),
          // 20F appears only with franking credits from a NZ franking company, through a fund
          // or held directly.
          ...(fromStatements('20F') !== 0 || nzCredited.length > 0
            ? [
                line(
                  '20F',
                  'Australian franking credits from a New Zealand franking company',
                  fromStatements('20F') + nzCredits,
                  worstStatus(
                    fromStatements('20F') !== 0
                      ? worstStatus(trustStatus, trustCreditStatus)
                      : undefined,
                    nzUnconfirmed ? 'needs_review' : undefined,
                    ...nzCredited.map((i) => i.creditStatus),
                  ),
                ),
              ]
            : []),
          line(
            '20M',
            'Other net foreign source income',
            foreignForReturn('20M') + foreignDividends,
            worstStatus(hasTrusts ? trustStatus : undefined, nzReview(nz20MShort), foreignStatus),
          ),
          line(
            '20O',
            'Foreign income tax offset',
            fito,
            worstStatus(
              hasTrusts ? trustStatus : undefined,
              foreignStatus,
              // Over $1,000 the offset is capped at a limit worked out from the whole return
              // (s 770-75(2); question 20 Part H Step 2): until the taxpayer says what they
              // claim, the year has an item asking.
              overLimit && claim == null ? 'needs_review' : undefined,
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

export interface LabelLine {
  label: string;
  description: string;
  amountAud: number;
  status: Status;
}
