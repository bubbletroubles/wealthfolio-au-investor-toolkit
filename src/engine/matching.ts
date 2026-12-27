// Choosing which parcels a sale uses (design spec, "Matching sales to parcels" and
// "Parcel management"). Shares or units bought at different times can be told apart
// when the records show which were sold; where they can't, the ATO accepts the
// taxpayer's selection, such as first in, first out (ATO Guide to capital gains tax,
// "Identifying shares or units sold"). Every method here is only a way of picking
// identifiable parcels: the parcels used are recorded per sale.
import { isPreCgt } from './cgt-1985';
import { discountTest, requiresPost2027Rules } from './discount';
import { isZeroUnits } from './money';
import type {
  IsoDate,
  MatchingLabel,
  MatchingMethod,
  MethodOrigin,
  MethodSource,
  Parcel,
  Settings,
} from './types';

/** Every method, in the order the UI lists them. */
export const MATCHING_METHODS = [
  'fifo',
  'lifo',
  'maximise_gain',
  'minimise_gain',
  'minimise_cgt',
] as const satisfies readonly MatchingMethod[];

export const METHOD_LABEL: Record<MatchingMethod, MatchingLabel> = {
  fifo: 'FIFO',
  lifo: 'LIFO',
  maximise_gain: 'MAXIMISE_GAIN',
  minimise_gain: 'MINIMISE_GAIN',
  minimise_cgt: 'MINIMISE_CGT',
};

/** Words for the UI: the terms spelled out (the CSV keeps the codes, which accountants know). */
export const METHOD_TEXT: Record<MatchingLabel, string> = {
  FIFO: 'First in, first out',
  LIFO: 'Last in, first out',
  MAXIMISE_GAIN: 'Maximise gain',
  MINIMISE_GAIN: 'Minimise gain',
  MINIMISE_CGT: 'Minimise CGT',
  SPECIFIC: 'Parcels chosen',
};

/** What each method does, for the UI. */
export const METHOD_HELP: Record<MatchingMethod, string> = {
  fifo: 'Sells the parcels you bought first, as your broker and Wealthfolio usually do.',
  lifo: 'Sells the parcels you bought most recently.',
  maximise_gain: 'The parcels with the largest gain first, such as to use up capital losses.',
  minimise_gain:
    'The parcels with the smallest gain (or largest loss) first, before the CGT discount.',
  minimise_cgt: 'The parcels that add least to the net capital gain after the CGT discount first.',
};

/** What a parcel would give if its units were sold in this sale. */
export interface SaleContext {
  date: IsoDate;
  /** Capital proceeds per unit, net of brokerage. Null when the sale has no price or amount. */
  proceedsPerUnit: number | null;
  /** CGT discount for the taxpayer (s 115-100): 0.5 individual or trust, 1/3 super fund, 0 company. */
  discountRate: number;
  /**
   * Whether a sale on this date can get the discount: false from 1 July 2027 for individuals
   * and trusts (s 115-100(aa), (ab)). Absent: only before 1 July 2027.
   */
  keepsDiscount?: boolean;
  /**
   * Per parcel id: the E10 gain per unit the parcel makes just before the sale, when a pending
   * AMIT excess is more than its cost base (s 104-107E), and what counts of it after the
   * discount, worked out at its own date (the sale, or the fund year end if earlier): its own
   * 12-month test, and the taxpayer's discount then, which a sale from 1 July 2027 doesn't have.
   */
  excess?: Record<string, { perUnit: number; taxablePerUnit: number }>;
}

export interface ParcelOutcome {
  /** Gain (positive) or loss (negative) per unit, before the discount (s 104-10(4)). */
  gainPerUnit: number;
  discountEligible: boolean;
  /** The gain per unit that would count after the discount: what "Minimise CGT" ranks by. */
  taxablePerUnit: number;
}

/**
 * Gain or loss per unit if this parcel's units were sold in the sale: proceeds above the
 * cost base are a gain, below the reduced cost base a loss, otherwise neither
 * (s 104-10(4)). The 12-month test is s 115-25(1). No discount from 1 July 2027: those
 * sales need the post-2027 rules, which aren't applied yet. A share of an AMIT cost base
 * change not yet applied to the parcel (it is applied just before the sale, s 104-107B(4)(b))
 * is in these figures when the parcel comes from a sale's pool (SalePool.parcels), whose
 * cost bases include it.
 */
export function parcelOutcome(
  p: Parcel,
  sale: SaleContext & { proceedsPerUnit: number },
): ParcelOutcome {
  // A pre-CGT parcel sold before 1 July 2027 makes no gain or loss, and no E10 gain either
  // (s 104-10(5)(a), s 104-107A(4)), so it ranks as $0, as applyPreCgt reports it.
  if (isPreCgt(p.acquired) && !requiresPost2027Rules(sale.date))
    return { gainPerUnit: 0, discountEligible: false, taxablePerUnit: 0 };
  const perUnit = (x: number) => (p.units > 0 ? x / p.units : 0);
  const cost = perUnit(p.costBase);
  const reduced = perUnit(p.reducedCostBase);
  const gainPerUnit =
    sale.proceedsPerUnit > cost
      ? sale.proceedsPerUnit - cost
      : sale.proceedsPerUnit < reduced
        ? sale.proceedsPerUnit - reduced
        : 0;
  const discountEligible =
    discountTest(p.acquired, sale.date).eligible &&
    (sale.keepsDiscount ?? !requiresPost2027Rules(sale.date));
  const saleTaxable =
    gainPerUnit > 0 && discountEligible ? gainPerUnit * (1 - sale.discountRate) : gainPerUnit;
  // Selling the parcel also makes its E10 gain, discounted on its own test.
  const e10 = sale.excess?.[p.id];
  if (!e10) return { gainPerUnit, discountEligible, taxablePerUnit: saleTaxable };
  return {
    gainPerUnit: gainPerUnit + e10.perUnit,
    discountEligible,
    taxablePerUnit: saleTaxable + e10.taxablePerUnit,
  };
}

/**
 * The parcels in the order a method takes them. `parcels` arrive oldest first (acquisition
 * date, then the order they were created), which is FIFO; ties keep that order.
 *
 * - LIFO: newest first.
 * - Maximise gain: the largest gain per unit before the discount first (s 104-10(4)); ties,
 *   lowest cost base per unit first. Useful to use up losses (s 102-5(1) step 1).
 * - Minimise gain: the smallest gain per unit before the discount first, so the largest
 *   losses come first; ties, highest cost base per unit first.
 * - Minimise CGT: the lowest gain per unit after the discount first, so losses come first,
 *   then the gains that add least to the net capital gain. A discount-eligible gain counts at
 *   its discounted amount (s 102-5(1) step 3, s 115-100), so it can rank ahead of a smaller
 *   gain without the discount. Ties: highest cost base per unit first. Each parcel is ranked
 *   on its own: how the year's other gains and losses offset each other (s 102-5(1) steps 1
 *   and 2) can change which choice is best overall.
 */
export function orderParcels(
  method: MatchingMethod,
  parcels: Parcel[],
  sale: SaleContext,
): Parcel[] {
  const known = sale.proceedsPerUnit;
  if (known == null)
    return orderParcels(effectiveMethod(method, sale), parcels, { ...sale, proceedsPerUnit: 0 });
  const priced = { ...sale, proceedsPerUnit: known };
  const costPerUnit = (p: Parcel) => (p.units > 0 ? p.costBase / p.units : 0);
  const highestCost = (x: Parcel, y: Parcel) => costPerUnit(y) - costPerUnit(x);
  const list = [...parcels];
  const by = (score: (p: Parcel) => number, tie: (x: Parcel, y: Parcel) => number) => {
    const s = new Map(list.map((p) => [p.id, score(p)]));
    return stableSort(list, (x, y) => s.get(x.id)! - s.get(y.id)! || tie(x, y));
  };
  switch (method) {
    case 'fifo':
      return list;
    case 'lifo':
      return list.reverse();
    case 'maximise_gain':
      return by(
        (p) => -parcelOutcome(p, priced).gainPerUnit,
        (x, y) => -highestCost(x, y),
      );
    case 'minimise_gain':
      return by((p) => parcelOutcome(p, priced).gainPerUnit, highestCost);
    case 'minimise_cgt':
      return by((p) => parcelOutcome(p, priced).taxablePerUnit, highestCost);
  }
}

/** Methods that rank parcels by their gain, so need the sale's proceeds. */
const GAIN_METHODS: ReadonlySet<MatchingMethod> = new Set([
  'maximise_gain',
  'minimise_gain',
  'minimise_cgt',
]);

/**
 * The method that actually picks the parcels: a gain-based method can't rank parcels when
 * the sale's proceeds are unknown (no price or amount), so oldest first is used until they
 * are entered. The sale is Needs review meanwhile (`proceeds_unknown`).
 */
export function effectiveMethod(
  method: MatchingMethod,
  sale: Pick<SaleContext, 'proceedsPerUnit'>,
): MatchingMethod {
  return sale.proceedsPerUnit == null && GAIN_METHODS.has(method) ? 'fifo' : method;
}

/** Where a method was set, noting the method it stands in for (effectiveMethod). */
export const methodOrigin = (
  source: MethodSource,
  set: MatchingMethod,
  used: MatchingMethod,
): MethodOrigin => ({ source, ...(used !== set && { insteadOf: set }) });

const SOURCE_TEXT: Record<MethodSource, string> = {
  sale: 'This sale',
  holding_account: 'This holding, this account',
  holding: 'This holding, all accounts',
  portfolio: 'Portfolio default',
  none: 'No default set',
  kept_holding: 'Kept from before the account or taxpayer changed',
  kept: 'Kept from before the account or taxpayer changed',
};

/** Where a sale's method was set, in words: Capital gains, its sheet and the CSV files share it. */
export function methodOriginText(origin: MethodOrigin): string {
  const instead = origin.insteadOf && METHOD_TEXT[METHOD_LABEL[origin.insteadOf]].toLowerCase();
  return (
    SOURCE_TEXT[origin.source] + (instead ? ` (${instead} once the proceeds are entered)` : '')
  );
}

/** Whether two sets of picks take the same units from the same parcels. */
export function samePicks(
  a: { parcelId: string; units: number }[],
  b: { parcelId: string; units: number }[],
): boolean {
  const sum = (xs: { parcelId: string; units: number }[]) => {
    const m = new Map<string, number>();
    for (const x of xs)
      if (!isZeroUnits(x.units)) m.set(x.parcelId, (m.get(x.parcelId) ?? 0) + x.units);
    return m;
  };
  const ma = sum(a);
  const mb = sum(b);
  return (
    ma.size === mb.size && [...ma].every(([id, u]) => mb.has(id) && isZeroUnits(u - mb.get(id)!))
  );
}

/** Units to take from each parcel, in the method's order, until `units` are covered. */
export function suggestPicks(
  method: MatchingMethod,
  parcels: Parcel[],
  units: number,
  sale: SaleContext,
): { parcelId: string; units: number }[] {
  const picks: { parcelId: string; units: number }[] = [];
  let remaining = units;
  for (const p of orderParcels(method, parcels, sale)) {
    if (isZeroUnits(remaining)) break;
    const take = Math.min(p.units, remaining);
    if (take > 0) picks.push({ parcelId: p.id, units: take });
    remaining -= take;
  }
  return picks;
}

type MethodSettings = Partial<
  Pick<
    Settings,
    'accounts' | 'taxpayers' | 'matchingDefaults' | 'holdingMatching' | 'accountMatching'
  >
>;

/** The entry in force on a day: the latest from that day or earlier. */
function inForce<T extends { from: IsoDate }>(entries: T[], date: IsoDate): T | undefined {
  let best: T | undefined;
  for (const m of entries) if (m.from <= date && (!best || m.from >= best.from)) best = m;
  return best;
}

/**
 * The method for a sale with no parcel selection, and where it was set. In order:
 * the holding's method in the sale's account, the holding's in every account, the taxpayer's
 * portfolio default, else FIFO, each being the latest chosen from the sale date or earlier. So a
 * change applies from its own day, and sales already reported keep the method they were matched
 * with. An account not assigned in Settings belongs to the first taxpayer. An account moved from
 * another taxpayer keeps, for sales before the move, the methods it had then (`accountMatching`).
 */
export function defaultFor(
  settings: MethodSettings | undefined,
  accountId: string,
  saleDate: IsoDate,
  assetId?: string,
): { method: MatchingMethod; from: MethodSource } {
  // Kept from before the account moved to this taxpayer: the holding's own first.
  const kept = (settings?.accountMatching ?? []).filter(
    (m) => m.accountId === accountId && m.from <= saleDate && saleDate < m.until,
  );
  const keptHolding = assetId != null && kept.find((m) => m.assetId === assetId);
  if (keptHolding) return { method: keptHolding.method, from: 'kept_holding' };
  const keptAccount = kept.find((m) => m.assetId == null);
  if (keptAccount) return { method: keptAccount.method, from: 'kept' };
  const taxpayerId =
    settings?.accounts?.find((a) => a.accountId === accountId)?.taxpayerId ??
    settings?.taxpayers?.[0]?.id;
  const holding = (settings?.holdingMatching ?? []).filter(
    (m) => m.taxpayerId === taxpayerId && m.assetId === assetId,
  );
  for (const scope of [accountId, undefined]) {
    const own = inForce(
      holding.filter((m) => m.accountId === scope),
      saleDate,
    );
    if (own && own.method !== 'default')
      return { method: own.method, from: scope == null ? 'holding' : 'holding_account' };
  }
  const portfolio = inForce(
    (settings?.matchingDefaults ?? []).filter((m) => m.taxpayerId === taxpayerId),
    saleDate,
  );
  return portfolio
    ? { method: portfolio.method, from: 'portfolio' }
    : { method: 'fifo', from: 'none' };
}

/**
 * The day an account's kept methods end (`accountMatching`: it moved, or its taxpayer changed),
 * or null when it has none. Sales before then keep the method they had, whatever is set now.
 */
export const keptUntil = (
  settings: MethodSettings | undefined,
  accountId: string,
): IsoDate | null =>
  (settings?.accountMatching ?? [])
    .filter((m) => m.accountId === accountId)
    .reduce<IsoDate | null>((t, m) => (t == null || m.until > t ? m.until : t), null);

/** The method alone (defaultFor). */
export const defaultMethodFor = (
  settings: MethodSettings | undefined,
  accountId: string,
  saleDate: IsoDate,
  assetId?: string,
): MatchingMethod => defaultFor(settings, accountId, saleDate, assetId).method;

/**
 * The CGT discount a sale was ranked with when its account's methods were kept on a move or
 * an entity change (`accountMatching`), so Minimise CGT picks the same parcels as before.
 * Undefined: the taxpayer's own rate now.
 */
export function keptDiscountRate(
  settings: Partial<Pick<Settings, 'accountMatching'>> | undefined,
  accountId: string,
  saleDate: IsoDate,
): number | undefined {
  return settings?.accountMatching?.find(
    (m) => m.accountId === accountId && m.from <= saleDate && saleDate < m.until,
  )?.discountRate;
}

/** The taxpayer's default today, and from when (null: FIFO, never changed). */
export function currentMatchingDefault(
  settings: Pick<Settings, 'matchingDefaults'>,
  taxpayerId: string,
  today: IsoDate,
): { method: MatchingMethod; from: IsoDate } | null {
  let best: { method: MatchingMethod; from: IsoDate } | null = null;
  for (const m of settings.matchingDefaults ?? []) {
    if (m.taxpayerId === taxpayerId && m.from <= today && (!best || m.from >= best.from)) best = m;
  }
  return best;
}

function stableSort<T>(xs: T[], cmp: (a: T, b: T) => number): T[] {
  return xs
    .map((x, i) => ({ x, i }))
    .sort((a, b) => cmp(a.x, b.x) || a.i - b.i)
    .map((e) => e.x);
}
