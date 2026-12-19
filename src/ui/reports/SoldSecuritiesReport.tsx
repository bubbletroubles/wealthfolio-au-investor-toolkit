// Sold securities report (design spec, "Sold securities report"): one year's sales.
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@wealthfolio/ui';
import { fyLabel, soldSecuritiesCsv, soldSecuritiesReport, type TaxYearResult } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Empty, formatUnits, PINNED_HEADER, PINNED_TABLE, StatusChip } from '../shared/bits';
import { MoneyCell, ReportCard, reportContext, useSaveCsv } from './ReportFrame';

interface Props {
  adapter: DataAdapter;
  year: TaxYearResult | undefined;
  accounts: { id: string; name: string }[];
  /** The Account or Holding filter, named in the CSV when the report covers part of the year. */
  filter: string | null;
}

export function SoldSecuritiesReport({ adapter, year, accounts, filter }: Props) {
  const { save, message } = useSaveCsv(adapter);
  if (!year) return <Empty />;
  const report = soldSecuritiesReport(year);
  const ctx = reportContext(accounts);
  const t = report.totals;
  return (
    <ReportCard
      title={`Sold securities - ${fyLabel(year.fy)}`}
      description="Each sale in the year with its proceeds, cost base and gain or loss, before capital losses and the CGT discount. Gains that get the discount are shown apart: held 12 months or more, sold before 1 July 2027 (from then a deemed sale at 30 June 2027 decides it, and those sales are Needs review)."
      onCsv={() => save(soldSecuritiesCsv(report, year, ctx, filter))}
      message={message}
    >
      {report.rows.length === 0 ? (
        <p className="text-muted-foreground text-sm">No sales in this financial year.</p>
      ) : (
        <Table containerClassName={PINNED_TABLE}>
          <TableHeader className={PINNED_HEADER}>
            <TableRow>
              <TableHead>Sold</TableHead>
              <TableHead>Holding</TableHead>
              <TableHead>Account</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Proceeds</TableHead>
              <TableHead className="text-right">Cost base</TableHead>
              <TableHead className="text-right">Gain, discount applies</TableHead>
              <TableHead className="text-right">Gain, no discount</TableHead>
              <TableHead className="text-right">Loss</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {report.rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{r.date}</TableCell>
                <TableCell>{r.symbol ?? r.assetId}</TableCell>
                <TableCell>{ctx.accountName(r.accountId)}</TableCell>
                <TableCell className="text-right">{formatUnits(r.units)}</TableCell>
                <MoneyCell value={r.proceeds} />
                <MoneyCell value={r.costBase} />
                <MoneyCell value={r.discountableGain} />
                <MoneyCell value={r.otherGain} />
                <MoneyCell value={r.loss} />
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
              <MoneyCell value={t.proceeds} />
              <MoneyCell value={t.costBase} />
              <MoneyCell value={t.discountableGain} />
              <MoneyCell value={t.otherGain} />
              <MoneyCell value={t.loss} />
              <TableCell>
                <StatusChip status={t.status} reasons={t.reasons} />
              </TableCell>
            </TableRow>
          </TableBody>
        </Table>
      )}
    </ReportCard>
  );
}
