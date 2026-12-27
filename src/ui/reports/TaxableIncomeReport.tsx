// Taxable income report (design spec, "Taxable income report"): one year's income per holding.
import {
  FITO_DE_MINIMIS_AUD,
  fyLabel,
  taxableIncomeCsv,
  taxableIncomeReport,
  taxableIncomeTotals,
  type TaxableIncomeFigures,
  type TaxYearResult,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Empty, StatusChip } from '../shared/bits';
import { Figure, RecordTable } from '../shared/RecordTable';
import { ReportCard, ReportNotes, reportContext, useSaveCsv } from './ReportFrame';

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
  // Columns that are all $0 start hidden, so the rest have more room.
  const none = (key: keyof TaxableIncomeFigures) => report.rows.every((r) => r[key] === 0);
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
          <RecordTable
            rows={report.rows}
            rowKey={(r) => r.assetId}
            review={(r) => r}
            totals={taxableIncomeTotals}
            phone={{ amount: 'cash', meta: () => 'Cash received' }}
            columns={[
              {
                id: 'holding',
                label: 'Holding',
                sort: (r) => r.symbol ?? r.assetId,
                cell: (r) => r.symbol ?? r.assetId,
              },
              {
                id: 'cash',
                label: 'Cash',
                fold: 'never',
                right: true,
                sort: (r) => r.cash,
                cell: (r) => <Figure value={r.cash} />,
                total: (t) => <Figure value={t.cash} />,
              },
              {
                id: 'franked',
                label: 'Franked',
                hidden: none('franked'),
                right: true,
                sort: (r) => r.franked,
                cell: (r) => <Figure value={r.franked} />,
                total: (t) => <Figure value={t.franked} />,
              },
              {
                id: 'unfranked',
                label: 'Unfranked',
                hidden: none('unfranked'),
                right: true,
                sort: (r) => r.unfranked,
                cell: (r) => <Figure value={r.unfranked} />,
                total: (t) => <Figure value={t.unfranked} />,
              },
              {
                id: 'frankingCredits',
                label: 'Franking credits',
                hidden: none('frankingCredits'),
                right: true,
                sort: (r) => r.frankingCredits,
                cell: (r) => <Figure value={r.frankingCredits} />,
                total: (t) => <Figure value={t.frankingCredits} />,
              },
              {
                id: 'trustIncome',
                label: 'Trust income (13U)',
                hidden: none('trustIncome'),
                right: true,
                sort: (r) => r.trustIncome,
                cell: (r) => <Figure value={r.trustIncome} />,
                total: (t) => <Figure value={t.trustIncome} />,
              },
              {
                id: 'capitalGains',
                label: 'Capital gains (18H)',
                hidden: none('capitalGains'),
                right: true,
                sort: (r) => r.capitalGains,
                cell: (r) => <Figure value={r.capitalGains} />,
                total: (t) => <Figure value={t.capitalGains} />,
              },
              {
                id: 'foreignIncome',
                label: 'Foreign income (20E)',
                hidden: none('foreignIncome'),
                right: true,
                sort: (r) => r.foreignIncome,
                cell: (r) => <Figure value={r.foreignIncome} />,
                total: (t) => <Figure value={t.foreignIncome} />,
              },
              {
                id: 'cfcIncome',
                label: 'CFC income (19K)',
                hidden: none('cfcIncome'),
                right: true,
                sort: (r) => r.cfcIncome,
                cell: (r) => <Figure value={r.cfcIncome} />,
                total: (t) => <Figure value={t.cfcIncome} />,
              },
              {
                id: 'foreignTaxOffset',
                label: 'Foreign tax paid',
                hidden: none('foreignTaxOffset'),
                right: true,
                sort: (r) => r.foreignTaxOffset,
                cell: (r) => <Figure value={r.foreignTaxOffset} />,
                total: (t) => <Figure value={t.foreignTaxOffset} />,
              },
            ]}
          />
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
