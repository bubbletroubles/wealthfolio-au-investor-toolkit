// (activities, annotations, settings) → tax results per taxpayer and income year.
import { netCapitalGain } from './cgt';
import { cgtRulesFor } from './cgt-2027';
import { applyPost2027Rules } from './cgt-2027-sales';
import { fyLabel, fyOf, fyRange, monthsAfter } from './dates';
import {
  applyFrankingRules,
  holdingRuleCoversTrusts,
  isTrustStructure,
  trustFrankingStatus,
} from './franking';
import { otherPartOf, pairedDividends } from './drp-pairs';
import { paymentsOfMoves } from './statement-moves';
import { checkAnnotations, type IntegrityResult, reviewIfStale, staleReasons } from './integrity';
import {
  incomeItem,
  missingStatementMessage,
  isIncomeDividend,
  type IncomeItem,
  type IncomeOptions,
  notDueReview,
} from './income';
import { transitionHoldings, transitionIssues } from './transition';
import {
  holdingKey,
  SUBTYPE_NOTIONAL_DISTRIBUTION,
  SUBTYPE_RETURN_OF_CAPITAL,
} from './activity-steps';
import { excludedAccounts, includedActivities } from './accounts';
import { interestOf } from './interest';
import { newAccounts } from './new-accounts';
import { reviewLockedSales } from './matching-locks';
import { reviewSalesAgainstStatements } from './statement-sales';
import { capitalReturns } from './capital-returns';
import { paymentExDates } from './ex-dates';
import { trustCreditClaimFor } from './trust-credits';
import { buildParcels, type AmitWeighting, type ParcelInput } from './parcels';
import {
  hasAmitChange,
  type HoldingRef,
  recordDateReview,
  unitsChangedInYear,
  noDistributionsIssue,
} from './record-dates';
import { pairTransfers } from './transfers';
import { yearInDoubtIssues } from './year-in-doubt';
import { claimForForeignTax } from './settings';
import { AMIT_MATCH_MONTHS_AFTER } from './amit-adjustments';
import { evaluateStatements, type StatementResult, trustGainItems } from './statements';
import type { ComputeInput, ComputeResult, TaxYearResult } from './compute-types';
import { becauseOf, combine, type Reviewed, uniqueReasons } from './review';
import type {
  Annotation,
  Disposal,
  DividendAnnotation,
  Issue,
  OpeningParcel,
  ParcelSelection,
  TaxActivity,
  Taxpayer,
  TransitionSnapshot,
} from './types';
import { convertTrades, interestIssue, isAudCode } from './foreign-currency';
import { buildLabels, estimateUnpublishedLabels } from './labels';
import {
  dedupeIssues,
  explainCredits,
  trustCreditReasons,
  YEAR_ISSUE_CODES,
  yearLevelIssues,
} from './year-issues';

export const DEFAULT_TAXPAYER: Taxpayer = { id: 'default', name: 'Me', entity: 'individual' };

export type { ComputeInput, ComputeResult, TaxYearResult } from './compute-types';

export function computeTax(input: ComputeInput): ComputeResult {
  const { settings } = input;
  const fyStart = input.fyStart ?? '07-01';
  const asOf =
    input.asOf ?? input.activities.reduce((m, a) => (a.date > m ? a.date : m), '0000-00-00');

  // Integrity looks at every activity, so details saved for an excluded account
  // are not reported as orphaned.
  const integrity: IntegrityResult = input.fingerprint
    ? checkAnnotations(input.activities, input.annotations, input.fingerprint, (assetId) =>
        input.assetDefaults.some((d) => d.assetId === assetId && isTrustStructure(d.structure)),
      )
    : { stale: new Set(), orphaned: [], leftOver: new Map(), issues: [] };

  // Accounts assigned to no tax return are left out of everything else.
  const excluded = excludedAccounts(settings);
  // After the integrity check, which compares the activities as they are in Wealthfolio.
  const activities = convertTrades(includedActivities(input.activities, settings), input.fx);
  const annotations = excluded.size
    ? input.annotations.filter((a) => !(a.kind === 'distribution' && excluded.has(a.accountId)))
    : input.annotations;

  // A stale annotation still applies, but its figures need checking again (design spec, "Integrity").
  const stale = <T extends Annotation>(x: T): T => reviewIfStale(integrity, x);
  const parcelSelections = annotations
    .filter((a): a is ParcelSelection => a.kind === 'parcel_selection')
    .map(stale);
  const openingParcels = annotations
    .filter((a): a is OpeningParcel => a.kind === 'opening_parcel')
    .map(stale);
  const dividendAnn = new Map(
    annotations
      .filter((a): a is DividendAnnotation => a.kind === 'dividend')
      // A stale annotation still applies, but its figures need checking again.
      .map((a) => [a.activityId, stale(a)]),
  );
  const defaultsByAsset = new Map(input.assetDefaults.map((d) => [d.assetId, d]));
  const structureOf = (a: TaxActivity) =>
    defaultsByAsset.get(a.assetId ?? '')?.structure ?? 'unknown';
  const activityById = new Map(activities.map((a) => [a.id, a]));

  const owners = newAccounts(settings, activities);
  const taxpayers = settings?.taxpayers.length ? settings.taxpayers : [DEFAULT_TAXPAYER];
  const accountTaxpayer = new Map(
    (settings?.accounts ?? []).map((a) => [a.accountId, a.taxpayerId]),
  );
  const taxpayerById = new Map(taxpayers.map((t) => [t.id, t]));
  const fallbackTaxpayer = taxpayers[0]!;
  const taxpayerFor = (accountId: string): Taxpayer =>
    taxpayerById.get(accountTaxpayer.get(accountId) ?? '') ?? fallbackTaxpayer;

  const { statements: evaluated, issues: statementIssues } = evaluateStatements(
    annotations,
    activities,
    activityById,
    fyStart,
    input.fingerprint,
    input.draftActivities ?? [],
    (assetId) => defaultsByAsset.get(assetId)?.issuer,
    input.accountNames,
  );
  // A payment belongs to one statement. The editor enforces it; a restored backup might
  // not, and then neither statement can be Confirmed on the strength of that payment.
  const coverCount = new Map<string, number>();
  for (const st of evaluated)
    for (const p of st.statement.payments)
      coverCount.set(p.activityId, (coverCount.get(p.activityId) ?? 0) + 1);
  const checkedStatements = evaluated.map((found): StatementResult => {
    const st = owners.reviewed(found.statement.accountId, found);
    if (!st.statement.payments.some((p) => (coverCount.get(p.activityId) ?? 0) > 1)) return st;
    const twice: Issue = {
      code: 'statement_payments_changed',
      assetId: st.statement.assetId,
      accountId: st.statement.accountId,
      fy: st.statement.fy,
      annotationKey: st.key,
      message:
        fyLabel(st.statement.fy) +
        ' annual tax statement: a payment it covers is also on another statement. Open both and untick it on the wrong one.',
    };
    statementIssues.push(twice);
    return { ...st, status: 'needs_review', reasons: uniqueReasons(st.reasons, becauseOf(twice)) };
  });
  const statementByPayment = new Map<string, StatementResult>();
  for (const st of checkedStatements)
    for (const p of st.statement.payments) statementByPayment.set(p.activityId, st);

  const movable = paymentsOfMoves(
    checkedStatements,
    (id) => input.accountNames?.[id] ?? 'another account',
  );

  // Two activities saved as one dividend are one payment (design spec, "Reinvested dividends").
  const pairs = pairedDividends(dividendAnn.values(), activityById, annotations);
  for (const [id] of pairs)
    if (isTrustStructure(structureOf(activityById.get(id)!))) pairs.delete(id);
  const counted = new Set([...pairs.values()].map((other) => other.id));
  const dividends = activities.filter(isIncomeDividend);
  const payments = dividends.flatMap((a) => {
    if (counted.has(a.id)) return [];
    const st = statementByPayment.get(a.id);
    const opts: IncomeOptions = {
      fyStart,
      ...(input.asOf && { today: input.asOf }),
      ...(st && {
        statementFy: st.statement.fy,
        statementStatus: st.status,
        statementReasons: st.reasons,
      }),
      statementSavedUnder: movable.get(a.id),
      pairedWith: pairs.get(a.id),
      otherPart: otherPartOf(a, dividends),
      leftOver: integrity.leftOver.get(a.id),
    };
    return incomeItem(
      a,
      dividendAnn.get(a.id),
      a.assetId ? defaultsByAsset.get(a.assetId) : undefined,
      opts,
    );
  });

  // AMIT cost base adjustments on trust holdings are spread by the record dates of the
  // fund year's distributions (design spec, "AMIT apportionment across parcels"). The fund
  // year is the statement's the adjustment was matched to, else the year it is dated in.
  const adjustmentFy = new Map<string, number>();
  for (const st of checkedStatements)
    for (const id of st.amitPosted.ids ?? []) adjustmentFy.set(id, st.statement.fy);
  const amitWeighting = new Map<string, AmitWeighting>();
  const recordDateIssues: Issue[] = [];
  const unitMoves = { activities, pairs: pairTransfers(activities) };
  const isTrustHolding = (assetId: string) =>
    isTrustStructure(defaultsByAsset.get(assetId)?.structure ?? 'unknown');
  // One holding's distributions in one year, with how sure each one's dates are.
  const datesOf = (holding: HoldingRef, fy: number) => {
    const needed = unitsChangedInYear(unitMoves, holding, fy, fyStart);
    const dated = payments
      .filter(
        (i) => i.accountId === holding.accountId && i.assetId === holding.assetId && i.fy === fy,
      )
      .map((i) => {
        const payment = {
          ...holding,
          activityId: i.activityId,
          fy,
          recordDate: i.recordDate,
          exDate: dividendAnn.get(i.activityId)?.exDate,
          stale: staleReasons(integrity, `dividend:${i.activityId}`),
        };
        return { payment, ...recordDateReview(payment, unitMoves) };
      });
    if (needed) recordDateIssues.push(...dated.flatMap((d) => d.issue ?? []));
    return { needed, dated };
  };
  // Worked out once: a statement and the adjustment made from it ask for the same dates.
  const datesByYear = new Map<string, ReturnType<typeof datesOf>>();
  const yearDates = (holding: HoldingRef, fy: number) => {
    const key = `${holdingKey(holding.accountId, holding.assetId)}|${fy}`;
    const known = datesByYear.get(key) ?? datesOf(holding, fy);
    datesByYear.set(key, known);
    return known;
  };
  for (const a of activities) {
    if (a.type !== 'ADJUSTMENT' || !a.assetId) continue;
    if (a.subtype !== SUBTYPE_RETURN_OF_CAPITAL && a.subtype !== SUBTYPE_NOTIONAL_DISTRIBUTION)
      continue;
    if (!isTrustHolding(a.assetId)) continue;
    // Not matched to a statement: one dated in the months after a year end (as drafted
    // or imported adjustments usually are) is taken as that year's, Estimated.
    const matchedFy = adjustmentFy.get(a.id);
    const datedFy = fyOf(a.date, fyStart);
    const fy =
      matchedFy ??
      (a.date <= monthsAfter(fyRange(datedFy - 1, fyStart).end, AMIT_MATCH_MONTHS_AFTER)
        ? datedFy - 1
        : datedFy);
    const range = fyRange(fy, fyStart);
    const { needed, dated } = yearDates({ accountId: a.accountId, assetId: a.assetId }, fy);
    // Units changed: the record dates decide each parcel's share, so they are required. Units that
    // didn't are shared exactly by units at 30 June, so any dates entered aren't read.
    const byRecordDate =
      needed && dated.length > 0 && dated.every((d) => d.payment.recordDate != null);
    const datesMissing = needed
      ? dated.flatMap((d) => (d.issue?.code === 'record_date_missing' ? d.issue : []))
      : [];
    if (needed && dated.length === 0) {
      const none = noDistributionsIssue({ accountId: a.accountId, assetId: a.assetId }, fy, {
        activityId: a.id,
      });
      datesMissing.push(none);
      recordDateIssues.push(none);
    }
    // Dates read from details whose activity changed since they were saved need checking
    // again (CLAUDE.md, "Saved details that depend on an activity carry its fingerprint").
    const staleDates = byRecordDate ? dated.flatMap((d) => d.payment.stale) : [];
    amitWeighting.set(a.id, {
      fy,
      fyStart: range.start,
      fyEnd: range.end,
      unitsSteady: !needed,
      recordDates: byRecordDate
        ? dated.map(({ payment: p }) => ({
            recordDate: p.recordDate!,
            ...(p.exDate && { exDate: p.exDate }),
          }))
        : null,
      ...(matchedFy == null && { yearEstimated: true }),
      ...(checkedStatements.some(
        ({ statement: s }) =>
          s.accountId === a.accountId &&
          s.assetId === a.assetId &&
          s.fy === fy &&
          hasAmitChange(s.amit),
      ) && { statementTakesDates: true }),
      ...(staleDates.length > 0 && {
        datesStatus: 'needs_review' as const,
        datesReasons: staleDates,
      }),
      ...(datesMissing.length > 0 && { datesMissing }),
    });
  }

  // A statement needs its payments' dates as soon as it is entered, not only once its cost base
  // change is posted. They are about the cost base alone: its own figures keep their status.
  const statements = checkedStatements.map((st): StatementResult => {
    const { accountId, assetId, fy, amit } = st.statement;
    if (!hasAmitChange(amit) || !isTrustHolding(assetId)) return st;
    const { needed, dated } = yearDates({ accountId, assetId }, fy);
    if (!needed) return st;
    const noPayments: Issue[] =
      dated.length === 0
        ? (st.amitPosted.ids ?? []).flatMap((id) => amitWeighting.get(id)?.datesMissing ?? [])
        : [];
    // Nothing posted yet to have said so above: the statement says it.
    if (dated.length === 0 && noPayments.length === 0) {
      noPayments.push(noDistributionsIssue({ accountId, assetId }, fy, { annotationKey: st.key }));
      recordDateIssues.push(...noPayments);
    }
    return {
      ...st,
      costBase: combine(
        dated.map((d) => d.review),
        noPayments.length > 0 && becauseOf(...noPayments),
      ),
    };
  });
  const datesNeeded = new Map(
    [...datesByYear.values()]
      .filter((d) => d.needed)
      .flatMap((d) => d.dated.map((x) => [x.payment.activityId, x.review] as const)),
  );
  const income = payments.map((i): IncomeItem => {
    const recordDates = datesNeeded.get(i.activityId);
    return owners.reviewedPayment(recordDates ? { ...i, recordDates } : i);
  });

  const parcelInput: ParcelInput = {
    activities,
    parcelSelections,
    openingParcels,
    ...(settings && { settings }),
    amitWeighting,
    capitalReturns: capitalReturns(activities, dividendAnn, amitWeighting, structureOf),
  };
  const parcelResult = buildParcels(parcelInput);

  const reviewed = reviewSalesAgainstStatements(
    parcelResult.disposals,
    statements,
    statementIssues,
    amitWeighting,
    fyStart,
  );

  // Trust payments not on any statement: one issue per account, holding and year.
  const missing = new Map<string, Issue>();
  for (const i of income) {
    if (!isTrustStructure(i.structure) || statementByPayment.has(i.activityId)) continue;
    // Nothing to enter until the year has ended.
    if (i.statementNotDue) continue;
    const key = `${i.accountId}|${i.assetId}|${i.fy}`;
    if (missing.has(key)) continue;
    missing.set(key, {
      code: 'trust_statement_missing',
      activityId: i.activityId,
      assetId: i.assetId,
      accountId: i.accountId,
      fy: i.fy,
      message: missingStatementMessage(i.fy, i.symbol, movable.get(i.activityId)),
      ...(movable.has(i.activityId) && { savedElsewhere: true }),
    });
  }

  const yearsInDoubt = yearInDoubtIssues(income, statements, activities, fyStart);

  const interest = activities.filter((a) => a.type === 'INTEREST');
  const interestIds = new Set(interest.map((a) => a.id));

  // Locked sales whose activities changed since the lock (design spec, "Locking past sales").
  const locked = reviewLockedSales(
    reviewed,
    settings,
    input.activities,
    (d) => fyOf(d, fyStart),
    openingParcels,
  );
  // Every parcel held at 30 June 2027, and whether its value then is recorded.
  const snapshots = annotations.filter(
    (a): a is TransitionSnapshot => a.kind === 'transition_snapshot',
  );
  const transition = transitionHoldings(parcelResult.heldAtTransition, snapshots);
  const transitionItems = transitionIssues(transition, asOf);
  // CGT events from 1 July 2027, by each taxpayer's rules (design spec, "CGT changes from 1 July 2027").
  const post2027 = {
    rulesFor: (accountId: string) => cgtRulesFor(taxpayerFor(accountId)),
    transitionValues: new Map(snapshots.map((x) => [x.assetId, x])),
    issues: transitionItems,
  };
  const disposals = applyPost2027Rules(locked.disposals, post2027).map(owners.reviewedSale);
  const otherIssues = [
    ...statementIssues,
    ...missing.values(),
    ...yearsInDoubt,
    ...recordDateIssues,
  ];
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
    if (!b)
      byFy.set(fy, (b = { disposals: [], income: [], interest: [], statements: [], issues: [] }));
    return b;
  };
  // CGT event A1 happens at the contract date (s 104-10(3)).
  for (const d of disposals)
    bucket(taxpayerFor(d.accountId).id, fyOf(d.disposed, fyStart)).disposals.push(d);
  for (const i of income) bucket(taxpayerFor(i.accountId).id, i.fy).income.push(i);
  for (const i of interest)
    bucket(taxpayerFor(i.accountId).id, fyOf(i.date, fyStart)).interest.push(i);
  for (const st of statements)
    bucket(taxpayerFor(st.statement.accountId).id, st.statement.fy).statements.push(st);
  for (const iss of [...otherIssues, ...locked.issues])
    bucket(taxpayerFor(iss.accountId ?? '').id, iss.fy!).issues.push(iss);
  // Carried losses entered for a year with no activity still need a result row.
  for (const cl of settings?.carriedLosses ?? []) bucket(cl.taxpayerId, cl.fy);

  const years: TaxYearResult[] = [];
  for (const [tpId, byFy] of buckets) {
    const taxpayer = taxpayerById.get(tpId) ?? fallbackTaxpayer;
    const fys = [...byFy.keys()].sort((a, b) => a - b);
    let carried = 0;
    let carriedReview: Reviewed = { status: 'confirmed' };
    for (const fy of fys) {
      const b = byFy.get(fy)!;
      // A balance entered for this year (from a lodged return) overrides the roll-forward.
      const entered = settings?.carriedLosses.find((c) => c.taxpayerId === tpId && c.fy === fy);
      if (entered) {
        carried = entered.amountAud;
        carriedReview = { status: 'confirmed' };
      }
      const gains = netCapitalGain({
        disposals: b.disposals,
        priorYearLosses: carried,
        priorYearLossesStatus: carriedReview.status,
        priorYearLossesReasons: carriedReview.reasons,
        entity: taxpayer.entity,
        trustGains: b.statements.flatMap((st) => trustGainItems(st.statement, st)),
      });
      // A locked sale deleted since the lock has no line to carry its item: the year's capital
      // gains carry it instead (design spec, "Locking past sales").
      const lockGone = b.issues.filter(
        (i) => i.code === 'locked_sales_changed' && i.activityId == null,
      );
      const cgt =
        lockGone.length > 0 ? { ...gains, ...combine([gains], becauseOf(...lockGone)) } : gains;
      carried = cgt.lossesCarriedForward;
      // Trust gains not yet entered could use up this year's losses, so what carries forward
      // can't be Confirmed while a trust payment has no statement.
      const linkedHere = new Set(
        b.statements.flatMap((st) => st.statement.payments.map((p) => p.activityId)),
      );
      const withoutStatement = b.income.filter(
        (i) => isTrustStructure(i.structure) && !linkedHere.has(i.activityId),
      );
      const trustGainsMissing = withoutStatement.some((i) => !i.statementNotDue);
      // Likewise a statement in review (figures that don't add up, say): its gains may be wrong.
      carriedReview = combine(
        [
          cgt,
          ...b.statements,
          ...withoutStatement.filter((i) => i.statementNotDue).map(notDueReview),
        ],
        trustGainsMissing &&
          becauseOf(...b.issues.filter((i) => i.code === 'trust_statement_missing')),
      );

      const ownActivities = activities.filter((a) => taxpayerFor(a.accountId).id === tpId);
      const franking = applyFrankingRules(b.income, b.statements, dividendAnn, settings, tpId, fy, {
        activities: ownActivities,
        openingParcels,
        asOf,
        entity: taxpayer.entity,
      });
      const incomeLines = franking.lines;
      const interestLines = interestOf(b.interest, fy, owners.reviewed);
      const interestIssues: Issue[] = b.interest
        .filter((i) => !isAudCode(i.currency))
        .map((i) => interestIssue(i, fy));
      // Under the small shareholder exemption every credit is allowed, whatever was answered before.
      const trustClaim = holdingRuleCoversTrusts(b.income, b.statements, taxpayer.entity)
        ? trustCreditClaimFor(settings, tpId, fy, b.statements).current
        : undefined;
      const trustCreditStatus = trustFrankingStatus(
        b.income,
        b.statements,
        settings,
        tpId,
        fy,
        taxpayer.entity,
      );
      const yearIssues = yearLevelIssues(
        incomeLines,
        b.statements,
        dividendAnn,
        settings,
        tpId,
        fy,
        taxpayer.entity,
      );
      const yearItems = [...franking.issues, ...yearIssues];
      const doubt = owners.exemptionDoubt(taxpayer, b, fy, income, statements);
      const lines = explainCredits(incomeLines, yearItems).map((l) =>
        owners.reviewedCredit(l, doubt),
      );
      const trustCredit = owners.reviewedTrust(
        trustCreditReasons(trustCreditStatus, yearItems),
        doubt,
        b.statements,
      );
      const labels = estimateUnpublishedLabels(
        buildLabels(
          cgt,
          lines,
          interestLines,
          b.statements,
          trustCredit,
          (paid) => claimForForeignTax(settings, tpId, fy, paid).current?.claimAud,
          yearItems,
          trustClaim,
        ),
        fy,
      );
      const issues = [
        ...b.issues,
        ...interestIssues,
        ...franking.issues,
        ...yearIssues,
        ...b.income.flatMap((i) => i.issues),
        ...integrity.issues.filter((iss) => b.income.some((i) => i.activityId === iss.activityId)),
        ...parcelResult.issues.filter((iss) =>
          b.disposals.some((d) => d.activityId === iss.activityId),
        ),
      ];
      years.push({
        taxpayer,
        fy,
        disposals: b.disposals,
        cgt,
        income: lines,
        interest: interestLines,
        labels,
        statements: b.statements,
        trustCreditStatus: trustCredit?.status,
        ...(trustClaim && { trustCreditClaim: trustClaim }),
        ...(trustCredit?.reasons && { trustCreditReasons: trustCredit.reasons }),
        issues,
        ...combine(labels),
      });
    }
  }
  years.sort((a, b) =>
    a.fy === b.fy ? a.taxpayer.name.localeCompare(b.taxpayer.name) : b.fy - a.fy,
  );

  const allIssues = [
    ...owners.issues,
    ...transitionItems,
    ...integrity.issues,
    ...statementIssues,
    ...missing.values(),
    ...yearsInDoubt,
    ...recordDateIssues,
    ...locked.issues,
    ...parcelResult.issues,
    ...income.flatMap((i) => i.issues),
    ...years.flatMap((y) => y.issues.filter((i) => YEAR_ISSUE_CODES.has(i.code))),
    ...years.flatMap((y) =>
      y.issues.filter((i) => i.code === 'non_aud_currency' && interestIds.has(i.activityId ?? '')),
    ),
  ];
  return {
    parcels: parcelResult.parcels.map(owners.reviewedParcel),
    years,
    statements,
    issues: dedupeIssues(allIssues),
    integrity,
    transition,
    salePools: parcelResult.salePools,
    exDates: paymentExDates(dividendAnn.values()),
    parcelInput,
    post2027,
    ownersOf: owners.ofHolding,
  };
}
