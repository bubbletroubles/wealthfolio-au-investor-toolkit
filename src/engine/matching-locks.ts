// Locking past sales (design spec, "Locking past sales"). Which parcels a sale uses is the
// taxpayer's choice for each sale: identified from records where possible, otherwise first in,
// first out or the taxpayer's own selection, kept on record so the return can be supported
// (TD 33 paras 3 and 4; ATO Guide to capital gains tax 2026, "Identifying shares or units
// sold"). Once a year is lodged, a lock keeps its sales on the methods and parcels it was
// lodged with: method changes and parcel choices up to the lock are refused, and an activity
// edited or added in the locked period makes the holding's locked sales Needs review.
import { includedActivities, isNewAccount } from './accounts';
import { effectiveDate, orderActivities } from './activity-order';
import { fyOf as fyOfDate, isCalendarDate } from './dates';
import { activityFingerprint, fnv1a } from './fingerprint';
import { defaultMethodFor } from './matching';
import { becauseOf, reasonsOf, uniqueReasons } from './review';
import { pairTransfers } from './transfers';
import type {
  Disposal,
  IsoDate,
  Issue,
  MatchingLock,
  OpeningParcel,
  Settings,
  TaxActivity,
} from './types';

/** Locks kept per taxpayer, newest last: enough to show when the lock was last changed. */
const LOCK_HISTORY = 20;

type LockSettings = Partial<Pick<Settings, 'matchingLocks' | 'accounts' | 'taxpayers'>>;

/** The taxpayer's lock in force, or null when they have none (or unlocked). */
export function matchingLockFor(
  settings: Partial<Pick<Settings, 'matchingLocks'>> | undefined,
  taxpayerId: string,
): (MatchingLock & { through: IsoDate }) | null {
  const mine = (settings?.matchingLocks ?? []).filter((l) => l.taxpayerId === taxpayerId);
  const last = mine[mine.length - 1];
  return last?.through ? (last as MatchingLock & { through: IsoDate }) : null;
}

/** The last day locked for the taxpayer, or null. */
export const lockedThrough = (
  settings: Partial<Pick<Settings, 'matchingLocks'>> | undefined,
  taxpayerId: string,
): IsoDate | null => matchingLockFor(settings, taxpayerId)?.through ?? null;

/** The taxpayer an account's sales belong to: as assigned, else the first taxpayer. */
export function taxpayerOfAccount(settings: LockSettings | undefined, accountId: string) {
  return (
    settings?.accounts?.find((a) => a.accountId === accountId)?.taxpayerId ??
    settings?.taxpayers?.[0]?.id ??
    'default'
  );
}

/** Whether a sale on `date` in the account is in a locked period. */
export function isSaleLocked(
  settings: LockSettings | undefined,
  accountId: string,
  date: IsoDate,
): boolean {
  const through = lockedThrough(settings, taxpayerOfAccount(settings, accountId));
  return through != null && date <= through;
}

/** Which activities take effect up to `through`: a paired transfer when either leg does. */
function inPeriod(activities: TaxActivity[], through: IsoDate) {
  const pairs = pairTransfers(activities);
  const byId = new Map(activities.map((a) => [a.id, a]));
  const partnerOf = (a: TaxActivity) => {
    const pair = pairs.get(a.id);
    return pair && byId.get(a.id === pair.outId ? pair.inId : pair.outId);
  };
  const byThen = (a: TaxActivity) => effectiveDate(a, pairs) <= through;
  const takesEffect = (a: TaxActivity) => {
    const partner = partnerOf(a);
    return byThen(a) || (partner != null && byThen(partner));
  };
  return { pairs, partnerOf, takesEffect };
}

/**
 * A fingerprint of each holding's activities that take effect up to `through` in the
 * taxpayer's accounts, with the opening parcels saved for them, so a later edit, deletion or
 * backfilled activity in the locked period changes it. A paired transfer counts from the date
 * the parcels apply it (its departure is the earlier of its two dates: pairTransfers): both legs
 * count when either takes effect in the locked period, with that date, so a change to the other
 * leg that moves it is noticed too.
 */
export function lockedHoldings(
  settings: LockSettings | undefined,
  taxpayerId: string,
  activities: TaxActivity[],
  through: IsoDate,
  openings: readonly OpeningParcel[] = [],
): MatchingLock['holdings'] {
  const { pairs, partnerOf, takesEffect } = inPeriod(activities, through);
  const opened = new Map<string, string[]>();
  for (const o of openings)
    opened.set(o.activityId, [
      ...(opened.get(o.activityId) ?? []),
      `${o.parcelId}:${o.acquired}:${o.units}:${o.costBaseAud}`,
    ]);
  const byAsset = new Map<string, string[]>();
  for (const a of activities) {
    const partner = partnerOf(a);
    if (!a.assetId || !takesEffect(a)) continue;
    if (taxpayerOfAccount(settings, a.accountId) !== taxpayerId) continue;
    const list = byAsset.get(a.assetId) ?? [];
    list.push(`${a.id}:${activityFingerprint(a)}${partner ? `@${effectiveDate(a, pairs)}` : ''}`);
    for (const o of opened.get(a.id) ?? []) list.push(`${a.id}:opening:${o}`);
    byAsset.set(a.assetId, list);
  }
  return [...byAsset]
    .map(([assetId, list]) => ({ assetId, hash: fnv1a(list.sort()) }))
    .sort((a, b) => a.assetId.localeCompare(b.assetId));
}

/**
 * A fingerprint per holding of the parcels and units each of the taxpayer's sales up to
 * `through` uses, whatever chose them: a parcel choice, a method, a record date that changes a
 * ranking. A change from any cause, in this version or another, makes it differ. Units are kept
 * at full precision. One hash per holding keeps the settings value small; `fys` are the years
 * with a locked sale, so a year whose sales were all deleted can still be flagged.
 */
export function lockedSales(
  settings: LockSettings | undefined,
  taxpayerId: string,
  disposals: readonly Disposal[],
  through: IsoDate,
  fyOf: (date: IsoDate) => number = (d) => fyOfDate(d),
): NonNullable<MatchingLock['sales']> {
  const byAsset = new Map<string, { lines: string[]; fys: Set<number> }>();
  for (const d of disposals) {
    if (d.kind !== 'sale' || d.disposed > through) continue;
    if (taxpayerOfAccount(settings, d.accountId) !== taxpayerId) continue;
    const entry = byAsset.get(d.assetId) ?? { lines: [], fys: new Set<number>() };
    entry.lines.push(`${d.activityId}:${d.parcelId}:${String(d.units)}`);
    entry.fys.add(fyOf(d.disposed));
    byAsset.set(d.assetId, entry);
  }
  return [...byAsset]
    .map(([assetId, e]) => ({
      assetId,
      hash: fnv1a(e.lines.sort()),
      fys: [...e.fys].sort((x, y) => x - y),
    }))
    .sort((a, b) => a.assetId.localeCompare(b.assetId));
}

/**
 * Holdings whose locked sales use other parcels or units than when locked, or were added or
 * deleted since, with the years the lock had sales of them in. Empty for a lock saved before
 * the parcels were recorded.
 */
export function salesChangedSinceLock(
  settings: LockSettings | undefined,
  taxpayerId: string,
  disposals: readonly Disposal[],
  fyOf?: (date: IsoDate) => number,
): Map<string, number[]> {
  const lock = matchingLockFor(settings, taxpayerId);
  const changed = new Map<string, number[]>();
  if (!lock?.sales) return changed;
  const now = new Map(
    lockedSales(settings, taxpayerId, disposals, lock.through, fyOf).map((h) => [h.assetId, h]),
  );
  for (const then of lock.sales) {
    if (now.get(then.assetId)?.hash !== then.hash) changed.set(then.assetId, then.fys);
    now.delete(then.assetId);
  }
  for (const added of now.values()) changed.set(added.assetId, []);
  return changed;
}

/**
 * Add the lock as the taxpayer's newest entry. Only the newest is in force, so older entries
 * keep their dates and drop their fingerprints, keeping the settings value small.
 */
const withLock = (settings: Settings, lock: MatchingLock): Settings => {
  const others = (settings.matchingLocks ?? []).filter((l) => l.taxpayerId !== lock.taxpayerId);
  const mine = (settings.matchingLocks ?? [])
    .filter((l) => l.taxpayerId === lock.taxpayerId)
    .map(({ sales: _sales, ...l }) => ({ ...l, holdings: [] }));
  return { ...settings, matchingLocks: [...others, ...[...mine, lock].slice(-LOCK_HISTORY)] };
};

/**
 * Lock the taxpayer's sales up to `through`. Locking again (at the same or another date) takes
 * the activities as they are now, which is how a change in the locked period is accepted.
 */
export function lockMatching(
  settings: Settings,
  taxpayerId: string,
  through: IsoDate,
  at: string,
  activities: TaxActivity[],
  extra: {
    /** Opening parcels in use, watched with the activities. */
    openings?: readonly OpeningParcel[];
    /** The sales as worked out now: the parcels they use are recorded (lockedSales). */
    disposals?: readonly Disposal[];
    fyOf?: (date: IsoDate) => number;
  } = {},
): Settings {
  if (!settings.taxpayers.some((t) => t.id === taxpayerId))
    throw new Error('This taxpayer no longer exists. Choose a taxpayer and try again.');
  if (!isCalendarDate(through)) throw new Error('Enter the date to lock sales up to.');
  // It isn't held by a lock until the user says whose it is (assignAccount), and could be anyone's:
  // a lock taken before then could lose or gain its sales without being unlocked.
  // With transfers paired as the lock's fingerprints pair them, and as the calculation does.
  const included = includedActivities(activities, settings);
  const waits = (list: TaxActivity[]) => {
    const { takesEffect } = inPeriod(list, through);
    return list.some((a) => isNewAccount(settings, a.accountId) && takesEffect(a));
  };
  if (waits(activities) || waits(included))
    throw new Error(
      'A new account has transactions in this period. Say whose tax return it belongs to under Accounts, then lock.',
    );
  return withLock(settings, {
    taxpayerId,
    through,
    at,
    holdings: lockedHoldings(settings, taxpayerId, activities, through, extra.openings),
    ...(extra.disposals && {
      sales: lockedSales(settings, taxpayerId, extra.disposals, through, extra.fyOf),
    }),
  });
}

/** Unlock the taxpayer's sales (asked for with a confirmation, to amend a return). */
export function unlockMatching(settings: Settings, taxpayerId: string, at: string): Settings {
  if (!matchingLockFor(settings, taxpayerId)) return settings;
  return withLock(settings, { taxpayerId, through: null, at, holdings: [] });
}

/**
 * Holdings whose activities in the locked period changed since the lock: edited, deleted or
 * added (backfilled). Their sales up to the lock are Needs review until locked again.
 */
export function holdingsChangedSinceLock(
  settings: LockSettings | undefined,
  taxpayerId: string,
  activities: TaxActivity[],
  openings: readonly OpeningParcel[] = [],
): Set<string> {
  const lock = matchingLockFor(settings, taxpayerId);
  if (!lock) return new Set();
  const now = new Map(
    lockedHoldings(settings, taxpayerId, activities, lock.through, openings).map((h) => [
      h.assetId,
      h.hash,
    ]),
  );
  const then = new Map(lock.holdings.map((h) => [h.assetId, h.hash]));
  const changed = new Set<string>();
  for (const id of new Set([...now.keys(), ...then.keys()]))
    if (now.get(id) !== then.get(id)) changed.add(id);
  return changed;
}

/** Refused while a change would reach a locked sale; the message says why. */
export function assertNotLocked(
  settings: Partial<Pick<Settings, 'matchingLocks'>>,
  taxpayerId: string,
  from: IsoDate,
): void {
  const through = lockedThrough(settings, taxpayerId);
  if (through != null && from <= through)
    throw new Error(
      `Sales up to ${through} are locked. Unlock them first, or choose a date after ${through}.`,
    );
}

/** Past sales counted by financial year, oldest first. */
export type SalesByYear = { fy: number; sales: number }[];

const byYear = (sales: TaxActivity[], fyOf: (date: IsoDate) => number): SalesByYear => {
  const counts = new Map<number, number>();
  for (const a of sales) counts.set(fyOf(a.date), (counts.get(fyOf(a.date)) ?? 0) + 1);
  return [...counts].map(([fy, sales]) => ({ fy, sales })).sort((a, b) => a.fy - b.fy);
};

/**
 * Sales a change reaches, in the order the parcels replay them: from the first activity it
 * `starts` at, every later sale of that holding in that account, and in any account its units
 * were transferred to after that. `activities` are those the calculation uses, so transfers
 * pair as they do there.
 */
export function salesReached(
  activities: TaxActivity[],
  starts: (a: TaxActivity) => boolean,
): { sales: TaxActivity[]; holdings: Map<string, IsoDate> } {
  const pairs = pairTransfers(activities);
  /** Account and holding, with the day it is reached. */
  const reached = new Map<string, IsoDate>();
  /** Transfers out made since: the parcels they move differ too. */
  const departed = new Set<string>();
  const sales: TaxActivity[] = [];
  for (const a of orderActivities(activities, pairs)) {
    const holding = `${a.accountId}|${a.assetId}`;
    const arrived = a.type === 'TRANSFER_IN' && departed.has(pairs.get(a.id)?.outId ?? '');
    if (!reached.has(holding) && (arrived || starts(a)))
      reached.set(holding, effectiveDate(a, pairs));
    if (!reached.has(holding)) continue;
    if (a.type === 'TRANSFER_OUT') departed.add(a.id);
    if (a.type === 'SELL') sales.push(a);
  }
  return { sales, holdings: reached };
}

/**
 * Sales affected when an account's taxpayer, or that taxpayer's entity, changes: those in the
 * account, which move to another return or change discount (s 115-100), and those of units it
 * transferred to another account, whose parcels came from it. Leaving an account out, or including
 * it, can also pair a transfer differently, which moves the day units leave the other account or
 * changes where they came from: the sales after that count too.
 */
export function salesReassigned(
  before: Settings,
  after: Settings,
  activities: TaxActivity[],
  fyOf: (date: IsoDate) => number,
): SalesByYear {
  const owner = (s: Settings, accountId: string) => {
    const id = taxpayerOfAccount(s, accountId);
    return `${id}|${s.taxpayers.find((t) => t.id === id)?.entity ?? ''}`;
  };
  const pairsBefore = pairTransfers(includedActivities(activities, before));
  const pairsAfter = pairTransfers(includedActivities(activities, after));
  const transfer = (a: TaxActivity, pairs: typeof pairsBefore) =>
    `${effectiveDate(a, pairs)}|${a.type === 'TRANSFER_IN' ? pairs.get(a.id)?.outId : ''}`;
  const starts = (a: TaxActivity) =>
    owner(before, a.accountId) !== owner(after, a.accountId) ||
    transfer(a, pairsBefore) !== transfer(a, pairsAfter);
  // An account can be left out before or after, so its sales and transfers count in one only.
  const sales = [before, after].flatMap(
    (s) => salesReached(includedActivities(activities, s), starts).sales,
  );
  return byYear([...new Set(sales)], fyOf);
}

/**
 * Sales that may use other parcels after a change of default method, counted by financial
 * year: each sale on a default (no choice of its own) whose method changes, and the later ones
 * that draw from what it left (salesReached). Shown before the change is saved, since past sales
 * may already be on a return.
 */
export function salesRematched(
  before: Settings,
  after: Settings,
  taxpayerId: string,
  activities: TaxActivity[],
  chosen: Set<string>,
  fyOf: (date: IsoDate) => number,
): SalesByYear {
  const method = (s: Settings, a: TaxActivity) =>
    defaultMethodFor(s, a.accountId, a.date, a.assetId ?? undefined);
  const starts = (a: TaxActivity) =>
    a.type === 'SELL' &&
    !chosen.has(a.id) &&
    taxpayerOfAccount(before, a.accountId) === taxpayerId &&
    method(before, a) !== method(after, a);
  return byYear(salesReached(includedActivities(activities, before), starts).sales, fyOf);
}

/**
 * Sales in a locked period whose holding's activities changed since the lock: Needs review,
 * with one Needs data item per taxpayer, holding and year, until it is checked and locked again.
 * `activities` are the activities as they are in Wealthfolio (the lock fingerprints those).
 */
export function reviewLockedSales(
  disposals: Disposal[],
  settings: LockSettings | undefined,
  activities: TaxActivity[],
  fyOf: (date: IsoDate) => number,
  openings: readonly OpeningParcel[] = [],
): {
  disposals: Disposal[];
  issues: Issue[];
  /**
   * Marks other lines of the same sales, for a preview: the lock compares all of a holding's
   * sales, so it can't be worked out again from one of them.
   */
  mark: (lines: Disposal[]) => Disposal[];
} {
  const changed = new Map<string, Set<string>>();
  const changedFor = (taxpayerId: string) => {
    let set = changed.get(taxpayerId);
    if (!set)
      changed.set(
        taxpayerId,
        (set = holdingsChangedSinceLock(settings, taxpayerId, activities, openings)),
      );
    return set;
  };
  const salesChanged = new Map<string, Map<string, number[]>>();
  const salesChangedFor = (taxpayerId: string) => {
    let map = salesChanged.get(taxpayerId);
    if (!map)
      salesChanged.set(
        taxpayerId,
        (map = salesChangedSinceLock(settings, taxpayerId, disposals, fyOf)),
      );
    return map;
  };
  const issues = new Map<string, Issue>();
  const out = disposals.map((d): Disposal => {
    const taxpayerId = taxpayerOfAccount(settings, d.accountId);
    const through = lockedThrough(settings, taxpayerId);
    if (through == null || d.disposed > through) return d;
    const transactions = changedFor(taxpayerId).has(d.assetId);
    if (!transactions && !salesChangedFor(taxpayerId).has(d.assetId)) return d;
    // One per year too, so each year with an affected sale lists it.
    const fy = fyOf(d.disposed);
    const key = `${taxpayerId}|${d.assetId}|${fy}`;
    let issue = issues.get(key);
    if (!issue) {
      issue = {
        code: 'locked_sales_changed',
        activityId: d.atSale ?? d.activityId,
        accountId: d.accountId,
        assetId: d.assetId,
        taxpayerId,
        fy,
        message: transactions
          ? `${d.symbol ?? 'A holding'}: sales up to ${through} are locked, but its transactions in that period changed in Wealthfolio since the lock. Check the sales, then lock again in Settings.`
          : `${d.symbol ?? 'A holding'}: sales up to ${through} are locked, but the parcels its sales use changed since the lock, for example through a parcel choice, an opening parcel or a record date saved in the add-on, or a restore. Check the sales, then lock again in Settings.`,
      };
      issues.set(key, issue);
    }
    return {
      ...d,
      status: 'needs_review',
      reasons: uniqueReasons(reasonsOf(d), becauseOf(issue)),
    };
  });
  // A year whose locked sales of a holding are all gone (deleted in Wealthfolio) has no sale
  // line to carry the item: it is listed for the year, with no activity, and the year's capital
  // gains are Needs review (computeTax).
  for (const t of settings?.taxpayers ?? []) {
    const through = lockedThrough(settings, t.id);
    if (through == null) continue;
    for (const [assetId, fys] of salesChangedFor(t.id))
      for (const fy of fys) {
        const key = `${t.id}|${assetId}|${fy}`;
        if (issues.has(key)) continue;
        const symbol = activities.find((a) => a.assetId === assetId)?.symbol ?? 'A holding';
        issues.set(key, {
          code: 'locked_sales_changed',
          accountId: settings?.accounts?.find((a) => a.taxpayerId === t.id)?.accountId,
          assetId,
          taxpayerId: t.id,
          fy,
          message: `${symbol}: sales up to ${through} are locked, but a locked sale in this year is no longer there. Check the year's sales, then lock again in Settings.`,
        });
      }
  }
  const mark = (lines: Disposal[]) =>
    lines.map((d): Disposal => {
      const taxpayerId = taxpayerOfAccount(settings, d.accountId);
      const through = lockedThrough(settings, taxpayerId);
      const issue = issues.get(`${taxpayerId}|${d.assetId}|${fyOf(d.disposed)}`);
      if (!issue || through == null || d.disposed > through) return d;
      return {
        ...d,
        status: 'needs_review',
        reasons: uniqueReasons(reasonsOf(d), becauseOf(issue)),
      };
    });
  return { disposals: out, issues: [...issues.values()], mark };
}
