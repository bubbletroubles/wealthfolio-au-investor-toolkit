// First setup: whose tax return each account belongs to (design spec, "Taxpayers and filters").
// Shown once, before any figure, whether the add-on is new or was used before it asked.
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@wealthfolio/ui';
import { useRef, useState } from 'react';
import { confirmAccounts, matchingLockFor } from '../engine';
import { LocksCard } from './settings/LocksCard';
import { AccountsCard, TaxpayersCard } from './settings/TaxpayersCard';
import type { Props } from './settings/shared';
import { useSaveSettings } from './shared/useSaveSettings';

export function SetupScreen(props: Props) {
  const { adapter, settings, accounts, onSaved } = props;
  // The reload after the list is confirmed, which closes this screen.
  const reload = useRef<unknown>(null);
  const { save, error } = useSaveSettings(adapter, settings, () => {
    reload.current = onSaved();
  });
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
  // A change failed to save, so the list may not be what was meant: it can't be confirmed until
  // the user says it is right. A later save doesn't settle it, as it may be of another change.
  const [failed, setFailed] = useState(false);
  // Read after waiting for saves: what has happened since the press, drawn or not.
  const asking = useRef(waiting);
  asking.current = waiting;
  const failedNow = useRef(false);
  const failures = useRef(0);
  const markFailed = (value: boolean) => {
    failedNow.current = value;
    setFailed(value);
  };
  const onSaving = (saved: Promise<boolean>) => {
    saves.add(saved);
    void saved.then((worked) => {
      saves.delete(saved);
      if (worked) return;
      failures.current += 1;
      markFailed(true);
      // Read again, so the list checked is the one stored.
      onSaved();
    });
  };
  // While the list agreed to is saved, it can't be changed: the screen closes after.
  const [confirming, setConfirming] = useState(false);
  // As drawn when the confirmation is saved: what the user has seen.
  const shown = useRef(settings);
  shown.current = settings;
  const owners = (s: typeof settings) =>
    JSON.stringify(
      accounts.map((a) => {
        const id = s.accounts.find((x) => x.accountId === a.id)?.taxpayerId;
        return [id, s.taxpayers.find((t) => t.id === id)?.entity];
      }),
    );
  const confirm = async () => {
    const before = failures.current;
    // Including any started while waiting.
    while (saves.size > 0) await Promise.all(saves);
    // A failure since the press cancels it, even if the list has been said to be right meanwhile.
    if (failures.current !== before || failedNow.current || asking.current) return;
    setConfirming(true);
    const saved = await save((s) => {
      // Changed on another device, or a change here not drawn yet.
      if (owners(s) !== owners(shown.current))
        throw new Error('The list changed meanwhile. Check it, then confirm again.');
      return confirmAccounts(
        s,
        accounts.map((a) => a.id),
      );
    });
    if (!saved) reload.current = onSaved();
    // Usable again if it is still open: the save failed, or another device's settings replaced it.
    await Promise.resolve(reload.current).catch(() => undefined);
    setConfirming(false);
  };
  return (
    <fieldset disabled={confirming} className="min-w-0 space-y-4">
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
            <Button disabled={waiting || failed} onClick={confirm}>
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
          {failed && !waiting && (
            <div className="space-y-2">
              <p className="text-destructive text-sm">
                A change below failed to save. Check the list below, and make the change again if
                it’s missing.
              </p>
              <Button variant="outline" onClick={() => markFailed(false)}>
                The list is right
              </Button>
            </div>
          )}
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        </CardContent>
      </Card>
      {others && <TaxpayersCard {...props} onWaiting={setEditing} onSaving={onSaving} />}
      <AccountsCard {...props} onWaiting={setMoving} onSaving={onSaving} />
      {showLocks && <LocksCard {...props} onSaving={onSaving} />}
    </fieldset>
  );
}
