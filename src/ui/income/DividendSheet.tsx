import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  Textarea,
} from '@wealthfolio/ui';
import { useMemo, useRef, useState } from 'react';
import {
  activityFingerprint,
  fingerprintMatches,
  fyLabel,
  fyOf,
  incomeItem,
  inferTaxField,
  worstStatus,
  type AssetDefaults,
  type AssetStructure,
  type DividendAnnotation,
  type SourceDoc,
  type StatementResult,
  type TaxActivity,
  type TaxFieldMeans,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money, StatusChip } from '../shared/bits';
import { FixProvider, useOptionalFixes } from '../shared/FixActions';
import { amountText, Field, NativeSelect, parseAmount, amountOk } from '../shared/forms';
import {
  nameOf,
  PAYMENT_SOURCE_OPTIONS,
  REGISTRY_OPTIONS,
  SOURCE_DOC_LABEL,
  STRUCTURE_OPTIONS,
  TAX_TAKEN_OPTIONS,
} from '../shared/options';

const RATE_OPTIONS = [
  { value: '0.3', label: '30%' },
  { value: '0.25', label: '25% (base rate entity)' },
] as const;

const RELATED_OPTIONS = [
  { value: 'none', label: 'None made' },
  { value: 'made', label: 'Made' },
  { value: 'unknown', label: 'Not sure' },
] as const;

const isTrust = (s: AssetStructure | '') => s === 'etf_amit' || s === 'managed_fund';
const isDate = (s: string) => s === '' || /^\d{4}-\d{2}-\d{2}$/.test(s);
const formatDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString('en-AU', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

interface Props {
  adapter: DataAdapter;
  activity: TaxActivity;
  annotation: DividendAnnotation | undefined;
  defaults: AssetDefaults | undefined;
  /** The annual tax statement this payment is on, if any. */
  statement: StatementResult | undefined;
  resident: boolean;
  fyStart: string;
  onOpenStatements: () => void;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Edit one payment's details (design spec, "Flows" 2: Fix a dividend). The
 * Wealthfolio activity is shown read-only; only the annotation is saved.
 */
export function DividendSheet(props: Props) {
  const {
    adapter,
    activity,
    annotation: ann,
    defaults,
    statement,
    resident,
    fyStart,
    onOpenStatements,
    onClose,
    onSaved,
  } = props;
  const [structure, setStructure] = useState<AssetStructure | ''>(defaults?.structure ?? '');
  const [registry, setRegistry] = useState(defaults?.registry ?? '');
  const [periodEnd, setPeriodEnd] = useState(ann?.periodEnd ?? '');
  const [exDate, setExDate] = useState(ann?.exDate ?? '');
  const [recordDate, setRecordDate] = useState(ann?.recordDate ?? '');
  const [franked, setFranked] = useState(amountText(ann?.frankedAud));
  const [unfranked, setUnfranked] = useState(amountText(ann?.unfrankedAud));
  const [credit, setCredit] = useState(amountText(ann?.frankingCreditAud));
  const [rate, setRate] = useState<'0.3' | '0.25' | ''>(
    ann?.companyTaxRate ? (String(ann.companyTaxRate) as '0.3' | '0.25') : '',
  );
  const [taxMeans, setTaxMeans] = useState<TaxFieldMeans | ''>(
    ann?.taxFieldMeans ?? defaults?.taxFieldMeans ?? '',
  );
  const [related, setRelated] = useState<'none' | 'made' | 'unknown' | ''>(
    ann?.relatedPayment ?? '',
  );
  const [sourceDoc, setSourceDoc] = useState<SourceDoc>(
    ann?.sourceDoc && ann.sourceDoc !== 'annual_statement'
      ? ann.sourceDoc
      : ann?.status === 'estimated'
        ? 'estimate'
        : 'payment_advice',
  );
  const [statementDate, setStatementDate] = useState(ann?.statementDate ?? '');
  const [notes, setNotes] = useState(ann?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trust = isTrust(structure);
  const shardFy = fyOf(activity.date, fyStart);
  const taxTaken = Math.abs(activity.tax ?? 0);
  const stale = ann != null && !fingerprintMatches(activity, ann.fingerprint);
  const guess = inferTaxField(activity, resident);

  const draft = useMemo((): DividendAnnotation => {
    const company = !trust;
    return {
      kind: 'dividend',
      activityId: activity.id,
      fingerprint: activityFingerprint(activity),
      // The status follows from the document (design spec, "Status and source").
      status: sourceDoc === 'estimate' ? 'estimated' : 'confirmed',
      ...(company && { sourceDoc }),
      ...(company && statementDate && sourceDoc !== 'estimate' && { statementDate }),
      updatedAt: new Date().toISOString(),
      takenAs: ann?.takenAs ?? (activity.subtype === 'DRIP' ? 'drp' : 'cash'),
      ...(ann?.drpUnits != null && { drpUnits: ann.drpUnits }),
      ...(ann?.drpPrice != null && { drpPrice: ann.drpPrice }),
      ...(ann?.drpResidualAud != null && { drpResidualAud: ann.drpResidualAud }),
      ...(trust ? recordDate && { recordDate } : ann?.recordDate && { recordDate: ann.recordDate }),
      // Kept from the saved details: TFN withheld entered from a statement (no field for it here).
      ...(ann?.tfnWithheldAud != null && { tfnWithheldAud: ann.tfnWithheldAud }),
      ...(trust && periodEnd && { periodEnd }),
      ...(exDate && { exDate }),
      ...(company && parseAmount(franked) != null && { frankedAud: parseAmount(franked) }),
      ...(company && parseAmount(unfranked) != null && { unfrankedAud: parseAmount(unfranked) }),
      ...(company && parseAmount(credit) != null && { frankingCreditAud: parseAmount(credit) }),
      ...(company && rate && { companyTaxRate: Number(rate) as 0.3 | 0.25 }),
      ...(company && taxTaken > 0 && taxMeans && { taxFieldMeans: taxMeans }),
      ...(company && related && { relatedPayment: related }),
      ...(notes.trim() && { notes: notes.trim() }),
    };
  }, [
    activity,
    ann,
    trust,
    sourceDoc,
    statementDate,
    periodEnd,
    exDate,
    recordDate,
    franked,
    unfranked,
    credit,
    rate,
    taxMeans,
    taxTaken,
    related,
    notes,
  ]);

  const preview = useMemo(
    () =>
      incomeItem(
        activity,
        draft,
        structure ? { ...defaults, assetId: activity.assetId ?? '', structure } : undefined,
        {
          fyStart,
          resident,
          ...(statement && {
            statementFy: statement.statement.fy,
            statementStatus: statement.status,
            statementReasons: statement.reasons,
          }),
        },
      ),
    [activity, draft, defaults, structure, fyStart, resident, statement],
  );

  // Changed since the sheet opened: a fix from the preview's panel would close the sheet and lose
  // the changes, and its year could come from a period end not saved (design spec, "Why a figure
  // needs review").
  // What is typed, not the draft worked out from it: text that isn't an amount yet (12x) changes
  // no draft, and would still be lost.
  const current = JSON.stringify([
    structure,
    registry,
    periodEnd,
    exDate,
    recordDate,
    franked,
    unfranked,
    credit,
    rate,
    taxMeans,
    related,
    sourceDoc,
    statementDate,
    notes,
  ]);
  const opened = useRef(current);
  const fixes = useOptionalFixes();
  const previewFixes = fixes && {
    ...fixes,
    ...(current !== opened.current && {
      unsaved: 'Save the payment first: going to the fix would close it without your changes.',
    }),
  };

  const previewChip = (
    <StatusChip
      status={worstStatus(preview.amountsStatus, preview.fyStatus)}
      reasons={preview.reasons}
    />
  );

  const sourceLabel = [
    nameOf(REGISTRY_OPTIONS, registry || undefined),
    SOURCE_DOC_LABEL[sourceDoc],
    sourceDoc !== 'estimate' && statementDate ? formatDate(statementDate) : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const datesValid =
    isDate(periodEnd) && isDate(exDate) && isDate(recordDate) && isDate(statementDate);
  // Amounts: blank (work it out) or zero and up. Negative or garbled text can't be saved.
  const amountsValid = [franked, unfranked, credit].every(amountOk);
  const canSave = datesValid && amountsValid && !saving && structure !== '';

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      if (
        activity.assetId &&
        structure &&
        (structure !== defaults?.structure || (registry || undefined) !== defaults?.registry)
      ) {
        await adapter.store.updateAssetDefaults(activity.assetId, {
          structure,
          registry: registry || undefined,
        });
      }
      await adapter.store.save(draft, shardFy);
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
      await adapter.store.remove(`dividend:${activity.id}`, shardFy);
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setSaving(false);
    }
  };

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
        <SheetHeader>
          <SheetTitle>
            {activity.symbol ?? 'Payment'} · paid {formatDate(activity.date)}
          </SheetTitle>
          <SheetDescription>
            From Wealthfolio: <Money value={Math.abs(activity.amount ?? 0)} /> received
            {taxTaken > 0 && (
              <>
                , <Money value={taxTaken} /> tax taken out
              </>
            )}
            {activity.subtype === 'DRIP' && ', reinvested'}.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 px-4">
          {stale && (
            <Alert variant="warning">
              <AlertDescription>
                This payment changed in Wealthfolio after these details were saved. Check them and
                save again.
              </AlertDescription>
            </Alert>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Holding type"
              htmlFor="au-structure"
              help="Decides how every payment from this holding is taxed."
            >
              <NativeSelect
                id="au-structure"
                value={structure}
                onChange={setStructure}
                options={STRUCTURE_OPTIONS}
                placeholder="Choose…"
              />
            </Field>
            <Field
              label="Share registry"
              htmlFor="au-registry"
              help="Who sends the payment advices."
            >
              <NativeSelect
                id="au-registry"
                value={registry}
                onChange={setRegistry}
                options={REGISTRY_OPTIONS}
                placeholder="Not set"
              />
            </Field>
          </div>

          {trust && (
            <div className="space-y-3 rounded-md border p-3 text-sm">
              {statement ? (
                <p>
                  On the <strong>{fyLabel(statement.statement.fy)}</strong> annual tax statement.
                  Its income, gains, offsets and withholding come from there.
                </p>
              ) : (
                <>
                  <p>
                    Trust income is taxed from the <strong>annual tax statement</strong> (AMMA), not
                    the payment. Enter it in Tax statements and this payment will be matched to it.
                  </p>
                  <Button variant="outline" size="sm" onClick={onOpenStatements}>
                    Go to Tax statements
                  </Button>
                  <Field
                    label="Distribution period end (only without a statement)"
                    htmlFor="au-period-end"
                    help="Last day of the period on the payment advice. 30 June 2026 is FY 2025/26."
                  >
                    <Input
                      id="au-period-end"
                      type="date"
                      value={periodEnd}
                      onChange={(e) => setPeriodEnd(e.target.value)}
                    />
                  </Field>
                </>
              )}
              <Field
                label="Record date"
                htmlFor="au-record-date"
                help="From the payment advice. Spreads the year’s AMIT cost base change across your parcels by the units held at each record date."
              >
                <Input
                  id="au-record-date"
                  type="date"
                  value={recordDate}
                  onChange={(e) => setRecordDate(e.target.value)}
                />
              </Field>
              <Field
                label="Ex-distribution date (optional)"
                htmlFor="au-ex-date"
                help="From the payment advice. Without it, the day before the record date is used, skipping weekends and ASX holidays."
              >
                <Input
                  id="au-ex-date"
                  type="date"
                  value={exDate}
                  onChange={(e) => setExDate(e.target.value)}
                />
              </Field>
            </div>
          )}

          {structure && !trust && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Where are these figures from?" htmlFor="au-source-doc">
                  <NativeSelect
                    id="au-source-doc"
                    value={sourceDoc}
                    onChange={(v) => v && setSourceDoc(v)}
                    options={PAYMENT_SOURCE_OPTIONS}
                  />
                </Field>
                {sourceDoc !== 'estimate' && (
                  <Field label="Date on the document" htmlFor="au-statement-date">
                    <Input
                      id="au-statement-date"
                      type="date"
                      value={statementDate}
                      onChange={(e) => setStatementDate(e.target.value)}
                    />
                  </Field>
                )}
              </div>

              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Franked amount" htmlFor="au-franked">
                  <Input
                    id="au-franked"
                    inputMode="decimal"
                    autoComplete="off"
                    value={franked}
                    onChange={(e) => setFranked(e.target.value)}
                  />
                </Field>
                <Field label="Unfranked amount" htmlFor="au-unfranked">
                  <Input
                    id="au-unfranked"
                    inputMode="decimal"
                    autoComplete="off"
                    value={unfranked}
                    onChange={(e) => setUnfranked(e.target.value)}
                  />
                </Field>
                <Field label="Franking credit" htmlFor="au-credit" help="Blank: calculated.">
                  <Input
                    id="au-credit"
                    inputMode="decimal"
                    autoComplete="off"
                    value={credit}
                    onChange={(e) => setCredit(e.target.value)}
                  />
                </Field>
              </div>

              <Field
                label="Ex-dividend date"
                htmlFor="au-ex-date"
                help="From the payment advice. Needed for the 45-day holding period rule when your franking credits for the year are over $5,000, or you made a related payment."
              >
                <Input
                  id="au-ex-date"
                  type="date"
                  value={exDate}
                  onChange={(e) => setExDate(e.target.value)}
                />
              </Field>

              {taxTaken > 0 && (
                <Field
                  label={`Wealthfolio shows $${taxTaken.toFixed(2)} taken out of this payment as tax. What was it?`}
                  htmlFor="au-tax-taken"
                  help={
                    taxMeans ? undefined : (
                      <>
                        If you don’t say, it’s treated as: {nameOf(TAX_TAKEN_OPTIONS, guess)}{' '}
                        <StatusChip status="estimated" />
                      </>
                    )
                  }
                >
                  <NativeSelect
                    id="au-tax-taken"
                    value={taxMeans}
                    onChange={setTaxMeans}
                    options={TAX_TAKEN_OPTIONS}
                    placeholder="Choose…"
                  />
                </Field>
              )}

              <details className="text-sm">
                <summary className="text-muted-foreground cursor-pointer">
                  More: tax rate, related payments
                </summary>
                <div className="mt-3 space-y-4">
                  <div className="grid gap-4 sm:grid-cols-2">
                    <Field
                      label="Company tax rate"
                      htmlFor="au-rate"
                      help="Only used when the credit is blank."
                    >
                      <NativeSelect
                        id="au-rate"
                        value={rate}
                        onChange={setRate}
                        options={RATE_OPTIONS}
                        placeholder="30% (default)"
                      />
                    </Field>
                    <Field
                      label="Related payments"
                      htmlFor="au-related"
                      help="Did you pass this dividend’s benefit on to someone else (s 207-145)? Blank: use the year’s answer in Settings."
                    >
                      <NativeSelect
                        id="au-related"
                        value={related}
                        onChange={setRelated}
                        options={RELATED_OPTIONS}
                        placeholder="Use the year’s answer"
                      />
                    </Field>
                  </div>
                </div>
              </details>
            </>
          )}

          <Field label="Notes" htmlFor="au-notes">
            <Textarea
              id="au-notes"
              rows={2}
              maxLength={2000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </Field>

          {structure && (
            <div className="bg-muted/50 space-y-1 rounded-md p-3 text-sm">
              <div className="flex items-center justify-between">
                <span>
                  Financial year: <strong>{fyLabel(preview.fy)}</strong>
                </span>
                {previewFixes ? (
                  <FixProvider value={previewFixes}>{previewChip}</FixProvider>
                ) : (
                  previewChip
                )}
              </div>
              {!trust && (
                <>
                  <p className="text-muted-foreground text-xs">
                    Franked <Money value={preview.frankedAud} />, unfranked{' '}
                    <Money value={preview.unfrankedAud} />, credit{' '}
                    <Money value={preview.frankingCreditAud} /> before the 45-day holding period
                    rule, which the Income tab applies when it’s needed.
                  </p>
                  <p className="text-muted-foreground text-xs">Source: {sourceLabel}</p>
                </>
              )}
              {preview.issues.map((i) => (
                <p key={i.code} className="text-xs text-amber-700 dark:text-amber-400">
                  {i.message}
                </p>
              ))}
            </div>
          )}

          {!datesValid && <p className="text-destructive text-sm">Dates must be YYYY-MM-DD.</p>}
          {!amountsValid && (
            <p className="text-destructive text-sm">
              Amounts must be numbers of zero or more, or left blank.
            </p>
          )}
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        </div>

        <SheetFooter className="flex-row justify-between gap-2">
          {ann ? (
            <Button variant="ghost" onClick={remove} disabled={saving}>
              Delete details
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={save} disabled={!canSave}>
              Save
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
