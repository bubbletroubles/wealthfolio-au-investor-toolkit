// Saving a change of default method: one that re-matches past sales is listed and confirmed first,
// since they may already be on a return (design spec, "Matching sales to parcels"). Shared by the
// portfolio default and the methods for single holdings.
import { Alert, AlertDescription, Button } from '@wealthfolio/ui';
import { useEffect, useState } from 'react';
import {
  fyLabel,
  fyOf,
  MATCHING_METHODS,
  METHOD_LABEL,
  METHOD_TEXT,
  salesRematched,
  type Settings,
} from '../../engine';
import { useSaveSettings } from '../shared/useSaveSettings';
import type { Props } from './shared';

export const METHOD_OPTIONS = MATCHING_METHODS.map((m) => ({
  value: m,
  label: METHOD_TEXT[METHOD_LABEL[m]],
}));

/** "3 in FY 2023/24, 1 in FY 2024/25". */
const listed = (r: { fy: number; sales: number }[]) =>
  r.map((x) => `${x.sales} in ${fyLabel(x.fy)}`).join(', ');

/** A change waiting for the user to confirm, because it re-matches sales already made. */
interface Pending {
  apply: (s: Settings) => Settings;
  /** The taxpayer it was asked for: choosing another drops it. */
  taxpayerId: string;
}

export function useMatchingChange(
  {
    adapter,
    settings,
    activities,
    chosenSaleIds,
    onSaved,
  }: Pick<Props, 'adapter' | 'settings' | 'activities' | 'chosenSaleIds' | 'onSaved'>,
  taxpayerId: string,
) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const [asked, setPending] = useState<Pending | null>(null);
  // Dropped when another taxpayer is chosen, not kept for coming back to.
  useEffect(() => setPending(null), [taxpayerId]);
  const pending = asked?.taxpayerId === taxpayerId ? asked : null;

  /** The past sales a change re-matches in these settings; null when it is refused (locked). */
  const reach = (s: Settings, apply: Pending['apply']): string | null => {
    let next: Settings;
    try {
      next = apply(s);
    } catch {
      return null;
    }
    return listed(salesRematched(s, next, taxpayerId, activities, chosenSaleIds, (d) => fyOf(d)));
  };

  // Worked out from the settings as they are now, as the other card can change them meanwhile.
  const reaches = pending && reach(settings, pending.apply);

  // Saved at once unless past sales would use other parcels: those are listed first.
  const change = (edit: (s: Settings) => Settings) => {
    const apply = (s: Settings) => {
      if (!s.taxpayers.some((t) => t.id === taxpayerId))
        throw new Error('This taxpayer no longer exists. Choose a taxpayer and try again.');
      return edit(s);
    };
    // Refused (a locked date): save shows the message the same way as any other error.
    if (reach(settings, apply)) setPending({ apply, taxpayerId });
    else void save(apply);
  };
  const confirm = async () => {
    if (!pending) return;
    const shown = reaches;
    const saved = await save((s) => {
      // Applied to the settings as saved now: only the sales listed may change.
      if ((reach(s, pending.apply) ?? shown) !== shown)
        throw new Error('The past sales this changes are different now. Check them and try again.');
      return pending.apply(s);
    });
    if (saved) setPending(null);
  };

  const notice = (
    <>
      {pending && (
        <Alert variant="warning">
          <AlertDescription className="space-y-2">
            <p>
              {reaches
                ? `This changes the parcels used by past sales: ${reaches}. If a return with these sales is already lodged, its capital gains would no longer match it. Lock lodged years below so they can’t change.`
                : 'This no longer changes the parcels used by any past sale.'}
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={confirm}>
                Change them
              </Button>
              <Button size="sm" variant="outline" onClick={() => setPending(null)}>
                Cancel
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
      {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
    </>
  );
  return { change, notice };
}
