// Taxable income report (design spec, "Taxable income report"): one year's income per holding.
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@wealthfolio/ui';
import {
  FITO_DE_MINIMIS_AUD,
  fyLabel,
  taxableIncomeCsv,
  taxableIncomeReport,
  type TaxYearResult,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Empty, PINNED_HEADER, PINNED_TABLE, StatusChip } from '../shared/bits';
import { MoneyCell, ReportCard, ReportNotes, reportContext, useSaveCsv } from './ReportFrame';

interface Props {
  adapter: DataAdapter;
  year: TaxYearResult | undefined;
  accounts: { id: string; name: string }[];
  /** The Account or Holding filter, named in the CSV when the report covers part of the year. */
  filter: string | null;
}

export function TaxableIncomeReport({ adapter, year, accounts, filter }: Props) {
  const { save, message } = useSaveCsv(adapter);
  if (!year) return <Empty />;
  const report = taxableIncomeReport(year);
  // Over $1,000 of foreign tax, 20O is the amount claimed, not the tax paid (s 770-75(2)).
  // The year's claim item is there only while there is no current answer.
  const unanswered = year.issues.some((i) => i.code === 'foreign_tax_over_limit');
  const fitoNote =
    report.totals.foreignTaxOffset > FITO_DE_MINIMIS_AUD
      ? [
          {
            who: '20O',
            text: unanswered
              ? 'Foreign tax paid is over $1,000: say what you claim at 20O in Needs data or on the Summary.'
              : 'Foreign tax paid is over $1,000: 20O on the Summary is the amount you claimed, not this total, and has the status of the foreign tax behind it.',
          },
        ]
      : [];
  return (
    <ReportCard
      title={`Taxable income - ${fyLabel(year.fy)}`}
      description={
        <>
          Dividends and distributions for the year, per holding. Company dividends show the franking
          credit allowed after the 45-day rule; trusts and ETFs show the components from their
          annual tax statement. A trust with no statement for the year is{' '}
          <StatusChip status="needs_review" />.
        </>
      }
      onCsv={() => save(taxableIncomeCsv(report, year, reportContext(accounts), filter))}
      message={message}
    >
      {report.rows.length === 0 ? (
        <Empty />
      ) : (
        <>
          <Table containerClassName={PINNED_TABLE}>
            <TableHeader className={PINNED_HEADER}>
              <TableRow>
                <TableHead>Holding</TableHead>
                <TableHead className="text-right">Cash</TableHead>
                <TableHead className="text-right">Franked</TableHead>
                <TableHead className="text-right">Unfranked</TableHead>
                <TableHead className="text-right">Franking credits</TableHead>
                <TableHead className="text-right">Trust income (13U)</TableHead>
                <TableHead className="text-right">Capital gains (18H)</TableHead>
                <TableHead className="text-right">Foreign income (20E)</TableHead>
                <TableHead className="text-right">Foreign tax paid</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {[...report.rows, { ...report.totals, assetId: '', symbol: 'Total' }].map((r) => (
                <TableRow
                  key={r.assetId || 'total'}
                  className={r.assetId ? undefined : 'font-medium'}
                >
                  <TableCell>{r.symbol ?? r.assetId}</TableCell>
                  <MoneyCell value={r.cash} />
                  <MoneyCell value={r.franked} />
                  <MoneyCell value={r.unfranked} />
                  <MoneyCell value={r.frankingCredits} />
                  <MoneyCell value={r.trustIncome} />
                  <MoneyCell value={r.capitalGains} />
                  <MoneyCell value={r.foreignIncome} />
                  <MoneyCell value={r.foreignTaxOffset} />
                  <TableCell>
                    <StatusChip status={r.status} reasons={r.reasons} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <ReportNotes
            notes={[
              ...report.rows.flatMap((r) =>
                r.notes.map((text) => ({ who: r.symbol ?? r.assetId, text })),
              ),
              ...fitoNote,
            ]}
          />
        </>
      )}
    </ReportCard>
  );
}
