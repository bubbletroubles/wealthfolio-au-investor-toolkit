// (activities, annotations, settings) → tax results per taxpayer and income year.
import { netCapitalGain } from './cgt';
import { addDays, fyLabel, fyOf, fyRange } from './dates';
import { applyFrankingRules, isTrustStructure, trustFrankingStatus } from './franking';
import { checkAnnotations, type IntegrityResult, reviewIfStale, staleReasons } from './integrity';
import { incomeItem, isIncomeDividend, type IncomeItem, type IncomeOptions } from './income';
import { roundCents } from './money';
import { transitionHoldings, transitionIssues } from './transition';
import {
  SUBTYPE_DRIP,
  SUBTYPE_NOTIONAL_DISTRIBUTION,
  SUBTYPE_RETURN_OF_CAPITAL,
} from './activity-steps';
import { buildParcels, type AmitWeighting, type ParcelInput } from './parcels';
import { pairTransfers } from './transfers';
import { claimForForeignTax, EXCLUDED_TAXPAYER_ID, includedActivities } from './settings';
import { AMIT_MATCH_MONTHS_AFTER } from './amit-adjustments';
import { evaluateStatements, type StatementResult, trustGainItems } from './statements';
import type { ComputeInput, ComputeResult, TaxYearResult } from './compute-types';
import { becauseOf, combine, noFix, reasonsOf, type Reviewed, uniqueReasons } from './review';
import type {
  Annotation,
  Disposal,
  DividendAnnotation,
  Issue,
  OpeningParcel,
  ParcelSelection,
  ReviewReason,
  TaxActivity,
  Taxpayer,
  TransitionSnapshot,
} from './types';
import { convertTrades, isAudCode } from './foreign-currency';
import { buildLabels } from './labels';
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
    ? checkAnnotations(input.activities, input.annotations, input.fingerprint)
    : { stale: new Set(), orphaned: [], issues: [] };

  // Accounts assigned to no tax return are left out of everything else.
  const excluded = new Set(
    (settings?.accounts ?? [])
      .filter((a) => a.taxpayerId === EXCLUDED_TAXPAYER_ID)
      .map((a) => a.accountId),
  );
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
  const activityById = new Map(activities.map((a) => [a.id, a]));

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
  );
  // A payment belongs to one statement. The editor enforces it; a restored backup might
  // not, and then neither statement can be Confirmed on the strength of that payment.
  const coverCount = new Map<string, number>();
  for (const st of evaluated)
    for (const p of st.statement.payments)
      coverCount.set(p.activityId, (coverCount.get(p.activityId) ?? 0) + 1);
  const statements = evaluated.map((st): StatementResult => {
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
  for (const st of statements)
    for (const p of st.statement.payments) statementByPayment.set(p.activityId, st);

  const income = activities.filter(isIncomeDividend).map((a) => {
    const st = statementByPayment.get(a.id);
    const opts: IncomeOptions = {
      fyStart,
      resident: taxpayerFor(a.accountId).residency !== 'foreign_resident',
      ...(st && {
        statementFy: st.statement.fy,
        statementStatus: st.status,
        statementReasons: st.reasons,
      }),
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
  for (const st of statements)
    for (const id of st.amitPosted.ids ?? []) adjustmentFy.set(id, st.statement.fy);
  const amitWeighting = new Map<string, AmitWeighting>();
  const recordDateIssues: Issue[] = [];
  const transferPairs = pairTransfers(activities);
  for (const a of activities) {
    if (a.type !== 'ADJUSTMENT' || !a.assetId) continue;
    if (a.subtype !== SUBTYPE_RETURN_OF_CAPITAL && a.subtype !== SUBTYPE_NOTIONAL_DISTRIBUTION)
      continue;
    const structure = defaultsByAsset.get(a.assetId)?.structure;
    if (!structure || !isTrustStructure(structure)) continue;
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
    const payments = income.filter(
      (i) => i.accountId === a.accountId && i.assetId === a.assetId && i.fy === fy,
    );
    const byRecordDate = payments.length > 0 && payments.every((p) => p.recordDate != null);
    // Units unchanged from the start of the year to just past its end (a June-quarter
    // record date can be in early July): every record date then saw the same units, so
    // units held at 30 June give exactly the record-date split. Splits scale every
    // parcel alike, so they don't change it.
    const steadyUntil = addDays(range.end, EARLY_JULY_RECORD_DAYS);
    // The days units actually move, as the parcels see them: a paired transfer's units
    // leave on the earlier of its two dates and arrive on the later one.
    const movedOn = (x: TaxActivity) => {
      const pair = transferPairs.get(x.id);
      return !pair ? x.date : x.id === pair.outId ? pair.outDate : pair.inDate;
    };
    const unitsSteady = !activities.some(
      (x) =>
        x.accountId === a.accountId &&
        x.assetId === a.assetId &&
        movedOn(x) >= range.start &&
        movedOn(x) <= steadyUntil &&
        (x.type === 'BUY' ||
          x.type === 'SELL' ||
          x.type === 'TRANSFER_IN' ||
          x.type === 'TRANSFER_OUT' ||
          (x.type === 'DIVIDEND' && x.subtype === SUBTYPE_DRIP)),
    );
    // Units changed: the record dates decide each parcel's share, so they are required.
    const datesMissing: Issue[] = [];
    if (!byRecordDate && !unitsSteady) {
      const missingDates = payments.filter((p) => p.recordDate == null);
      for (const p of missingDates) {
        datesMissing.push({
          code: 'record_date_missing',
          activityId: p.activityId,
          assetId: p.assetId,
          accountId: p.accountId,
          fy,
          message: `Enter the record date from the payment advice. Your units changed during ${fyLabel(fy)}, so the year's AMIT cost base change is shared by the units held at each record date.`,
        });
      }
      if (payments.length === 0) {
        datesMissing.push({
          code: 'amit_apportionment_estimated',
          activityId: a.id,
          assetId: a.assetId,
          accountId: a.accountId,
          fy,
          message: `AMIT cost base change for ${fyLabel(fy)}, but no distributions from this holding in this account that year, and your units changed during it: it can't be shared by record dates. Check the year and the payments in Wealthfolio.`,
        });
      }
    }
    recordDateIssues.push(...datesMissing);
    const staleDates = byRecordDate
      ? payments.flatMap((p) => staleReasons(integrity, `dividend:${p.activityId}`))
      : [];
    amitWeighting.set(a.id, {
      fyStart: range.start,
      fyEnd: range.end,
      unitsSteady,
      recordDates: byRecordDate
        ? payments.map((p) => ({
            recordDate: p.recordDate!,
            ...(dividendAnn.get(p.activityId)?.exDate && {
              exDate: dividendAnn.get(p.activityId)!.exDate,
            }),
          }))
        : null,
      ...(matchedFy == null && { yearEstimated: true }),
      // Dates read from details whose activity changed since they were saved need checking
      // again (CLAUDE.md, "Saved details that depend on an activity carry its fingerprint").
      ...(staleDates.length > 0 && {
        datesStatus: 'needs_review' as const,
        datesReasons: staleDates,
      }),
      ...(datesMissing.length > 0 && { datesMissing }),
    });
  }

  const parcelInput: ParcelInput = {
    activities,
    parcelSelections,
    openingParcels,
    ...(settings && { settings }),
    amitWeighting,
  };
  const parcelResult = buildParcels(parcelInput);

  // A sale after a statement's year uses the wrong cost base until its AMIT
  // adjustment is posted in Wealthfolio (design spec, "States").
  // A sale dated before the posted adjustment's own date also used the old cost base.
  // Why such a sale needs review: the statement's not-posted item, which drafts the change.
  const notPostedReasons = (u: StatementResult) => {
    const item = statementIssues.find(
      (i) => i.code === 'amit_adjustment_not_posted' && i.annotationKey === u.key,
    );
    return item
      ? becauseOf(item)
      : noFix(
          `The AMIT cost base change from the ${fyLabel(u.statement.fy)} annual tax statement is not posted in Wealthfolio.`,
        );
  };
  // Every statement a sale depends on adds its own reason, so a sale after two years of
  // unposted changes names both.
  const disposals = parcelResult.disposals.map((d): Disposal => {
    const reasons: ReviewReason[] = [];
    const notes: string[] = [];
    for (const u of statements) {
      if (u.statement.accountId !== d.accountId || u.statement.assetId !== d.assetId) continue;
      const year = fyRange(u.statement.fy, fyStart);
      if (d.disposed < year.start) continue;
      const posted = u.amitPosted.excess && u.amitPosted.shortfall;
      if (d.disposed <= year.end) {
        if (posted) continue;
        reasons.push(...notPostedReasons(u));
        notes.push(
          'Sold during the year of the ' +
            fyLabel(u.statement.fy) +
            ' statement, whose AMIT cost base change is not posted in Wealthfolio: its share is missing.',
        );
        continue;
      }
      const before =
        posted && u.amitPosted.latestDate != null && d.disposed < u.amitPosted.latestDate;
      if (posted && !before) continue;
      // Spread by record dates (or units at 30 June), the sold units already took their
      // share just before the sale (s 104-107B(4)(b)), whatever date the adjustment carries.
      const ids = u.amitPosted.ids ?? [];
      if (posted && ids.length > 0 && ids.every((id) => amitWeighting.has(id))) continue;
      const note = posted
        ? 'Sold before the AMIT cost base change from the ' +
          fyLabel(u.statement.fy) +
          ' statement, which is dated ' +
          u.amitPosted.latestDate +
          ' in Wealthfolio: date it on or before the sale.'
        : 'AMIT cost base change from the ' +
          fyLabel(u.statement.fy) +
          ' statement is not posted in Wealthfolio.';
      reasons.push(...(posted ? noFix(note) : notPostedReasons(u)));
      notes.push(note);
    }
    if (!notes.length) return d;
    return {
      ...d,
      status: 'needs_review',
      reasons: uniqueReasons(reasonsOf(d), reasons),
      notes: [...d.notes, ...notes],
    };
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
        'No ' +
        fyLabel(i.fy) +
        ' annual tax statement (AMMA) entered for ' +
        (i.symbol ?? 'this holding') +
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
  for (const iss of [...statementIssues, ...missing.values(), ...recordDateIssues]) {
    bucket(taxpayerFor(iss.accountId ?? '').id, iss.fy!).issues.push(iss);
  }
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
      const cgt = netCapitalGain({
        disposals: b.disposals,
        priorYearLosses: carried,
        priorYearLossesStatus: carriedReview.status,
        priorYearLossesReasons: carriedReview.reasons,
        entity: taxpayer.entity,
        trustGains: b.statements.flatMap((st) => trustGainItems(st.statement, st)),
      });
      carried = cgt.lossesCarriedForward;
      // Trust gains not yet entered could use up this year's losses, so what carries forward
      // can't be Confirmed while a trust payment has no statement.
      const linkedHere = new Set(
        b.statements.flatMap((st) => st.statement.payments.map((p) => p.activityId)),
      );
      const trustGainsMissing = b.income.some(
        (i) => isTrustStructure(i.structure) && !linkedHere.has(i.activityId),
      );
      // Likewise a statement in review (figures that don't add up, say): its gains may be wrong.
      carriedReview = combine(
        [cgt, ...b.statements],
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
      const interestLines = b.interest.map((i) => ({
        activityId: i.id,
        accountId: i.accountId,
        date: i.date,
        amountAud: roundCents(Math.abs(i.amount ?? 0)),
        tfnWithheldAud: roundCents(Math.abs(i.tax ?? 0)),
        // Amounts are used as entered; foreign currency conversion is not supported yet.
        ...(isAudCode(i.currency)
          ? { status: 'confirmed' as const }
          : { status: 'needs_review' as const, reasons: becauseOf(interestIssue(i, fy)) }),
      }));
      const interestIssues: Issue[] = b.interest
        .filter((i) => !isAudCode(i.currency))
        .map((i) => interestIssue(i, fy));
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
      const lines = explainCredits(incomeLines, yearItems);
      const trustCredit = trustCreditReasons(trustCreditStatus, yearItems);
      const labels = buildLabels(
        cgt,
        lines,
        interestLines,
        b.statements,
        trustCredit,
        (paid) => claimForForeignTax(settings, tpId, fy, paid).current?.claimAud,
        yearItems,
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
        trustCreditStatus,
        ...(trustCredit?.reasons && { trustCreditReasons: trustCredit.reasons }),
        issues,
        ...combine(labels),
      });
    }
  }
  years.sort((a, b) =>
    a.fy === b.fy ? a.taxpayer.name.localeCompare(b.taxpayer.name) : b.fy - a.fy,
  );

  const transition = transitionHoldings(
    parcelResult.heldAtTransition,
    annotations.filter((a): a is TransitionSnapshot => a.kind === 'transition_snapshot'),
  );
  const allIssues = [
    ...transitionIssues(transition, asOf),
    ...integrity.issues,
    ...statementIssues,
    ...missing.values(),
    ...recordDateIssues,
    ...parcelResult.issues,
    ...income.flatMap((i) => i.issues),
    ...years.flatMap((y) => y.issues.filter((i) => YEAR_ISSUE_CODES.has(i.code))),
    ...years.flatMap((y) =>
      y.issues.filter((i) => i.code === 'non_aud_currency' && interestIds.has(i.activityId ?? '')),
    ),
  ];
  return {
    parcels: parcelResult.parcels,
    years,
    statements,
    issues: dedupeIssues(allIssues),
    integrity,
    transition,
    salePools: parcelResult.salePools,
    parcelInput,
  };
}

/** Interest in a foreign currency, used as entered: one Needs data item. */
const interestIssue = (i: TaxActivity, fy: number): Issue => ({
  code: 'non_aud_currency',
  activityId: i.id,
  accountId: i.accountId,
  fy,
  message: `Interest in ${i.currency}: foreign currency conversion is not supported yet, so the amount is used as entered.`,
});

/** Days after a year end a June-quarter record date can fall (design spec, "Missing period end"). */
const EARLY_JULY_RECORD_DAYS = 15;

/** The same day `months` later (YYYY-MM-DD), as amitPosted's matching window counts it. */
function monthsAfter(date: string, months: number): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1 + months, d)).toISOString().slice(0, 10);
}
