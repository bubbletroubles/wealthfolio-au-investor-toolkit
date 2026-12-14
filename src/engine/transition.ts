// 30 June 2027 values (design spec, "CGT changes from 1 July 2027"). Individuals and
// trusts are treated as selling each asset just before 1 July 2027 at market value and
// reacquiring it (ITAA 1997 Subdiv 112-E, s 112-155, s 112-165, inserted by the
// Treasury Laws Amendment (Tax Reform No. 1) Act 2026). For listed shares and ETFs the
// add-on records the 30 June 2027 close as that value; the apportioning method
// (s 112-185) doesn't cover them. Phase 1 captures the value; Phase 2 uses it.
import { addDays } from './dates';
import { isAudCode } from './foreign-currency';
import type { IsoDate, Issue, TransitionSnapshot } from './types';

/** The day whose market value counts: just before 1 July 2027 (s 112-155). */
export const TRANSITION_DATE: IsoDate = '2027-06-30';

/** Closes older than this many days before 30 June 2027 aren't taken as its value. */
export const TRANSITION_QUOTE_MAX_AGE_DAYS = 7;

export interface TransitionHolding {
  assetId: string;
  symbol: string | null;
  /** Accounts that held it on 30 June 2027. */
  accountIds: string[];
  snapshot: TransitionSnapshot | undefined;
}

/**
 * Holdings that need a 30 June 2027 value: those held at the end of that day, with the
 * accounts that held them then (from the parcels as they stood before 1 July 2027).
 */
export function transitionHoldings(
  heldAtTransition: { accountId: string; assetId: string; symbol: string | null }[],
  snapshots: TransitionSnapshot[],
): TransitionHolding[] {
  const held = new Map<string, { symbol: string | null; accounts: Set<string> }>();
  for (const x of heldAtTransition) {
    const h = held.get(x.assetId) ?? { symbol: x.symbol, accounts: new Set<string>() };
    h.accounts.add(x.accountId);
    held.set(x.assetId, h);
  }
  const byAsset = new Map(snapshots.map((s) => [s.assetId, s]));
  return [...held]
    .map(([assetId, h]) => ({
      assetId,
      symbol: h.symbol,
      accountIds: [...h.accounts],
      snapshot: byAsset.get(assetId),
    }))
    .sort((a, b) => (a.symbol ?? a.assetId).localeCompare(b.symbol ?? b.assetId));
}

/** Needs data items for holdings with no 30 June 2027 value, once that day has passed. */
export function transitionIssues(holdings: TransitionHolding[], asOf: IsoDate): Issue[] {
  if (asOf <= TRANSITION_DATE) return [];
  return holdings
    .filter((h) => !h.snapshot)
    .map((h) => ({
      code: 'transition_value_missing' as const,
      assetId: h.assetId,
      message: `No 30 June 2027 value for ${h.symbol ?? 'this holding'}: record it in Parcels. The CGT rules from 1 July 2027 use it for every parcel held that day.`,
    }));
}

/**
 * The 30 June 2027 close from a price history: the last close on or before 30 June
 * 2027 (a weekend or holiday falls back to the last trading day), and not more than a
 * week older. Null when there is none, or it isn't in AUD.
 */
export function transitionClose(
  quotes: { date: IsoDate; close: number; currency: string }[],
): { date: IsoDate; close: number } | null {
  const earliest = addDays(TRANSITION_DATE, -TRANSITION_QUOTE_MAX_AGE_DAYS);
  const candidates = quotes
    .filter(
      (q) =>
        q.date <= TRANSITION_DATE &&
        q.date >= earliest &&
        Number.isFinite(q.close) &&
        q.close > 0 &&
        isAudCode(q.currency),
    )
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  const best = candidates[0];
  if (!best) return null;
  return { date: best.date, close: best.close };
}
