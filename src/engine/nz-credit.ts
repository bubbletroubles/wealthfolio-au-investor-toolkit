// Where a statement puts its 20F, Australian franking credits from a New Zealand franking company:
// inside the printed 20E, or apart from it (design spec, "AMMA statements").
import { roundCents } from './money';
import type { DistributionAnnotation } from './types';

/** Statements round each line to the cent; allow a few cents across sums. */
const TOLERANCE = 0.05;

/**
 * Whether two amounts agree, to the few cents statements round by. The last part is for sums of
 * cents that land a hair over; the difference isn't rounded, which would lose a huge one.
 */
export const agrees = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE + 1e-6;

const v = (n: number | undefined) => n ?? 0;

/**
 * What the trust attributed that counts towards the AMIT cost base increase amount: assessable
 * income, capital gains grossed up, and non-assessable non-exempt income (ITAA 1997
 * s 104-107E). Exempt income isn't in it. As printed, so without a 20F shown apart from 20E.
 */
export function costBaseAttributed(s: DistributionAnnotation): number {
  const { labels } = s;
  return (
    v(labels['13U']) +
    v(labels['13C']) +
    v(labels['18H']) +
    v(labels['19K']) +
    v(labels['20E']) +
    v(s.nane)
  );
}

type Layout = 'included' | 'separate';
type Source = 'foreignTotal' | 'attributionTotal' | 'amit';

/** Which layout one of the statement's sums adds up in. */
interface Reading {
  source: Source;
  layout: Layout;
  /** It adds up in this layout only. A credit of a few cents fits both, and shows nothing. */
  sure: boolean;
}

export interface NzCreditLayout {
  layout: Layout | 'unknown';
  /** The layout was read from the total foreign income alone, so that total can't be checked by it. */
  fromForeignTotalOnly: boolean;
  /** The total foreign income only adds up in the other layout from the one the figures support. */
  foreignTotalWrong: boolean;
}

/**
 * Whether a statement's printed 20E already includes its 20F amount. The ATO's
 * question 20 instructions (Part E) keep Australian franking credits from a NZ
 * franking company out of label E and put them at label F (Part G). Some issuers
 * print 20E with the credit inside (iShares shows it as "Total foreign income"),
 * others without. The total foreign income, the attribution total and the AMIT cost
 * base balance each add up only one way, and a sum that adds up neither way is left out.
 *
 * Where they disagree, the layout most of them support. Two that disagree: never the total
 * foreign income, which is one box against 20E (and easily 20E typed again), while the others
 * need many boxes to agree; then the attribution total before the balance.
 */
export function nzCreditLayout(s: DistributionAnnotation): NzCreditLayout {
  const f = v(s.labels['20F']);
  const result = (layout: NzCreditLayout['layout']) => ({
    layout,
    fromForeignTotalOnly: false,
    foreignTotalWrong: false,
  });
  if (f === 0) return result('separate');
  // 20E can only include the credit if it is at least as big.
  const canInclude = v(s.labels['20E']) >= f - TOLERANCE;
  const readings: Reading[] = [];
  /** `included` and `separate`: what `actual` would be in each layout. */
  const read = (source: Source, actual: number, included: number, separate: number) => {
    const fits = {
      included: canInclude && agrees(actual, included),
      separate: agrees(actual, separate),
    };
    if (!fits.included && !fits.separate) return;
    const nearer =
      roundCents(Math.abs(actual - included)) < roundCents(Math.abs(actual - separate))
        ? 'included'
        : 'separate';
    const sure = fits.included !== fits.separate;
    readings.push({
      source,
      layout: sure ? (fits.included ? 'included' : 'separate') : nearer,
      sure,
    });
  };

  const base = costBaseAttributed(s);
  if (s.foreignTotal != null) {
    const printed = v(s.labels['20E']) + v(s.labels['19K']);
    read('foreignTotal', s.foreignTotal, printed, printed + f);
  }
  if (s.attributionTotal != null) {
    const total = base + v(s.exemptIncome);
    read('attributionTotal', s.attributionTotal, total, total + f);
  }
  if (s.cash.gross != null && (s.amit.excess != null || s.amit.shortfall != null)) {
    const balance = base - v(s.labels['13Q']) - v(s.labels['20O']) - s.cash.gross;
    // Included: 20E carries the credit, so it comes off with the other offsets. Separate: it is
    // attributed on top of 20E and comes off again, netting out.
    read('amit', v(s.amit.shortfall) - v(s.amit.excess), balance - f, balance);
  }

  const sure = readings.filter((r) => r.sure);
  // Nothing tells the layouts apart beyond rounding: the nearer one, as the first sum has it. A
  // total foreign income read here adds up either way, so it does confirm 20E, and itself.
  if (sure.length === 0) return result(readings[0]?.layout ?? 'unknown');
  const included = sure.filter((r) => r.layout === 'included').length;
  const separate = sure.length - included;
  const others = sure.filter((r) => r.source !== 'foreignTotal');
  const layout =
    included !== separate ? (included > separate ? 'included' : 'separate') : others[0]!.layout;
  const foreign = sure.find((r) => r.source === 'foreignTotal');
  return {
    layout,
    fromForeignTotalOnly: foreign != null && others.length === 0,
    foreignTotalWrong: foreign != null && foreign.layout !== layout,
  };
}

export const nzCreditInE = (s: DistributionAnnotation) => nzCreditLayout(s).layout;

/**
 * 20E or 20M for the tax return: without the NZ franking credit, which goes at 20F
 * (ATO Q20 Part E). 20M is net of foreign deductions and losses, so it can be smaller
 * than the credit; it never goes below 0 (see nzCreditShort20M).
 */
export function returnLabel20E(s: DistributionAnnotation, label: '20E' | '20M'): number {
  const printed = v(s.labels[label]);
  return nzCreditInE(s) === 'included' ? Math.max(0, printed - v(s.labels['20F'])) : printed;
}

/**
 * With 20F inside 20E, a 20M smaller than 20F can't simply have the credit taken
 * off: how much of the credit 20M carries isn't on the statement.
 */
export function nzCreditShort20M(s: DistributionAnnotation): boolean {
  return nzCreditInE(s) === 'included' && v(s.labels['20M']) < v(s.labels['20F']) - TOLERANCE;
}
