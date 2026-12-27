// The Summary by holding: what to type into myTax for each bank account, company and fund, in
// the order of its sections (design spec, "By holding").
import { TableCell, TableRow } from '@wealthfolio/ui';
import { Fragment } from 'react';
import type { ReturnEntry, ReturnLine, ReturnSection } from '../../engine';
import { StickyTable } from '../shared/StickyTable';
import { FigureCells, NameCells, SummaryHead, useColumnCount } from './figures';

const SECTION: Record<ReturnSection, { title: string; note: string }> = {
  interest: { title: 'Interest', note: 'One record for each account.' },
  dividends: {
    title: 'Dividends',
    note: 'The year’s total for each company. myTax may list each payment by itself: the Income tab has them.',
  },
  funds: {
    title: 'Managed fund distributions',
    note: 'One record for each fund, ETFs included, as on its annual tax statement. 18A here is the fund’s own, before your losses.',
  },
  foreign: {
    title: 'Other foreign income',
    note: 'Dividends from foreign companies, New Zealand’s included.',
  },
  foreign_tax_offset: {
    title: 'Foreign income tax offset',
    note: 'Over $1,000, what you can claim is worked out for the whole return, so it is not simply the foreign tax paid listed above.',
  },
  capital_gains: {
    title: 'Capital gains or losses',
    note: 'myTax asks for the whole return’s totals, funds included, not for each holding. The holdings are listed so you can check them.',
  },
};

const MISSING: Record<NonNullable<ReturnEntry['missing']>, string> = {
  statement: 'No annual tax statement entered for this year: add it in Income → Tax statements.',
  statement_not_due: 'Its annual tax statement is issued after the year ends.',
  foreign_tax_claim: 'Answer how much you claim, in the question under this table.',
};

export function ByHolding({
  entries,
  accountName,
}: {
  entries: ReturnEntry[];
  accountName: (id: string) => string;
}) {
  const columns = useColumnCount();
  // The account is only worth saying when there is more than one.
  const several = new Set(entries.flatMap((e) => e.accountId ?? [])).size > 1;
  const nameOf = (e: ReturnEntry) => {
    if (e.accountId == null) return e.missing ? 'Whole return' : 'Whole return: enter this';
    if (e.section === 'interest') return accountName(e.accountId);
    const holding = e.symbol ?? e.assetId ?? 'Dividend with no holding';
    return several ? `${holding} · ${accountName(e.accountId)}` : holding;
  };
  return (
    <StickyTable head={<SummaryHead />}>
      {entries.map((e, i) => (
        <Fragment key={`${e.section} ${e.accountId} ${e.assetId} ${i}`}>
          {entries[i - 1]?.section !== e.section && (
            <TableRow>
              <TableCell colSpan={columns} className="whitespace-normal">
                <h3 className="text-base font-semibold">{SECTION[e.section].title}</h3>
                <p className="text-muted-foreground text-xs">{SECTION[e.section].note}</p>
              </TableCell>
            </TableRow>
          )}
          <TableRow className="bg-muted/30">
            <TableCell
              colSpan={e.lines.length === 0 ? columns / 2 : columns}
              className="font-medium whitespace-normal"
            >
              {nameOf(e)}
              {e.missing && (
                <div className="text-muted-foreground text-xs font-normal">
                  {MISSING[e.missing]}
                </div>
              )}
            </TableCell>
            {e.lines.length === 0 && <FigureCells amount={null} review={e} />}
          </TableRow>
          {e.lines.map((l) => (
            <Line key={l.label || l.description} line={l} />
          ))}
        </Fragment>
      ))}
    </StickyTable>
  );
}

const Line = ({ line: l }: { line: ReturnLine }) => (
  <TableRow>
    <NameCells label={l.label} text={l.description} />
    <FigureCells amount={l.amountAud} review={l} />
  </TableRow>
);
