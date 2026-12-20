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
import type { DataAdapter } from '../sdk/adapter';
import { DISCLAIMER_TITLE, DISCLAIMER_VERSION, DisclaimerParagraphs } from './shared/bits';

/**
 * First-run acknowledgement (design spec, "Disclaimer placement"; CLAUDE.md, "Not
 * tax advice"). Figures stay hidden until it is accepted.
 */
export function FirstRunDialog({
  adapter,
  onAccepted,
}: {
  adapter: DataAdapter;
  onAccepted: () => void;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = async () => {
    setSaving(true);
    setError(null);
    try {
      await adapter.store.saveAck({
        acceptedAt: new Date().toISOString(),
        textVersion: DISCLAIMER_VERSION,
      });
      onAccepted();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  return (
    <AlertDialog open>
      {/* Wider on larger screens so a short landscape window needs less scrolling. */}
      <AlertDialogContent className="sm:max-w-2xl lg:max-w-3xl">
        <AlertDialogHeader>
          <AlertDialogTitle>{DISCLAIMER_TITLE}</AlertDialogTitle>
          <AlertDialogDescription render={<div className="space-y-2 text-start" />}>
            <DisclaimerParagraphs />
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        <AlertDialogFooter>
          <Button disabled={saving} onClick={accept}>
            I agree
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
