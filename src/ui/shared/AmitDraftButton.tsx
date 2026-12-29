import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
} from '@wealthfolio/ui';
import { useState } from 'react';
import type { StatementResult } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money } from './bits';

/**
 * Changes created in the last minute, by statement key, side and amount. Hides
 * the button until the refreshed figures show the new activity, so a second
 * click can't create it again.
 */
const recentlyCreated = new Map<string, number>();
const RECENT_MS = 60_000;
const createdKey = (statementKey: string, d: { side: string; amount: number }) =>
  `${statementKey}|${d.side}|${d.amount}`;
const wasJustCreated = (k: string) => {
  const at = recentlyCreated.get(k);
  return at != null && Date.now() - at < RECENT_MS;
};

/** Tests only: clear the record of recently created changes. */
export const forgetRecentlyCreated = () => recentlyCreated.clear();

const WHAT = {
  NOTIONAL_DISTRIBUTION: 'Adjustment · Notional distribution (raises the cost base)',
  RETURN_OF_CAPITAL: 'Adjustment · Return of capital (lowers the cost base)',
} as const;

/**
 * Offers the DRAFT ADJUSTMENT activities a statement's AMIT cost base net amount
 * needs (design spec, "AMMA statements"). Confirms first; the drafts count only
 * once the user approves them in Wealthfolio's Activities page.
 */
export function AmitDraftButton({
  adapter,
  statement,
  accountName,
  symbol,
  onDone,
  posted = false,
  size = 'sm',
}: {
  /** Save as posted instead of draft (Settings → Adding to Wealthfolio). */
  posted?: boolean;
  adapter: DataAdapter;
  statement: StatementResult;
  accountName: string;
  symbol: string;
  onDone: () => void;
  size?: 'sm' | 'default';
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const drafts = statement.amitDrafts.filter((d) => !wasJustCreated(createdKey(statement.key, d)));
  if (drafts.length === 0) return null;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const d of drafts) {
        const made = await adapter.createAmitDraft(d, posted ? 'posted' : 'draft');
        recentlyCreated.set(createdKey(statement.key, d), Date.now());
        // Added already: its comment identifies it even if this save fails.
        if (made)
          await adapter.store
            .rememberAdjustments({
              [made.id]: { made: true, ref: made.ref, fy: statement.statement.fy },
            })
            .catch(() => undefined);
      }
      setOpen(false);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      // Recalculate: anything created before the failure is then no longer offered.
      onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="outline" size={size} disabled={busy} onClick={() => setOpen(true)}>
        {posted ? 'Add cost base change' : 'Draft cost base change'}
      </Button>
      {open && (
        <AlertDialog open onOpenChange={(o) => !o && !busy && setOpen(false)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>
                {posted
                  ? 'Add an activity to Wealthfolio?'
                  : 'Add a draft activity to Wealthfolio?'}
              </AlertDialogTitle>
              <AlertDialogDescription render={<div className="space-y-3 text-start" />}>
                <p>
                  Your annual tax statement changes the cost base of {symbol} in {accountName}. This
                  adds it to Wealthfolio
                  {posted ? ':' : ' as a draft:'}
                </p>
                <ul className="space-y-1">
                  {drafts.map((d) => (
                    <li key={d.side} className="text-foreground">
                      {WHAT[d.subtype]} · <Money value={d.amount} /> · {d.date}
                    </li>
                  ))}
                </ul>
                <p>
                  {posted
                    ? 'It counts straight away in Wealthfolio and here. You can edit or delete it on Wealthfolio’s Activities page.'
                    : 'A draft doesn’t count anywhere until you approve it on Wealthfolio’s Activities page.'}{' '}
                  Nothing else in Wealthfolio is changed. You can choose drafts or straight in under
                  Settings → Adding to Wealthfolio.
                </p>
              </AlertDialogDescription>
            </AlertDialogHeader>
            {error && (
              <p className="text-destructive text-sm">Could not create the draft: {error}</p>
            )}
            <AlertDialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button disabled={busy} onClick={create}>
                {posted ? 'Add' : 'Add draft'}
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
