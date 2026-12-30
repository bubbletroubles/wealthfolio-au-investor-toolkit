// Sales a trust statement's AMIT cost base change hasn't reached yet (design spec, "States"):
// each is Needs review until the change is posted in Wealthfolio, dated on or before the sale.
import { fyLabel, fyRange } from './dates';
import type { AmitWeighting } from './parcels';
import { becauseOf, combine, noFix, reasonsOf, uniqueReasons } from './review';
import type { StatementResult } from './statements';
import type { Disposal, IsoDate, Issue, Parcel, ReviewReason, TaxActivity } from './types';

/** The day a parcel's or sale's units last left an account, if they were moved out of it. */
function movesFrom(activities: readonly TaxActivity[]) {
  const transfersOut = new Map(
    activities.filter((a) => a.type === 'TRANSFER_OUT').map((a) => [a.id, a]),
  );
  return (d: { via?: string[] }, accountId: string): IsoDate | null =>
    (d.via ?? []).reduce<IsoDate | null>((last, id) => {
      const out = transfersOut.get(id);
      return out?.accountId === accountId && (last == null || out.date > last) ? out.date : last;
    }, null);
}

/**
 * Posted, but moved during the statement's year while its record dates are unknown: the change
 * may have been spread over the units still in the old account at 30 June only.
 */
const mayHaveMissed = (u: StatementResult, moved: IsoDate | null, fyStart: string) => {
  if (moved == null || !u.amitPosted.excess || !u.amitPosted.shortfall) return false;
  const year = fyRange(u.statement.fy, fyStart);
  return moved >= year.start && moved <= year.end && u.costBase?.status === 'needs_review';
};

/**
 * Marks the parcels of moved units that a posted cost base change may not have reached. Units
 * that stayed took the change, and carry its status on the adjustment itself.
 */
export function reviewParcelsAgainstStatements(
  parcels: Parcel[],
  statements: StatementResult[],
  fyStart: string,
  activities: readonly TaxActivity[],
): Parcel[] {
  const movedFrom = movesFrom(activities);
  return parcels.map((p): Parcel => {
    const missed = statements.filter(
      (u) =>
        u.statement.assetId === p.assetId &&
        u.statement.accountId !== p.accountId &&
        mayHaveMissed(u, movedFrom(p, u.statement.accountId), fyStart),
    );
    return missed.length ? { ...p, ...combine([p, ...missed.map((u) => u.costBase!)]) } : p;
  });
}

/**
 * Marks the sales that used the wrong cost base because a statement's AMIT cost base change
 * is not posted, or is dated after the sale. Each statement a sale depends on adds its reason:
 * one for the sale's account, or for an account its units were moved from since the start of
 * the statement's year.
 */
export function reviewSalesAgainstStatements(
  disposals: Disposal[],
  statements: StatementResult[],
  statementIssues: Issue[],
  amitWeighting: ReadonlyMap<string, AmitWeighting>,
  fyStart: string,
  activities: readonly TaxActivity[],
): Disposal[] {
  const movedFrom = movesFrom(activities);
  // A sale after a statement's year uses the wrong cost base until its AMIT
  // adjustment is posted in Wealthfolio (design spec, "States").
  // A sale dated before the posted adjustment's own date also used the old cost base.
  // Why such a sale needs review: the statement's not-posted item, which drafts the change.
  const notPostedReasons = (u: StatementResult) => {
    const item = statementIssues.find(
      (i) => i.code === 'amit_adjustment_not_posted' && i.annotationKey === u.key,
    );
    const notPosted = item
      ? becauseOf(item)
      : noFix(
          `The AMIT cost base change from the ${fyLabel(u.statement.fy)} annual tax statement is not posted in Wealthfolio.`,
        );
    // Its share needs the record dates too, so both are asked for at once.
    return [...notPosted, ...reasonsOf(u.costBase)];
  };
  // Every statement a sale depends on adds its own reason, so a sale after two years of
  // unposted changes names both.
  return disposals.map((d): Disposal => {
    const reasons: ReviewReason[] = [];
    const notes: string[] = [];
    for (const u of statements) {
      if (u.statement.assetId !== d.assetId) continue;
      const year = fyRange(u.statement.fy, fyStart);
      if (d.disposed < year.start) continue;
      const own = u.statement.accountId === d.accountId;
      const moved = own ? null : movedFrom(d, u.statement.accountId);
      if (!own && (moved == null || moved < year.start)) continue;
      const posted = u.amitPosted.excess && u.amitPosted.shortfall;
      // Entries that don't match it, drafts included, whether or not its change is posted. Every
      // later sale, as for a change not posted: a June distribution's ex-date can fall in July,
      // so units bought after the year can still take a share.
      if (u.others) {
        reasons.push(...becauseOf(...u.others), ...reasonsOf(u.costBase));
        notes.push(
          'Wealthfolio has a cost base change that doesn’t match the ' +
            fyLabel(u.statement.fy) +
            ' statement: sort it out in Needs data.',
        );
      }
      // Not posted because of those entries: already said above.
      const saidAlready =
        u.others != null &&
        !statementIssues.some(
          (i) => i.code === 'amit_adjustment_not_posted' && i.annotationKey === u.key,
        );
      if (!posted && saidAlready) continue;
      if (mayHaveMissed(u, moved, fyStart)) {
        reasons.push(...reasonsOf(u.costBase!));
        notes.push(
          'Moved from another account during the year of the ' +
            fyLabel(u.statement.fy) +
            ' statement: its share of that AMIT cost base change may be missing.',
        );
      }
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
}
