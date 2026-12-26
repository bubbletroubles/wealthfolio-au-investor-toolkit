// Taxable income report (design spec, "Portfolio reports"): one financial year's income per
// holding. Company dividends come from the payments, with the franking credit allowed after
// the 45-day rule as in 11U (ITAA 1997 s 207-145(1)(a): no gross-up or offset unless a
// qualified person under former ITAA 1936 Div 1A of Part IIIAA, s 160APHO; see
// holding-period.ts); trusts and ETFs come from their annual tax statement labels.
import type { TaxYearResult } from './compute';
import { isTrustStructure } from './franking';
import { roundCents } from './money';
import { returnLabel20E } from './nz-credit';
import { combine, noFix, type Reviewed, uniqueReasons, withReasons } from './review';
import { worstStatus } from './status';
import { allowedTrustCredit } from './trust-credits';
import type { ReviewReason, Status } from './types';

export interface TaxableIncomeFigures {
  /** Cash paid for the year (dividends and distributions attributed to it). */
  cash: number;
  franked: number;
  unfranked: number;
  /** Franking credits allowed: company (11U, or 20F for a NZ franking company) and trust (13Q, 20F). */
  frankingCredits: number;
  tfnWithheld: number;
  /** Trusts: 13U, non-primary production income excluding capital gains. */
  trustIncome: number;
  /** Trusts: 13C, franked distributions. */
  trustFranked: number;
  /** Trusts: 18H, total current year capital gains. */
  capitalGains: number;
  /** 20E: foreign source income. */
  foreignIncome: number;
  /** Trusts: 19K, CFC income, which is not part of 20E. */
  cfcIncome: number;
  /** Foreign tax paid, towards 20O. Over $1,000 for the year, 20O is the amount claimed instead. */
  foreignTaxOffset: number;
  amitExcess: number;
  amitShortfall: number;
}

export interface TaxableIncomeRow extends TaxableIncomeFigures {
  assetId: string;
  symbol: string | null;
  kind: 'company' | 'trust';
  status: Status;
  /** Why it needs review, while it does (design spec, "Why a figure needs review"). */
  reasons?: ReviewReason[];
  notes: string[];
}

export interface TaxableIncomeReport {
  fy: number;
  rows: TaxableIncomeRow[];
  totals: TaxableIncomeFigures & { status: Status; reasons?: ReviewReason[] };
}

const KEYS: (keyof TaxableIncomeFigures)[] = [
  'cash',
  'franked',
  'unfranked',
  'frankingCredits',
  'tfnWithheld',
  'trustIncome',
  'trustFranked',
  'capitalGains',
  'foreignIncome',
  'cfcIncome',
  'foreignTaxOffset',
  'amitExcess',
  'amitShortfall',
];
const zero = (): TaxableIncomeFigures =>
  Object.fromEntries(KEYS.map((k) => [k, 0])) as unknown as TaxableIncomeFigures;

/** One year's income per holding (design spec, "Taxable income report"). */
export function taxableIncomeReport(year: TaxYearResult): TaxableIncomeReport {
  const rows = new Map<string, TaxableIncomeRow>();
  const row = (assetId: string, symbol: string | null, kind: 'company' | 'trust') => {
    let r = rows.get(assetId);
    if (!r) {
      r = { ...zero(), assetId, symbol, kind, status: 'confirmed', notes: [] };
      rows.set(assetId, r);
    }
    if (!r.symbol && symbol) r.symbol = symbol;
    return r;
  };

  // Statements are per account and holding, so a trust held in two accounts needs one for each.
  const key = (accountId: string, assetId: string) => `${accountId}|${assetId}`;
  const covered = new Set(
    year.statements.map((st) => key(st.statement.accountId, st.statement.assetId)),
  );
  const missing = new Map<string, ReviewReason[]>();
  // Payments of a year still running: their statements aren't issued yet.
  const notDue = new Set<string>();
  /** The row as sure as the least sure figure in it, with their reasons. */
  const take = (r: TaxableIncomeRow, ...figures: (Reviewed | undefined)[]) =>
    Object.assign(r, withReasons(combine([r, ...figures])));

  for (const i of year.income) {
    if (!i.assetId) continue;
    const trust = isTrustStructure(i.structure);
    const r = row(i.assetId, i.symbol, trust ? 'trust' : 'company');
    r.cash += i.cashAud;
    take(r, {
      status: worstStatus(i.amountsStatus, i.fyStatus, trust ? undefined : i.creditStatus),
      reasons: i.reasons,
    });
    if (trust) {
      // With no statement for this account, the TFN withheld from the payments is the only
      // figure there is (13R comes from the statement once it is entered; design spec, 13R).
      if (!covered.has(key(i.accountId, i.assetId))) {
        if (i.statementNotDue) notDue.add(i.assetId);
        else missing.set(i.assetId, uniqueReasons(missing.get(i.assetId), i.reasons));
        // Trust payments leave the tax field's meaning open; with no statement it is most
        // likely TFN withholding (TAA 1953 Sch 1 s 12-140), as for a company dividend.
        const withheld = i.taxFieldMeans == null ? i.taxWithheldAud : i.tfnWithheldAud;
        if (withheld > 0) {
          r.tfnWithheld += withheld;
          r.notes.push(
            `Tax of ${withheld.toFixed(2)} taken from a payment on ${i.paymentDate} is shown as TFN withheld until the annual tax statement gives 13R.`,
          );
        }
      }
      continue;
    }
    r.tfnWithheld += i.tfnWithheldAud;
    // A directly held foreign share: the whole dividend, with the foreign tax taken out of
    // it, is foreign source income (20E), franked part included (a New Zealand franking
    // company's), and the tax is the offset (20O) (ITAA 1997 s 6-5(4), s 770-10(1); ATO
    // question 20 Parts E and H; buildLabels does the same).
    if (i.taxFieldMeans === 'foreign') {
      r.foreignIncome += i.frankedAud + i.unfrankedAud;
      r.foreignTaxOffset += i.foreignTaxAud;
    } else {
      r.franked += i.frankedAud;
      r.unfranked += i.unfrankedAud;
    }
    r.frankingCredits += i.eligibleCreditAud;
  }

  for (const st of year.statements) {
    const s = st.statement;
    const r = row(s.assetId, st.payments[0]?.symbol ?? null, 'trust');
    r.trustIncome += s.labels['13U'] ?? 0;
    r.trustFranked += s.labels['13C'] ?? 0;
    // 20F, the NZ franking credit, is left out of 20E above but is still a credit.
    const denied = (label: '13Q' | '20F') =>
      (s.labels[label] ?? 0) - allowedTrustCredit(year.trustCreditClaim, st, label);
    r.frankingCredits += (s.labels['13Q'] ?? 0) + (s.labels['20F'] ?? 0);
    r.frankingCredits -= denied('13Q') + denied('20F');
    // 13C includes its credit. 20E, as shown here, doesn't include 20F (returnLabel20E).
    if (denied('13Q') >= 0.005)
      r.notes.push(
        `Franking credits of ${denied('13Q').toFixed(2)} (13Q) are not claimed (holding period rule). They are still in the income shown at 13C, and the same amount can be deducted (s 207-150(3)).`,
      );
    if (denied('20F') >= 0.005)
      r.notes.push(
        `Franking credits of ${denied('20F').toFixed(2)} (20F) are not claimed (holding period rule). They are not in the income shown, so there is nothing to deduct.`,
      );
    r.tfnWithheld += s.labels['13R'] ?? 0;
    r.capitalGains += s.labels['18H'] ?? 0;
    // Without the NZ franking credit, as at label 20E (ATO question 20 Part E).
    r.foreignIncome += returnLabel20E(s, '20E');
    r.cfcIncome += s.labels['19K'] ?? 0;
    r.foreignTaxOffset += s.labels['20O'] ?? 0;
    r.amitExcess += s.amit.excess ?? 0;
    r.amitShortfall += s.amit.shortfall ?? 0;
    take(r, st);
    // 13Q and 20F are allowed only to a qualified person (s 207-145(1)(a)), so the row is no
    // more certain than labels 13Q and 20F.
    if ((s.labels['13Q'] ?? 0) !== 0 || (s.labels['20F'] ?? 0) !== 0)
      take(r, {
        status: year.trustCreditStatus ?? 'confirmed',
        reasons: year.trustCreditReasons,
      });
  }
  for (const r of rows.values())
    if (r.kind === 'trust' && missing.has(r.assetId)) {
      const reasons = missing.get(r.assetId)!;
      take(r, {
        status: 'needs_review',
        reasons: reasons.length ? reasons : noFix('No annual tax statement entered for this year.'),
      });
      r.notes.push(
        year.statements.some((st) => st.statement.assetId === r.assetId)
          ? 'An account paid distributions with no annual tax statement entered for this year, so its taxable components are missing.'
          : 'No annual tax statement entered for this year, so its taxable components are missing.',
      );
    }

  // One already asked for is missing, whatever the holding's other payments say.
  for (const assetId of [...notDue].filter((id) => !missing.has(id)))
    rows
      .get(assetId)!
      .notes.push(
        'The annual tax statement for this year is issued after the year ends, so its taxable components are not included yet.',
      );

  const list = [...rows.values()]
    .map((r) => {
      for (const k of KEYS) r[k] = roundCents(r[k]);
      return r;
    })
    .sort((a, b) => (a.symbol ?? a.assetId).localeCompare(b.symbol ?? b.assetId));
  return {
    fy: year.fy,
    rows: list,
    totals: taxableIncomeTotals(list),
  };
}

/** The total of some of the report's rows: all of them, or those a filter leaves on screen. */
export function taxableIncomeTotals(rows: TaxableIncomeRow[]): TaxableIncomeReport['totals'] {
  const totals = zero();
  for (const k of KEYS) totals[k] = roundCents(rows.reduce((s, r) => s + r[k], 0));
  return { ...totals, ...withReasons(combine(rows)) };
}
