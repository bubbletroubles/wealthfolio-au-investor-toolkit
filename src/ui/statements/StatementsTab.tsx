import type { Account } from '@wealthfolio/addon-sdk';
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
import {
  fyLabel,
  type ComputeResult,
  type StatementResult,
  statementMovedAway,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { AmitDraftButton } from '../shared/AmitDraftButton';
import { Money, StatusChip } from '../shared/bits';
import type { StatementTarget } from '../shared/navigation';
import { isTicked, NO_YEARS_TICKED, type YearTicks } from '../shared/year-ticks';

/**
 * One set of widths for every holding's table, so the columns line up from card to card (design
 * spec, "Columns"). A wider card shares out what is left in proportion. Styles, as Wealthfolio has
 * no such classes.
 */
const WIDTHS = {
  table: { minWidth: '61rem' },
  year: { width: '7.5rem' },
  payments: { width: '7rem' },
  cash: { width: '9.5rem' },
  statement: { width: '10rem' },
  // Fits its button, which stays on one line.
  costBase: { width: '15.5rem' },
  action: { width: '11.5rem' },
};

interface Row {
  fy: number;
  payments: number;
  cash: number;
  statement: StatementResult | undefined;
  /** A payment's statement is asked for; if none is, the year hasn't ended. */
  due: boolean;
}

/**
 * Trust holdings by account (HIN) and year, with whether each year's annual tax
 * statement is entered (design spec, "AMMA statements").
 */
/** Where a statement's AMIT cost base change stands in Wealthfolio. */
function CostBaseCell({
  st,
  adapter,
  accountName,
  symbol,
  onRefresh,
  posted,
}: {
  posted: boolean;
  st: StatementResult;
  adapter: DataAdapter;
  accountName: string;
  symbol: string;
  onRefresh: () => void;
}) {
  const { amit } = st.statement;
  if (!amit.excess && !amit.shortfall)
    return <span className="text-muted-foreground text-sm">None</span>;
  if (amit.excess && amit.shortfall)
    return (
      <span className="text-destructive text-sm">
        Correct the figures: excess or shortfall, not both
      </span>
    );
  if (statementMovedAway(st.changes, st.statement))
    return <span className="text-sm">Sort out its payments first</span>;
  if (st.amitDrafts.length > 0) {
    return (
      <AmitDraftButton
        adapter={adapter}
        statement={st}
        accountName={accountName}
        symbol={symbol}
        onDone={onRefresh}
        posted={posted}
      />
    );
  }
  const inWealthfolio =
    (!amit.excess || st.amitPosted.excess) && (!amit.shortfall || st.amitPosted.shortfall);
  return inWealthfolio ? (
    <span className="text-sm">In Wealthfolio</span>
  ) : (
    <span className="text-sm">Drafted: approve it in Activities</span>
  );
}

export function StatementsTab({
  adapter,
  onRefresh,
  postDirectly,
  result,
  accounts,
  include,
  ticks,
  onOpen,
}: {
  /** The years ticked in the toolbar: rows show only those. */
  ticks: YearTicks;
  adapter: DataAdapter;
  onRefresh: () => void;
  /** Settings → Adding to Wealthfolio is "straight in". */
  postDirectly: boolean;
  result: ComputeResult;
  accounts: Account[];
  /** Taxpayer and register filter. */
  include: (accountId: string, assetId: string) => boolean;
  onOpen: (target: StatementTarget) => void;
}) {
  const groups = new Map<
    string,
    { accountId: string; assetId: string; symbol: string; rows: Map<number, Row> }
  >();
  const group = (accountId: string, assetId: string, symbol: string) => {
    const k = `${accountId}|${assetId}`;
    let g = groups.get(k);
    if (!g) groups.set(k, (g = { accountId, assetId, symbol, rows: new Map() }));
    return g;
  };
  const row = (g: ReturnType<typeof group>, fy: number) => {
    let r = g.rows.get(fy);
    if (!r) g.rows.set(fy, (r = { fy, payments: 0, cash: 0, statement: undefined, due: false }));
    return r;
  };
  for (const y of result.years) {
    for (const i of y.income) {
      if (
        (i.structure !== 'etf_amit' && i.structure !== 'managed_fund') ||
        !i.assetId ||
        !include(i.accountId, i.assetId)
      )
        continue;
      const r = row(group(i.accountId, i.assetId, i.symbol ?? i.assetId), i.fy);
      r.payments += 1;
      r.cash += i.cashAud;
      if (!i.statementNotDue) r.due = true;
    }
  }
  for (const st of result.statements) {
    const s = st.statement;
    if (!include(s.accountId, s.assetId)) continue;
    const symbol = st.symbol ?? s.assetId;
    row(group(s.accountId, s.assetId, symbol), s.fy).statement = st;
  }

  const visibleRows = (g: { rows: Map<number, Row> }) =>
    [...g.rows.values()].filter((r) => isTicked(ticks, r.fy)).sort((a, b) => b.fy - a.fy);

  /** A statement still saved under another account, whose payments are now in this row's. */
  const savedElsewhere = (accountId: string, assetId: string, fy: number) =>
    result.statements.find(
      ({ statement: s, changes }) =>
        s.assetId === assetId &&
        s.fy === fy &&
        changes?.move?.accountId === accountId &&
        !changes.move.taken,
    )?.statement;

  if (groups.size === 0) {
    return (
      <p className="text-muted-foreground p-6 text-sm">
        No ETF or trust holdings yet. Set a holding’s type to “ETF or AMIT trust” in Settings and
        its years appear here.
      </p>
    );
  }
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? 'Account';

  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        ETFs and managed funds send an annual tax statement (AMMA) each year, usually in July or
        August. Enter it here: trust income, capital gains and offsets come from it, not from the
        payments.
      </p>
      {[...groups.values()].every((g) => visibleRows(g).length === 0) && (
        <p className="text-muted-foreground p-6 text-sm">
          {ticks.length === 0
            ? NO_YEARS_TICKED
            : ticks === 'all' || ticks.length > 1
              ? 'No ETF or trust payments in these years.'
              : 'No ETF or trust payments in this year.'}
        </p>
      )}
      {[...groups.values()]
        .filter((g) => visibleRows(g).length > 0)
        .sort((a, b) => a.symbol.localeCompare(b.symbol))
        .map((g) => (
          <Card key={`${g.accountId}|${g.assetId}`}>
            <CardHeader>
              <CardTitle className="text-base">{g.symbol}</CardTitle>
              <CardDescription>{accountName(g.accountId)}</CardDescription>
            </CardHeader>
            <CardContent>
              <Table className="table-fixed" style={WIDTHS.table}>
                <TableHeader>
                  <TableRow>
                    <TableHead style={WIDTHS.year}>Year</TableHead>
                    <TableHead className="text-end" style={WIDTHS.payments}>
                      Payments
                    </TableHead>
                    <TableHead className="text-end" style={WIDTHS.cash}>
                      Cash received
                    </TableHead>
                    <TableHead style={WIDTHS.statement}>Statement</TableHead>
                    <TableHead style={WIDTHS.costBase}>Cost base change</TableHead>
                    <TableHead style={WIDTHS.action} />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {visibleRows(g).map((r) => (
                    <TableRow key={r.fy}>
                      <TableCell>{fyLabel(r.fy)}</TableCell>
                      <TableCell className="text-end">{r.payments}</TableCell>
                      <TableCell className="text-end">
                        <Money value={r.cash} />
                      </TableCell>
                      <TableCell>
                        {r.statement ? (
                          <StatusChip status={r.statement.status} reasons={r.statement.reasons} />
                        ) : (
                          <span className="text-muted-foreground text-sm">
                            {savedElsewhere(g.accountId, g.assetId, r.fy)
                              ? `Saved under ${accountName(savedElsewhere(g.accountId, g.assetId, r.fy)!.accountId)}`
                              : r.due
                                ? 'Not entered'
                                : `Issued after 30 June ${r.fy}`}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        {r.statement ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <CostBaseCell
                              st={r.statement}
                              adapter={adapter}
                              accountName={accountName(g.accountId)}
                              symbol={g.symbol}
                              onRefresh={onRefresh}
                              posted={postDirectly}
                            />
                            {/* Waiting on its payments' dates (design spec, "AMIT apportionment across parcels"). */}
                            {r.statement.costBase &&
                              r.statement.costBase.status !== 'confirmed' && (
                                <StatusChip {...r.statement.costBase} />
                              )}
                          </div>
                        ) : (
                          <span className="text-muted-foreground text-sm">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-end">
                        <Button
                          variant={r.statement || !r.due ? 'ghost' : 'outline'}
                          size="sm"
                          onClick={() => {
                            const saved =
                              !r.statement && savedElsewhere(g.accountId, g.assetId, r.fy);
                            onOpen({
                              accountId: saved ? saved.accountId : g.accountId,
                              assetId: g.assetId,
                              fy: r.fy,
                            });
                          }}
                        >
                          {r.statement || savedElsewhere(g.accountId, g.assetId, r.fy)
                            ? 'Open'
                            : 'Enter statement'}
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        ))}
    </div>
  );
}
