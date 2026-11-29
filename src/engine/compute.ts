// (activities, annotations, settings) → tax results per taxpayer and income year.
import { netCapitalGain, type NetCapitalGainResult } from './cgt';
import { fyLabel, fyOf, fyRange } from './dates';
import { SMALL_SHAREHOLDER_THRESHOLD_AUD } from './franking';
import { checkAnnotations, type IntegrityResult } from './integrity';
import { incomeItem, isIncomeDividend, type IncomeItem, type IncomeOptions } from './income';
import { annotationKeyOf, statementKey } from './keys';
import { roundCents } from './money';
import { fingerprintMatches } from './fingerprint';
import { buildParcels } from './parcels';
import { EXCLUDED_TAXPAYER_ID } from './settings';
import { amitDraftsNeeded, amitPosted, checkStatement, nzCreditConfirmed, nzCreditInE, nzCreditShort20M, returnLabel20E, type AmitDraft, statementStatus, trustGainItems, type StatementCheck } from './statements';
import { worstStatus } from './status';
import type {
  Annotation,
  AssetDefaults,
  Disposal,
  DistributionAnnotation,
  DividendAnnotation,
  Issue,
  OpeningParcel,
  Parcel,
  ParcelSelection,
  Settings,
  StatementLabel,
  Status,
  TaxActivity,
  Taxpayer,
} from './types';

export const DEFAULT_TAXPAYER: Taxpayer = { id: 'default', name: 'Me', entity: 'individual' };

export interface ComputeInput {
  activities: TaxActivity[];
  annotations: Annotation[];
  assetDefaults: AssetDefaults[];
  settings?: Settings;
  fyStart?: string;
  /**
   * Activity fingerprint used at save time. When given, annotations are checked
   * for stale and orphaned entries (design spec, "Integrity").
   */
  fingerprint?: (a: TaxActivity) => string;
  /** DRAFT activities in Wealthfolio (never counted), to tell whether an AMIT adjustment is already drafted. */
  draftActivities?: TaxActivity[];
}

export interface IncomeLine extends IncomeItem {
  /** Status of the franking credit after the holding period and related payments rules. */
  creditStatus: Status;
  creditNote: string | null;
}

export interface LabelLine {
  label: string;
  description: string;
  amountAud: number;
  status: Status;
}

/** An AMMA statement after its checks (design spec, "AMMA statements"). */
export interface StatementResult {
  key: string;
  statement: DistributionAnnotation;
  /** Linked payments that still exist in Wealthfolio. */
  payments: TaxActivity[];
  checks: StatementCheck[];
  /** A linked payment changed or was deleted since the statement was saved. */
  paymentsChanged: boolean;
  /** latestDate: when the matched adjustment is dated (a sale before it used the old cost base). */
  amitPosted: { excess: boolean; shortfall: boolean; latestDate?: string };
  /** A matching DRAFT activity exists in Wealthfolio, waiting to be posted. */
  amitDrafted: { excess: boolean; shortfall: boolean };
  /** Draft activities still to create for the AMIT cost base net amount. */
  amitDrafts: AmitDraft[];
  status: Status;
}

export interface TaxYearResult {
  taxpayer: Taxpayer;
  fy: number;
  disposals: Disposal[];
  cgt: NetCapitalGainResult;
  income: IncomeLine[];
  interest: { activityId: string; date: string; amountAud: number; tfnWithheldAud: number }[];
  labels: LabelLine[];
  statements: StatementResult[];
  issues: Issue[];
  status: Status;
}

export interface ComputeResult {
  parcels: Parcel[];
  years: TaxYearResult[];
  statements: StatementResult[];
  issues: Issue[];
  integrity: IntegrityResult;
}

const isTrustStructure = (s: string) => s === 'etf_amit' || s === 'managed_fund';

export function computeTax(input: ComputeInput): ComputeResult {
  const { settings } = input;
  const fyStart = input.fyStart ?? '07-01';

  // Integrity looks at every activity, so details saved for an excluded account
  // are not reported as orphaned.
  const integrity: IntegrityResult = input.fingerprint
    ? checkAnnotations(input.activities, input.annotations, input.fingerprint)
    : { stale: new Set(), orphaned: [], issues: [] };

  // Accounts assigned to no tax return are left out of everything else.
  const excluded = new Set(
    (settings?.accounts ?? []).filter((a) => a.taxpayerId === EXCLUDED_TAXPAYER_ID).map((a) => a.accountId),
  );
  const activities = excluded.size ? input.activities.filter((a) => !excluded.has(a.accountId)) : input.activities;
  const annotations = excluded.size
    ? input.annotations.filter((a) => !(a.kind === 'distribution' && excluded.has(a.accountId)))
    : input.annotations;

  // A stale annotation still applies, but its figures need checking again (design spec, "Integrity").
  const reviewIfStale = <T extends Annotation>(x: T): T =>
    integrity.stale.has(annotationKeyOf(x)) ? { ...x, status: 'needs_review' as const } : x;
  const parcelSelections = annotations.filter((a): a is ParcelSelection => a.kind === 'parcel_selection').map(reviewIfStale);
  const openingParcels = annotations.filter((a): a is OpeningParcel => a.kind === 'opening_parcel').map(reviewIfStale);
  const dividendAnn = new Map(
    annotations
      .filter((a): a is DividendAnnotation => a.kind === 'dividend')
      // A stale annotation still applies, but its figures need checking again.
      .map((a) => [a.activityId, integrity.stale.has(`dividend:${a.activityId}`) ? { ...a, status: 'needs_review' as const } : a]),
  );
  const defaultsByAsset = new Map(input.assetDefaults.map((d) => [d.assetId, d]));
  const activityById = new Map(activities.map((a) => [a.id, a]));

  const taxpayers = settings?.taxpayers.length ? settings.taxpayers : [DEFAULT_TAXPAYER];
  const accountTaxpayer = new Map((settings?.accounts ?? []).map((a) => [a.accountId, a.taxpayerId]));
  const taxpayerById = new Map(taxpayers.map((t) => [t.id, t]));
  const fallbackTaxpayer = taxpayers[0]!;
  const taxpayerFor = (accountId: string): Taxpayer =>
    taxpayerById.get(accountTaxpayer.get(accountId) ?? '') ?? fallbackTaxpayer;

  const { statements: evaluated, issues: statementIssues } = evaluateStatements(annotations, activities, activityById, fyStart, input.fingerprint, input.draftActivities ?? []);
  // A payment belongs to one statement. The editor enforces it; a restored backup might
  // not, and then neither statement can be Confirmed on the strength of that payment.
  const coverCount = new Map<string, number>();
  for (const st of evaluated) for (const p of st.statement.payments) coverCount.set(p.activityId, (coverCount.get(p.activityId) ?? 0) + 1);
  const statements = evaluated.map((st): StatementResult => {
    if (!st.statement.payments.some((p) => (coverCount.get(p.activityId) ?? 0) > 1)) return st;
    statementIssues.push({
      code: 'statement_payments_changed',
      assetId: st.statement.assetId,
      accountId: st.statement.accountId,
      fy: st.statement.fy,
      annotationKey: st.key,
      message: fyLabel(st.statement.fy) + ' annual tax statement: a payment it covers is also on another statement. Open both and untick it on the wrong one.',
    });
    return { ...st, status: 'needs_review' };
  });
  const statementByPayment = new Map<string, StatementResult>();
  for (const st of statements) for (const p of st.statement.payments) statementByPayment.set(p.activityId, st);

  const parcelResult = buildParcels({ activities, parcelSelections, openingParcels, settings });

  // A sale after a statement's year uses the wrong cost base until its AMIT
  // adjustment is posted in Wealthfolio (design spec, "States").
  // A sale dated before the posted adjustment's own date also used the old cost base.
  const disposals = parcelResult.disposals.map((d): Disposal => {
    for (const u of statements) {
      if (u.statement.accountId !== d.accountId || u.statement.assetId !== d.assetId) continue;
      if (d.disposed <= fyRange(u.statement.fy, fyStart).end) continue;
      const posted = u.amitPosted.excess && u.amitPosted.shortfall;
      const before = posted && u.amitPosted.latestDate != null && d.disposed < u.amitPosted.latestDate;
      if (posted && !before) continue;
      const note = posted
        ? 'Sold before the AMIT cost base change from the ' + fyLabel(u.statement.fy) + ' statement, which is dated ' + u.amitPosted.latestDate + ' in Wealthfolio: date it on or before the sale.'
        : 'AMIT cost base change from the ' + fyLabel(u.statement.fy) + ' statement is not posted in Wealthfolio.';
      return { ...d, status: 'needs_review', notes: [...d.notes, note] };
    }
    return d;
  });

  const income = activities.filter(isIncomeDividend).map((a) => {
    const st = statementByPayment.get(a.id);
    const opts: IncomeOptions = {
      fyStart,
      resident: taxpayerFor(a.accountId).residency !== 'foreign_resident',
      ...(st && { statementFy: st.statement.fy, statementStatus: st.status }),
    };
    return incomeItem(a, dividendAnn.get(a.id), a.assetId ? defaultsByAsset.get(a.assetId) : undefined, opts);
  });

  // Trust payments not on any statement: one issue per account, holding and year.
  const missing = new Map<string, Issue>();
  for (const i of income) {
    if (!isTrustStructure(i.structure) || statementByPayment.has(i.activityId)) continue;
    const key = `${i.accountId}|${i.assetId}|${i.fy}`;
    if (missing.has(key)) continue;
    missing.set(key, {
      code: 'trust_statement_missing',
      activityId: i.activityId,
      assetId: i.assetId,
      accountId: i.accountId,
      fy: i.fy,
      message:
        'No ' + fyLabel(i.fy) + ' annual tax statement (AMMA) entered for ' + (i.symbol ?? 'this holding') +
        ': its income, gains and offsets are missing.',
    });
  }

  const interest = activities.filter((a) => a.type === 'INTEREST');
  const interestIds = new Set(interest.map((a) => a.id));

  // Group everything by taxpayer and FY.
  type Bucket = {
    disposals: Disposal[];
    income: IncomeItem[];
    interest: TaxActivity[];
    statements: StatementResult[];
    issues: Issue[];
  };
  const buckets = new Map<string, Map<number, Bucket>>();
  const bucket = (tpId: string, fy: number): Bucket => {
    let byFy = buckets.get(tpId);
    if (!byFy) buckets.set(tpId, (byFy = new Map()));
    let b = byFy.get(fy);
    if (!b) byFy.set(fy, (b = { disposals: [], income: [], interest: [], statements: [], issues: [] }));
    return b;
  };
  // CGT event A1 happens at the contract date (s 104-10(3)).
  for (const d of disposals) bucket(taxpayerFor(d.accountId).id, fyOf(d.disposed, fyStart)).disposals.push(d);
  for (const i of income) bucket(taxpayerFor(i.accountId).id, i.fy).income.push(i);
  for (const i of interest) bucket(taxpayerFor(i.accountId).id, fyOf(i.date, fyStart)).interest.push(i);
  for (const st of statements) bucket(taxpayerFor(st.statement.accountId).id, st.statement.fy).statements.push(st);
  for (const iss of [...statementIssues, ...missing.values()]) {
    bucket(taxpayerFor(iss.accountId ?? '').id, iss.fy!).issues.push(iss);
  }
  // Carried losses entered for a year with no activity still need a result row.
  for (const cl of settings?.carriedLosses ?? []) bucket(cl.taxpayerId, cl.fy);

  const years: TaxYearResult[] = [];
  for (const [tpId, byFy] of buckets) {
    const taxpayer = taxpayerById.get(tpId) ?? fallbackTaxpayer;
    const fys = [...byFy.keys()].sort((a, b) => a - b);
    let carried = 0;
    let carriedStatus: Status = 'confirmed';
    for (const fy of fys) {
      const b = byFy.get(fy)!;
      // A balance entered for this year (from a lodged return) overrides the roll-forward.
      const entered = settings?.carriedLosses.find((c) => c.taxpayerId === tpId && c.fy === fy);
      if (entered) {
        carried = entered.amountAud;
        carriedStatus = 'confirmed';
      }
      const cgt = netCapitalGain({
        disposals: b.disposals,
        priorYearLosses: carried,
        priorYearLossesStatus: carriedStatus,
        entity: taxpayer.entity,
        trustGains: b.statements.flatMap((st) => trustGainItems(st.statement, st.status)),
      });
      carried = cgt.lossesCarriedForward;
      // Trust gains not yet entered could use up this year's losses, so what carries forward
      // can't be Confirmed while a trust payment has no statement.
      const linkedHere = new Set(b.statements.flatMap((st) => st.statement.payments.map((p) => p.activityId)));
      const trustGainsMissing = b.income.some((i) => isTrustStructure(i.structure) && !linkedHere.has(i.activityId));
      // Likewise a statement in review (figures that don't add up, say): its gains may be wrong.
      carriedStatus = worstStatus(cgt.status, trustGainsMissing ? 'needs_review' : undefined, ...b.statements.map((st) => st.status));

      const incomeLines = applyFrankingRules(b.income, b.statements, dividendAnn, settings, tpId, fy);
      const interestLines = b.interest.map((i) => ({
        activityId: i.id,
        date: i.date,
        amountAud: roundCents(Math.abs(i.amount ?? 0)),
        tfnWithheldAud: roundCents(Math.abs(i.tax ?? 0)),
        // Amounts are used as entered; foreign currency conversion is not supported yet.
        status: (i.currency && i.currency !== 'AUD' ? 'needs_review' : 'confirmed') as Status,
      }));
      const interestIssues: Issue[] = b.interest
        .filter((i) => i.currency && i.currency !== 'AUD')
        .map((i) => ({
          code: 'non_aud_currency' as const,
          activityId: i.id,
          accountId: i.accountId,
          fy,
          message: `Interest in ${i.currency}: foreign currency conversion is not supported yet, so the amount is used as entered.`,
        }));
      const trustCreditStatus = trustFrankingStatus(b.income, b.statements, settings, tpId, fy);
      const labels = buildLabels(cgt, incomeLines, interestLines, b.statements, trustCreditStatus);
      const issues = [
        ...b.issues,
        ...interestIssues,
        ...b.income.flatMap((i) => i.issues),
        ...integrity.issues.filter((iss) => b.income.some((i) => i.activityId === iss.activityId)),
        ...parcelResult.issues.filter((iss) => b.disposals.some((d) => d.activityId === iss.activityId)),
      ];
      years.push({
        taxpayer,
        fy,
        disposals: b.disposals,
        cgt,
        income: incomeLines,
        interest: interestLines,
        labels,
        statements: b.statements,
        issues,
        status: worstStatus(...labels.map((l) => l.status)),
      });
    }
  }
  years.sort((a, b) => (a.fy === b.fy ? a.taxpayer.name.localeCompare(b.taxpayer.name) : b.fy - a.fy));

  const allIssues = [
    ...integrity.issues,
    ...statementIssues,
    ...missing.values(),
    ...parcelResult.issues,
    ...income.flatMap((i) => i.issues),
    ...years.flatMap((y) => y.issues.filter((i) => i.code === 'non_aud_currency' && interestIds.has(i.activityId ?? ''))),
  ];
  return { parcels: parcelResult.parcels, years, statements, issues: dedupeIssues(allIssues), integrity };
}

/** Check every AMMA statement and raise its issues (design spec, "AMMA statements"). */
function evaluateStatements(
  annotations: Annotation[],
  activities: TaxActivity[],
  activityById: Map<string, TaxActivity>,
  fyStart: string,
  fingerprint: ((a: TaxActivity) => string) | undefined,
  drafts: TaxActivity[],
): { statements: StatementResult[]; issues: Issue[] } {
  const issues: Issue[] = [];
  // Earliest year first, so an adjustment is matched to the oldest statement it fits.
  const claimedPosted = new Set<string>();
  const claimedDrafts = new Set<string>();
  const statements = annotations
    .filter((a): a is DistributionAnnotation => a.kind === 'distribution')
    .sort((a, b) => a.fy - b.fy)
    .map((s): StatementResult => {
      const key = statementKey(s.accountId, s.assetId, s.fy);
      const payments = s.payments.map((p) => activityById.get(p.activityId)).filter((a): a is TaxActivity => a != null);
      const paymentsChanged = s.payments.some((p) => {
        const a = activityById.get(p.activityId);
        return !a || (fingerprint != null && !fingerprintMatches(a, p.fingerprint, fingerprint));
      });
      const checks = checkStatement(s, payments);
      const range = fyRange(s.fy, fyStart);
      const posted = amitPosted(s, activities, range, claimedPosted);
      const drafted = amitPosted(s, drafts, range, claimedDrafts);
      const currency = payments[0]?.currency ?? 'AUD';
      const amitDrafts = amitDraftsNeeded(s, posted, drafted, range.end, currency, fyLabel(s.fy));
      const ref = { assetId: s.assetId, accountId: s.accountId, fy: s.fy, annotationKey: key };
      const title = fyLabel(s.fy) + ' annual tax statement: ';
      if (checks.some((c) => !c.ok)) {
        issues.push({ code: 'statement_does_not_add_up', ...ref, message: title + 'some figures do not add up.' });
      }
      if (paymentsChanged) {
        issues.push({
          code: 'statement_payments_changed',
          ...ref,
          message: title + 'a payment it covers changed or was deleted in Wealthfolio. Open it and save again.',
        });
      }
      if (!posted.excess || !posted.shortfall) {
        issues.push({
          code: 'amit_adjustment_not_posted',
          ...ref,
          message:
            title +
            (v2(s.amit.excess) > 0 && v2(s.amit.shortfall) > 0
              ? 'it shows both an AMIT excess and a shortfall. A statement has one or the other: correct the figures before the cost base change can be added.'
              : amitDrafts.length === 0
              ? 'its AMIT cost base change is drafted in Wealthfolio. Approve the draft in Activities to post it.'
              : 'its AMIT cost base change is not in Wealthfolio yet, so later sales use the wrong cost base.'),
        });
      }
      return {
        key,
        statement: s,
        payments,
        checks,
        paymentsChanged,
        amitPosted: posted,
        amitDrafted: drafted,
        amitDrafts,
        status: statementStatus(s, checks, paymentsChanged),
      };
    });
  return { statements, issues };
}

/**
 * Franking credit eligibility. The small shareholder exemption (total franking
 * offsets of $5,000 or less, former ITAA 1936 s 160APHT) waives the holding period
 * test but not the related payments rule (ITAA 1997 s 207-145; design spec,
 * "45-day holding period rule"). The holding period test itself is not implemented
 * yet, so a credit that depends on it stays Needs review.
 */
function applyFrankingRules(
  items: IncomeItem[],
  statements: StatementResult[],
  annotations: Map<string, DividendAnnotation>,
  settings: Settings | undefined,
  taxpayerId: string,
  fy: number,
): IncomeLine[] {
  const companyItems = items.filter((i) => !isTrustStructure(i.structure));
  // Trust franking credits count toward the $5,000 threshold too: 13Q, and 20F, since
  // Part 3-6 applies to an NZ franking company as if it were Australian (ITAA 1997 s 220-25).
  const totalCredits =
    companyItems.reduce((t, i) => t + i.frankingCreditAud, 0) +
    statements.reduce((t, st) => t + (st.statement.labels['13Q'] ?? 0) + (st.statement.labels['20F'] ?? 0), 0);
  const linked = new Set(statements.flatMap((st) => st.statement.payments.map((p) => p.activityId)));
  // A trust payment without its statement may hide credits that break the threshold.
  const trustsMissing = items.some((i) => isTrustStructure(i.structure) && !linked.has(i.activityId));
  const declaration = settings?.relatedPaymentsDeclaration?.find((d) => d.taxpayerId === taxpayerId && d.fy === fy);
  const exemptionApplies = totalCredits <= SMALL_SHAREHOLDER_THRESHOLD_AUD;

  return items.map((i) => {
    if (i.frankingCreditAud === 0) return { ...i, creditStatus: i.amountsStatus, creditNote: null };
    const related = annotations.get(i.activityId)?.relatedPayment ?? (declaration?.noneMade ? 'none' : 'unknown');
    if (related === 'unknown') {
      return {
        ...i,
        creditStatus: 'needs_review',
        creditNote: 'Related payments status unknown: declare for the year in Settings or on the dividend.',
      };
    }
    if (related === 'none' && exemptionApplies) {
      return {
        ...i,
        creditStatus: worstStatus(i.amountsStatus, trustsMissing ? 'estimated' : undefined),
        creditNote: trustsMissing
          ? 'Small shareholder exemption assumed; trust franking credits from statements not yet entered are not counted toward the $5,000 limit.'
          : 'Small shareholder exemption applies.',
      };
    }
    return {
      ...i,
      creditStatus: 'needs_review',
      creditNote: 'Holding period test required (45-day rule); not checked yet.',
    };
  });
}

/**
 * Status of trust franking credits (13Q): the same eligibility rules as company
 * credits. Above the $5,000 small shareholder threshold (former ITAA 1936
 * s 160APHT, applied by ITAA 1997 s 207-145) the 45-day holding period test
 * applies, which is not checked yet; with related payments undeclared the
 * credit can't be confirmed either.
 */
function trustFrankingStatus(
  items: IncomeItem[],
  statements: StatementResult[],
  settings: Settings | undefined,
  taxpayerId: string,
  fy: number,
): Status | undefined {
  // Australian franking credits from a NZ franking company (20F) are franking credits
  // like any other: Part 3-6 applies to an NZ franking company as if it were an
  // Australian resident (ITAA 1997 s 220-25), so a beneficiary gets the gross-up and
  // tax offset (s 207-35, 207-45) only as a qualified person (s 207-145, 207-150). So
  // they count toward the threshold and follow the same rules as 13Q.
  const trustCredits = statements.reduce((t, st) => t + (st.statement.labels['13Q'] ?? 0) + (st.statement.labels['20F'] ?? 0), 0);
  if (trustCredits === 0) return undefined;
  const totalCredits =
    items.filter((i) => !isTrustStructure(i.structure)).reduce((t, i) => t + i.frankingCreditAud, 0) + trustCredits;
  if (totalCredits > SMALL_SHAREHOLDER_THRESHOLD_AUD) return 'needs_review';
  const declaration = settings?.relatedPaymentsDeclaration?.find((d) => d.taxpayerId === taxpayerId && d.fy === fy);
  return declaration?.noneMade ? undefined : 'needs_review';
}

function buildLabels(
  cgt: NetCapitalGainResult,
  income: IncomeLine[],
  interest: { amountAud: number; tfnWithheldAud: number; status: Status }[],
  statements: StatementResult[],
  trustCreditStatus: Status | undefined,
): LabelLine[] {
  const company = income.filter((i) => !isTrustStructure(i.structure));
  const trustItems = income.filter((i) => isTrustStructure(i.structure));
  const linked = new Set(statements.flatMap((st) => st.statement.payments.map((p) => p.activityId)));
  const trustStatus = worstStatus(
    ...statements.map((st) => st.status),
    trustItems.some((i) => !linked.has(i.activityId)) ? 'needs_review' : undefined,
  );
  const fromStatements = (label: StatementLabel) => statements.reduce((t, st) => t + (st.statement.labels[label] ?? 0), 0);
  // 20E and 20M go on the return without the NZ franking credit, which goes at 20F
  // (ATO, Supplementary tax return 2026 instructions, question 20, Part E).
  const foreignForReturn = (label: '20E' | '20M') => statements.reduce((t, st) => t + returnLabel20E(st.statement, label), 0);
  const nzUnclear = statements.some((st) => nzCreditInE(st.statement) === 'unknown');
  const nz20MShort = statements.some((st) => nzCreditShort20M(st.statement));
  // A 20F no check confirms is never Confirmed, nor the 20E and 20M it is taken off
  // (CLAUDE.md "Not tax advice": an unchecked figure is never presented as confirmed).
  const nzUnconfirmed = statements.some((st) => (st.statement.labels['20F'] ?? 0) !== 0 && !nzCreditConfirmed(st.checks));
  const nzReview = (extra = false) => (nzUnclear || nzUnconfirmed || extra ? 'needs_review' : undefined);
  const hasTrusts = trustItems.length > 0 || statements.length > 0;

  const line = (label: string, description: string, amount: number, status: Status): LabelLine => ({
    label,
    description,
    amountAud: roundCents(amount),
    status,
  });
  const statusOf = (xs: { amountsStatus: Status }[]) => worstStatus(...xs.map((x) => x.amountsStatus));
  return [
    line('10L', 'Gross interest', interest.reduce((t, i) => t + i.amountAud, 0), worstStatus(...interest.map((i) => i.status))),
    line('10M', 'TFN amounts withheld from gross interest', interest.reduce((t, i) => t + i.tfnWithheldAud, 0), worstStatus(...interest.map((i) => i.status))),
    line('11S', 'Unfranked amount', company.reduce((t, i) => t + i.unfrankedAud, 0), statusOf(company)),
    line('11T', 'Franked amount', company.reduce((t, i) => t + i.frankedAud, 0), statusOf(company)),
    line(
      '11U',
      'Franking credit',
      company.reduce((t, i) => t + i.frankingCreditAud, 0),
      worstStatus(...company.map((i) => i.creditStatus)),
    ),
    line('11V', 'TFN amounts withheld from dividends', company.reduce((t, i) => t + i.tfnWithheldAud, 0), statusOf(company)),
    ...(hasTrusts
      ? [
          // Partnerships and trusts, item 13 (AMMA Part A).
          line('13U', 'Share of net income from trusts (non-primary production)', fromStatements('13U'), trustStatus),
          line('13C', 'Franked distributions from trusts', fromStatements('13C'), trustStatus),
          line('13Q', 'Share of franking credits from franked dividends', fromStatements('13Q'), worstStatus(trustStatus, fromStatements('13Q') !== 0 ? trustCreditStatus : undefined)),
          line('13R', 'Share of credit for TFN amounts withheld', fromStatements('13R'), trustStatus),
          line('13A', 'Share of credit for foreign resident withholding', fromStatements('13A'), trustStatus),
        ]
      : []),
    // Trust capital gains come from the statements, so a missing one leaves these in review.
    line('18H', 'Total current year capital gains', cgt.totalCurrentYearGains, worstStatus(cgt.status, hasTrusts ? trustStatus : undefined)),
    line('18A', 'Net capital gain', cgt.netCapitalGain, worstStatus(cgt.status, hasTrusts ? trustStatus : undefined)),
    line('18V', 'Net capital losses carried forward to later income years', cgt.lossesCarriedForward, worstStatus(cgt.status, hasTrusts ? trustStatus : undefined)),
    ...(hasTrusts
      ? [
          // Foreign source income and foreign assets or property, item 20.
          line('20E', 'Assessable foreign source income', foreignForReturn('20E'), worstStatus(trustStatus, nzReview())),
          // 20F appears only when a fund received franking credits from a NZ franking company.
          ...(fromStatements('20F') !== 0
            ? [line('20F', 'Australian franking credits from a New Zealand franking company', fromStatements('20F'), worstStatus(trustStatus, trustCreditStatus, nzUnconfirmed ? 'needs_review' : undefined))]
            : []),
          line('20M', 'Other net foreign source income', foreignForReturn('20M'), worstStatus(trustStatus, nzReview(nz20MShort))),
          line('20O', 'Foreign income tax offset', fromStatements('20O'), trustStatus),
        ]
      : []),
  ];
}

const v2 = (n: number | undefined) => n ?? 0;

function dedupeIssues(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = `${i.code}|${i.activityId ?? ''}|${i.assetId ?? ''}|${i.annotationKey ?? ''}|${i.fy ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
