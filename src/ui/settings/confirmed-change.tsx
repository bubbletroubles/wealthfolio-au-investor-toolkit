// Saving a settings change that affects past sales: the sales are listed by financial year and the
// change confirmed first, since they may already be on a return (design spec, "Matching sales to
// parcels" and "Taxpayers and filters"). Changes that affect none are saved at once.
import { Alert, AlertDescription, Button } from '@wealthfolio/ui';
import { useEffect, useRef, useState } from 'react';
import { fyLabel, type SalesByYear, type Settings } from '../../engine';
import { useSaveSettings } from '../shared/useSaveSettings';
import type { Props } from './shared';

type Data = Pick<Props, 'activities' | 'chosenSaleIds'>;

export interface Change {
  apply: (s: Settings) => Settings;
  /** The past sales it affects, from the settings given to those it makes, in the data as it is now. */
  affects: (before: Settings, after: Settings, data: Data) => SalesByYear;
  /** What is asked, given the sales listed: "3 in FY 2023/24, 1 in FY 2024/25". */
  ask: (sales: string) => string;
  /** On the button that goes ahead. */
  confirm: string;
}

const listed = (r: SalesByYear) => r.map((x) => `${x.sales} in ${fyLabel(x.fy)}`).join(', ');

/** The sales a change affects, listed; null when it is refused (locked). */
function reach(s: Settings, { apply, affects }: Change, data: Data): string | null {
  let after: Settings;
  try {
    after = apply(s);
  } catch {
    return null;
  }
  return listed(affects(s, after, data));
}

/** `scope`: what the card is about (its taxpayer); choosing another drops a change that waits.
 * `onSaving`: given each save as it starts, which resolves to whether it worked. */
export function useConfirmedChange(
  data: Pick<Props, 'adapter' | 'settings' | 'onSaved'> & Data,
  scope = '',
  onSaving?: (saved: Promise<boolean>) => void,
) {
  const { adapter, settings, onSaved } = data;
  const reload = useRef<unknown>(null);
  const { save: saveNow, error } = useSaveSettings(adapter, settings, () => {
    reload.current = onSaved();
  });
  // Saves not finished yet: one could still fail, and what it changes isn't on screen.
  const [saving, setSaving] = useState(0);
  const save: typeof saveNow = (update) => {
    setSaving((n) => n + 1);
    const saved = saveNow(update).finally(() => setSaving((n) => n - 1));
    onSaving?.(saved);
    return saved;
  };
  const [asked, setPending] = useState<{ change: Change; scope: string } | null>(null);
  // Dropped when another taxpayer is chosen, not kept for coming back to.
  useEffect(() => setPending(null), [scope]);
  const pending = asked?.scope === scope ? asked.change : null;
  // Worked out from the settings and transactions as they are now: either can change meanwhile.
  const sales = pending && reach(settings, pending, data);

  // For a save that waits its turn: transactions can arrive meanwhile.
  const latest = useRef(data);
  latest.current = data;
  // Until a change is saved and the screen shows it.
  const [changing, setChanging] = useState(0);
  /** Save it, applied to the settings as stored now, if the sales it affects are those shown. */
  const saveIf = async (next: Change, shown: string | null) => {
    let differs = false;
    setChanging((n) => n + 1);
    const saved = await save((s) => {
      const now = reach(s, next, latest.current);
      differs = now != null && now !== (shown ?? '');
      if (differs)
        throw new Error('The past sales this changes are different now. Check them and try again.');
      return next.apply(s);
    });
    // Another change may have been asked about meanwhile: it keeps its question.
    if (saved) setPending((p) => (p?.change === next ? null : p));
    else if (differs) {
      // Ask about the sales it affects now: reload the settings this screen is behind on.
      setPending((p) => (p && p.change !== next ? p : { change: next, scope }));
      reload.current = onSaved();
    }
    await Promise.resolve(reload.current).catch(() => undefined);
    setChanging((n) => n - 1);
  };
  const change = (next: Change) => {
    const shown = reach(settings, next, data);
    if (shown) return setPending({ change: next, scope });
    setPending(null);
    // Refused (a locked date): save shows the message the same way as any other error.
    void saveIf(next, shown);
  };
  const confirm = () => pending && void saveIf(pending, sales);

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
  return { change, notice, save, waiting: pending != null || changing > 0, saving: saving > 0 };
}
