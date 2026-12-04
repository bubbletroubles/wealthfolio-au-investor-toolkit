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
): LabelLine[] {
  const company = income.filter((i) => !isTrustStructure(i.structure));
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
      company.reduce((t, i) => t + i.unfrankedAud, 0),
      statusOf(company),
    ),
    line(
      '11T',
      'Franked amount',
      company.reduce((t, i) => t + i.frankedAud, 0),
      statusOf(company),
    ),
    line(
      '11U',
      'Franking credit',
      company.reduce((t, i) => t + i.eligibleCreditAud, 0),
      worstStatus(...company.map((i) => i.creditStatus)),
    ),
    line(
      '11V',
      'TFN amounts withheld from dividends',
      company.reduce((t, i) => t + i.tfnWithheldAud, 0),
      statusOf(company),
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
    ...(hasTrusts
      ? [
          // Foreign source income and foreign assets or property, item 20.
          line(
            '20E',
            'Assessable foreign source income',
            foreignForReturn('20E'),
            worstStatus(trustStatus, nzReview()),
          ),
          // 20F appears only when a fund received franking credits from a NZ franking company.
          ...(fromStatements('20F') !== 0
            ? [
                line(
                  '20F',
                  'Australian franking credits from a New Zealand franking company',
                  fromStatements('20F'),
                  worstStatus(
                    trustStatus,
                    trustCreditStatus,
                    nzUnconfirmed ? 'needs_review' : undefined,
                  ),
                ),
              ]
            : []),
          line(
            '20M',
            'Other net foreign source income',
            foreignForReturn('20M'),
            worstStatus(trustStatus, nzReview(nz20MShort)),
          ),
          line('20O', 'Foreign income tax offset', fromStatements('20O'), trustStatus),
        ]
      : []),
  ];
}

export interface LabelLine {
  label: string;
  description: string;
  amountAud: number;
  status: Status;
}
