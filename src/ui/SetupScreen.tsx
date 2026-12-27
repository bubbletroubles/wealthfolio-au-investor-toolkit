// First setup: whose tax return each account belongs to (design spec, "Taxpayers and filters").
// Shown once, before any figure, whether the add-on is new or was used before it asked.
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@wealthfolio/ui';
import { useState } from 'react';
import { confirmAccounts, matchingLockFor } from '../engine';
import { LocksCard } from './settings/LocksCard';
import { AccountsCard, TaxpayersCard } from './settings/TaxpayersCard';
import type { Props } from './settings/shared';
import { useSaveSettings } from './shared/useSaveSettings';

export function SetupScreen(props: Props) {
  const { adapter, settings, accounts, onSaved } = props;
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const [others, setOthers] = useState(settings.taxpayers.length > 1);
  // A change not confirmed yet, in either card, isn't in the list being agreed to.
  const [moving, setMoving] = useState(false);
  const [editing, setEditing] = useState(false);
  const waiting = moving || editing;
  // A lock refuses a change to its taxpayer's accounts, and Settings, where it is unlocked, isn't
  // open yet.
  const locked = settings.taxpayers.some((t) => matchingLockFor(settings, t.id));
  // Kept once shown, so unlocking doesn't take it away.
  const [showLocks, setShowLocks] = useState(locked);
  if (locked && !showLocks) setShowLocks(true);
  // Changes still being saved. The button stays usable meanwhile (leaving a name's box to press it
  // starts a save), but the list is confirmed only once they are all in it.
  const [saves] = useState(() => new Set<Promise<boolean>>());
  const onSaving = (saved: Promise<boolean>) => {
    saves.add(saved);
    void saved.finally(() => saves.delete(saved));
  };
  const confirm = async () => {
    const worked = await Promise.all(saves);
    // One failed: its card says why, and the list isn't what was meant.
    if (worked.includes(false)) return;
    await save((s) =>
      confirmAccounts(
        s,
        accounts.map((a) => a.id),
      ),
    );
  };
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Whose accounts are these?</CardTitle>
          <CardDescription>
            Each account’s sales and income go in one person’s tax return. Check the list below,
            change any that aren’t right, then confirm. You can change this later in Settings.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex flex-wrap gap-2">
            <Button disabled={waiting} onClick={confirm}>
              Confirm accounts
            </Button>
            {!others && (
              <Button variant="outline" onClick={() => setOthers(true)}>
                Some are someone else’s
              </Button>
            )}
          </div>
          {waiting && (
            <p className="text-muted-foreground text-sm">
              Finish or cancel the change below first.
            </p>
          )}
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        </CardContent>
      </Card>
      {others && <TaxpayersCard {...props} onWaiting={setEditing} onSaving={onSaving} />}
      <AccountsCard {...props} onWaiting={setMoving} onSaving={onSaving} />
      {showLocks && <LocksCard {...props} />}
    </div>
  );
}
