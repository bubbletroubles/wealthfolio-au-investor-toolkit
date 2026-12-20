// Settings: locking past sales once a return is lodged (design spec, "Locking past sales").
import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
} from '@wealthfolio/ui';
import { useState } from 'react';
import {
  fyOf,
  fyRange,
  holdingsChangedSinceLock,
  lockMatching,
  matchingLockFor,
  unlockMatching,
} from '../../engine';
import { Field } from '../shared/forms';
import { type Props, useCardTaxpayer } from './shared';
import { useSaveSettings } from '../shared/useSaveSettings';

const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d);

/** "21 Dec 2026", in the user's local time. */
const day = (iso: string) =>
  new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Lock a taxpayer's sales up to a date, so the parcels a lodged return used can't change.
 * Locking again takes the transactions as they are now; unlocking (to amend a return) is
 * confirmed first.
 */
export function LocksCard({
  adapter,
  settings,
  taxpayerId: initialTaxpayer,
  activities,
  today,
  onSaved,
}: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const { taxpayerId, picker } = useCardTaxpayer(settings, initialTaxpayer);
  const lock = matchingLockFor(settings, taxpayerId);
  // The end of the last financial year that has ended: the usual point to lock up to.
  const lastYearEnd = fyRange(fyOf(today) - 1).end;
  const [through, setThrough] = useState(lock?.through ?? lastYearEnd);
  const [confirm, setConfirm] = useState<'unlock' | 'shorten' | null>(null);
  const symbols = new Map(activities.map((a) => [a.assetId, a.symbol ?? a.assetId]));
  const changedNames = [...holdingsChangedSinceLock(settings, taxpayerId, activities)].map(
    (id) => symbols.get(id) ?? id,
  );

  const doLock = async () => {
    const at = new Date().toISOString();
    if (await save((s) => lockMatching(s, taxpayerId, through, at, activities))) setConfirm(null);
  };
  const doUnlock = async () => {
    const at = new Date().toISOString();
    if (await save((s) => unlockMatching(s, taxpayerId, at))) setConfirm(null);
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Locking past sales</CardTitle>
          {picker}
        </div>
        <CardDescription>
          Once you’ve lodged a tax return, lock its sales so the parcels they used can’t change:
          changes to the portfolio default and parcel choices for single sales up to the lock are
          refused. If transactions in the locked period change later, for example when you add past
          ones, those sales are marked Needs review until you check them and lock again.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <p className="text-sm">
          {lock
            ? `Locked up to ${lock.through} (locked on ${day(lock.at)}).`
            : 'Nothing is locked.'}
        </p>
        {changedNames.length > 0 && (
          <Alert variant="warning">
            <AlertDescription>
              Transactions in the locked period changed since the lock for {changedNames.join(', ')}
              . Check those sales, then lock again to accept the changes.
            </AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-44">
            <Field label="Lock sales up to" htmlFor="au-lock-through">
              <Input
                id="au-lock-through"
                type="date"
                value={through}
                onChange={(e) => setThrough(e.target.value)}
              />
            </Field>
          </div>
          <Button
            variant="outline"
            disabled={!isDate(through) || through > today}
            onClick={() => (lock && through < lock.through ? setConfirm('shorten') : void doLock())}
          >
            {lock?.through === through ? 'Lock again' : 'Lock'}
          </Button>
          {lock && (
            <Button variant="ghost" onClick={() => setConfirm('unlock')}>
              Unlock
            </Button>
          )}
        </div>
        {confirm && lock && (
          <Alert variant="warning">
            <AlertDescription className="space-y-2">
              <p>
                {confirm === 'unlock'
                  ? `Unlock sales up to ${lock.through}?`
                  : `Unlock sales from ${through} to ${lock.through}?`}{' '}
                Their parcels can then change, so the capital gains may no longer match a lodged
                return. Do this to amend a return, and lock again once it’s done.
              </p>
              <div className="flex gap-2">
                <Button size="sm" onClick={confirm === 'unlock' ? doUnlock : doLock}>
                  Unlock
                </Button>
                <Button size="sm" variant="outline" onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
              </div>
            </AlertDescription>
          </Alert>
        )}
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}
