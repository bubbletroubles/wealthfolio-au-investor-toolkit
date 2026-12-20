// Unrealised CGT report (design spec, "Unrealised gains"): open parcels at today's price.
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@wealthfolio/ui';
import { useMemo } from 'react';
import {
  UNIT_EPSILON,
  NOTE_NO_TRANSITION_PRE_CGT,
  RULE_TEXT,
  unrealisedCsv,
  unrealisedReport,
  type Parcel,
  type Status,
  type Taxpayer,
  type UnrealisedRow,
  type Issue,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { formatUnits, Money, PINNED_HEADER, PINNED_TABLE, StatusChip } from '../shared/bits';
import { usePrices } from '../shared/usePrices';
import {
  MoneyCell,
  ReportCard,
  ReportNotes,
  reportContext,
  UNREALISED_FOOTER,
  useSaveCsv,
} from './ReportFrame';

interface Props {
  adapter: DataAdapter;
  parcels: Parcel[];
  taxpayer: Pick<Taxpayer, 'entity' | 'residency'>;
  /** 30 June 2027 values per unit saved in the Parcels tab, by asset id. */
  transitionValues: Record<string, { valuePerUnitAud: number; status: Status }>;
  /** Needs data items, so a row in review links to the one asking for its 30 June 2027 value. */
  issues?: Issue[];
  today: string;
  scope: string;
  accounts: { id: string; name: string }[];
}

export function UnrealisedReport(p: Props) {
  const { save, message } = useSaveCsv(p.adapter);
  const open = useMemo(() => p.parcels.filter((x) => x.units > UNIT_EPSILON), [p.parcels]);
  const prices = usePrices(
    p.adapter,
    open.map((x) => x.assetId),
  );
  const report = useMemo(
    () =>
      prices.data
        ? unrealisedReport(open, prices.data, p.today, {
            taxpayer: p.taxpayer,
            transitionValues: p.transitionValues,
            issues: p.issues,
          })
        : null,
    [prices.data, open, p.today, p.taxpayer, p.transitionValues, p.issues],
  );
  const ctx = reportContext(p.accounts, UNREALISED_FOOTER);
  return (
    <ReportCard
      title="Unrealised CGT"
      description={
        <>
          What each parcel held now would make if sold at the latest price, against its tax cost
          base (AMIT changes applied). The estimated taxable gain applies the CGT discount to
          parcels held more than 12 months, before capital losses from other parcels. From 1 July
          2027 an individual or trust gets a deemed sale at the 30 June 2027 value: the gain to then
          keeps the discount, the gain after it gets none (indexation is not applied yet). Every
          figure is at least <StatusChip status="estimated" />: it is for planning, not a tax
          figure.
        </>
      }
      onCsv={report ? () => save(unrealisedCsv(report, p.scope, ctx)) : undefined}
      message={message}
    >
      {!report ? (
        <p className="text-muted-foreground text-sm">Loading prices...</p>
      ) : report.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">Nothing held now.</p>
      ) : (
        <>
          <Table containerClassName={PINNED_TABLE}>
            <TableHeader className={PINNED_HEADER}>
              <TableRow>
                <TableHead>Holding</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Acquired</TableHead>
                <TableHead className="text-right">Units</TableHead>
                <TableHead className="text-right">Cost base</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead className="text-right">Gain</TableHead>
                <TableHead>Discount from</TableHead>
                <TableHead className="text-right">Est. taxable gain</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.rows.map((r) => (
                <TableRow key={r.parcelId}>
                  <TableCell>{r.symbol ?? r.assetId}</TableCell>
                  <TableCell>{ctx.accountName(r.accountId)}</TableCell>
                  <TableCell>{r.acquired}</TableCell>
                  <TableCell className="text-right">{formatUnits(r.units)}</TableCell>
                  <MoneyCell value={r.costBase} />
                  <MoneyCell value={r.marketValue} />
                  <TableCell className="text-right">
                    <Money value={r.gain} />
                    {r.deferredGain != null && r.post2027Gain != null && (
                      <div className="text-muted-foreground text-xs">
                        <Money value={r.deferredGain} /> to 30 June 2027,{' '}
                        <Money value={r.post2027Gain} /> after
                      </div>
                    )}
                  </TableCell>
                  <TableCell>{discountText(r)}</TableCell>
                  <MoneyCell value={r.estimatedTaxableGain} />
                  <TableCell>
                    <StatusChip status={r.status} reasons={r.reasons} />
                  </TableCell>
                </TableRow>
              ))}
              <TableRow className="font-medium">
                <TableCell>Total</TableCell>
                <TableCell />
                <TableCell />
                <TableCell />
                <MoneyCell value={report.totals.costBase} />
                <MoneyCell value={report.totals.marketValue} />
                <MoneyCell value={report.totals.gain} />
                <TableCell />
                <MoneyCell value={report.totals.estimatedTaxableGain} />
                <TableCell>
                  <StatusChip status={report.totals.status} reasons={report.totals.reasons} />
                </TableCell>
              </TableRow>
            </TableBody>
          </Table>
          <ReportNotes
            notes={report.rows.flatMap((r) =>
              r.notes.map((text) => ({ who: r.symbol ?? r.assetId, text })),
            )}
          />
        </>
      )}
    </ReportCard>
  );
}

/** When the parcel gets the discount, under the rules that apply on the date. */
export function discountText(r: UnrealisedRow): string {
  if (r.rule === 'current') return r.discountEligibleNow ? 'Now' : r.discountEligibleFrom;
  // The deferred gain keeps the discount only for a taxpayer who gets one (s 112-160(3)).
  if (r.rule === 'deemed_sale' && r.discountEligibleNow)
    return `${RULE_TEXT[r.rule]}: gain to then only`;
  if (r.rule === 'pre_cgt') {
    // From 1 July 2027 with no 30 June 2027 value, the post-2027 gain isn't known yet.
    if (r.notes.includes(NOTE_NO_TRANSITION_PRE_CGT)) return 'Needs the 30 June 2027 value';
    if (r.post2027Gain == null) return 'Not needed: gain disregarded';
    if (r.discountEligibleNow) return 'Now (from the 1 July 2027 reset)';
  }
  const rule = RULE_TEXT[r.rule];
  return `None (${rule.charAt(0).toLowerCase()}${rule.slice(1)})`;
}
