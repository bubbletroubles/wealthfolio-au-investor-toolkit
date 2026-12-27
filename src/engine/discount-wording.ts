// What the CGT discount covers for a parcel, in words: shared by the Parcels page, the Unrealised
// CGT report and the CSV files, so they can't disagree (design spec, "Parcel management" and
// "CGT changes from 1 July 2027").
import { cgtRulesFor, type CgtRules, FOREIGN_RESIDENT_DISCOUNT_END } from './cgt-2027';
import { isPreCgt } from './cgt-1985';
import { POST_2027_START } from './dates';
import { discountEligibleFrom, requiresPost2027Rules } from './discount';
import type { IsoDate } from './types';

const INDIVIDUAL = cgtRulesFor({ entity: 'individual' });

/**
 * Whether a sale of the parcel today gets the CGT discount, by the rules of the account's
 * taxpayer (cgtRulesFor): the 12-month test (s 115-25(1)). From 1 July 2027 an individual or
 * trust gets it only on the deferred gain to 30 June 2027, for a parcel held that day and 12
 * months to the sale (s 112-160(3)); the gain after it is indexed instead (s 110-36(1A)), and a
 * foreign resident gets neither. Super funds keep the discount (s 115-100(b)); companies have
 * none (s 115-10). A pre-CGT parcel's gain to 30 June 2027 is disregarded (s 112-175).
 */
export function discountToday(
  acquired: IsoDate,
  today: IsoDate,
  rules: CgtRules = INDIVIDUAL,
): { short: string; sentence: string } {
  const from = discountEligibleFrom(acquired);
  const after2027 = requiresPost2027Rules(today) || requiresPost2027Rules(from);
  if (isPreCgt(acquired)) {
    if (!requiresPost2027Rules(today))
      return {
        short: 'Not needed (pre-CGT)',
        sentence:
          'Bought before 20 September 1985: a gain or loss on a sale before 1 July 2027 is disregarded (s 104-10(5)). From then its cost base is its value on 30 June 2027 (s 112-175).',
      };
    // A super fund keeps the discount, its 12 months counted from the reacquisition on 1 July
    // 2027 (s 112-175(2)(b) and note 4, s 115-100(b)).
    if (!rules.post2027Regime && rules.discountRate > 0) {
      const resetFrom = discountEligibleFrom(POST_2027_START);
      const reset =
        'Bought before 20 September 1985: the gain to 30 June 2027 is disregarded, and the asset counts as bought again on 1 July 2027 (s 112-175).';
      return resetFrom <= today
        ? { short: 'Eligible', sentence: `${reset} Eligible for the CGT discount if sold now.` }
        : {
            short: `From ${resetFrom}`,
            sentence: `${reset} Eligible for the CGT discount from ${resetFrom}.`,
          };
    }
    return {
      short: 'Reset at 30 June 2027',
      sentence:
        'Bought before 20 September 1985: the gain to 30 June 2027 is disregarded, and the cost base is its value that day (s 112-175).' +
        (rules.indexation ? ' The gain after it is indexed (s 110-36(1A)).' : ''),
    };
  }
  // Only a foreign-resident individual is in the 2027 rules with no discount rate. The percentage
  // under s 115-115 has no 1 July 2027 cut-off (s 115-100(c)).
  if (rules.post2027Regime && rules.discountRate === 0 && acquired <= FOREIGN_RESIDENT_DISCOUNT_END)
    return {
      short: 'May be partial (bought by 8 May 2012)',
      sentence:
        'Bought by 8 May 2012: a foreign resident can keep part of the discount for the gain up to then, which needs the 8 May 2012 value (s 115-115).',
    };
  if (rules.discountRate === 0)
    return { short: 'None', sentence: 'This taxpayer gets no CGT discount (s 115-10, s 115-105).' };
  if (rules.post2027Regime && after2027) {
    if (!rules.indexation)
      return {
        short: 'None from 1 July 2027',
        sentence:
          'A foreign resident gets no CGT discount and no indexation on a CGT event from 1 July 2027 (s 115-100, s 114-25).',
      };
    if (requiresPost2027Rules(acquired))
      return {
        short: 'Indexed instead',
        sentence:
          'Bought from 1 July 2027: no discount, and the cost base is indexed once held 12 months (s 110-36(1A)).',
      };
    return {
      short: from <= today ? 'Gain to 30 June 2027' : `Gain to 30 June 2027, from ${from}`,
      sentence:
        (from <= today ? '' : `It reaches 12 months on ${from}. `) +
        'From 1 July 2027 only the gain to 30 June 2027 (the deferred gain) gets the discount, once held 12 months; the gain after it is indexed instead (s 112-160, s 110-36(1A)).',
    };
  }
  return from <= today
    ? { short: 'Eligible', sentence: 'Eligible for the CGT discount if sold now.' }
    : { short: `From ${from}`, sentence: `Eligible for the CGT discount from ${from}.` };
}
