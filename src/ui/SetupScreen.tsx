// First setup: whose tax return each account belongs to (design spec, "Taxpayers and filters").
// Shown once, before any figure, whether the add-on is new or was used before it asked.
import { Button, Card, CardContent, CardDescription, CardHeader, CardTitle } from '@wealthfolio/ui';
import { useRef, useState } from 'react';
import { confirmAccounts, matchingLockFor } from '../engine';
import { LocksCard } from './settings/LocksCard';
import { AccountsCard, TaxpayersCard } from './settings/TaxpayersCard';
import type { Props } from './settings/shared';
import { useSaveSettings } from './shared/useSaveSettings';

/** The cards whose changes the list depends on. */
type ListCard = 'taxpayers' | 'accounts';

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
  // The cards with a change that failed to save: the list isn't what was meant, so it can't be
  // confirmed until the change is made again or the list is kept as it is.
  const [failed, setFailed] = useState<ListCard[]>([]);
  // Read after waiting for saves: what has happened since the press, drawn or not.
  const asking = useRef(waiting);
  asking.current = waiting;
  const failedNow = useRef<ListCard[]>([]);
  const markFailed = (cards: ListCard[]) => {
    failedNow.current = cards;
    setFailed(cards);
  };
  const onSaving = (card: ListCard) => (saved: Promise<boolean>) => {
    // Only a save started after the failure makes up for it, not one already on its way.
    const retry = failedNow.current.includes(card);
    saves.add(saved);
    void saved.then((worked) => {
      saves.delete(saved);
      const others = failedNow.current.filter((c) => c !== card);
      if (!worked) markFailed([...others, card]);
      else if (retry) markFailed(others);
    });
  };
  const confirm = async () => {
    // Including any started while waiting.
    while (saves.size > 0) await Promise.all(saves);
    if (failedNow.current.length > 0 || asking.current) return;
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
            <Button disabled={waiting || failed.length > 0} onClick={confirm}>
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
          {failed.length > 0 && !waiting && (
            <div className="space-y-2">
              <p className="text-destructive text-sm">
                A change below wasn’t saved. Make it again, or keep the list as it is.
              </p>
              <Button variant="outline" onClick={() => markFailed([])}>
                Keep the list as it is
              </Button>
            </div>
          )}
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        </CardContent>
      </Card>
      {others && (
        <TaxpayersCard {...props} onWaiting={setEditing} onSaving={onSaving('taxpayers')} />
      )}
      <AccountsCard {...props} onWaiting={setMoving} onSaving={onSaving('accounts')} />
      {showLocks && <LocksCard {...props} />}
    </div>
  );
}
