import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Checkbox,
  Label,
} from '@wealthfolio/ui';
import { useState } from 'react';
import type { DataAdapter } from '../sdk/adapter';
import { DISCLAIMER_VERSION, DisclaimerParagraphs } from './bits';

/**
 * First-run acknowledgement (design spec, "Disclaimer placement"; CLAUDE.md, "Not
 * tax advice"). Figures stay hidden until it is accepted.
 */
export function FirstRunDialog({ adapter, onAccepted }: { adapter: DataAdapter; onAccepted: () => void }) {
  const [understood, setUnderstood] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const accept = async () => {
    setSaving(true);
    setError(null);
    try {
      await adapter.store.saveAck({ acceptedAt: new Date().toISOString(), textVersion: DISCLAIMER_VERSION });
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
          <AlertDialogTitle>Before you start: not tax advice</AlertDialogTitle>
          <AlertDialogDescription render={<div className="space-y-2 text-left" />}>
            <DisclaimerParagraphs />
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="flex items-start gap-2">
          <Checkbox id="au-tax-understood" checked={understood} onCheckedChange={(v) => setUnderstood(v === true)} />
          <Label htmlFor="au-tax-understood" className="leading-snug">
            I understand this is a calculation aid and I will check figures before I lodge.
          </Label>
        </div>
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        <AlertDialogFooter>
          <Button disabled={!understood || saving} onClick={accept}>
            Continue
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
