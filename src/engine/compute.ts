// (activities, annotations, settings) → tax results per taxpayer and income year.
import { netCapitalGain, type NetCapitalGainResult } from './cgt';
import { fyOf } from './dates';
import { SMALL_SHAREHOLDER_THRESHOLD_AUD } from './franking';
import { checkAnnotations, type IntegrityResult } from './integrity';
import { incomeItem, isIncomeDividend, type IncomeItem, type IncomeOptions } from './income';
import { roundCents } from './money';
import { buildParcels } from './parcels';
import { worstStatus } from './status';
import type {
  Annotation,
  AssetDefaults,
  Disposal,
  DividendAnnotation,
  Issue,
  OpeningParcel,
  Parcel,
  ParcelSelection,
  Settings,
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

export interface TaxYearResult {
  taxpayer: Taxpayer;
  fy: number;
  disposals: Disposal[];
  cgt: NetCapitalGainResult;
  income: IncomeLine[];
  interest: { activityId: string; date: string; amountAud: number; tfnWithheldAud: number }[];
  labels: LabelLine[];
  issues: Issue[];
  status: Status;
}

export interface ComputeResult {
  parcels: Parcel[];
  years: TaxYearResult[];
  issues: Issue[];
  integrity: IntegrityResult;
}

export function computeTax(input: ComputeInput): ComputeResult {
  const { activities, annotations, settings } = input;
  const fyStart = input.fyStart ?? '07-01';
  const incomeOpts: IncomeOptions = { fyStart };

  const integrity: IntegrityResult = input.fingerprint
    ? checkAnnotations(activities, annotations, input.fingerprint)
    : { stale: new Set(), orphaned: [], issues: [] };

  const parcelSelections = annotations.filter((a): a is ParcelSelection => a.kind === 'parcel_selection');
  const openingParcels = annotations.filter((a): a is OpeningParcel => a.kind === 'opening_parcel');
  const dividendAnn = new Map(
    annotations
      .filter((a): a is DividendAnnotation => a.kind === 'dividend')
      // A stale annotation still applies, but its figures need checking again.
      .map((a) => [a.activityId, integrity.stale.has(`dividend:${a.activityId}`) ? { ...a, status: 'needs_review' as const } : a]),
  );
  const defaultsByAsset = new Map(input.assetDefaults.map((d) => [d.assetId, d]));

  const taxpayers = settings?.taxpayers.length ? settings.taxpayers : [DEFAULT_TAXPAYER];
  const accountTaxpayer = new Map((settings?.accounts ?? []).map((a) => [a.accountId, a.taxpayerId]));
  const taxpayerById = new Map(taxpayers.map((t) => [t.id, t]));
  const fallbackTaxpayer = taxpayers[0]!;
  const taxpayerFor = (accountId: string): Taxpayer =>
    taxpayerById.get(accountTaxpayer.get(accountId) ?? '') ?? fallbackTaxpayer;

  const parcelResult = buildParcels({ activities, parcelSelections, openingParcels, settings });

  const income = activities
    .filter(isIncomeDividend)
    .map((a) => incomeItem(a, dividendAnn.get(a.id), a.assetId ? defaultsByAsset.get(a.assetId) : undefined, incomeOpts));

  const interest = activities.filter((a) => a.type === 'INTEREST');

  // Group everything by taxpayer and FY.
  type Bucket = { disposals: Disposal[]; income: IncomeItem[]; interest: TaxActivity[] };
  const buckets = new Map<string, Map<number, Bucket>>();
  const bucket = (tpId: string, fy: number): Bucket => {
    let byFy = buckets.get(tpId);
    if (!byFy) buckets.set(tpId, (byFy = new Map()));
    let b = byFy.get(fy);
    if (!b) byFy.set(fy, (b = { disposals: [], income: [], interest: [] }));
    return b;
  };
  // CGT event A1 happens at the contract date (s 104-10(3)).
  for (const d of parcelResult.disposals) bucket(taxpayerFor(d.accountId).id, fyOf(d.disposed, fyStart)).disposals.push(d);
  for (const i of income) bucket(taxpayerFor(i.accountId).id, i.fy).income.push(i);
  for (const i of interest) bucket(taxpayerFor(i.accountId).id, fyOf(i.date, fyStart)).interest.push(i);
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
      });
      carried = cgt.lossesCarriedForward;
      carriedStatus = cgt.status;

      const incomeLines = applyFrankingRules(b.income, dividendAnn, settings, tpId, fy);
      const interestLines = b.interest.map((i) => ({
        activityId: i.id,
        date: i.date,
        amountAud: roundCents(Math.abs(i.amount ?? 0)),
        tfnWithheldAud: roundCents(Math.abs(i.tax ?? 0)),
      }));
      const labels = buildLabels(cgt, incomeLines, interestLines);
      const issues = [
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
        issues,
        status: worstStatus(...labels.map((l) => l.status)),
      });
    }
  }
  years.sort((a, b) => (a.fy === b.fy ? a.taxpayer.name.localeCompare(b.taxpayer.name) : b.fy - a.fy));

  const allIssues = [...integrity.issues, ...parcelResult.issues, ...income.flatMap((i) => i.issues)];
  return { parcels: parcelResult.parcels, years, issues: dedupeIssues(allIssues), integrity };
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
  annotations: Map<string, DividendAnnotation>,
  settings: Settings | undefined,
  taxpayerId: string,
  fy: number,
): IncomeLine[] {
  const companyItems = items.filter((i) => i.structure !== 'etf_amit' && i.structure !== 'managed_fund');
  const totalCredits = companyItems.reduce((t, i) => t + i.frankingCreditAud, 0);
  // Trust franking credits (13Q) count toward the threshold but come from AMMA statements.
  const trustsPresent = items.length !== companyItems.length;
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
        creditStatus: worstStatus(i.amountsStatus, trustsPresent ? 'estimated' : undefined),
        creditNote: trustsPresent
          ? 'Small shareholder exemption assumed; trust franking credits from AMMA statements are not yet counted toward the $5,000 limit.'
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

function buildLabels(
  cgt: NetCapitalGainResult,
  income: IncomeLine[],
  interest: { amountAud: number; tfnWithheldAud: number }[],
): LabelLine[] {
  const company = income.filter((i) => i.structure !== 'etf_amit' && i.structure !== 'managed_fund');
  const line = (label: string, description: string, amount: number, status: Status): LabelLine => ({
    label,
    description,
    amountAud: roundCents(amount),
    status,
  });
  const statusOf = (xs: { amountsStatus: Status }[]) => worstStatus(...xs.map((x) => x.amountsStatus));
  return [
    line('10L', 'Gross interest', interest.reduce((t, i) => t + i.amountAud, 0), 'confirmed'),
    line('10M', 'TFN amounts withheld from gross interest', interest.reduce((t, i) => t + i.tfnWithheldAud, 0), 'confirmed'),
    line('11S', 'Unfranked amount', company.reduce((t, i) => t + i.unfrankedAud, 0), statusOf(company)),
    line('11T', 'Franked amount', company.reduce((t, i) => t + i.frankedAud, 0), statusOf(company)),
    line(
      '11U',
      'Franking credit',
      company.reduce((t, i) => t + i.frankingCreditAud, 0),
      worstStatus(...company.map((i) => i.creditStatus)),
    ),
    line('11V', 'TFN amounts withheld from dividends', company.reduce((t, i) => t + i.tfnWithheldAud, 0), statusOf(company)),
    line('18H', 'Total current year capital gains', cgt.totalCurrentYearGains, cgt.status),
    line('18A', 'Net capital gain', cgt.netCapitalGain, cgt.status),
    line('18V', 'Net capital losses carried forward to later income years', cgt.lossesCarriedForward, cgt.status),
  ];
}

function dedupeIssues(issues: Issue[]): Issue[] {
  const seen = new Set<string>();
  return issues.filter((i) => {
    const key = `${i.code}|${i.activityId ?? ''}|${i.assetId ?? ''}|${i.annotationKey ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
