// AMIT cost base net amount (ITAA 1997 s 104-107B): the draft ADJUSTMENT activities a statement needs,
// and finding the ones already in Wealthfolio (design spec, "AMMA statements").
import { SUBTYPE_NOTIONAL_DISTRIBUTION, SUBTYPE_RETURN_OF_CAPITAL } from './activity-steps';
import { roundCents } from './money';
import type { DistributionAnnotation, TaxActivity } from './types';

/**
 * A DRAFT ADJUSTMENT activity for Wealthfolio, created from an AMMA's AMIT cost
 * base net amount. The user reviews and posts it in Wealthfolio; the add-on never
 * posts it itself (CLAUDE.md, "Core rules").
 */
export interface AmitDraft {
  accountId: string;
  assetId: string;
  /** NOTIONAL_DISTRIBUTION raises the cost base (shortfall); RETURN_OF_CAPITAL lowers it (excess). */
  subtype: typeof SUBTYPE_RETURN_OF_CAPITAL | typeof SUBTYPE_NOTIONAL_DISTRIBUTION;
  amount: number;
  /** Last day of the statement's income year. */
  date: string;
  currency: string;
  /** The statement's year in words, for the comment. */
  fyText: string;
  /** Which side of the AMIT net amount it records. */
  side: 'excess' | 'shortfall';
}

/**
 * The comment on an entry the add-on adds. Its reference finds the entry again if it is imported
 * under a new ID (adjustment-entries.ts).
 */
export const amitComment = (d: AmitDraft, ref: string) =>
  `${d.fyText} AMIT ${d.side}. Added by AU Investor Toolkit, ref ${ref}. Keep this text; notes can go before or after.`;

/**
 * Draft activities still needed for a statement's AMIT cost base net amount.
 * ITAA 1997 s 104-107B: an AMIT cost base net amount — excess reduces the cost
 * base, a shortfall increases it, for the income year. The draft is dated the
 * last day of that year. Sides already posted or drafted in Wealthfolio are skipped.
 */
export function amitDraftsNeeded(
  s: DistributionAnnotation,
  posted: { excess: boolean; shortfall: boolean },
  drafted: { excess: boolean; shortfall: boolean },
  fyEnd: string,
  currency: string,
  fyText: string,
): AmitDraft[] {
  const out: AmitDraft[] = [];
  if ((s.amit.excess ?? 0) > 0 && (s.amit.shortfall ?? 0) > 0) return out;
  const add = (side: 'excess' | 'shortfall', amount: number | undefined) => {
    if (!amount || posted[side] || drafted[side]) return;
    out.push({
      accountId: s.accountId,
      assetId: s.assetId,
      subtype: side === 'excess' ? SUBTYPE_RETURN_OF_CAPITAL : SUBTYPE_NOTIONAL_DISTRIBUTION,
      amount: roundCents(amount),
      date: fyEnd,
      currency,
      side,
      fyText,
    });
  };
  add('excess', s.amit.excess);
  add('shortfall', s.amit.shortfall);
  return out;
}

/** Months after the income year in which a matching adjustment still counts (statements arrive July to September). */
export const AMIT_MATCH_MONTHS_AFTER = 6;

/**
 * Whether each side of a statement's AMIT cost base net amount is in Wealthfolio:
 * an ADJUSTMENT with the matching subtype, account, holding and amount, dated in
 * the statement's year or up to AMIT_MATCH_MONTHS_AFTER months after it. Each
 * activity counts for one statement only: `claimed` holds ids already matched
 * (call in year order, earliest first), and matches are added to it.
 */
export function amitPosted(
  s: DistributionAnnotation,
  activities: TaxActivity[],
  range: { start: string; end: string },
  claimed: Set<string> = new Set(),
): { excess: boolean; shortfall: boolean; latestDate?: string; ids: string[] } {
  let latestDate: string | undefined;
  const ids: string[] = [];
  const [y, m, d] = range.end.split('-').map(Number) as [number, number, number];
  const lastDate = new Date(Date.UTC(y, m - 1 + AMIT_MATCH_MONTHS_AFTER, d))
    .toISOString()
    .slice(0, 10);
  const found = (subtype: string, amount: number | undefined) => {
    if (!amount) return true;
    const hit = activities.find(
      (a) =>
        !claimed.has(a.id) &&
        a.type === 'ADJUSTMENT' &&
        a.subtype === subtype &&
        a.accountId === s.accountId &&
        a.assetId === s.assetId &&
        a.date >= range.start &&
        a.date <= lastDate &&
        Math.abs(Math.abs(a.amount ?? 0) - amount) <= 0.01,
    );
    if (hit) {
      claimed.add(hit.id);
      ids.push(hit.id);
      if (!latestDate || hit.date > latestDate) latestDate = hit.date;
    }
    return hit != null;
  };
  const excess = found(SUBTYPE_RETURN_OF_CAPITAL, s.amit.excess);
  const shortfall = found(SUBTYPE_NOTIONAL_DISTRIBUTION, s.amit.shortfall);
  return { excess, shortfall, ids, ...(latestDate && { latestDate }) };
}
