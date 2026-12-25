// A company dividend partly reinvested, recorded in Wealthfolio as two activities the same day: the
// shares (DIVIDEND, subtype DRIP) and the cash left over. The statement covers both, and the whole
// dividend is assessable (ITAA 1936 s 44(1); ATO, "Dividend reinvestment plans"), so its
// details are saved once, on one of them, naming the other (design spec, "Reinvested dividends").
import { SUBTYPE_DRIP, SUBTYPE_RETURN_OF_CAPITAL } from './activity-steps';
import { roundCents } from './money';
import type { Annotation, DividendAnnotation, TaxActivity } from './types';

/** TFN withheld entered for each part of a dividend before they were saved as one, if any was. */
export interface EnteredTfn {
  /** For the part the details are saved on. */
  own?: number;
  other?: number;
}

const isDrip = (a: TaxActivity) => a.subtype === SUBTYPE_DRIP;

/** Cash, or shares in place of it: not a return of capital, or a dividend paid in kind. */
const isPart = (a: TaxActivity) =>
  a.type === 'DIVIDEND' &&
  a.subtype !== SUBTYPE_RETURN_OF_CAPITAL &&
  a.subtype !== 'DIVIDEND_IN_KIND';

/** Whether two activities can be the reinvested and cash parts of one dividend. */
export const canPair = (a: TaxActivity, b: TaxActivity) =>
  a.id !== b.id &&
  isPart(a) &&
  isPart(b) &&
  isDrip(a) !== isDrip(b) &&
  a.assetId != null &&
  a.assetId === b.assetId &&
  a.accountId === b.accountId &&
  a.date === b.date &&
  (a.currency ?? '') === (b.currency ?? '');

/**
 * The activity that looks like the rest of the same dividend, to suggest: the only other dividend
 * of the holding in the account that day, one of the two being reinvested. With more than two there
 * is no telling which belong together.
 */
export function otherPartOf(a: TaxActivity, activities: TaxActivity[]): TaxActivity | undefined {
  if (!isPart(a) || a.assetId == null) return undefined;
  const others = activities.filter(
    (x) =>
      x.id !== a.id &&
      isPart(x) &&
      x.assetId === a.assetId &&
      x.accountId === a.accountId &&
      x.date === a.date,
  );
  return others.length === 1 && canPair(a, others[0]!) ? others[0] : undefined;
}

/** Why the two parts saved as one dividend can't be counted as one now, or null while they can. */
export function pairProblem(
  saved: Pick<DividendAnnotation, 'activityId' | 'pairedWith'>,
  activityById: ReadonlyMap<string, TaxActivity>,
  annotations: readonly Annotation[],
): string | null {
  if (!saved.pairedWith) return null;
  const otherId = saved.pairedWith.activityId;
  const own = activityById.get(saved.activityId);
  const other = activityById.get(otherId);
  if (!other)
    return 'The other part of this dividend is no longer in Wealthfolio, so only this part is counted: check the amounts and save again.';
  if (!own || !canPair(own, other))
    return 'The two parts of this dividend no longer match in Wealthfolio (the same holding, account and day, one of them reinvested), so they are counted separately: check the amounts and save again.';
  // Each part counts for one dividend only (CLAUDE.md, "Matching is one-to-one").
  const others = annotations.filter(
    (x): x is DividendAnnotation => x.kind === 'dividend' && x.activityId !== saved.activityId,
  );
  if (others.some((x) => x.activityId === otherId))
    return 'Both parts of this dividend have saved details, so they are counted separately: open the one with the statement’s figures and save it again.';
  // A link that can't be used (its payment deleted, moved, or no longer a dividend) takes nothing.
  const claims = others.filter((x) => {
    const [from, to] = [x.activityId, x.pairedWith?.activityId].map((id) => activityById.get(id!));
    return from && to && canPair(from, to) && (to.id === otherId || to.id === own.id);
  });
  return claims.length > 0
    ? 'Another payment that day is saved as one dividend with one of these parts, so they are counted separately: open that payment and untick “Reinvested and cash parts are one dividend”.'
    : null;
}

/**
 * Payments without details of their own whose other part had them for both, when the two can't be
 * counted as one now: the statement's figures no longer cover them.
 */
export function partsLeftOver(
  activityById: ReadonlyMap<string, TaxActivity>,
  annotations: readonly Annotation[],
): TaxActivity[] {
  const dividends = annotations.filter((x): x is DividendAnnotation => x.kind === 'dividend');
  const covered = new Set(dividends.map((x) => x.activityId));
  for (const other of pairedDividends(dividends, activityById, annotations).values())
    covered.add(other.id);
  const left = new Map<string, TaxActivity>();
  for (const { pairedWith } of dividends) {
    const other = pairedWith && activityById.get(pairedWith.activityId);
    if (other && isPart(other) && !covered.has(other.id)) left.set(other.id, other);
  }
  return [...left.values()];
}

/**
 * TFN withheld that was entered from a statement (it counts in place of the tax fields), for the
 * parts the details now cover (TAA 1953 Sch 1 s 12-140: withheld from each payment). Combining adds
 * the two and records what was entered for each, so separating gives each its own back, whatever has
 * changed in Wealthfolio since.
 */
export function tfnForParts(p: {
  activity: TaxActivity;
  saved: DividendAnnotation | undefined;
  other: TaxActivity | undefined;
  otherSaved: DividendAnnotation | undefined;
  /** The activities' tax fields hold TFN withholding. */
  fieldIsTfn: boolean;
}): {
  tfnWithheldAud?: number | undefined;
  /** Kept with the pair. */
  entered?: EnteredTfn | undefined;
  /** What the part no longer covered had. */
  givenBack?: number | undefined;
} {
  const was = p.saved?.pairedWith;
  const total = p.saved?.tfnWithheldAud;
  if (was?.activityId === p.other?.id) return { tfnWithheldAud: total, entered: was?.tfn };
  // Details of the other part that cover both (a save cut off before these were removed) hold both
  // parts' amounts: take each part's own from them, not the total.
  const theirs = p.otherSaved?.pairedWith?.tfn;
  const coversThis = p.otherSaved?.pairedWith?.activityId === p.activity.id;
  const own =
    (was?.tfn ? was.tfn.own : total) ?? (p.other && coversThis ? theirs?.other : undefined);
  const givenBack = was?.tfn?.other;
  const other = p.other && (theirs ? theirs.own : p.otherSaved?.tfnWithheldAud);
  if (!p.other || (own == null && other == null)) return { tfnWithheldAud: own, givenBack };
  const field = (a: TaxActivity) => (p.fieldIsTfn ? Math.abs(a.tax ?? 0) : 0);
  return {
    tfnWithheldAud: roundCents((own ?? field(p.activity)) + (other ?? field(p.other))),
    entered: { ...(own != null && { own }), ...(other != null && { other }) },
    givenBack,
  };
}

/** The other part of each dividend saved as one, by the activity its details are saved on. */
export function pairedDividends(
  saved: Iterable<DividendAnnotation>,
  activityById: ReadonlyMap<string, TaxActivity>,
  annotations: readonly Annotation[],
): Map<string, TaxActivity> {
  const pairs = new Map<string, TaxActivity>();
  for (const x of saved) {
    const other = x.pairedWith && activityById.get(x.pairedWith.activityId);
    if (other && pairProblem(x, activityById, annotations) == null) pairs.set(x.activityId, other);
  }
  return pairs;
}

/** The whole dividend: what was reinvested and what was left in cash. */
export interface DividendParts {
  /** The part its details aren't saved on. */
  otherId: string;
  reinvestedAud: number;
  cashAud: number;
}

export function dividendParts(a: TaxActivity, other: TaxActivity): DividendParts {
  const [drip, cash] = isDrip(a) ? [a, other] : [other, a];
  return {
    otherId: other.id,
    reinvestedAud: Math.abs(drip.amount ?? 0),
    cashAud: Math.abs(cash.amount ?? 0),
  };
}

/** Both parts as one payment, for the income calculations; parcels still read each activity. */
export function wholeDividend(a: TaxActivity, other: TaxActivity): TaxActivity {
  return {
    ...a,
    amount: Math.abs(a.amount ?? 0) + Math.abs(other.amount ?? 0),
    tax: Math.abs(a.tax ?? 0) + Math.abs(other.tax ?? 0),
  };
}

/** What to add to a Needs data item that the other part explains. */
export const otherPartHint = (other: TaxActivity | undefined): string =>
  other
    ? ` Wealthfolio also has $${Math.abs(other.amount ?? 0).toFixed(2)} ${
        isDrip(other) ? 'reinvested' : 'in cash'
      } from this holding that day: if one statement covers both, open this payment and combine them.`
    : '';
