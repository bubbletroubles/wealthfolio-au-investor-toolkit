// Needs data for sales whose indexation waits on a CPI figure the add-on should have by now
// (design spec, "CGT changes from 1 July 2027"). Before it is due there is nothing to do, so
// nothing is listed: the sale is only Estimated.
import { fyLabel } from './dates';
import type { Disposal, IsoDate, Issue } from './types';

const QUARTER_ENDS = ['March', 'June', 'September', 'December'];

/**
 * The day a quarter's figure should be in the add-on: the ABS publishes about four weeks after
 * the quarter ends, so from the first of the second month after it.
 */
function dueFrom(quarter: string): IsoDate {
  const [y, q] = quarter.split('-Q').map(Number) as [number, number];
  return new Date(Date.UTC(y, q * 3 + 1, 1)).toISOString().slice(0, 10);
}

/** One item for each taxpayer, account, holding and year with such a sale. */
export function cpiMissingIssues(
  disposals: readonly Disposal[],
  today: IsoDate,
  taxpayerOf: (accountId: string) => string,
  fyOf: (date: IsoDate) => number,
): Issue[] {
  const items = new Map<string, Issue>();
  for (const d of disposals) {
    if (!d.cpiMissing || today < dueFrom(d.cpiMissing)) continue;
    const taxpayerId = taxpayerOf(d.accountId);
    const fy = fyOf(d.disposed);
    const key = `${taxpayerId}|${d.accountId}|${d.assetId}|${fy}`;
    if (items.has(key)) continue;
    const [y, q] = d.cpiMissing.split('-Q').map(Number) as [number, number];
    items.set(key, {
      code: 'cpi_missing',
      activityId: d.atSale ?? d.activityId,
      accountId: d.accountId,
      assetId: d.assetId,
      taxpayerId,
      fy,
      message: `${d.symbol ?? 'A holding'}: the sale on ${d.disposed} (${fyLabel(fy)}) can’t be indexed without the CPI for the ${QUARTER_ENDS[q - 1]} ${y} quarter, so its gain may be too high. The ABS should have published it: check for an add-on update.`,
    });
  }
  return [...items.values()];
}
