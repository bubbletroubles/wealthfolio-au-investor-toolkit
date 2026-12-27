// Saving a settings change that affects past sales: the sales are listed by financial year and the
// change confirmed first, since they may already be on a return (design spec, "Matching sales to
// parcels" and "Taxpayers and filters"). Changes that affect none are saved at once.
import { Alert, AlertDescription, Button } from '@wealthfolio/ui';
import { useEffect, useState } from 'react';
import { fyLabel, type SalesByYear, type Settings } from '../../engine';
import { useSaveSettings } from '../shared/useSaveSettings';
import type { Props } from './shared';

export interface Change {
  apply: (s: Settings) => Settings;
  /** The past sales it affects, in the settings given and those it makes. */
  affects: (before: Settings, after: Settings) => SalesByYear;
  /** What is asked, given the sales listed: "3 in FY 2023/24, 1 in FY 2024/25". */
  ask: (sales: string) => string;
  /** On the button that goes ahead. */
  confirm: string;
}

const listed = (r: SalesByYear) => r.map((x) => `${x.sales} in ${fyLabel(x.fy)}`).join(', ');

/** The sales a change affects, listed; null when it is refused (locked). */
function reach(s: Settings, { apply, affects }: Change): string | null {
  let after: Settings;
  try {
    after = apply(s);
  } catch {
    return null;
  }
  return listed(affects(s, after));
}

/** `scope`: what the card is about (its taxpayer); choosing another drops a change that waits. */
export function useConfirmedChange(
  { adapter, settings, onSaved }: Pick<Props, 'adapter' | 'settings' | 'onSaved'>,
  scope = '',
) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const [asked, setPending] = useState<{ change: Change; scope: string } | null>(null);
  // Dropped when another taxpayer is chosen, not kept for coming back to.
  useEffect(() => setPending(null), [scope]);
  const pending = asked?.scope === scope ? asked.change : null;
  // Worked out from the settings as they are now, as another card can change them meanwhile.
  const sales = pending && reach(settings, pending);

  const change = (next: Change) => {
    if (reach(settings, next)) setPending({ change: next, scope });
    else {
      setPending(null);
      // Refused (a locked date): save shows the message the same way as any other error.
      void save(next.apply);
    }
  };
  const confirm = async () => {
    if (!pending) return;
    const saved = await save((s) => {
      // Applied to the settings as saved now: only the sales listed may change.
      if ((reach(s, pending) ?? sales) !== sales)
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
              {sales == null
                ? 'This change can no longer be saved.'
                : sales === ''
                  ? 'This no longer changes any past sale.'
                  : pending.ask(sales)}
            </p>
            <div className="flex gap-2">
              <Button size="sm" onClick={confirm}>
                {pending.confirm}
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
  return { change, notice, save };
}
