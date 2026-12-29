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
import type { DistributionAnnotation, Issue } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money } from './bits';

/**
 * "This entry is something else": the add-on leaves it alone and stops asking about it, until it
 * changes in Wealthfolio (design spec, "Entries no statement matches"). Confirms first, as
 * keeping the old entry of a corrected statement would count its change twice.
 */
export function KeepEntryButton({
  adapter,
  issue,
  onDone,
}: {
  adapter: DataAdapter;
  issue: Issue;
  onDone: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { activityId, entryFingerprint } = issue;
  if (!activityId || entryFingerprint == null) return null;

  const keep = async () => {
    setBusy(true);
    setError(null);
    try {
      await adapter.store.rememberAdjustments({ [activityId]: { kept: entryFingerprint } });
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
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        It’s something else
      </Button>
      {open && (
        <AlertDialog open onOpenChange={(o) => !o && !busy && setOpen(false)}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Keep this entry as a separate change?</AlertDialogTitle>
              <AlertDialogDescription render={<div className="space-y-3 text-start" />}>
                <p>Wealthfolio has {issue.entry}.</p>
                {issue.annotationKey != null ? (
                  <>
                    <p>Keep it only if it did not come from your annual tax statement.</p>
                    <p>
                      If it is an old tax statement figure, or part of the new one, edit or delete
                      this entry instead. If you keep it, the new statement figure is added on top
                      and the amount is counted twice.
                    </p>
                  </>
                ) : (
                  <>
                    <p>Keep it only if it did not come from an annual tax statement.</p>
                    <p>
                      If it is a tax statement figure, delete this entry, or enter that statement in
                      this add-on instead. If you keep it, it stays in the cost base and you are not
                      asked about it again unless it changes.
                    </p>
                  </>
                )}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
            <AlertDialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button disabled={busy} onClick={keep}>
                Keep it
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </>
  );
}

/** A statement's entries that don't match it, each beside what the statement says. */
export function LeftOverEntries({
  adapter,
  entries,
  statement: { amit },
  onDone,
}: {
  adapter: DataAdapter;
  entries: Issue[];
  statement: DistributionAnnotation;
  onDone: () => void;
}) {
  return (
    <div className="space-y-2 text-sm">
      {entries.map((i) => (
        <div key={i.activityId} className="space-y-1">
          <p>Wealthfolio has {i.entry}.</p>
          <p className="text-muted-foreground">
            The statement says{' '}
            {amit.excess ? (
              <>
                <Money value={amit.excess} /> excess
              </>
            ) : null}
            {amit.excess && amit.shortfall ? ' and ' : null}
            {amit.shortfall ? (
              <>
                <Money value={amit.shortfall} /> shortfall
              </>
            ) : null}
            {!amit.excess && !amit.shortfall && 'no change'}.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void adapter.openActivity(i.activityId!)}
            >
              Open in Wealthfolio
            </Button>
            <KeepEntryButton adapter={adapter} issue={i} onDone={onDone} />
          </div>
        </div>
      ))}
    </div>
  );
}
