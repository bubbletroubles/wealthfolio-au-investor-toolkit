import { addDays, addYears, daysBetween, parseIsoDate, POST_2027_START } from './dates';
import type { IsoDate } from './types';

export interface DiscountTest {
  eligible: boolean;
  heldDays: number;
  /** True when the answer depends on how a 29 February anniversary is read. */
  leapDayAmbiguous: boolean;
}

/**
 * 12-month test for the CGT discount, ITAA 1997 s 115-25(1): the asset must be
 * acquired at least 12 months before the CGT event. The ATO excludes the day of
 * acquisition and the day of the event, so the sale must fall after the first
 * anniversary of the contract date (ATO Guide to capital gains tax, "CGT discount").
 *
 * For a 29 February acquisition the anniversary is taken as 28 February. A sale on
 * 1 March of that year is then eligible, but the reading is not settled, so it is
 * flagged for review.
 */
export function discountTest(acquired: IsoDate, disposed: IsoDate): DiscountTest {
  const anniversary = addYears(acquired, 1);
  const { m, d } = parseIsoDate(acquired);
  const eligible = disposed > anniversary;
  const leapDayAmbiguous = m === 2 && d === 29 && disposed === addDays(anniversary, 1);
  return { eligible, heldDays: daysBetween(acquired, disposed), leapDayAmbiguous };
}

/**
 * The first day a sale of the parcel gets the 12-month discount test (s 115-25(1)): the day
 * after the first anniversary of the contract date (see discountTest). A 29 February
 * acquisition takes 28 February as its anniversary, a reading discountTest flags.
 */
export function discountEligibleFrom(acquired: IsoDate): IsoDate {
  return addDays(addYears(acquired, 1), 1);
}

/**
 * CGT events on or after 1 July 2027 fall under the new rules (Subdiv 112-E deemed
 * sale, indexation under s 110-36(1A), Div 119 minimum tax). Phase 1 does not apply
 * them: such events stay Needs review and get no discount (design spec, Phasing).
 */
export function requiresPost2027Rules(eventDate: IsoDate): boolean {
  return eventDate >= POST_2027_START;
}
