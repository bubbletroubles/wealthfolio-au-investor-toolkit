import { Button, Card, CardContent, CardHeader, CardTitle, Input, Textarea } from '@wealthfolio/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  activityFingerprint,
  attributeFy,
  checkStatement,
  discountStyleFrom,
  distributionDatesProblem,
  fyOf,
  hasAmitChange,
  unitsChangedInYear,
  withDistributionDates,
  looksTransposed,
  suspectFields,
  uncheckedStatement,
  type StatementField,
  fyLabel,
  statementKey,
  SUBTYPE_RETURN_OF_CAPITAL,
  suggestPayments,
  type AssetDefaults,
  type DistributionAnnotation,
  type DividendAnnotation,
  type StatementLabel,
  type StatementResult,
  type TaxActivity,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money, StatusChip } from '../shared/bits';
import { amountText, Field, NativeSelect, parseAmount, amountOk } from '../shared/forms';
import { ISSUER_OPTIONS, nameOf, PART_A } from '../shared/options';
import { FIELD_ORDER, Line, scrollToTop, showField } from './statement-form';
import { type PaymentDates, StatementPayments } from './StatementPayments';

interface Props {
  adapter: DataAdapter;
  accountId: string;
  accountName: string;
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

type Amounts = Record<string, string>;

/**
 * Enter one AMMA (design spec, "Flows" 3), laid out like the statement: Part A
 * labels, then the Part B figures the add-on needs, then the payments it covers.
 */
export function StatementEditor(props: Props) {
  const {
    adapter,
    accountId,
    accountName,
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
  const [statementDate, setStatementDate] = useState(s?.statementDate ?? '');
  const [notes, setNotes] = useState(s?.notes ?? '');
  const [amounts, setAmounts] = useState<Amounts>(() => ({
    ...Object.fromEntries(PART_A.map((p) => [p.label, amountText(s?.labels[p.label])])),
    discounted: amountText(s?.capitalGains.discounted),
    otherMethod: amountText(s?.capitalGains.otherMethod),
    amitGrossUp: amountText(s?.capitalGains.amitGrossUp),
    gross: amountText(s?.cash.gross),
    tfnWithheld: amountText(s?.cash.tfnWithheld),
    nonResidentWithheld: amountText(s?.cash.nonResidentWithheld),
    net: amountText(s?.cash.net),
    nane: amountText(s?.nane),
    attributionTotal: amountText(s?.attributionTotal),
    excess: amountText(s?.amit.excess),
    shortfall: amountText(s?.amit.shortfall),
  }));
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setAmounts((a) => ({ ...a, [k]: e.target.value }));
  const n = (k: string) => parseAmount(amounts[k] ?? '');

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
            !linkedElsewhere.has(a.id),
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

  // The payments' record dates, saved with each payment (design spec, "AMIT apportionment across
  // parcels"): asked for here once the statement's cost base change needs them.
  const savedDates = (activityId: string): PaymentDates => ({
    recordDate: dividendAnn.get(activityId)?.recordDate ?? '',
    exDate: dividendAnn.get(activityId)?.exDate ?? '',
  });
  // What an earlier Save wrote before it failed: the next compares with that, not the first values.
  const writtenDates = useRef<Record<string, PaymentDates>>({});
  const [typedDates, setTypedDates] = useState<Record<string, PaymentDates>>({});
  const datesFor = (activityId: string) => typedDates[activityId] ?? savedDates(activityId);
  const unitsChanged = useMemo(
    () => unitsChangedInYear({ activities: taxActivities }, { accountId, assetId }, fy, fyStart),
    [taxActivities, accountId, assetId, fy, fyStart],
  );

  const draft = useMemo((): DistributionAnnotation => {
    const labels: Partial<Record<StatementLabel, number>> = {};
    for (const p of PART_A) {
      const v = n(p.label);
      if (v != null) labels[p.label] = v;
    }
    const pick = <K extends string>(...ks: K[]) =>
      Object.fromEntries(ks.map((k) => [k, n(k)]).filter(([, v]) => v != null)) as Partial<
        Record<K, number>
      >;
    return {
      kind: 'distribution',
      accountId,
      assetId,
      fy,
      status: 'confirmed',
      sourceDoc: 'annual_statement',
      ...(statementDate && { statementDate }),
      ...(notes.trim() && { notes: notes.trim() }),
      updatedAt: new Date().toISOString(),
      labels,
      capitalGains: {
        discountedShownAs: discountStyleFrom(n('amitGrossUp')),
        ...pick('discounted', 'otherMethod', 'amitGrossUp'),
      },
      cash: pick('gross', 'tfnWithheld', 'nonResidentWithheld', 'net'),
      ...(n('nane') != null && { nane: n('nane') }),
      ...(n('attributionTotal') != null && { attributionTotal: n('attributionTotal') }),
      amit: pick('excess', 'shortfall'),
      payments: selectedPayments.map((a) => ({
        activityId: a.id,
        fingerprint: activityFingerprint(a),
      })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amounts, statementDate, notes, selectedPayments, accountId, assetId, fy]);

  const amitChange = hasAmitChange(draft.amit);
  const datesNeeded = amitChange && unitsChanged;
  const datesProblem = (a: TaxActivity) => {
    const d = datesFor(a.id);
    return distributionDatesProblem(a.date, {
      recordDate: d.recordDate || undefined,
      exDate: d.exDate || undefined,
    });
  };
  const datesOk = !datesNeeded || selectedPayments.every((a) => !datesProblem(a));

  const checks = useMemo(() => checkStatement(draft, selectedPayments), [draft, selectedPayments]);
  const allOk = checks.length > 0 && checks.every((c) => c.ok);
  const suspects = useMemo(() => suspectFields(checks), [checks]);
  const unchecked = useMemo(() => uncheckedStatement(draft, checks), [draft, checks]);
  // Typed text that isn't a number of zero or more: never saved, never silently dropped.
  const invalid = Object.keys(amounts).filter((k) => !amountOk(amounts[k] ?? ''));
  const suspect = (k: string) => hasFigures && suspects.has(k as StatementField);
  // Any amount on the form, Part A or Part B: a statement can be all Part B (a
  // distribution that is entirely a return of capital), and the user decides when
  // it is ready to save.
  const hasFigures = FIELD_ORDER.some((k) => n(k) != null);
  // A blank field a skipped check needs turns amber once the user has moved past it:
  // a field further down the form has a value. Fields not reached yet stay plain, so
  // nothing nags mid-entry. A saved statement being reopened has been finished.
  const lastFilled = FIELD_ORDER.reduce(
    (last, k, i) => ((amounts[k] ?? '').trim() !== '' ? i : last),
    -1,
  );
  const neededBlank = useMemo(() => new Set(unchecked.flatMap((u) => u.fields)), [unchecked]);
  const missing = (k: string) =>
    hasFigures &&
    !suspect(k) &&
    !invalid.includes(k) &&
    neededBlank.has(k as StatementField) &&
    (existing != null || FIELD_ORDER.indexOf(k) < lastFilled);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await adapter.store.updateAssetDefaults(assetId, {
        structure: defaults?.structure ?? 'etf_amit',
        ...(issuer && { issuer }),
      });
      // Dates first: if a write fails, the form stays open and Save tries again.
      for (const a of datesNeeded ? selectedPayments : []) {
        const { recordDate, exDate } = datesFor(a.id);
        const before = writtenDates.current[a.id] ?? savedDates(a.id);
        if (recordDate === before.recordDate && exDate === before.exDate) continue;
        await adapter.store.updateDividend(a.id, fyOf(a.date, fyStart), (saved) =>
          withDistributionDates(saved, a, {
            ...(recordDate !== before.recordDate && { recordDate }),
            ...(exDate !== before.exDate && { exDate }),
          }),
        );
        writtenDates.current[a.id] = { recordDate, exDate };
      }
      await adapter.store.save(draft, fy);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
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

  const amountInput = (k: string) => (
    <Input
      id={`au-st-${k}`}
      inputMode="decimal"
      autoComplete="off"
      placeholder="0.00"
      aria-invalid={suspect(k) || invalid.includes(k) || undefined}
      className={
        suspect(k) || invalid.includes(k)
          ? 'border-destructive text-right tabular-nums'
          : missing(k)
            ? 'border-warning text-right tabular-nums'
            : 'text-right tabular-nums'
      }
      value={amounts[k] ?? ''}
      onChange={set(k)}
    />
  );
  const money = (k: string, text: string, help?: string) => (
    <Line id={`au-st-${k}`} text={text} help={help} invalid={suspect(k)} missing={missing(k)}>
      {amountInput(k)}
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
            $0.00.
          </p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3 lg:items-start">
        <div className="space-y-4 lg:col-span-2">
          <Card>
            <CardContent className="grid gap-4 pt-6 sm:grid-cols-2">
              <Field label="Issued by" htmlFor="au-st-issuer">
                <NativeSelect
                  id="au-st-issuer"
                  value={issuer}
                  onChange={setIssuer}
                  options={ISSUER_OPTIONS}
                  placeholder="Choose…"
                />
              </Field>
              <Field label="Date on the statement" htmlFor="au-st-date">
                <Input
                  id="au-st-date"
                  type="date"
                  value={statementDate}
                  onChange={(e) => setStatementDate(e.target.value)}
                />
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Part A: tax return items</CardTitle>
            </CardHeader>
            <CardContent>
              {PART_A.map((p) => (
                <Line
                  key={p.label}
                  id={`au-st-${p.label}`}
                  code={p.label}
                  text={p.text}
                  invalid={suspect(p.label)}
                  missing={missing(p.label)}
                >
                  {amountInput(p.label)}
                </Line>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Part B: capital gains</CardTitle>
            </CardHeader>
            <CardContent>
              <div>
                {money(
                  'discounted',
                  'Discounted capital gains',
                  'Add up every “Discounted capital gains” line.',
                )}
                {money(
                  'otherMethod',
                  'Capital gains - other method',
                  'Add up every “other method” line.',
                )}
                {money(
                  'amitGrossUp',
                  'AMIT CGT gross up amount',
                  'Leave blank if your statement has no such line.',
                )}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Part B: cash and cost base</CardTitle>
            </CardHeader>
            <CardContent>
              {money('nane', 'Non-assessable non-exempt amount')}
              {money('gross', 'Gross Amount - Cash Distribution column')}
              {money(
                'attributionTotal',
                'Gross Amount - Attribution column',
                'Optional. Helps find a mistyped figure if the checks don’t add up.',
              )}
              {money('excess', 'AMIT cost base net amount - excess', 'Reduces the cost base.')}
              {money(
                'shortfall',
                'AMIT cost base net amount - shortfall',
                'Increases the cost base.',
              )}
              {money('tfnWithheld', 'Less TFN amounts withheld')}
              {money(
                'nonResidentWithheld',
                'Less non-resident withholding tax',
                'Add both lines if there are two.',
              )}
              {money('net', 'Net Cash Distribution')}
            </CardContent>
          </Card>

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
          <StatementPayments
            symbol={symbol}
            fy={fy}
            candidates={candidates}
            selected={selected}
            onSelect={setSelected}
            dates={
              amitChange
                ? {
                    needed: datesNeeded,
                    activities: taxActivities,
                    of: datesFor,
                    set: (id, d) => setTypedDates((cur) => ({ ...cur, [id]: d })),
                    problem: datesProblem,
                    annotations: dividendAnn,
                  }
                : undefined
            }
          />

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {allOk
                  ? hasFigures && unchecked.length > 0
                    ? '✓ The figures that could be checked add up'
                    : '✓ The figures add up'
                  : checks.length === 0
                    ? 'Checks'
                    : 'Some figures don’t add up'}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {!hasFigures && (
                <p className="text-muted-foreground text-xs">
                  Fill in the figures and the cash section to check the statement.
                </p>
              )}
              {hasFigures &&
                checks.map((c) => (
                  <p
                    key={c.id}
                    className={
                      c.ok
                        ? 'text-muted-foreground text-xs'
                        : 'text-xs text-amber-700 dark:text-amber-400'
                    }
                  >
                    {c.ok ? '✓' : '✗'} {c.label}
                    {!c.ok && (
                      <>
                        {' '}
                        — expected <Money value={c.expected} />, got <Money value={c.actual} /> (off
                        by <Money value={Math.abs(c.expected - c.actual)} />)
                        {looksTransposed(c.expected - c.actual) &&
                          ': a difference that divides by 9 often means two digits were swapped'}
                      </>
                    )}
                  </p>
                ))}
              {hasFigures && unchecked.length > 0 && (
                <>
                  <p className="pt-2 text-xs font-medium">Not checked</p>
                  {unchecked.map((u) =>
                    u.fields.length > 0 ? (
                      <button
                        key={u.id}
                        type="button"
                        className="text-muted-foreground block text-start text-xs hover:underline"
                        onClick={() => showField(`au-st-${u.fields[0]}`)}
                      >
                        {u.label}: {u.need}.
                      </button>
                    ) : (
                      <p key={u.id} className="text-muted-foreground text-xs">
                        {u.label}: {u.need}.
                      </p>
                    ),
                  )}
                </>
              )}
              {hasFigures && suspects.size > 0 && (
                <p className="text-destructive text-xs">
                  Check the figures marked in red against the statement.
                </p>
              )}
              {hasFigures && !allOk && checks.length > 0 && (
                <p className="text-xs">
                  You can still save; the statement stays <StatusChip status="needs_review" /> until
                  the figures add up.
                </p>
              )}
            </CardContent>
          </Card>

          {invalid.length > 0 && (
            <p className="text-destructive text-sm">
              Amounts must be numbers of zero or more. Fix the figures marked in red to save.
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
                disabled={saving || !hasFigures || invalid.length > 0 || !datesOk}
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
