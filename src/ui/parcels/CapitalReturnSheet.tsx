// The record date of a return of capital, which decides the units it was paid on (design spec,
// "Returns of capital").
import { Button, Sheet, SheetDescription, SheetTitle } from '@wealthfolio/ui';
import { useState } from 'react';
import {
  activityFingerprint,
  distributionDatesProblem,
  type DividendAnnotation,
  fyOf,
  type TaxActivity,
  unitsChangedNear,
  withDistributionDates,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money } from '../shared/bits';
import { DateField, dateOk, isDate } from '../shared/DateField';
import { ExDateHelp } from '../shared/ExDateHelp';
import {
  SideSheetBody,
  SideSheetContent,
  SideSheetFooter,
  SideSheetHeader,
} from '../shared/SheetLayout';

export function CapitalReturnSheet({
  adapter,
  activity,
  existing,
  activities,
  accountName,
  fyStart,
  onClose,
  onSaved,
}: {
  adapter: DataAdapter;
  activity: TaxActivity;
  existing: DividendAnnotation | undefined;
  /** The activities the parcels are built from, to see whether units changed near the date. */
  activities: TaxActivity[];
  accountName: string;
  fyStart: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [recordDate, setRecordDate] = useState(existing?.recordDate ?? '');
  const [exDate, setExDate] = useState(existing?.exDate ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const problem =
    dateOk(recordDate) && dateOk(exDate)
      ? distributionDatesProblem(activity.date, { recordDate, exDate })
      : null;
  const changedNear =
    isDate(recordDate) &&
    unitsChangedNear(
      { activities },
      { accountId: activity.accountId, assetId: activity.assetId ?? '' },
      recordDate,
    );
  // Only asked for when it matters, but one already saved can always be seen and cleared.
  const showExDate = changedNear || exDate !== '';
  const ok = isDate(recordDate) && dateOk(exDate) && problem == null;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await adapter.store.updateDividend(activity.id, fyOf(activity.date, fyStart), (saved) => ({
        ...withDistributionDates(saved, activity, { recordDate, exDate }),
        // Saved with another payment while it was a dividend: a return of capital is never part of one.
        pairedWith: undefined,
        // Checked against the payment on this sheet, so they are its details as it is now.
        fingerprint: activityFingerprint(activity),
      }));
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SideSheetContent>
        <SideSheetHeader>
          <SheetTitle>
            {activity.symbol ?? 'Holding'} · return of capital paid {activity.date}
          </SheetTitle>
          <SheetDescription>
            <Money value={Math.abs(activity.amount ?? 0)} /> in {accountName}. It isn’t income: it
            lowers the cost base of the units you held at the record date.
          </SheetDescription>
        </SideSheetHeader>
        <SideSheetBody>
          <DateField
            label="Record date"
            value={recordDate}
            onChange={setRecordDate}
            needed={recordDate === ''}
            invalid={problem != null}
            help="From the payment advice. Units bought after it get no share. Units sold between it and the payment make a separate capital gain."
          />
          {showExDate && (
            <DateField
              label="Ex-date"
              value={exDate}
              onChange={setExDate}
              needed={changedNear && exDate === ''}
              invalid={problem != null}
              help={
                changedNear ? (
                  <ExDateHelp recordDate={recordDate} exDate={exDate} onUse={setExDate} />
                ) : (
                  'The first day a buyer doesn’t get this payment. Your units didn’t change just before the record date, so it isn’t needed.'
                )
              }
            />
          )}
          <p className="text-muted-foreground text-sm">
            Check the company’s ATO class ruling, if there is one, for how much of the payment is
            capital. Demergers, buy-backs and payments from a liquidator have their own rules.
          </p>
          {problem && <p className="text-destructive text-sm">{problem}</p>}
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        </SideSheetBody>
        <SideSheetFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={() => void save()} disabled={!ok || saving}>
            Save
          </Button>
        </SideSheetFooter>
      </SideSheetContent>
    </Sheet>
  );
}
