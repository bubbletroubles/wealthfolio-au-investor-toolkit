// Locking past sales (design spec, "Locking past sales"). Which parcels a sale uses is the
// taxpayer's choice for each sale: identified from records where possible, otherwise first in,
// first out or the taxpayer's own selection, kept on record so the return can be supported
// (TD 33 paras 3 and 4; ATO Guide to capital gains tax 2026, "Identifying shares or units
// sold"). Once a year is lodged, a lock keeps its sales on the methods and parcels it was
// lodged with: method changes and parcel choices up to the lock are refused, and an activity
// edited or added in the locked period makes the holding's locked sales Needs review.
import { effectiveDate } from './activity-order';
import { isCalendarDate } from './dates';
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
  const pairs = pairTransfers(activities);
  const opened = new Map<string, string[]>();
  for (const o of openings)
    opened.set(o.activityId, [
      ...(opened.get(o.activityId) ?? []),
      `${o.parcelId}:${o.acquired}:${o.units}:${o.costBaseAud}`,
    ]);
  const byId = new Map(activities.map((a) => [a.id, a]));
  const partnerOf = (a: TaxActivity) => {
    const pair = pairs.get(a.id);
    return pair && byId.get(a.id === pair.outId ? pair.inId : pair.outId);
  };
  const inLock = (a: TaxActivity) => effectiveDate(a, pairs) <= through;
  const byAsset = new Map<string, string[]>();
  for (const a of activities) {
    const partner = partnerOf(a);
    if (!a.assetId || !(inLock(a) || (partner && inLock(partner)))) continue;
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
 * A fingerprint of the parcels and units each of the taxpayer's sales up to `through` uses,
 * whatever chose them: a parcel choice, a method, a record date that changes a ranking. A
 * change from any cause, in this version or another, makes the sale's lines differ.
 */
export function lockedSales(
  settings: LockSettings | undefined,
  taxpayerId: string,
  disposals: readonly Disposal[],
  through: IsoDate,
): NonNullable<MatchingLock['sales']> {
  const bySale = new Map<string, string[]>();
  for (const d of disposals) {
    if (d.kind !== 'sale' || d.disposed > through) continue;
    if (taxpayerOfAccount(settings, d.accountId) !== taxpayerId) continue;
    const list = bySale.get(d.activityId) ?? [];
    list.push(`${d.parcelId}:${d.units.toFixed(6)}`);
    bySale.set(d.activityId, list);
  }
  return [...bySale]
    .map(([activityId, list]) => ({ activityId, hash: fnv1a(list.sort()) }))
    .sort((a, b) => a.activityId.localeCompare(b.activityId));
}

/**
 * Locked sales whose parcels or units differ from when they were locked, or that weren't
 * there then, by sale id. Empty for a lock saved before the parcels were recorded.
 */
export function salesChangedSinceLock(
  settings: LockSettings | undefined,
  taxpayerId: string,
  disposals: readonly Disposal[],
): Set<string> {
  const lock = matchingLockFor(settings, taxpayerId);
  if (!lock?.sales) return new Set();
  const then = new Map(lock.sales.map((s) => [s.activityId, s.hash]));
  const now = lockedSales(settings, taxpayerId, disposals, lock.through);
  const changed = new Set<string>();
  for (const s of now) if (then.get(s.activityId) !== s.hash) changed.add(s.activityId);
  const present = new Set(now.map((s) => s.activityId));
  for (const id of then.keys()) if (!present.has(id)) changed.add(id);
  return changed;
}

const withLock = (settings: Settings, lock: MatchingLock): Settings => {
  const others = (settings.matchingLocks ?? []).filter((l) => l.taxpayerId !== lock.taxpayerId);
  const mine = (settings.matchingLocks ?? []).filter((l) => l.taxpayerId === lock.taxpayerId);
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
  openings: readonly OpeningParcel[] = [],
  /** The sales as worked out now: the parcels each uses are recorded (lockedSales). */
  disposals?: readonly Disposal[],
): Settings {
  if (!settings.taxpayers.some((t) => t.id === taxpayerId))
    throw new Error('This taxpayer no longer exists. Choose a taxpayer and try again.');
  if (!isCalendarDate(through)) throw new Error('Enter the date to lock sales up to.');
  return withLock(settings, {
    taxpayerId,
    through,
    at,
    holdings: lockedHoldings(settings, taxpayerId, activities, through, openings),
    ...(disposals && { sales: lockedSales(settings, taxpayerId, disposals, through) }),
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

/**
 * Sales that may use other parcels after a change of default method, counted by financial
 * year: each sale on the portfolio default (no choice of its own) whose method changes, and
 * every later sale of that holding in that account, which draws from what the earlier ones
 * left. Shown before the change is saved, since past sales may already be on a return.
 */
export function salesRematched(
  before: Settings,
  after: Settings,
  taxpayerId: string,
  activities: TaxActivity[],
  chosen: Set<string>,
  fyOf: (date: IsoDate) => number,
): { fy: number; sales: number }[] {
  const sales = activities
    .filter((a) => a.type === 'SELL' && taxpayerOfAccount(before, a.accountId) === taxpayerId)
    // In the order the parcels replay them (orderActivities): by date, then when created.
    .sort((a, b) =>
      a.date !== b.date
        ? a.date < b.date
          ? -1
          : 1
        : a.createdAt !== b.createdAt
          ? a.createdAt < b.createdAt
            ? -1
            : 1
          : a.id < b.id
            ? -1
            : 1,
    );
  // Per account and holding, the first sale the change reaches: it and every later one count.
  const reached = new Set<string>();
  const byFy = new Map<number, number>();
  for (const a of sales) {
    const holding = `${a.accountId}|${a.assetId ?? ''}`;
    if (!reached.has(holding)) {
      if (chosen.has(a.id)) continue;
      const was = defaultMethodFor(before, a.accountId, a.date);
      if (was === defaultMethodFor(after, a.accountId, a.date)) continue;
      reached.add(holding);
    }
    const fy = fyOf(a.date);
    byFy.set(fy, (byFy.get(fy) ?? 0) + 1);
  }
  return [...byFy].map(([fy, sales]) => ({ fy, sales })).sort((a, b) => a.fy - b.fy);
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
): { disposals: Disposal[]; issues: Issue[] } {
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
  const salesChanged = new Map<string, Set<string>>();
  const salesChangedFor = (taxpayerId: string) => {
    let set = salesChanged.get(taxpayerId);
    if (!set)
      salesChanged.set(taxpayerId, (set = salesChangedSinceLock(settings, taxpayerId, disposals)));
    return set;
  };
  const issues = new Map<string, Issue>();
  const out = disposals.map((d): Disposal => {
    const taxpayerId = taxpayerOfAccount(settings, d.accountId);
    const through = lockedThrough(settings, taxpayerId);
    if (through == null || d.disposed > through) return d;
    const transactions = changedFor(taxpayerId).has(d.assetId);
    if (!transactions && !salesChangedFor(taxpayerId).has(d.atSale ?? d.activityId)) return d;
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
          : `${d.symbol ?? 'A holding'}: sales up to ${through} are locked, but the parcels a sale uses changed since the lock, for example through a parcel choice, an opening parcel or a record date saved in the add-on, or a restore. Check the sales, then lock again in Settings.`,
      };
      issues.set(key, issue);
    }
    return {
      ...d,
      status: 'needs_review',
      reasons: uniqueReasons(reasonsOf(d), becauseOf(issue)),
    };
  });
  return { disposals: out, issues: [...issues.values()] };
}
