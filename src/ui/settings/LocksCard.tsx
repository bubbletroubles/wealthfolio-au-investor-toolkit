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
import { useEffect, useState } from 'react';
import {
  fyOf,
  fyRange,
  holdingsChangedSinceLock,
  lockMatching,
  matchingLockFor,
  salesChangedSinceLock,
  type Settings,
  unlockMatching,
} from '../../engine';
import { DateField, isDate } from '../shared/DateField';
import { type Props, useCardTaxpayer } from './shared';
import { InView, SaveError } from '../shared/RowNotice';
import { useSaveSettings } from '../shared/useSaveSettings';

/** The settings that decide which parcels a sale uses (Settings → matching and taxpayers). */
const matchingInputs = (s: Settings) =>
  JSON.stringify([s.matchingDefaults ?? [], s.holdingMatching ?? [], s.taxpayers, s.accounts]);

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
  openingParcels,
  disposals,
  fyStart,
  today,
  onSaved,
  onSaving,
}: Props & {
  /** Given each save as it starts, which resolves to whether it worked (the setup screen). */
  onSaving?: (saved: Promise<boolean>) => void;
}) {
  const { save: saveNow, error } = useSaveSettings(adapter, settings, onSaved);
  const save: typeof saveNow = (update) => {
    const saved = saveNow(update);
    onSaving?.(saved);
    return saved;
  };
  const { taxpayerId, picker } = useCardTaxpayer(settings, initialTaxpayer);
  const lock = matchingLockFor(settings, taxpayerId);
  // The end of the last financial year that has ended: the usual point to lock up to.
  const lastYearEnd = fyRange(fyOf(today) - 1).end;
  const [through, setThrough] = useState(lock?.through ?? lastYearEnd);
  // A confirmation is for the taxpayer, lock and date it was asked about: choosing another
  // taxpayer, or the lock changing meanwhile, drops it.
  const [asked, setConfirm] = useState<{
    kind: 'unlock' | 'shorten';
    taxpayerId: string;
    lockAt: string;
    through: string;
  } | null>(null);
  useEffect(() => setConfirm(null), [taxpayerId]);
  const confirm =
    asked && lock && asked.taxpayerId === taxpayerId && asked.lockAt === lock.at ? asked : null;
  const ask = (kind: 'unlock' | 'shorten') =>
    lock && setConfirm({ kind, taxpayerId, lockAt: lock.at, through });
  const symbols = new Map(activities.map((a) => [a.assetId, a.symbol ?? a.assetId]));
  const changedNames = [
    ...new Set([
      ...holdingsChangedSinceLock(settings, taxpayerId, activities, openingParcels),
      ...salesChangedSinceLock(settings, taxpayerId, disposals, (d) => fyOf(d, fyStart)).keys(),
    ]),
  ].map((id) => symbols.get(id) ?? id);
  const validDate = (d: string) => isDate(d) && d <= today;
  const name = settings.taxpayers.find((t) => t.id === taxpayerId)?.name ?? 'this taxpayer';

  // Saves are queued and applied to the settings as stored then: each change is refused if
  // the lock it was asked about (`expected`, its `at`) has changed meanwhile.
  const sameLock = (s: Settings, who: string, expected: string | null) => {
    if ((matchingLockFor(s, who)?.at ?? null) !== expected)
      throw new Error('The lock changed meanwhile. Check it and try again.');
  };
  const doLock = async (to: string, who: string, expected: string | null) => {
    // Checked here too: the confirmation's button saves without the form's checks.
    if (!validDate(to)) return;
    const at = new Date().toISOString();
    const ok = await save((s) => {
      sameLock(s, who, expected);
      // The sales recorded were worked out from the settings this card was drawn with: a
      // change to how parcels are matched since then (a save just before) makes them stale.
      if (matchingInputs(s) !== matchingInputs(settings))
        throw new Error(
          'The parcels changed meanwhile. Wait for the figures to update, then lock.',
        );
      return lockMatching(s, who, to, at, activities, {
        openings: openingParcels,
        disposals,
        fyOf: (d) => fyOf(d, fyStart),
      });
    });
    if (ok) setConfirm(null);
  };
  const doUnlock = async (who: string, expected: string) => {
    const at = new Date().toISOString();
    const ok = await save((s) => {
      sameLock(s, who, expected);
      return unlockMatching(s, who, at);
    });
    if (ok) setConfirm(null);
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
          changes to default methods and parcel choices for single sales up to the lock are refused.
          If transactions in the locked period change later, for example when you add past ones, or
          the parcels a locked sale uses change for any other reason, those sales are marked Needs
          review until you check them and lock again.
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
              Sales in the locked period changed since the lock for {changedNames.join(', ')}: their
              transactions, or the parcels they use. Check those sales, then lock again to accept
              the changes.
            </AlertDescription>
          </Alert>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-44">
            <DateField label="Lock sales up to" value={through} onChange={setThrough} />
          </div>
          <Button
            variant="outline"
            disabled={!validDate(through)}
            onClick={() =>
              lock && through < lock.through
                ? ask('shorten')
                : void doLock(through, taxpayerId, lock?.at ?? null)
            }
          >
            {lock?.through === through ? 'Lock again' : 'Lock'}
          </Button>
          {lock && (
            <Button variant="ghost" onClick={() => ask('unlock')}>
              Unlock
            </Button>
          )}
        </div>
        {confirm && lock && (
          <InView on={confirm}>
            <Alert variant="warning">
              <AlertDescription className="space-y-2">
                <p>
                  {confirm.kind === 'unlock'
                    ? `Unlock ${name}'s sales up to ${lock.through}?`
                    : `Unlock ${name}'s sales from ${confirm.through} to ${lock.through}?`}{' '}
                  Their parcels can then change, so the capital gains may no longer match a lodged
                  return. Do this to amend a return, and lock again once it’s done.
                </p>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={() =>
                      confirm.kind === 'unlock'
                        ? doUnlock(confirm.taxpayerId, confirm.lockAt)
                        : doLock(confirm.through, confirm.taxpayerId, confirm.lockAt)
                    }
                  >
                    Unlock
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setConfirm(null)}>
                    Cancel
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          </InView>
        )}
        {error && <SaveError error={error} />}
      </CardContent>
    </Card>
  );
}
