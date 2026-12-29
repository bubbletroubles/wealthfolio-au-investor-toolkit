import {
  Alert,
  AlertDescription,
  Button,
  Sheet,
  SheetDescription,
  SheetTitle,
  Textarea,
} from '@wealthfolio/ui';
import { useDeferredValue, useMemo, useRef, useState } from 'react';
import {
  activityFingerprint,
  fingerprintMatches,
  fyOf,
  incomeItem,
  inferTaxField,
  distributionDatesProblem,
  noFix,
  combine,
  paymentReview,
  previewPayment,
  recordDateReview,
  unitsChangedNear,
  type Annotation,
  type AssetDefaults,
  type AssetStructure,
  type ComputeInput,
  type DividendAnnotation,
  type SourceDoc,
  type StatementResult,
  type TaxActivity,
  type TaxFieldMeans,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money, StatusChip } from '../shared/bits';
import { FixProvider, useOptionalFixes } from '../shared/FixActions';
import { DateField, dateOk, isDate } from '../shared/DateField';
import { amountText, Field, FieldRow, OptionSelect, parseAmount, amountOk } from '../shared/forms';
import {
  nameOf,
  PAYMENT_SOURCE_OPTIONS,
  REGISTRY_OPTIONS,
  STRUCTURE_OPTIONS,
  TAX_TAKEN_OPTIONS,
} from '../shared/options';
import {
  SideSheetBody,
  SideSheetContent,
  SideSheetFooter,
  SideSheetHeader,
} from '../shared/SheetLayout';
import { CombineParts, Received } from './CombineParts';
import { DividendAmounts } from './DividendAmounts';
import { type CompanyRate, MoreDividendFields, type RelatedAnswer } from './MoreDividendFields';
import { PaymentSummary } from './PaymentSummary';
import { TrustPaymentFields } from './TrustPaymentFields';
import { useDividendParts } from './useDividendParts';

const isTrust = (s: AssetStructure | '') => s === 'etf_amit' || s === 'managed_fund';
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
  /** Everything saved, for the other part of the dividend. */
  annotations: Annotation[];
  defaults: AssetDefaults | undefined;
  /** The annual tax statement this payment is on, if any. */
  statement: StatementResult | undefined;
  /** Where a statement that can move to this payment's account is saved. */
  statementSavedUnder?: (fy: number) => string | undefined;
  /** Whether a year's AMIT cost base change needs the record dates (record-dates.ts). */
  datesNeededIn: (fy: number) => boolean;
  /** What the lists are worked out from, for the status they will show. */
  input: ComputeInput;
  /** Every activity the calculations use, to see when units changed. */
  activities: TaxActivity[];
  today: string;
  fyStart: string;
  /** To the Tax statements tab, at the year the payment is in as shown. */
  onOpenStatements: (fy: number) => void;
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
    annotations,
    defaults,
    statement,
    statementSavedUnder,
    datesNeededIn,
    input,
    activities,
    today,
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
  const [rate, setRate] = useState<CompanyRate>(
    ann?.companyTaxRate ? (String(ann.companyTaxRate) as CompanyRate) : '',
  );
  const [taxMeans, setTaxMeans] = useState<TaxFieldMeans | ''>(
    ann?.taxFieldMeans ?? defaults?.taxFieldMeans ?? '',
  );
  const [related, setRelated] = useState<RelatedAnswer>(ann?.relatedPayment ?? '');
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
  // The rest of the same dividend, when part was reinvested (design spec, "Reinvested dividends").
  const together = useDividendParts({ activity, saved: ann, activities, annotations, trust });
  const { other, otherDetails, pairedWith, parts, conflict } = together;
  const shardFy = fyOf(activity.date, fyStart);
  const taxTaken = Math.abs(activity.tax ?? 0) + Math.abs(pairedWith?.tax ?? 0);
  const stale =
    ann != null && (!fingerprintMatches(activity, ann.fingerprint) || together.otherChanged);
  const guess = inferTaxField(activity);

  const draft = useMemo((): DividendAnnotation => {
    const company = !trust;
    return {
      kind: 'dividend',
      activityId: activity.id,
      fingerprint: activityFingerprint(activity),
      // The status follows from the document (design spec, "Status and source").
      status: sourceDoc === 'estimate' ? 'estimated' : 'confirmed',
      ...(company && { sourceDoc }),
      ...(company && isDate(statementDate) && sourceDoc !== 'estimate' && { statementDate }),
      updatedAt: new Date().toISOString(),
      takenAs: ann?.takenAs ?? (activity.subtype === 'DRIP' ? 'drp' : 'cash'),
      ...(pairedWith && {
        pairedWith: {
          activityId: pairedWith.id,
          fingerprint: activityFingerprint(pairedWith),
        },
      }),
      ...(ann?.drpUnits != null && { drpUnits: ann.drpUnits }),
      ...(ann?.drpPrice != null && { drpPrice: ann.drpPrice }),
      ...(ann?.drpResidualAud != null && { drpResidualAud: ann.drpResidualAud }),
      ...(trust
        ? isDate(recordDate) && { recordDate }
        : ann?.recordDate && { recordDate: ann.recordDate }),
      ...(ann?.tfnWithheldAud != null && { tfnWithheldAud: ann.tfnWithheldAud }),
      ...(trust && isDate(periodEnd) && { periodEnd }),
      ...(isDate(exDate) && { exDate }),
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
    pairedWith,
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
        // Counted separately all the same, as another payment's details have one of the parts.
        conflict ? { ...draft, status: 'needs_review', reasons: noFix(conflict) } : draft,
        structure ? { ...defaults, assetId: activity.assetId ?? '', structure } : undefined,
        {
          fyStart,
          today,
          pairedWith: conflict ? undefined : pairedWith,
          otherPart: other,
          // As the list says it, for the year on screen.
          statementSavedUnder,
          ...(statement && {
            statementFy: statement.statement.fy,
            statementStatus: statement.status,
            statementReasons: statement.reasons,
          }),
        },
      ),
    [
      activity,
      draft,
      defaults,
      structure,
      fyStart,
      today,
      statement,
      statementSavedUnder,
      pairedWith,
      other,
      conflict,
    ],
  );

  const holding = { accountId: activity.accountId, assetId: activity.assetId ?? '' };
  // For the year the details on screen put the payment in, not the one last saved.
  const datesNeeded = datesNeededIn(preview.fy);
  const recordDates =
    trust && datesNeeded
      ? recordDateReview(
          {
            ...holding,
            activityId: activity.id,
            fy: preview.fy,
            recordDate: draft.recordDate,
            exDate: draft.exDate,
          },
          { activities },
        ).review
      : undefined;
  const datesProblem = trust
    ? distributionDatesProblem(activity.date, {
        recordDate: recordDate || undefined,
        exDate: exDate || undefined,
      })
    : null;

  // Changed since the sheet opened: a fix from the preview's panel would close the sheet and lose
  // the changes, and its year could come from a period end not saved (design spec, "Why a figure
  // needs review").
  // What is typed, not the draft worked out from it: text that isn't an amount yet (12x) changes
  // no draft, and would still be lost.
  const current = JSON.stringify([
    pairedWith?.id,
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
    inPayment: true,
    ...(current !== opened.current && {
      unsaved: 'Save the payment first: going to the fix would close it without your changes.',
    }),
  };

  // A company's franking credit is only as sure as the year's rules make it. A moment behind the
  // boxes, as it works out everything again.
  const later = useDeferredValue(draft);
  const replaces = together.replaces?.key;
  const line = useMemo(
    () =>
      !trust && structure && activity.assetId && !conflict
        ? previewPayment(input, later, {
            defaults: { ...defaults, assetId: activity.assetId, structure },
            replaces,
          })
        : undefined,
    [input, later, trust, structure, activity.assetId, conflict, defaults, replaces],
  );
  const creditLine = preview.frankingCreditAud > 0 ? line : undefined;
  const previewChip = (
    <StatusChip
      {...combine([
        paymentReview({ ...preview, ...(recordDates && { recordDates }) }),
        creditLine && { status: creditLine.creditStatus, reasons: creditLine.creditReasons },
      ])}
    />
  );

  // Only the dates on screen: one left unfinished in a box since hidden isn't saved, and couldn't be
  // put right.
  const datesShown = trust
    ? [recordDate, exDate, ...(statement ? [] : [periodEnd])]
    : [exDate, ...(sourceDoc === 'estimate' ? [] : [statementDate])];
  const datesValid = datesShown.every(dateOk);
  // Amounts: blank (work it out) or zero and up. Negative or garbled text can't be saved.
  const amountsValid = [franked, unfranked, credit].every(amountOk);
  const canSave = datesValid && !datesProblem && amountsValid && !saving && structure !== '';

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const changed =
        structure !== defaults?.structure || (registry || undefined) !== defaults?.registry;
      await adapter.store.save(draft, shardFy, {
        replaces: together.replaces,
        ...(activity.assetId &&
          structure &&
          changed && {
            defaults: {
              assetId: activity.assetId,
              patch: { structure, registry: registry || undefined },
            },
          }),
      });
      onSaved();
      onClose();
    } catch (e) {
      // Shows what is saved now, if it was changed elsewhere.
      onSaved();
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

  const notesField = (
    <Field label="Notes" htmlFor="au-notes">
      <Textarea
        id="au-notes"
        rows={2}
        maxLength={2000}
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
      />
    </Field>
  );

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SideSheetContent>
        <SideSheetHeader>
          <SheetTitle>
            {activity.symbol ?? 'Payment'} · paid {formatDate(activity.date)}
          </SheetTitle>
          <SheetDescription>
            <Received activity={activity} parts={parts} taxTaken={taxTaken} />
          </SheetDescription>
        </SideSheetHeader>

        <SideSheetBody>
          {stale && (
            <Alert variant="warning">
              <AlertDescription>
                This payment changed in Wealthfolio after these details were saved. Check them and
                save again.
              </AlertDescription>
            </Alert>
          )}

          <FieldRow>
            <Field
              label="Holding type"
              htmlFor="au-structure"
              help="Sets how all its payments are taxed."
            >
              <OptionSelect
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
              <OptionSelect
                id="au-registry"
                value={registry}
                onChange={setRegistry}
                options={REGISTRY_OPTIONS}
                placeholder="Not set"
              />
            </Field>
          </FieldRow>

          {trust && (
            <TrustPaymentFields
              statement={statement}
              savedUnder={statementSavedUnder?.(preview.fy)}
              notIssuedFy={preview.statementNotDue ? preview.fy : undefined}
              datesNeeded={datesNeeded}
              exDateNeeded={
                recordDate !== '' && unitsChangedNear({ activities }, holding, recordDate)
              }
              onOpenStatements={() => onOpenStatements(preview.fy)}
              periodEnd={periodEnd}
              onPeriodEnd={setPeriodEnd}
              recordDate={recordDate}
              onRecordDate={setRecordDate}
              exDate={exDate}
              onExDate={setExDate}
            />
          )}

          {structure && !trust && (
            <>
              {other && (
                <CombineParts
                  activity={activity}
                  other={other}
                  otherDetails={otherDetails}
                  detailsChanged={together.detailsChanged}
                  taxMeans={taxMeans || guess}
                  checked={pairedWith != null}
                  conflict={conflict}
                  onChange={together.setCombined}
                />
              )}
              <FieldRow>
                <Field label="Source" htmlFor="au-source-doc">
                  <OptionSelect
                    id="au-source-doc"
                    value={sourceDoc}
                    onChange={(v) => v && setSourceDoc(v)}
                    options={PAYMENT_SOURCE_OPTIONS}
                  />
                </Field>
                {sourceDoc !== 'estimate' && (
                  <DateField
                    label="Date on the document"
                    value={statementDate}
                    onChange={setStatementDate}
                  />
                )}
              </FieldRow>

              <DividendAmounts
                franked={franked}
                onFranked={setFranked}
                unfranked={unfranked}
                onUnfranked={setUnfranked}
                credit={credit}
                onCredit={setCredit}
                exDate={exDate}
                onExDate={setExDate}
                preview={preview}
              />

              {taxTaken > 0 && (
                <Field
                  label="Tax taken out"
                  htmlFor="au-tax-taken"
                  help={
                    <>
                      Wealthfolio shows <Money value={taxTaken} /> taken out of this payment as tax.
                      What was it?
                      {!taxMeans && (
                        <>
                          {' '}
                          If you don’t say, it’s treated as: {nameOf(TAX_TAKEN_OPTIONS, guess)}{' '}
                          <StatusChip status="estimated" />
                        </>
                      )}
                    </>
                  }
                >
                  <OptionSelect
                    id="au-tax-taken"
                    value={taxMeans}
                    onChange={setTaxMeans}
                    options={TAX_TAKEN_OPTIONS}
                    placeholder="Choose…"
                  />
                </Field>
              )}

              <MoreDividendFields
                rate={rate}
                onRate={setRate}
                related={related}
                onRelated={setRelated}
                notes={notesField}
                startOpen={ann?.notes != null}
              />
            </>
          )}

          {(!structure || trust) && notesField}

          {structure && (
            <PaymentSummary
              preview={preview}
              trust={trust}
              creditNote={creditLine?.creditStatus === 'estimated' ? creditLine?.creditNote : null}
              chip={
                previewFixes ? (
                  <FixProvider value={previewFixes}>{previewChip}</FixProvider>
                ) : (
                  previewChip
                )
              }
            />
          )}

          {datesProblem && datesValid && <p className="text-destructive text-sm">{datesProblem}</p>}
          {!amountsValid && (
            <p className="text-destructive text-sm">
              Amounts must be numbers of zero or more, or left blank.
            </p>
          )}
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        </SideSheetBody>

        <SideSheetFooter
          start={
            ann && (
              <Button variant="ghost" onClick={remove} disabled={saving}>
                Delete details
              </Button>
            )
          }
        >
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!canSave}>
            Save
          </Button>
        </SideSheetFooter>
      </SideSheetContent>
    </Sheet>
  );
}
