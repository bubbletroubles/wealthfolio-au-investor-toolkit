// The payments an annual tax statement covers, ticked in its editor, with their record dates when
// the statement's cost base change needs them (design spec, "AMMA statements").
import { Card, CardContent, CardHeader, CardTitle, Checkbox, Label } from '@wealthfolio/ui';
import type { Dispatch, SetStateAction } from 'react';
import {
  type DividendAnnotation,
  fingerprintMatches,
  fyLabel,
  type TaxActivity,
  unitsChangedNear,
} from '../../engine';
import { Money, StatusChip } from '../shared/bits';
import { DateBox, dateOk } from '../shared/DateField';
import { ExDateHelp } from '../shared/ExDateHelp';

/** A payment's dates as typed: YYYY-MM-DD, or blank. */
export interface PaymentDates {
  recordDate: string;
  exDate: string;
}

interface DateEntry {
  /** Units changed during the year, so every payment needs its record date. */
  needed: boolean;
  /** Payments needing one: the ticked ones, and others that count in this year anyway. */
  payments: TaxActivity[];
  /** Those with boxes: the same, and one a date typed here has moved to another year. */
  shown: TaxActivity[];
  /** The year a payment's own dates, as typed, put it in. */
  yearOf: (a: TaxActivity) => number;
  activities: TaxActivity[];
  of: (activityId: string) => PaymentDates;
  set: (activityId: string, dates: PaymentDates) => void;
  /** Why a payment's dates can't be right, or null. */
  problem: (a: TaxActivity) => string | null;
  annotations: Map<string, DividendAnnotation>;
}

/** Units changed just before a payment's record date, so its ex-date is needed too. */
const needsExDate = (a: TaxActivity, entry: DateEntry) =>
  unitsChangedNear(
    { activities: entry.activities },
    { accountId: a.accountId, assetId: a.assetId ?? '' },
    entry.of(a.id).recordDate,
  );

/** Every date needed is entered and could be right. With no payments there are none to share by. */
const allEntered = (entry: DateEntry) =>
  entry.payments.length > 0 &&
  entry.payments.every((a) => {
    const d = entry.of(a.id);
    return (
      d.recordDate !== '' && entry.problem(a) == null && (d.exDate !== '' || !needsExDate(a, entry))
    );
  });

export function StatementPayments({
  symbol,
  fy,
  candidates,
  selected,
  onSelect,
  dates,
}: {
  symbol: string;
  fy: number;
  /** Payments for the holding in the account, near the statement's year. */
  candidates: TaxActivity[];
  selected: Set<string>;
  onSelect: Dispatch<SetStateAction<Set<string>>>;
  /** Only while the statement has a cost base change to share between parcels. */
  dates?: DateEntry;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Payments this statement covers</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-muted-foreground text-xs">
          Usually four quarterly payments, the last paid in July after the year ends. Ticked ones
          count in {fyLabel(fy)}.
        </p>
        {dates &&
          (!dates.needed ? (
            <p className="text-muted-foreground text-xs">
              No record dates needed: you held the same units all through {fyLabel(fy)}, so the cost
              base change is shared the same way whatever the dates were.
            </p>
          ) : allEntered(dates) ? (
            <p className="text-muted-foreground text-xs">
              Your units changed during {fyLabel(fy)}, so these record dates are used to share the
              cost base change between your parcels.
            </p>
          ) : (
            <p className="text-xs">
              Your units changed during {fyLabel(fy)}, so the cost base change is shared between
              your parcels by the units held at each record date. Enter the record date from each
              payment advice. You can save without them, but the cost base change stays{' '}
              <StatusChip status="needs_review" /> until they are entered.
            </p>
          ))}
        {candidates.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No payments from {symbol} in this account near this year.
          </p>
        ) : (
          candidates.map((a) => (
            <div key={a.id} className="space-y-2">
              <div className="flex items-center gap-2 text-sm">
                <Checkbox
                  id={`au-st-p-${a.id}`}
                  checked={selected.has(a.id)}
                  onCheckedChange={(v) =>
                    onSelect((cur) => {
                      const next = new Set(cur);
                      if (v === true) next.add(a.id);
                      else next.delete(a.id);
                      return next;
                    })
                  }
                />
                <Label htmlFor={`au-st-p-${a.id}`} className="font-normal">
                  Paid {a.date} · <Money value={Math.abs(a.amount ?? 0)} />
                </Label>
              </div>
              {dates?.needed && dates.shown.includes(a) && (
                <>
                  {!selected.has(a.id) && (
                    <p className="text-muted-foreground text-xs">
                      {dates.payments.includes(a)
                        ? `Not ticked, but by its own dates it counts in ${fyLabel(fy)}, so its record date is needed too.`
                        : `By these dates it counts in ${fyLabel(dates.yearOf(a))}, so this statement doesn’t use them. Tick it if the statement covers it.`}
                    </p>
                  )}
                  <Dates payment={a} entry={dates} />
                </>
              )}
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}

/** One payment's record date, and its ex-date when units changed just before it. */
function Dates({ payment: a, entry }: { payment: TaxActivity; entry: DateEntry }) {
  const d = entry.of(a.id);
  // An unfinished date, or an unlikely year, says so under its own box.
  const problem = dateOk(d.recordDate) && dateOk(d.exDate) ? entry.problem(a) : null;
  const saved = entry.annotations.get(a.id);
  const near = needsExDate(a, entry);
  const input = (key: keyof PaymentDates, label: string) => (
    <div className="space-y-1">
      <Label aria-hidden className="text-xs">
        {label}
      </Label>
      <DateBox
        label={`${label}, paid ${a.date}`}
        invalid={problem != null}
        needed={d[key] === ''}
        value={d[key]}
        onChange={(date) => entry.set(a.id, { ...d, [key]: date })}
      />
    </div>
  );
  return (
    <div className="space-y-2 ps-6">
      {input('recordDate', 'Record date - required')}
      {(near || d.exDate !== '') && input('exDate', 'Ex-distribution date')}
      {near && d.exDate === '' && (
        <p className="text-muted-foreground text-xs">
          <ExDateHelp
            recordDate={d.recordDate}
            exDate={d.exDate}
            onUse={(exDate) => entry.set(a.id, { ...d, exDate })}
          />
        </p>
      )}
      {problem && <p className="text-destructive text-xs">{problem}</p>}
      {saved && !fingerprintMatches(a, saved.fingerprint) && (
        <p className="text-warning text-xs">
          This payment changed in Wealthfolio after its details were saved. Check them in Income,
          Payments, too.
        </p>
      )}
    </div>
  );
}
