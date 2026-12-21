// Unrealised CGT report (design spec, "Unrealised gains"): open parcels at today's price.
import { useMemo } from 'react';
import {
  UNIT_EPSILON,
  NOTE_NO_TRANSITION_PRE_CGT,
  RULE_TEXT,
  unrealisedCsv,
  unrealisedReport,
  unrealisedTotals,
  type Parcel,
  type Status,
  type Taxpayer,
  type UnrealisedRow,
  type Issue,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { formatUnits, Money, StatusChip } from '../shared/bits';
import { Figure, RecordTable } from '../shared/RecordTable';
import { usePrices } from '../shared/usePrices';
import {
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
          2027 an individual or trust (not a foreign resident) gets a deemed sale at the 30 June
          2027 value: for a parcel held 12 months, the gain to then keeps the discount and the gain
          after it is indexed by the CPI instead, once the CPI for each quarter is published. Until
          then that gain is not indexed, and the row says so. Every figure is at least{' '}
          <StatusChip status="estimated" />: it is for planning, not a tax figure.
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
          <RecordTable
            rows={report.rows}
            rowKey={(r) => r.parcelId}
            review={(r) => r}
            totals={unrealisedTotals}
            phone={{
              amount: 'gain',
              meta: (r) =>
                `${formatUnits(r.units)} units · ${ctx.accountName(r.accountId)} · bought ${r.acquired}`,
            }}
            columns={[
              {
                id: 'holding',
                label: 'Holding',
                sort: (r) => r.symbol ?? r.assetId,
                cell: (r) => r.symbol ?? r.assetId,
              },
              {
                id: 'account',
                label: 'Account',
                sort: (r) => ctx.accountName(r.accountId),
                cell: (r) => ctx.accountName(r.accountId),
              },
              {
                id: 'acquired',
                label: 'Acquired',
                nowrap: true,
                sort: (r) => r.acquired,
                cell: (r) => r.acquired,
              },
              {
                id: 'units',
                label: 'Units',
                right: true,
                sort: (r) => r.units,
                cell: (r) => formatUnits(r.units),
              },
              {
                id: 'costBase',
                label: 'Cost base',
                right: true,
                sort: (r) => r.costBase,
                cell: (r) => <Figure value={r.costBase} />,
                total: (t) => <Figure value={t.costBase} />,
              },
              {
                id: 'value',
                label: 'Value',
                right: true,
                sort: (r) => r.marketValue,
                cell: (r) => <Figure value={r.marketValue} />,
                total: (t) => <Figure value={t.marketValue} />,
              },
              {
                id: 'gain',
                label: 'Gain',
                right: true,
                sort: (r) => r.gain,
                cell: (r) => <Gain row={r} />,
                total: (t) => <Figure value={t.gain} />,
              },
              { id: 'discount', label: 'Discount from', sort: discountText, cell: discountText },
              {
                id: 'taxable',
                label: 'Est. taxable gain',
                right: true,
                sort: (r) => r.estimatedTaxableGain,
                cell: (r) => <Figure value={r.estimatedTaxableGain} />,
                total: (t) => <Figure value={t.estimatedTaxableGain} />,
              },
            ]}
          />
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

/** The gain, split at 30 June 2027 when the parcel has a deemed sale then. */
function Gain({ row: r }: { row: UnrealisedRow }) {
  return (
    <>
      <Money value={r.gain} />
      {r.deferredGain != null && r.post2027Gain != null && (
        <div className="text-muted-foreground text-xs whitespace-normal">
          <Money value={r.deferredGain} /> to 30 June 2027, <Money value={r.post2027Gain} /> after
        </div>
      )}
    </>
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
