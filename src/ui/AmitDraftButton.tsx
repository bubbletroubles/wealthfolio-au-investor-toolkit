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
import type { StatementResult } from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import { Money } from './bits';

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
  size = 'sm',
}: {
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
  const drafts = statement.amitDrafts;
  if (drafts.length === 0) return null;

  const create = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const d of drafts) await adapter.createAmitDraft(d);
      setOpen(false);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button variant="outline" size={size} onClick={() => setOpen(true)}>
        Draft cost base change
      </Button>
      {open && (
        <AlertDialog open onOpenChange={(o) => !o && !busy && setOpen(false)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Add a draft activity to Wealthfolio?</AlertDialogTitle>
              <AlertDialogDescription render={<div className="space-y-3 text-left" />}>
                <p>
                  Your annual tax statement changes the cost base of {symbol} in {accountName}. This adds it to Wealthfolio as a
                  draft:
                </p>
                <ul className="space-y-1">
                  {drafts.map((d) => (
                    <li key={d.side} className="text-foreground">
                      {WHAT[d.subtype]} · <Money value={d.amount} /> · {d.date}
                    </li>
                  ))}
                </ul>
                <p>
                  A draft doesn’t count anywhere until you approve it on Wealthfolio’s Activities page. Nothing else in Wealthfolio
                  is changed.
                </p>
              </AlertDialogDescription>
            </AlertDialogHeader>
            {error && <p className="text-destructive text-sm">Could not create the draft: {error}</p>}
            <AlertDialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button disabled={busy} onClick={create}>
                Add draft
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}
