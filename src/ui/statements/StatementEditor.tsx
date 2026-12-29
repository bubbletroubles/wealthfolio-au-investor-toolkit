import { Button, Card, CardContent, CardHeader, CardTitle, Input, Textarea } from '@wealthfolio/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  activityFingerprint,
  attributeFy,
  checkStatement,
  foreignTotalMissing,
  distributionDatesProblem,
  fyOf,
  hasAmitChange,
  unitsChangedInYear,
  withDistributionDates,
  suspectFields,
  uncheckedStatement,
  fyLabel,
  statementKey,
  SUBTYPE_RETURN_OF_CAPITAL,
  suggestPayments,
  type AssetDefaults,
  type DividendAnnotation,
  type StatementResult,
  type TaxActivity,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money } from '../shared/bits';
import { DateField, dateOk, isDate } from '../shared/DateField';
import { Field, OptionSelect } from '../shared/forms';
import { ISSUER_OPTIONS, nameOf } from '../shared/options';
import {
  type Amounts,
  amountsFrom,
  Line,
  parseSum,
  scrollToTop,
  statementFrom,
  sumOk,
} from './statement-form';
import {
  ALL_FIELDS,
  codeOf,
  fieldsOf,
  type FieldLine,
  type FormField,
  isField,
  layoutFor,
} from './statement-layouts';
import { StatementChecks } from './StatementChecks';
import { StatementMove } from './StatementMove';
import { type PaymentDates, StatementPayments } from './StatementPayments';

interface Props {
  adapter: DataAdapter;
  accountId: string;
  accountName: string;
  accountNameOf: (id: string) => string;
  /** Whose tax return an account is in. */
  returnOf: (accountId: string) => string | undefined;
  /** DRAFT activities, for an adjustment still waiting in the account. */
  drafts: TaxActivity[];
  assetId: string;
  symbol: string;
  fy: number;
  existing: StatementResult | undefined;
  /** All statements, to skip payments already on another one. */
  allStatements: StatementResult[];
  activities: TaxActivity[];
  /** The activities the calculations use, to see when units changed. */
  taxActivities: TaxActivity[];
  dividendAnnotations: DividendAnnotation[];
  defaults: AssetDefaults | undefined;
  fyStart: string;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * A payment's details as stored now, with the dates typed here. Another screen or device can have
 * changed the other date since the form opened, and the two together might be impossible.
 */
function mergedDates(
  saved: DividendAnnotation | undefined,
  payment: TaxActivity,
  dates: Partial<PaymentDates>,
): DividendAnnotation {
  const next = withDistributionDates(saved, payment, dates);
  if (distributionDatesProblem(payment.date, next))
    throw new Error(
      `The dates saved for the payment of ${payment.date} changed while this was open, and don’t fit the ones typed here. Save again to use the dates shown here.`,
    );
  return next;
}

/**
 * Enter one AMMA (design spec, "Flows" 3), laid out like the fund's own statement
 * (statement-layouts.ts), with the payments it covers beside it.
 */
export function StatementEditor(props: Props) {
  const {
    adapter,
    accountId,
    accountName,
    accountNameOf,
    returnOf,
    drafts,
    assetId,
    symbol,
    fy,
    existing,
    allStatements,
    activities,
    taxActivities,
    defaults,
    fyStart,
    onClose,
    onSaved,
  } = props;
  const s = existing?.statement;
  const key = statementKey(accountId, assetId, fy);

  const [issuer, setIssuer] = useState(defaults?.issuer ?? '');
  const [issuerChosen, setIssuerChosen] = useState(false);
  const [statementDate, setStatementDate] = useState(s?.statementDate ?? '');
  const [notes, setNotes] = useState(s?.notes ?? '');
  const [amounts, setAmounts] = useState<Amounts>(() => amountsFrom(s));
  // The boxes, as this fund's statement has them. A figure it has no line for stays in sight, as
  // it still counts; chosen when the fund is, so clearing one doesn't take its box away.
  const layout = layoutFor(issuer);
  const othersFor = (id: string) => {
    const shown = new Set(fieldsOf(layoutFor(id)));
    return ALL_FIELDS.filter((l) => !shown.has(l.field) && amounts[l.field].trim() !== '');
  };
  const [others, setOthers] = useState<FieldLine[]>(() => othersFor(issuer));
  const chooseIssuer = (id: string) => {
    setIssuer(id);
    setIssuerChosen(true);
    setOthers(othersFor(id));
  };
  const order = useMemo(
    () => [...fieldsOf(layoutFor(issuer)), ...others.map((l) => l.field)],
    [issuer, others],
  );
  const set = (k: FormField) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setAmounts((a) => ({ ...a, [k]: e.target.value }));
  const n = (k: FormField) => parseSum(amounts[k]);

  // Payments for this holding in this account, near the statement's year.
  const dividendAnn = useMemo(
    () => new Map(props.dividendAnnotations.map((a) => [a.activityId, a])),
    [props.dividendAnnotations],
  );
  const linkedElsewhere = useMemo(
    () =>
      new Set(
        allStatements
          .filter((st) => st.key !== key)
          .flatMap((st) => st.statement.payments.map((p) => p.activityId)),
      ),
    [allStatements, key],
  );
  const linkedHere = useMemo(() => new Set(s?.payments.map((p) => p.activityId) ?? []), [s]);
  const candidates = useMemo(
    () =>
      activities
        .filter(
          (a) =>
            a.type === 'DIVIDEND' &&
            a.subtype !== SUBTYPE_RETURN_OF_CAPITAL &&
            a.accountId === accountId &&
            a.assetId === assetId &&
            // One on both (a restored backup) shows on both, to be unticked on the wrong one.
            (linkedHere.has(a.id) || !linkedElsewhere.has(a.id)),
        )
        // Payments this statement already covers stay listed even if their estimated year moved.
        .filter(
          (a) =>
            linkedHere.has(a.id) ||
            Math.abs(attributeFy(a, 'etf_amit', dividendAnn.get(a.id), { fyStart }).fy - fy) <= 1,
        )
        .sort((a, b) => a.date.localeCompare(b.date)),
    [activities, accountId, assetId, linkedElsewhere, linkedHere, dividendAnn, fy, fyStart],
  );
  const [selected, setSelected] = useState<Set<string>>(
    () =>
      new Set(
        s
          ? s.payments.map((p) => p.activityId)
          : suggestPayments({
              accountId,
              assetId,
              fy,
              activities,
              dividendAnnotations: dividendAnn,
              linkedElsewhere,
              fyStart,
            }).map((a) => a.id),
      ),
  );
  const selectedPayments = candidates.filter((a) => selected.has(a.id));
  // The payments moved to another account: the figures are checked against them there.
  const changes = existing?.changes;
  const moving = changes?.move && !changes.move.taken ? changes.move : undefined;

  // The payments' record dates, saved with each payment (design spec, "AMIT apportionment across
  // parcels"): asked for here once the statement's cost base change needs them.
  const savedDates = (activityId: string): PaymentDates => ({
    recordDate: dividendAnn.get(activityId)?.recordDate ?? '',
    exDate: dividendAnn.get(activityId)?.exDate ?? '',
  });
  // What an earlier Save wrote before it failed: the next compares with that, not the first values.
  const writtenDates = useRef<Record<string, PaymentDates>>({});
  // Dates a failed write may or may not have stored: the next Save writes them whatever they were.
  const unsure = useRef<Record<string, Set<keyof PaymentDates>>>({});
  const [typedDates, setTypedDates] = useState<Record<string, PaymentDates>>({});
  const datesFor = (activityId: string) => typedDates[activityId] ?? savedDates(activityId);
  const unitsChanged = useMemo(
    () => unitsChangedInYear({ activities: taxActivities }, { accountId, assetId }, fy, fyStart),
    [taxActivities, accountId, assetId, fy, fyStart],
  );

  const draft = useMemo(
    () =>
      statementFrom(
        { accountId, assetId, fy, statementDate, notes },
        n,
        moving ? moving.payments : selectedPayments,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [amounts, statementDate, notes, selectedPayments, moving, accountId, assetId, fy],
  );

  const amitChange = hasAmitChange(draft.amit);
  const datesNeeded = !moving && amitChange && unitsChanged;
  const datesProblem = (a: TaxActivity) => {
    const d = datesFor(a.id);
    return distributionDatesProblem(a.date, {
      recordDate: d.recordDate || undefined,
      exDate: d.exDate || undefined,
    });
  };
  // The year a payment's own dates put it in, as typed here: a record date can move it. Dates that
  // can't be right don't.
  const ownFy = (a: TaxActivity) => {
    const saved = dividendAnn.get(a.id);
    const details = datesProblem(a) ? saved : withDistributionDates(saved, a, datesFor(a.id));
    return attributeFy(a, 'etf_amit', details, { fyStart }).fy;
  };
  // Every payment the year's cost base change is shared by: the ticked ones, and any other that
  // counts in this year by its own dates (compute.ts, `yearDates`).
  const datedPayments = candidates.filter((a) => selected.has(a.id) || ownFy(a) === fy);
  // One its typed date has just moved away keeps its boxes, to save or correct.
  const editedPayments = candidates.filter(
    (a) => datedPayments.includes(a) || typedDates[a.id] != null,
  );
  const datesOk =
    !datesNeeded ||
    editedPayments.every((a) => {
      const { recordDate, exDate } = datesFor(a.id);
      return dateOk(recordDate) && dateOk(exDate) && !datesProblem(a);
    });

  const checks = useMemo(
    () => checkStatement(draft, moving ? moving.payments : selectedPayments),
    [draft, moving, selectedPayments],
  );
  const suspects = useMemo(() => suspectFields(checks), [checks]);
  const unchecked = useMemo(
    () => uncheckedStatement(draft, checks, new Set(order)),
    [draft, checks, order],
  );
  // Typed text that isn't a number of zero or more: never saved, never silently dropped.
  const invalid = order.filter((k) => !sumOk(amounts[k]));
  const noForeignTotal = foreignTotalMissing(draft, issuer);
  const suspect = (k: FormField) =>
    hasFigures && (suspects.has(k) || (k === 'foreignTotal' && noForeignTotal));
  // Any amount on the form, Part A or Part B: a statement can be all Part B (a
  // distribution that is entirely a return of capital), and the user decides when
  // it is ready to save.
  const hasFigures = order.some((k) => n(k) != null);
  // A blank field a skipped check needs turns amber once the user has moved past it:
  // a field further down the form has a value. Fields not reached yet stay plain, so
  // nothing nags mid-entry. A saved statement being reopened has been finished.
  const lastFilled = order.reduce((last, k, i) => (amounts[k].trim() !== '' ? i : last), -1);
  const neededBlank = useMemo(() => new Set(unchecked.flatMap((u) => u.fields)), [unchecked]);
  const missing = (k: FormField) =>
    hasFigures &&
    !suspect(k) &&
    !invalid.includes(k) &&
    neededBlank.has(k) &&
    (existing != null || order.indexOf(k) < lastFilled);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Only a choice made here, clearing it included: it may have changed elsewhere since.
  const saveDefaults = () =>
    adapter.store.updateAssetDefaults(assetId, {
      structure: defaults?.structure ?? 'etf_amit',
      ...(issuerChosen && { issuer: issuer || undefined }),
    });

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await saveDefaults();
      // Dates first: if a write fails, the form stays open and Save tries again.
      for (const a of datesNeeded ? editedPayments : []) {
        const dates = datesFor(a.id);
        const before = writtenDates.current[a.id] ?? savedDates(a.id);
        const changed = (['recordDate', 'exDate'] as const).filter(
          (k) => dates[k] !== before[k] || unsure.current[a.id]?.has(k),
        );
        if (changed.length === 0) continue;
        unsure.current[a.id] = new Set(changed);
        await adapter.store.updateDividend(a.id, fyOf(a.date, fyStart), (saved) =>
          mergedDates(saved, a, Object.fromEntries(changed.map((k) => [k, dates[k]]))),
        );
        writtenDates.current[a.id] = dates;
        delete unsure.current[a.id];
      }
      await adapter.store.save(draft, fy);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
      // Some of it may be stored: the screens behind the form show what is.
      onSaved();
    }
  };

  // The statement as this form was filled from: one changed since is never moved over.
  const [filledFrom] = useState(existing?.statement);
  const move = async (to: string) => {
    if (!filledFrom) return;
    setSaving(true);
    setError(null);
    try {
      // Before the move, as in save: a failure then leaves the statement where this form is.
      if (issuerChosen) await saveDefaults();
      await adapter.store.moveStatement(filledFrom, { ...draft, accountId: to }, fy);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
      onSaved();
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await adapter.store.remove(key, fy);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  const top = useRef<HTMLDivElement>(null);
  // Start at the top. scrollIntoView is avoided: it also scrolls the host's overflow-hidden
  // layout boxes, which stay shifted after the editor closes and leave a blank screen.
  useEffect(() => scrollToTop(top.current), []);

  const money = ({ field: k, text, help, adds }: FieldLine) => (
    <Line
      key={k}
      id={`au-st-${k}`}
      code={codeOf(k)}
      text={text}
      help={help}
      invalid={suspect(k)}
      missing={missing(k)}
    >
      <Input
        id={`au-st-${k}`}
        inputMode={adds ? 'text' : 'decimal'}
        autoComplete="off"
        placeholder="0.00"
        aria-invalid={suspect(k) || invalid.includes(k) || undefined}
        className={
          suspect(k) || invalid.includes(k)
            ? 'border-destructive text-end tabular-nums'
            : missing(k)
              ? 'border-warning text-end tabular-nums'
              : 'text-end tabular-nums'
        }
        value={amounts[k]}
        onChange={set(k)}
      />
      {amounts[k].includes('+') && sumOk(amounts[k]) && (
        <p className="text-muted-foreground pt-1 text-end text-xs">
          = <Money value={n(k) ?? 0} />
        </p>
      )}
    </Line>
  );

  return (
    <div ref={top} className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Button variant="ghost" size="sm" onClick={onClose}>
            ← Tax statements
          </Button>
          <h2 className="text-xl font-semibold">
            {symbol} annual tax statement · year ended 30 June {fy}
          </h2>
          <p className="text-muted-foreground text-sm">
            {accountName} · {fyLabel(fy)}. Copy the figures down the page as printed. Blank means
            $0.00. A box adds amounts joined with +, such as 1.50 + 2.25.
          </p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3 lg:items-start">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardContent className="grid gap-4 pt-6 sm:grid-cols-2">
              <Field
                label="Issued by"
                htmlFor="au-st-issuer"
                help="Sets the boxes below to match this fund’s statement."
              >
                <OptionSelect
                  id="au-st-issuer"
                  value={issuer}
                  onChange={chooseIssuer}
                  options={ISSUER_OPTIONS}
                  placeholder="Choose…"
                />
              </Field>
              <DateField
                label="Date on the statement"
                value={statementDate}
                onChange={setStatementDate}
              />
            </CardContent>
          </Card>

          {layout.map((section) => (
            <Card key={section.title}>
              <CardHeader>
                <CardTitle className="text-base">{section.title}</CardTitle>
              </CardHeader>
              <CardContent>
                {section.lines.map((l) =>
                  isField(l) ? (
                    money(l)
                  ) : (
                    <p
                      key={l.notNeeded}
                      className="text-muted-foreground border-b py-2 text-xs last:border-b-0"
                    >
                      <span className="font-medium">Not needed:</span> {l.notNeeded}
                    </p>
                  ),
                )}
              </CardContent>
            </Card>
          ))}

          {others.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Other figures entered</CardTitle>
                <p className="text-muted-foreground text-sm">
                  This fund’s statement has no line for these, but they still count. Clear any that
                  aren’t on yours.
                </p>
              </CardHeader>
              <CardContent>{others.map(money)}</CardContent>
            </Card>
          )}

          <Card>
            <CardContent className="pt-6">
              <Field label="Notes" htmlFor="au-st-notes">
                <Textarea
                  id="au-st-notes"
                  rows={2}
                  maxLength={2000}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </Field>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4 lg:sticky lg:top-4">
          {changes && (
            <StatementMove
              changes={changes}
              accountName={accountNameOf}
              from={accountName}
              otherReturn={moving != null && returnOf(moving.accountId) !== returnOf(accountId)}
              leftBehind={[...activities, ...drafts].filter((a) =>
                [...(existing.amitPosted.ids ?? []), ...(existing.amitDrafted.ids ?? [])].includes(
                  a.id,
                ),
              )}
              onOpenActivity={(id) => void adapter.openActivity(id)}
              onMove={() => moving && void move(moving.accountId)}
              disabled={saving || invalid.length > 0 || !dateOk(statementDate)}
              reopen={!filledFrom}
            />
          )}

          {!moving && (
            <StatementPayments
              symbol={symbol}
              fy={fy}
              candidates={candidates}
              selected={selected}
              onSelect={setSelected}
              netCash={hasFigures ? checks.find((c) => c.id === 'payments') : null}
              dates={
                amitChange
                  ? {
                      needed: datesNeeded,
                      payments: datedPayments,
                      shown: editedPayments,
                      yearOf: ownFy,
                      activities: taxActivities,
                      of: datesFor,
                      // Added to the dates as they are now: both boxes can report at once.
                      set: (id, d) =>
                        setTypedDates((cur) => ({
                          ...cur,
                          [id]: { ...(cur[id] ?? savedDates(id)), ...d },
                        })),
                      problem: datesProblem,
                      annotations: dividendAnn,
                    }
                  : undefined
              }
            />
          )}

          <StatementChecks
            checks={checks}
            unchecked={unchecked}
            hasFigures={hasFigures}
            anySuspect={order.some(suspect)}
            noForeignTotal={noForeignTotal}
          />

          {invalid.length > 0 && (
            <p className="text-destructive text-sm">
              Amounts must be numbers of zero or more, or several joined with +. Fix the figures
              marked in red to save.
            </p>
          )}
          {!datesOk && (
            <p className="text-destructive text-sm">Fix the payment dates marked in red to save.</p>
          )}
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
          {issuer && (
            <p className="text-muted-foreground text-xs">
              Source: {nameOf(ISSUER_OPTIONS, issuer)} · Annual tax statement · {fyLabel(fy)}
            </p>
          )}
          <div className="flex flex-wrap justify-between gap-2">
            {existing ? (
              <Button variant="ghost" onClick={remove} disabled={saving}>
                Delete statement
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button variant="outline" onClick={onClose}>
                Cancel
              </Button>
              <Button
                onClick={save}
                disabled={
                  // Saving here would drop the links to the payments: move it instead.
                  moving != null ||
                  saving ||
                  !hasFigures ||
                  invalid.length > 0 ||
                  !datesOk ||
                  !dateOk(statementDate)
                }
              >
                Save
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
