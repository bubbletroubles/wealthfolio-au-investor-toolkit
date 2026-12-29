import {
  Alert,
  AlertDescription,
  Button,
  Input,
  Sheet,
  SheetDescription,
  SheetTitle,
  TableCell,
  TableHead,
  TableRow,
} from '@wealthfolio/ui';
import { useMemo, useState } from 'react';
import {
  activityFingerprint,
  conversionText,
  annotationKeyOf,
  cgtRulesFor,
  discountEligibleFrom,
  discountToday,
  fingerprintMatches,
  fyOf,
  isZeroUnits,
  MATCHING_METHODS,
  METHOD_HELP,
  METHOD_LABEL,
  METHOD_TEXT,
  methodOriginText,
  parcelOutcome,
  type Disposal,
  previewSale,
  applyPost2027Rules,
  gainParts,
  ownerReviewed,
  type Post2027Context,
  type UnknownOwners,
  requiresPost2027Rules,
  isPreCgt,
  POST_2027_START,
  suggestPicks,
  combine,
  type MatchingMethod,
  type ParcelInput,
  type ParcelSelection,
  type SalePool,
  type TaxActivity,
  isSaleLocked,
  lockedThrough,
  taxpayerOfAccount,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { formatUnits, Money, StatusChip } from '../shared/bits';
import { FixProvider, useOptionalFixes } from '../shared/FixActions';
import { Field, OptionSelect, parseAmount } from '../shared/forms';
import { inSettingsQueue } from '../shared/useSaveSettings';
import {
  SideSheetBody,
  SideSheetContent,
  SideSheetFooter,
  SideSheetHeader,
} from '../shared/SheetLayout';
import { StickyTable } from '../shared/StickyTable';

interface Props {
  adapter: DataAdapter;
  /** The SELL activity. */
  sale: TaxActivity;
  pool: SalePool;
  existing: ParcelSelection | undefined;
  parcelInput: ParcelInput;
  /** The rules for sales from 1 July 2027, so the preview splits the gain as the saved sale will. */
  post2027?: Post2027Context;
  /** The statements' review, so the preview has the status the saved sale will. */
  statementReview?: (disposals: Disposal[]) => Disposal[];
  /** New accounts the sale waits on, so the preview has the status the saved sale will. */
  ownersOf?: UnknownOwners;
  accountName: string;
  fyStart: string;
  onClose: () => void;
  /** Reload the stored data; a promise that settles when the reload is done. */
  onSaved: () => void | Promise<unknown>;
}

/** The choice for one sale: the default (the holding's or the portfolio's), a method, or the parcels themselves. */
type Choice = 'default' | MatchingMethod | 'specific';

/**
 * How one sale picks its parcels (design spec, "Parcel management"): the portfolio default
 * (Settings), a method for this sale, or the parcels themselves (specific identification),
 * Where the records can't show which units were sold, the ATO accepts first in, first out or
 * the taxpayer's own selection, kept on record (TD 33 paras 3 and 4; Guide to capital gains
 * tax 2026, "Identifying shares or units sold"). Saved as the sale's parcel selection;
 * Wealthfolio's activity is not changed.
 */
export function ParcelPickerSheet({
  adapter,
  sale,
  pool,
  existing,
  parcelInput,
  post2027,
  statementReview,
  ownersOf,
  accountName,
  fyStart,
  onClose,
  onSaved,
}: Props) {
  const { proceedsPerUnit } = pool;
  // E10 gains included, so the sheet ranks and shows gains as the sale makes them.
  const context = {
    date: pool.date,
    proceedsPerUnit,
    discountRate: pool.discountRate,
    keepsDiscount: pool.keepsDiscount,
    excess: pool.excess,
  };
  // The rules for what a discount still to come covers: the account's taxpayer's.
  const taxpayerId = taxpayerOfAccount(parcelInput.settings, sale.accountId);
  const taxpayer = parcelInput.settings?.taxpayers?.find((t) => t.id === taxpayerId);
  const rules = cgtRulesFor(taxpayer ?? { entity: 'individual' });
  // Units as text: six decimal places unless that would change the value, so a prefilled
  // whole parcel never reads as more than it holds.
  const unitText = (u: number) => {
    if (u === 0) return '';
    const r = Number(u.toFixed(6));
    return String(Math.abs(r - u) <= 1e-9 ? r : u);
  };
  const textFor = (picks: { parcelId: string; units: number }[]) =>
    Object.fromEntries(
      pool.parcels.map((p) => [
        p.id,
        unitText(picks.filter((x) => x.parcelId === p.id).reduce((t, x) => t + x.units, 0)),
      ]),
    );
  // Whether the saved choice is what the sale uses: the engine checks it fits the parcels held and the units sold.
  const savedFits = existing != null && pool.savedPicksFit === true;
  const [choice, setChoice] = useState<Choice>(
    existing?.method ?? (existing ? 'specific' : 'default'),
  );
  const methodOf = (c: Choice): MatchingMethod | null =>
    c === 'default' ? pool.defaultMethod : c === 'specific' ? null : c;
  // Typed units, for "Choose parcels myself": the saved parcels while they still fit, else what
  // the sale's own method (or the portfolio default) picks now.
  const [units, setUnits] = useState<Record<string, string>>(() =>
    textFor(
      existing && savedFits && existing.picks.length > 0
        ? existing.picks
        : suggestPicks(existing?.method ?? pool.defaultMethod, pool.parcels, pool.units, context),
    ),
  );
  // A locked sale keeps the parcels it has (design spec, "Locking past sales").
  const locked = isSaleLocked(parcelInput.settings, sale.accountId, sale.date);
  // As opened: going to a fix closes the sheet, and would lose what has changed since.
  const [opened] = useState({ choice, units });
  const fixes = useOptionalFixes();
  const unsaved =
    !locked &&
    (choice !== opened.choice ||
      (choice === 'specific' && JSON.stringify(units) !== JSON.stringify(opened.units)));
  const previewFixes = fixes && {
    ...fixes,
    ...(unsaved && {
      unsaved: 'Save the parcels first: going to the fix would close this without your changes.',
    }),
  };
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const method = methodOf(choice);
  // A method's own picks are shown, not typed, and saved at full precision.
  const methodPicks = method
    ? suggestPicks(method, pool.parcels, pool.units, context).filter((x) => x.units > 0)
    : null;
  const shownUnits = methodPicks ? textFor(methodPicks) : units;
  const picks =
    methodPicks ??
    pool.parcels
      .map((p) => ({ parcelId: p.id, units: parseAmount(units[p.id] ?? '') ?? 0 }))
      .filter((x) => x.units !== 0);
  const rowOk = (id: string) => {
    if (method) return true;
    const text = units[id] ?? '';
    if (text.trim() === '') return true;
    const n = parseAmount(text);
    const held = pool.parcels.find((p) => p.id === id)!.units;
    return n != null && n >= 0 && n <= held + 1e-9;
  };
  const allRowsOk = pool.parcels.every((p) => rowOk(p.id));
  const chosen = picks.reduce((t, x) => t + x.units, 0);
  const adds = isZeroUnits(chosen - pool.units);
  const preview = useMemo(
    () => {
      if (choice === 'default') return previewSale(parcelInput, sale.id, null);
      if (method) return previewSale(parcelInput, sale.id, { method, picks });
      return allRowsOk && adds ? previewSale(parcelInput, sale.id, { picks }) : null;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [choice, JSON.stringify(picks), allRowsOk, adds, parcelInput, sale.id],
  );
  const rebuilt = preview?.applied ? preview.disposals : [];
  const marked = statementReview ? statementReview(rebuilt) : rebuilt;
  const split = post2027 ? applyPost2027Rules(marked, post2027) : marked;
  const lines = ownersOf ? split.map((d) => ownerReviewed(d, ownersOf)) : split;
  const total = lines.reduce((t, d) => t + d.gainOrLoss, 0);
  // From 1 July 2027 the deferred gain and the gain after it count apart (s 112-160).
  const parts = lines.flatMap(gainParts);
  const discountGains = parts
    .filter((x) => x.amount > 0 && x.discountable)
    .reduce((t, x) => t + x.amount, 0);
  const otherGains = parts
    .filter((x) => x.amount > 0 && !x.discountable)
    .reduce((t, x) => t + x.amount, 0);
  const losses = parts.filter((x) => x.amount < 0).reduce((t, x) => t + x.amount, 0);
  const stale = existing != null && !fingerprintMatches(sale, existing.fingerprint);
  // `sale` is as entered in Wealthfolio; the parcels were built from it in Australian dollars.
  const converted = parcelInput.activities.find((a) => a.id === sale.id)?.converted;
  const options = [
    {
      value: 'default' as const,
      label: `${methodOriginText({ source: pool.defaultFrom.source })}: ${METHOD_TEXT[METHOD_LABEL[pool.defaultMethod]]}`,
    },
    ...MATCHING_METHODS.map((m) => ({ value: m, label: METHOD_TEXT[METHOD_LABEL[m]] })),
    { value: 'specific' as const, label: 'Choose parcels myself' },
  ];

  const run = async (write: () => Promise<void>) => {
    setSaving(true);
    setError(null);
    try {
      await write();
      onSaved();
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      // Part of the write may have been stored: reload it before Save works again, so a
      // second save acts on the choice as it is stored now.
      await Promise.resolve(onSaved()).catch(() => undefined);
      setSaving(false);
    }
  };

  const save = () =>
    run(() =>
      // In the settings queue, checked against the lock as stored now: a lock saved after
      // this sheet opened still refuses the change (design spec, "Locking past sales").
      inSettingsQueue(async () => {
        const current = (await adapter.store.loadSettings()) ?? parcelInput.settings;
        if (isSaleLocked(current, sale.accountId, sale.date))
          throw new Error(
            'This sale is now in a locked period, so its parcels can’t change. Unlock it in Settings to amend a return.',
          );
        await writeChoice();
      }),
    );
  const writeChoice = async () => {
    // The default is no saved choice at all.
    if (choice === 'default') {
      if (existing) await adapter.store.remove(annotationKeyOf(existing));
      return;
    }
    const selection: ParcelSelection = {
      kind: 'parcel_selection',
      activityId: sale.id,
      fingerprint: activityFingerprint(sale),
      // With a method, the parcels it picks now are recorded too: the record of the sale.
      ...(method ? { method, picks } : { picks }),
      status: 'confirmed',
      updatedAt: new Date().toISOString(),
    };
    await adapter.store.save(selection, fyOf(sale.date, fyStart));
  };

  const held = pool.parcels.reduce((t, p) => t + p.units, 0);
  const lockedThroughDate = locked
    ? lockedThrough(parcelInput.settings, taxpayerOfAccount(parcelInput.settings, sale.accountId))
    : null;
  const canSave =
    !locked &&
    (choice === 'default' || (method ? adds : allRowsOk && adds && preview?.applied === true));

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SideSheetContent width="3xl">
        <SideSheetHeader>
          <SheetTitle>{sale.symbol ?? 'Holding'} · parcels sold</SheetTitle>
          <SheetDescription>
            From Wealthfolio: {formatUnits(pool.units)} units sold on {pool.date} from {accountName}
            ,{' '}
            {proceedsPerUnit != null ? (
              <>
                for <Money value={proceedsPerUnit} /> a unit after brokerage.
              </>
            ) : (
              'with no price or amount, so the proceeds are unknown: add them in Wealthfolio.'
            )}{' '}
            {converted && `${conversionText(converted)} `}
            Choose which parcels they came from.
          </SheetDescription>
        </SideSheetHeader>

        <SideSheetBody measured>
          {locked && (
            <Alert variant="warning">
              <AlertDescription>
                Sales up to {lockedThroughDate} are locked in Settings, so this sale keeps its
                parcels. Unlock them there to change it, for example to amend a lodged return.
              </AlertDescription>
            </Alert>
          )}
          {stale && (
            <Alert variant="warning">
              <AlertDescription>
                This sale changed in Wealthfolio after its parcels were chosen. Check them and save
                again.
              </AlertDescription>
            </Alert>
          )}
          {existing && !savedFits && (
            <Alert variant="warning">
              <AlertDescription>
                The parcels saved for this sale are no longer all held before it, or no longer add
                up to the units sold, so it uses {METHOD_TEXT[pool.matching].toLowerCase()} for now.
                Choose again.
              </AlertDescription>
            </Alert>
          )}
          <div className="max-w-xl">
            <Field
              label="Parcels for this sale"
              htmlFor="au-pick-method"
              help={method ? METHOD_HELP[method] : 'Enter the units sold from each parcel.'}
            >
              <OptionSelect
                id="au-pick-method"
                value={choice}
                onChange={(v) => v && setChoice(v)}
                options={options}
              />
            </Field>
            {choice === 'default' && pool.defaultFrom.insteadOf && (
              <p className="text-muted-foreground mt-2 text-xs">
                The default is {METHOD_TEXT[METHOD_LABEL[pool.defaultFrom.insteadOf]].toLowerCase()}
                , which needs the proceeds. Until they are entered, the oldest parcels are used.
              </p>
            )}
            {choice !== 'default' && (
              <p className="text-muted-foreground mt-2 text-xs">
                Without its own choice, this sale would use{' '}
                {METHOD_TEXT[METHOD_LABEL[pool.defaultMethod]].toLowerCase()} (
                {methodOriginText(pool.defaultFrom).toLowerCase()}).
              </p>
            )}
          </div>

          {requiresPost2027Rules(pool.date) && (
            <p className="text-muted-foreground text-sm">
              Gains in the table are from each parcel's cost base, as the methods rank them. The
              gain on this sale below applies the rules from 1 July 2027 (the 30 June 2027 value and
              indexation), so it can differ.
            </p>
          )}
          <StickyTable
            inSheet
            head={
              <>
                <TableHead>Bought</TableHead>
                <TableHead className="text-end">Units held</TableHead>
                <TableHead className="text-end">Cost base</TableHead>
                <TableHead className="text-end">
                  {requiresPost2027Rules(pool.date) ? 'Gain from cost base' : 'Gain if all sold'}
                </TableHead>
                <TableHead>Discount</TableHead>
                <TableHead className="text-end">Units sold</TableHead>
              </>
            }
          >
            {pool.parcels.map((p) => {
              // Without the proceeds there is no gain to show (proceeds_unknown).
              const o =
                proceedsPerUnit != null ? parcelOutcome(p, { ...context, proceedsPerUnit }) : null;
              // A pre-CGT parcel sold from 1 July 2027 was reacquired that day (s 112-175):
              // a super fund's 12 months for the discount start then.
              const eligibleFrom = discountEligibleFrom(
                isPreCgt(p.acquired) && requiresPost2027Rules(pool.date)
                  ? POST_2027_START
                  : p.acquired,
              );
              return (
                <TableRow key={p.id}>
                  <TableCell>{p.acquired}</TableCell>
                  <TableCell className="text-end">{formatUnits(p.units)}</TableCell>
                  <TableCell className="text-end">
                    <Money value={p.costBase} />
                  </TableCell>
                  <TableCell className="text-end">
                    {o ? <Money value={o.gainPerUnit * p.units} /> : '-'}
                  </TableCell>
                  <TableCell className="text-sm">
                    {/* From 1 July 2027 an individual's or trust's discount is only on the
                          deferred gain to 30 June 2027 (s 112-160(3)); a super fund keeps its own. */}
                    {pool.keepsDiscount && pool.discountRate > 0
                      ? eligibleFrom > pool.date
                        ? // Reaching 12 months from 1 July 2027 can cover only the gain to 30 June.
                          discountToday(p.acquired, pool.date, rules).short
                        : 'Yes'
                      : pool.deemedSale &&
                          !isPreCgt(p.acquired) &&
                          !requiresPost2027Rules(p.acquired) &&
                          eligibleFrom <= pool.date
                        ? 'Deferred gain'
                        : 'No'}
                  </TableCell>
                  <TableCell className="text-end">
                    {method ? (
                      <span aria-label={`Units sold from the parcel bought ${p.acquired}`}>
                        {shownUnits[p.id] ? formatUnits(Number(shownUnits[p.id])) : '-'}
                      </span>
                    ) : (
                      <Input
                        aria-label={`Units sold from the parcel bought ${p.acquired}`}
                        className="ms-auto w-28 text-end"
                        inputMode="decimal"
                        autoComplete="off"
                        value={units[p.id] ?? ''}
                        onChange={(e) => setUnits((u) => ({ ...u, [p.id]: e.target.value }))}
                      />
                    )}
                    {!rowOk(p.id) && (
                      <p className="text-destructive text-xs">0 to {formatUnits(p.units)}</p>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </StickyTable>

          <div className="space-y-1 rounded-md border p-3 text-sm">
            {method && choice !== 'default' && !adds && (
              <p className="text-destructive">
                The account held {formatUnits(held)} units before this sale, fewer than the{' '}
                {formatUnits(pool.units)} sold, so no method can be saved for it. Fix the units in
                Wealthfolio first.
              </p>
            )}
            {choice === 'specific' && (
              <p>
                Chosen: {formatUnits(chosen)} of {formatUnits(pool.units)} units
                {!adds && (
                  <span className="text-destructive">
                    {' '}
                    · choose exactly {formatUnits(pool.units)} to save
                  </span>
                )}
              </p>
            )}
            {preview?.applied && proceedsPerUnit != null && (
              <>
                <p className="font-medium">
                  Gain or loss on this sale: <Money value={total} />{' '}
                  <FixProvider value={previewFixes}>
                    <StatusChip {...combine(lines)} />
                  </FixProvider>
                </p>
                <p className="text-muted-foreground">
                  Discount-eligible gains <Money value={discountGains} /> · other gains{' '}
                  <Money value={otherGains} /> · losses <Money value={losses} />
                </p>
                <p className="text-muted-foreground text-xs">
                  Before the year’s other gains and losses, carried-forward losses and the CGT
                  discount, which the Summary applies to the whole year.
                </p>
              </>
            )}
          </div>

          <p className="text-muted-foreground text-xs">
            When your records can’t show which units you sold, the ATO accepts first in, first out
            or your own choice of parcels. Keep a record of the choice, such as this saved one
            {existing ? ` (saved ${existing.updatedAt.slice(0, 10)})` : ''}, so your return can be
            supported if it is checked. Any choice other than first in, first out changes the
            parcels left for later sales, and won’t match Wealthfolio’s own cost basis, which sells
            the oldest first.
          </p>
          {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
        </SideSheetBody>

        <SideSheetFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={!canSave || saving}>
            Save
          </Button>
        </SideSheetFooter>
      </SideSheetContent>
    </Sheet>
  );
}
