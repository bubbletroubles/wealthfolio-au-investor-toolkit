import { Button, Card, CardContent, CardHeader, CardTitle, Checkbox, Input, Label, Textarea } from '@wealthfolio/ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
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

/** One statement line: the label or wording on the left, the amount on the right (as printed). */
function Line({ id, code, text, help, children }: { id: string; code?: string; text: string; help?: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[1fr_9rem] items-center gap-x-4 gap-y-0.5 border-b py-2 last:border-b-0">
      <label htmlFor={id} className="text-sm">
        {code && <span className="mr-2 inline-block w-9 font-mono font-medium">{code}</span>}
        {text}
        {help && <span className="text-muted-foreground block text-xs">{help}</span>}
      </label>
      {children}
    </div>
  );
}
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
export function StatementEditor(props: Props) {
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

  const top = useRef<HTMLDivElement>(null);
  useEffect(() => top.current?.scrollIntoView({ block: 'start' }), []);

  const amountInput = (k: string) => (
    <Input
      id={`au-st-${k}`}
      inputMode="decimal"
      placeholder="0.00"
      className="text-right tabular-nums"
      value={amounts[k] ?? ''}
      onChange={set(k)}
    />
  );
  const money = (k: string, text: string, help?: string) => (
    <Line id={`au-st-${k}`} text={text} help={help}>
      {amountInput(k)}
    </Line>
  );

  return (
    <div ref={top} className="scroll-mt-4 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <Button variant="ghost" size="sm" className="-ml-2" onClick={onClose}>
            ← Tax statements
          </Button>
          <h2 className="text-xl font-semibold">
            {symbol} annual tax statement · year ended 30 June {fy}
          </h2>
          <p className="text-muted-foreground text-sm">
            {accountName} · {fyLabel(fy)}. Copy the figures down the page as printed. Blank means $0.00.
          </p>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
        <div className="space-y-4">
          <Card>
            <CardContent className="grid gap-4 pt-6 sm:grid-cols-2">
              <Field label="Issued by" htmlFor="au-st-issuer">
                <NativeSelect id="au-st-issuer" value={issuer} onChange={setIssuer} options={ISSUER_OPTIONS} placeholder="Choose…" />
              </Field>
              <Field label="Date on the statement" htmlFor="au-st-date">
                <Input id="au-st-date" type="date" value={statementDate} onChange={(e) => setStatementDate(e.target.value)} />
              </Field>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Part A: tax return items</CardTitle>
            </CardHeader>
            <CardContent>
              {PART_A.map((p) => (
                <Line key={p.label} id={`au-st-${p.label}`} code={p.label} text={p.text}>
                  {amountInput(p.label)}
                </Line>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Part B: capital gains</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <Field label="Does the Capital Gains section have an “AMIT CGT gross up amount” line?" htmlFor="au-st-style">
                <NativeSelect id="au-st-style" value={style} onChange={(v) => v && setStyle(v)} options={GROSS_UP_OPTIONS} />
              </Field>
              <div>
                {money('discounted', 'Discounted capital gains', 'Add up every “Discounted capital gains” line.')}
                {money('otherMethod', 'Capital gains – other method', 'Add up every “other method” line.')}
                {style === 'post_discount' && money('amitGrossUp', 'AMIT CGT gross up amount')}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Part B: cash and cost base</CardTitle>
            </CardHeader>
            <CardContent>
              {money('gross', 'Gross amount (Cash Distribution column)')}
              {money('nane', 'Non-assessable non-exempt amount')}
              {money('excess', 'AMIT cost base net amount – excess', 'Reduces the cost base.')}
              {money('shortfall', 'AMIT cost base net amount – shortfall', 'Increases the cost base.')}
              {money('tfnWithheld', 'Less TFN amounts withheld')}
              {money('nonResidentWithheld', 'Less non-resident withholding tax', 'Add both lines if there are two.')}
              {money('net', 'Net Cash Distribution')}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="pt-6">
              <Field label="Notes" htmlFor="au-st-notes">
                <Textarea id="au-st-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
              </Field>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4 lg:sticky lg:top-4">
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Payments this statement covers</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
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
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">
                {allOk ? '✓ The figures add up' : checks.length === 0 ? 'Checks' : 'Some figures don’t add up'}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-1.5">
              {(!hasFigures || checks.length === 0) && (
                <p className="text-muted-foreground text-xs">Fill in the figures and the cash section to check the statement.</p>
              )}
              {hasFigures &&
                checks.map((c) => (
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
              {hasFigures && !allOk && checks.length > 0 && (
                <p className="text-xs">You can still save; the statement stays Needs review until the figures add up.</p>
              )}
            </CardContent>
          </Card>

          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
          {issuer && <p className="text-muted-foreground text-xs">Source: {nameOf(ISSUER_OPTIONS, issuer)} · Annual tax statement · {fyLabel(fy)}</p>}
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
              <Button onClick={save} disabled={saving || !hasFigures}>
                Save
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
