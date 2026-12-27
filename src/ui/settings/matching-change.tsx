// A change of default method, shared by the portfolio default and the methods for single holdings:
// one that re-matches past sales is confirmed first (confirmed-change.tsx).
import {
  fyOf,
  MATCHING_METHODS,
  METHOD_LABEL,
  METHOD_TEXT,
  salesRematched,
  type Settings,
} from '../../engine';
import { useConfirmedChange } from './confirmed-change';
import type { Props } from './shared';

export const METHOD_OPTIONS = MATCHING_METHODS.map((m) => ({
  value: m,
  label: METHOD_TEXT[METHOD_LABEL[m]],
}));

export function useMatchingChange(
  props: Pick<Props, 'adapter' | 'settings' | 'activities' | 'chosenSaleIds' | 'onSaved'>,
  taxpayerId: string,
) {
  const { change, noticeAt, noticeElsewhere, valueAt } = useConfirmedChange(props, taxpayerId);
  return {
    noticeAt,
    noticeElsewhere,
    valueAt,
    /** `at`: the row it was made in, `value` the method chosen there and `saved` the one it has. */
    change: (edit: (s: Settings) => Settings, at = '', value?: string, saved?: string) =>
      change({
        at,
        value,
        saved,
        apply: (s) => {
          if (!s.taxpayers.some((t) => t.id === taxpayerId))
            throw new Error('This taxpayer no longer exists. Choose a taxpayer and try again.');
          return edit(s);
        },
        affects: (before, after, { activities, chosenSaleIds }) =>
          salesRematched(before, after, taxpayerId, activities, chosenSaleIds, (d) => fyOf(d)),
        ask: (sales) =>
          `This changes the parcels used by past sales: ${sales}. If a return with these sales is already lodged, its capital gains would no longer match it. Lock lodged years below so they can’t change.`,
        confirm: 'Change them',
      }),
  };
}
