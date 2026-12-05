// Pre-CGT assets: shares and trust units acquired before 20 September 1985 (ITAA 1997
// s 149-10). Design spec, "CGT changes from 1 July 2027": a gain on one is disregarded up to
// 30 June 2027, and from 1 July 2027 the cost base resets to the market value then (s 112-175).
import { POST_2027_START } from './dates';
import type { Disposal, IsoDate } from './types';

/** The first day an acquisition is not pre-CGT (s 149-10(a)). */
export const CGT_START: IsoDate = '1985-09-20';

/** Acquired before 20 September 1985 (s 149-10(a)). */
export function isPreCgt(acquired: IsoDate): boolean {
  return acquired < CGT_START;
}

/**
 * CGT event K6 is the one way a pre-CGT share or unit makes a gain, and it doesn't happen
 * when the company's shares, or the trust's units, were listed (for a trust, or publicly
 * available) for the 5 years before the event (s 104-230(1), (9)).
 */
export const NOTE_PRE_CGT_K6 =
  'Bought before 20 September 1985 (pre-CGT): CGT event K6 can still give a gain if the company or trust was not listed (or, for a trust, open to the public) for the 5 years before the event (s 104-230).';

const NOTE_PRE_CGT_DISREGARDED =
  'Bought before 20 September 1985 (pre-CGT): the gain or loss is disregarded (s 104-10(5)).';
const NOTE_PRE_CGT_RETURN =
  'Bought before 20 September 1985 (pre-CGT): the gain from a return of capital larger than the cost base is disregarded (s 104-71(7), s 104-107A(4), s 104-135(5)).';
const NOTE_PRE_CGT_RESET =
  'Bought before 20 September 1985 (pre-CGT): from 1 July 2027 the cost base is the market value just before then (s 112-175), so the gain shown, worked from the purchase cost, needs the 30 June 2027 value.';

/**
 * A disposal of a pre-CGT parcel. Before 1 July 2027 its gain or loss is disregarded: a sale
 * (CGT event A1, s 104-10(5)(a)), and the gain from a return of capital larger than the cost
 * base (E4 s 104-71(7), E10 s 104-107A(4), G1 s 104-135(5)). From 1 July 2027 the asset
 * stopped being pre-CGT at the deemed sale on 30 June 2027 (s 112-175(2), s 149-10 note 2),
 * so the gain counts, from the 30 June 2027 market value.
 */
export function applyPreCgt(d: Disposal): Disposal {
  if (!isPreCgt(d.acquired)) return d;
  if (d.disposed >= POST_2027_START) {
    // The parcel engine works the gain from the purchase cost; the reset cost base is the
    // 30 June 2027 value (Transition snapshot), which only the reports read yet.
    return { ...d, status: 'needs_review', notes: [...d.notes, NOTE_PRE_CGT_RESET] };
  }
  return {
    ...d,
    gainOrLoss: 0,
    discountEligible: false,
    notes: [
      ...d.notes,
      d.kind === 'capital_return_excess' ? NOTE_PRE_CGT_RETURN : NOTE_PRE_CGT_DISREGARDED,
      NOTE_PRE_CGT_K6,
    ],
  };
}
