import {
  Button,
  Checkbox,
  Input,
  Label,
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
  attributeFy,
  checkStatement,
  fyLabel,
  statementKey,
  suggestPayments,
  type AssetDefaults,
  type DistributionAnnotation,
  type DividendAnnotation,
  type StatementLabel,
  type StatementResult,
  type TaxActivity,
} from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import { Money } from './bits';
import { amountText, Field, NativeSelect, parseAmount } from './forms';
import { ISSUER_DISCOUNT_STYLE, ISSUER_OPTIONS, nameOf, PART_A } from './options';

const GROSS_UP_OPTIONS = [
  { value: 'post_discount', label: 'Yes: there is an “AMIT CGT gross up amount” line' },
  { value: 'grossed_up', label: 'No: discounted gains are shown before the discount' },
] as const;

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
export function StatementSheet(props: Props) {
  const { adapter, accountId, accountName, assetId, symbol, fy, existing, allStatements, activities, defaults, fyStart, onClose, onSaved } = props;
  const s = existing?.statement;
  const key = statementKey(accountId, assetId, fy);

  const [issuer, setIssuer] = useState(defaults?.issuer ?? '');
  const defaultStyle =
    s?.capitalGains.discountedShownAs ??
    (defaults?.ammaConventions?.discountedReportedGrossedUp != null
      ? defaults.ammaConventions.discountedReportedGrossedUp
        ? 'grossed_up'
        : 'post_discount'
      : (ISSUER_DISCOUNT_STYLE[defaults?.issuer ?? ''] ?? 'post_discount'));
  const [style, setStyle] = useState<'post_discount' | 'grossed_up'>(defaultStyle);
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
    excess: amountText(s?.amit.excess),
    shortfall: amountText(s?.amit.shortfall),
  }));
  const set = (k: string) => (e: React.ChangeEvent<HTMLInputElement>) => setAmounts((a) => ({ ...a, [k]: e.target.value }));
  const n = (k: string) => parseAmount(amounts[k] ?? '');

  // Payments for this holding in this account, near the statement's year.
  const dividendAnn = useMemo(() => new Map(props.dividendAnnotations.map((a) => [a.activityId, a])), [props.dividendAnnotations]);
  const linkedElsewhere = useMemo(
    () => new Set(allStatements.filter((st) => st.key !== key).flatMap((st) => st.statement.payments.map((p) => p.activityId))),
    [allStatements, key],
  );
  const candidates = useMemo(
    () =>
      activities
        .filter((a) => a.type === 'DIVIDEND' && a.accountId === accountId && a.assetId === assetId && !linkedElsewhere.has(a.id))
        .filter((a) => Math.abs(attributeFy(a, 'etf_amit', dividendAnn.get(a.id), { fyStart }).fy - fy) <= 1)
        .sort((a, b) => a.date.localeCompare(b.date)),
    [activities, accountId, assetId, linkedElsewhere, dividendAnn, fy, fyStart],
  );
  const [selected, setSelected] = useState<Set<string>>(
    () =>
      new Set(
        s
          ? s.payments.map((p) => p.activityId)
          : suggestPayments({ accountId, assetId, fy, activities, dividendAnnotations: dividendAnn, linkedElsewhere, fyStart }).map((a) => a.id),
      ),
  );
  const selectedPayments = candidates.filter((a) => selected.has(a.id));

  const draft = useMemo((): DistributionAnnotation => {
    const labels: Partial<Record<StatementLabel, number>> = {};
    for (const p of PART_A) {
      const v = n(p.label);
      if (v != null) labels[p.label] = v;
    }
    const pick = <K extends string>(...ks: K[]) =>
      Object.fromEntries(ks.map((k) => [k, n(k)]).filter(([, v]) => v != null)) as Partial<Record<K, number>>;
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
        discountedShownAs: style,
        ...pick('discounted', 'otherMethod'),
        ...(style === 'post_discount' ? pick('amitGrossUp') : {}),
      },
      cash: pick('gross', 'tfnWithheld', 'nonResidentWithheld', 'net'),
      ...(n('nane') != null && { nane: n('nane') }),
      amit: pick('excess', 'shortfall'),
      payments: selectedPayments.map((a) => ({ activityId: a.id, fingerprint: activityFingerprint(a) })),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [amounts, style, statementDate, notes, selectedPayments, accountId, assetId, fy]);

  const checks = useMemo(() => checkStatement(draft, selectedPayments), [draft, selectedPayments]);
  const allOk = checks.length > 0 && checks.every((c) => c.ok);
  const hasFigures = Object.keys(draft.labels).length > 0;

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const nextDefaults: AssetDefaults = {
        ...defaults,
        assetId,
        structure: defaults?.structure ?? 'etf_amit',
        ammaConventions: { ...defaults?.ammaConventions, discountedReportedGrossedUp: style === 'grossed_up' },
      };
      if (issuer) nextDefaults.issuer = issuer;
      await adapter.store.saveAssetDefaults(nextDefaults);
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

  const money = (k: string, label: string, help?: string) => (
    <Field label={label} htmlFor={`au-st-${k}`} help={help}>
      <Input id={`au-st-${k}`} inputMode="decimal" placeholder="0.00" value={amounts[k] ?? ''} onChange={set(k)} />
    </Field>
  );

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>
            {symbol} annual tax statement · year ended 30 June {fy}
          </SheetTitle>
          <SheetDescription>
            {accountName} · {fyLabel(fy)}. Copy the figures down the page as printed. Blank means $0.00.
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 px-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Issued by" htmlFor="au-st-issuer">
              <NativeSelect id="au-st-issuer" value={issuer} onChange={setIssuer} options={ISSUER_OPTIONS} placeholder="Choose…" />
            </Field>
            <Field label="Date on the statement" htmlFor="au-st-date">
              <Input id="au-st-date" type="date" value={statementDate} onChange={(e) => setStatementDate(e.target.value)} />
            </Field>
          </div>

          <section className="space-y-3">
            <h3 className="font-medium">Part A: tax return items</h3>
            <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
              {PART_A.map((p) => (
                <Field key={p.label} label={`${p.label} · ${p.text}`} htmlFor={`au-st-${p.label}`}>
                  <Input id={`au-st-${p.label}`} inputMode="decimal" placeholder="0.00" value={amounts[p.label] ?? ''} onChange={set(p.label)} />
                </Field>
              ))}
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="font-medium">Part B: capital gains</h3>
            <Field label="Does the Capital Gains section have an “AMIT CGT gross up amount” line?" htmlFor="au-st-style">
              <NativeSelect id="au-st-style" value={style} onChange={(v) => v && setStyle(v)} options={GROSS_UP_OPTIONS} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-3">
              {money('discounted', 'Discounted capital gains', 'Add up every “Discounted capital gains” line.')}
              {money('otherMethod', 'Capital gains – other method', 'Add up every “other method” line.')}
              {style === 'post_discount' && money('amitGrossUp', 'AMIT CGT gross up amount')}
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="font-medium">Part B: cash and cost base</h3>
            <div className="grid gap-4 sm:grid-cols-2">
              {money('gross', 'Gross amount (Cash Distribution column)')}
              {money('nane', 'Non-assessable non-exempt amount')}
              {money('excess', 'AMIT cost base net amount – excess (reduce cost base)')}
              {money('shortfall', 'AMIT cost base net amount – shortfall (increase cost base)')}
              {money('tfnWithheld', 'Less TFN amounts withheld')}
              {money('nonResidentWithheld', 'Less non-resident withholding tax (both lines)')}
              {money('net', 'Net Cash Distribution')}
            </div>
          </section>

          <section className="space-y-2">
            <h3 className="font-medium">Payments this statement covers</h3>
            <p className="text-muted-foreground text-xs">
              Usually four quarterly payments, the last paid in July after the year ends. Ticked ones count in {fyLabel(fy)}.
            </p>
            {candidates.length === 0 ? (
              <p className="text-muted-foreground text-sm">No payments from {symbol} in this account near this year.</p>
            ) : (
              candidates.map((a) => (
                <div key={a.id} className="flex items-center gap-2 text-sm">
                  <Checkbox
                    id={`au-st-p-${a.id}`}
                    checked={selected.has(a.id)}
                    onCheckedChange={(v) =>
                      setSelected((cur) => {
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
              ))
            )}
          </section>

          {hasFigures && (
            <section className="bg-muted/50 space-y-1 rounded-md p-3 text-sm">
              <p className="font-medium">{allOk ? '✓ The figures add up' : checks.length === 0 ? 'Checks' : 'Some figures don’t add up'}</p>
              {checks.length === 0 && <p className="text-muted-foreground text-xs">Fill in the cash figures to check the statement.</p>}
              {checks.map((c) => (
                <p key={c.id} className={c.ok ? 'text-muted-foreground text-xs' : 'text-xs text-amber-700 dark:text-amber-400'}>
                  {c.ok ? '✓' : '✗'} {c.label}
                  {!c.ok && (
                    <>
                      {' '}
                      — expected <Money value={c.expected} />, got <Money value={c.actual} />
                    </>
                  )}
                </p>
              ))}
              {!allOk && checks.length > 0 && (
                <p className="text-xs">You can still save; the statement stays Needs review until the figures add up.</p>
              )}
            </section>
          )}

          <Field label="Notes" htmlFor="au-st-notes">
            <Textarea id="au-st-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </Field>
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
          {issuer && <p className="text-muted-foreground text-xs">Source: {nameOf(ISSUER_OPTIONS, issuer)} · Annual tax statement · {fyLabel(fy)}</p>}
        </div>

        <SheetFooter className="flex-row justify-between gap-2">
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
            <Button onClick={save} disabled={saving || !hasFigures}>
              Save
            </Button>
          </div>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
