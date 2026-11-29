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
import { useMemo, useState } from 'react';
import {
  activityFingerprint,
  fyLabel,
  fyOf,
  incomeItem,
  worstStatus,
  type AssetDefaults,
  type AssetStructure,
  type DividendAnnotation,
  type TaxActivity,
  type TaxFieldMeans,
} from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import { Money, StatusChip } from './bits';
import { amountText, Field, NativeSelect, parseAmount } from './forms';

export const STRUCTURE_OPTIONS = [
  { value: 'ordinary_share', label: 'Company share' },
  { value: 'etf_amit', label: 'ETF or AMIT trust' },
  { value: 'managed_fund', label: 'Managed fund (trust)' },
] as const satisfies readonly { value: AssetStructure; label: string }[];

export const TAX_FIELD_OPTIONS = [
  { value: 'tfn', label: 'TFN amounts withheld' },
  { value: 'foreign', label: 'Foreign tax withheld' },
  { value: 'non_resident', label: 'Non-resident withholding' },
  { value: 'none', label: 'Not tax: ignore it' },
] as const satisfies readonly { value: TaxFieldMeans; label: string }[];

const RATE_OPTIONS = [
  { value: '0.3', label: '30%' },
  { value: '0.25', label: '25% (base rate entity)' },
] as const;

const RELATED_OPTIONS = [
  { value: 'none', label: 'None made' },
  { value: 'made', label: 'Made' },
  { value: 'unknown', label: 'Not sure' },
] as const;

const STATUS_OPTIONS = [
  { value: 'confirmed', label: 'Confirmed: copied from the statement' },
  { value: 'estimated', label: 'Estimated: my best guess' },
] as const;

const isTrust = (s: AssetStructure | '') => s === 'etf_amit' || s === 'managed_fund';
const isDate = (s: string) => s === '' || /^\d{4}-\d{2}-\d{2}$/.test(s);

interface Props {
  adapter: DataAdapter;
  activity: TaxActivity;
  annotation: DividendAnnotation | undefined;
  defaults: AssetDefaults | undefined;
  fyStart: string;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Edit one dividend's annotation (design spec, "Flows" 2: Fix a dividend). The
 * Wealthfolio activity is shown read-only; only the annotation is saved.
 */
export function DividendSheet({ adapter, activity, annotation: ann, defaults, fyStart, onClose, onSaved }: Props) {
  const [structure, setStructure] = useState<AssetStructure | ''>(defaults?.structure ?? '');
  const [periodEnd, setPeriodEnd] = useState(ann?.periodEnd ?? '');
  const [recordDate, setRecordDate] = useState(ann?.recordDate ?? '');
  const [exDate, setExDate] = useState(ann?.exDate ?? '');
  const [franked, setFranked] = useState(amountText(ann?.frankedAud));
  const [unfranked, setUnfranked] = useState(amountText(ann?.unfrankedAud));
  const [credit, setCredit] = useState(amountText(ann?.frankingCreditAud));
  const [rate, setRate] = useState<'0.3' | '0.25' | ''>(ann?.companyTaxRate ? (String(ann.companyTaxRate) as '0.3' | '0.25') : '');
  const [taxMeans, setTaxMeans] = useState<TaxFieldMeans | ''>(ann?.taxFieldMeans ?? '');
  const [related, setRelated] = useState<'none' | 'made' | 'unknown' | ''>(ann?.relatedPayment ?? '');
  const [status, setStatus] = useState<'confirmed' | 'estimated'>(ann?.status === 'estimated' ? 'estimated' : 'confirmed');
  const [source, setSource] = useState(ann?.source ?? '');
  const [notes, setNotes] = useState(ann?.notes ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trust = isTrust(structure);
  const shardFy = fyOf(activity.date, fyStart);
  const taxField = Math.abs(activity.tax ?? 0);
  const stale = ann != null && ann.fingerprint !== activityFingerprint(activity);

  const draft = useMemo((): DividendAnnotation => {
    const keepCompany = !trust;
    return {
      kind: 'dividend',
      activityId: activity.id,
      fingerprint: activityFingerprint(activity),
      status,
      updatedAt: new Date().toISOString(),
      takenAs: ann?.takenAs ?? (activity.subtype === 'DRIP' ? 'drp' : 'cash'),
      ...(ann?.drpUnits != null && { drpUnits: ann.drpUnits }),
      ...(ann?.drpPrice != null && { drpPrice: ann.drpPrice }),
      ...(ann?.drpResidualAud != null && { drpResidualAud: ann.drpResidualAud }),
      ...(ann?.tfnWithheldAud != null && { tfnWithheldAud: ann.tfnWithheldAud }),
      ...(periodEnd && { periodEnd }),
      ...(recordDate && { recordDate }),
      ...(exDate && { exDate }),
      ...(keepCompany && parseAmount(franked) != null && { frankedAud: parseAmount(franked) }),
      ...(keepCompany && parseAmount(unfranked) != null && { unfrankedAud: parseAmount(unfranked) }),
      ...(keepCompany && parseAmount(credit) != null && { frankingCreditAud: parseAmount(credit) }),
      ...(keepCompany && rate && { companyTaxRate: Number(rate) as 0.3 | 0.25 }),
      ...(taxMeans && { taxFieldMeans: taxMeans }),
      ...(keepCompany && related && { relatedPayment: related }),
      ...(source.trim() && { source: source.trim() }),
      ...(notes.trim() && { notes: notes.trim() }),
    };
  }, [activity, ann, trust, status, periodEnd, recordDate, exDate, franked, unfranked, credit, rate, taxMeans, related, source, notes]);

  const preview = useMemo(
    () => incomeItem(activity, draft, structure ? { ...defaults, assetId: activity.assetId ?? '', structure } : undefined, { fyStart }),
    [activity, draft, defaults, structure, fyStart],
  );

  const datesValid = isDate(periodEnd) && isDate(recordDate) && isDate(exDate);
  const canSave = datesValid && !saving && structure !== '';

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      if (activity.assetId && structure && structure !== defaults?.structure) {
        await adapter.store.saveAssetDefaults({ ...defaults, assetId: activity.assetId, structure });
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
            {activity.symbol ?? 'Dividend'} · paid {activity.date}
          </SheetTitle>
          <SheetDescription>
            From Wealthfolio (read-only): cash <Money value={Math.abs(activity.amount ?? 0)} />
            {taxField > 0 && (
              <>
                , tax field <Money value={taxField} />
              </>
            )}
            {activity.subtype && <>, {activity.subtype}</>}.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-4 px-4">
          {stale && (
            <Alert variant="warning">
              <AlertDescription>This activity changed in Wealthfolio after these details were saved. Check them and save again.</AlertDescription>
            </Alert>
          )}

          <Field
            label="Holding type"
            htmlFor="au-structure"
            help={`Applies to every payment from ${activity.symbol ?? 'this holding'}. It decides how the payment is taxed.`}
          >
            <NativeSelect id="au-structure" value={structure} onChange={setStructure} options={STRUCTURE_OPTIONS} placeholder="Choose…" />
          </Field>

          {trust && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Distribution period end"
                htmlFor="au-period-end"
                help="Last day of the period, from the statement. Sets the financial year: 30 June 2026 is FY 2025/26."
              >
                <Input id="au-period-end" type="date" value={periodEnd} onChange={(e) => setPeriodEnd(e.target.value)} />
              </Field>
              <Field label="Record date" htmlFor="au-record-date" help="Used to spread AMIT cost base changes.">
                <Input id="au-record-date" type="date" value={recordDate} onChange={(e) => setRecordDate(e.target.value)} />
              </Field>
            </div>
          )}

          {structure && !trust && (
            <>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Franked amount" htmlFor="au-franked">
                  <Input id="au-franked" inputMode="decimal" value={franked} onChange={(e) => setFranked(e.target.value)} />
                </Field>
                <Field label="Unfranked amount" htmlFor="au-unfranked">
                  <Input id="au-unfranked" inputMode="decimal" value={unfranked} onChange={(e) => setUnfranked(e.target.value)} />
                </Field>
                <Field label="Franking credit" htmlFor="au-credit" help="Blank: calculated.">
                  <Input id="au-credit" inputMode="decimal" value={credit} onChange={(e) => setCredit(e.target.value)} />
                </Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Company tax rate" htmlFor="au-rate" help="Only used when the credit is blank.">
                  <NativeSelect id="au-rate" value={rate} onChange={setRate} options={RATE_OPTIONS} placeholder="Holding default (30%)" />
                </Field>
                <Field
                  label="Related payments"
                  htmlFor="au-related"
                  help="Did you pass on this dividend's benefit to someone else (s 207-145)? Blank: use the year's declaration in Settings."
                >
                  <NativeSelect id="au-related" value={related} onChange={setRelated} options={RELATED_OPTIONS} placeholder="Use year declaration" />
                </Field>
              </div>
              <Field label="Ex-dividend date" htmlFor="au-ex-date" help="For the 45-day holding period rule.">
                <Input id="au-ex-date" type="date" value={exDate} onChange={(e) => setExDate(e.target.value)} />
              </Field>
            </>
          )}

          {taxField > 0 && (
            <Field
              label="The activity's tax field is"
              htmlFor="au-tax-means"
              help={defaults?.taxFieldMeans ? 'Blank: use the holding default.' : 'Wealthfolio does not say what kind of tax this is.'}
            >
              <NativeSelect
                id="au-tax-means"
                value={taxMeans}
                onChange={setTaxMeans}
                options={TAX_FIELD_OPTIONS}
                placeholder={defaults?.taxFieldMeans ? `Holding default (${TAX_FIELD_OPTIONS.find((o) => o.value === defaults.taxFieldMeans)?.label})` : 'Choose…'}
              />
            </Field>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="These details are" htmlFor="au-status">
              <NativeSelect id="au-status" value={status} onChange={(v) => v && setStatus(v)} options={STATUS_OPTIONS} />
            </Field>
            <Field label="Source" htmlFor="au-source" help="e.g. Computershare payment advice">
              <Input id="au-source" value={source} onChange={(e) => setSource(e.target.value)} />
            </Field>
          </div>
          <Field label="Notes" htmlFor="au-notes">
            <Textarea id="au-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>

          {structure && (
            <div className="bg-muted/50 space-y-1 rounded-md p-3 text-sm">
              <div className="flex items-center justify-between">
                <span>
                  Financial year: <strong>{fyLabel(preview.fy)}</strong>
                </span>
                <StatusChip status={worstStatus(preview.amountsStatus, preview.fyStatus)} />
              </div>
              {trust ? (
                <p className="text-muted-foreground text-xs">
                  Trust income comes from the AMMA statement, entered once it is supported. This payment only sets the year.
                </p>
              ) : (
                <p className="text-muted-foreground text-xs">
                  Franked <Money value={preview.frankedAud} />, unfranked <Money value={preview.unfrankedAud} />, credit{' '}
                  <Money value={preview.frankingCreditAud} />.
                </p>
              )}
              {preview.issues.map((i) => (
                <p key={i.code} className="text-xs text-amber-700 dark:text-amber-400">
                  {i.message}
                </p>
              ))}
            </div>
          )}

          {!datesValid && <p className="text-destructive text-sm">Dates must be YYYY-MM-DD.</p>}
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
