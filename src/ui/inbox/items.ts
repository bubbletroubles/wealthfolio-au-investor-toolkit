// Which Needs data items the toolbar shows, and how they are grouped (design spec, "Needs data").
import { fyOf, type Issue, type IssueCode, type TaxActivity } from '../../engine';
import { matchesFilter, type RegisterFilter } from '../shared/filters';
import { isTicked, type YearTicks } from '../shared/year-ticks';

type Activities = Map<string, TaxActivity>;

/** The financial year an item is in: its own, else its activity's. Some have none. */
function yearOf(i: Issue, byActivity: Activities, fyStart: string): number | undefined {
  const a = i.activityId ? byActivity.get(i.activityId) : undefined;
  return i.fy ?? (a ? fyOf(a.date, fyStart) : undefined);
}

/** The years to tick, latest first: an item can be in a year with no results. */
export function yearsWithItems(
  years: number[],
  issues: Issue[],
  byActivity: Activities,
  fyStart: string,
): number[] {
  const itemYears = issues.map((i) => yearOf(i, byActivity, fyStart)).filter((y) => y != null);
  return [...new Set([...years, ...itemYears])].sort((a, b) => b - a);
}

/**
 * The items the toolbar's choices leave. With accounts chosen, one that names no account is shown
 * for those of its taxpayer (a question about their year), or that have its holding. One with no
 * account, taxpayer, holding or year always shows.
 */
export function itemsShown(
  issues: Issue[],
  by: {
    byActivity: Activities;
    fyStart: string;
    filter: RegisterFilter;
    ticks: YearTicks;
    /** Whose tax return an account is in. */
    ownerOf: (accountId: string) => string | undefined;
  },
): Issue[] {
  const { byActivity, filter } = by;
  const owners = new Set(filter.accountIds.map(by.ownerOf));
  const theirs = new Set(
    [...byActivity.values()]
      .filter((a) => filter.accountIds.includes(a.accountId))
      .map((a) => a.assetId),
  );
  return issues.filter((i) => {
    const a = i.activityId ? byActivity.get(i.activityId) : undefined;
    const accountId = i.accountId ?? a?.accountId;
    const assetId = i.assetId ?? a?.assetId;
    if (accountId != null && !matchesFilter({ ...filter, assetIds: [] }, accountId, null))
      return false;
    if (accountId == null && filter.accountIds.length > 0) {
      if (
        i.taxpayerId != null ? !owners.has(i.taxpayerId) : assetId != null && !theirs.has(assetId)
      )
        return false;
    }
    if (assetId != null && filter.assetIds.length > 0 && !filter.assetIds.includes(assetId))
      return false;
    const fy = yearOf(i, byActivity, by.fyStart);
    return fy == null || isTicked(by.ticks, fy);
  });
}

/** The items by kind, in the order they were found. */
export function byKind(issues: Issue[]): Map<IssueCode, Issue[]> {
  const kinds = new Map<IssueCode, Issue[]>();
  for (const i of issues) {
    const list = kinds.get(i.code);
    if (list) list.push(i);
    else kinds.set(i.code, [i]);
  }
  return kinds;
}

/** The most holdings a row names. */
const MAX_NAMED = 3;

/**
 * A row's one line: what its items say when they all say the same, else the holdings they are
 * about, since one item's words would be wrong for the others.
 */
export function rowMessage(list: Issue[], byActivity: Activities): string {
  if (new Set(list.map((i) => i.message)).size === 1) return list[0]!.message;
  const symbols = new Map<string, string>();
  for (const a of byActivity.values())
    if (a.assetId && a.symbol && !symbols.has(a.assetId)) symbols.set(a.assetId, a.symbol);
  const names = new Set(
    list.flatMap((i) => {
      const a = i.activityId ? byActivity.get(i.activityId) : undefined;
      const assetId = i.assetId ?? a?.assetId;
      return a?.symbol ?? (assetId ? (symbols.get(assetId) ?? assetId) : []);
    }),
  );
  if (names.size === 0) return 'Open to see each one';
  const more = names.size - MAX_NAMED;
  return [...names].slice(0, MAX_NAMED).join(', ') + (more > 0 ? ` and ${more} more` : '');
}
