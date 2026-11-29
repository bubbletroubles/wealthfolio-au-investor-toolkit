import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Page,
  PageContent,
  PageHeader,
  Skeleton,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@wealthfolio/ui';
import { useMemo, useState } from 'react';
import {
  fyLabel,
  fyOf,
  worstStatus,
  type DividendAnnotation,
  type Issue,
  type IssueCode,
  type Parcel,
  type TaxActivity,
  type TaxYearResult,
} from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import type { ShapeReport } from '../sdk/shapes';
import { DISCLAIMER_VERSION, DisclaimerBanner, formatUnits, Money, StatusChip } from './bits';
import { DividendSheet } from './DividendSheet';
import { FirstRunDialog } from './FirstRunDialog';
import { SettingsTab } from './SettingsTab';
import { StatementSheet } from './StatementSheet';
import { StatementsTab, type StatementTarget } from './StatementsTab';
import { useRefresh, useTaxData } from './useTaxData';

export function App({ adapter }: { adapter: DataAdapter }) {
  const { data, error, isLoading, refetch } = useTaxData(adapter);
  const refresh = useRefresh();
  const [selectedFy, setSelectedFy] = useState<number | null>(null);
  const [tab, setTab] = useState('summary');
  const [editing, setEditing] = useState<string | null>(null);
  const [statementTarget, setStatementTarget] = useState<StatementTarget | null>(null);

  const years = useMemo(() => [...new Set(data?.result.years.map((y) => y.fy) ?? [])].sort((a, b) => b - a), [data]);
  const fyStart = data?.portfolio.fyStart ?? '07-01';
  // Default to the latest completed year that has data (design spec, "UI and screens").
  const currentFy = fyOf(new Date().toISOString().slice(0, 10), fyStart);
  const fy = selectedFy ?? years.find((y) => y < currentFy) ?? years[0] ?? null;
  const yearResults = data?.result.years.filter((y) => y.fy === fy) ?? [];
  const needsAck = data != null && (data.ack == null || data.ack.textVersion < DISCLAIMER_VERSION);
  const editingActivity = editing ? data?.portfolio.activities.find((a) => a.id === editing) : undefined;

  return (
    <Page>
      <PageHeader
        heading="AU Tax"
        text="Australian tax figures from your Wealthfolio transactions"
        actions={
          years.length > 0 &&
          !needsAck && (
            <select
              aria-label="Financial year"
              className="border-input bg-background h-9 rounded-md border px-3 text-sm"
              value={fy ?? ''}
              onChange={(e) => setSelectedFy(Number(e.target.value))}
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {fyLabel(y)}
                </option>
              ))}
            </select>
          )
        }
      />
      <PageContent>
        <div className="space-y-4">
          <DisclaimerBanner />
          {error ? (
            <Alert variant="destructive">
              <AlertTitle>Could not load your transactions</AlertTitle>
              <AlertDescription>
                {error instanceof Error ? error.message : String(error)}{' '}
                <Button variant="outline" size="sm" onClick={() => refetch()}>
                  Retry
                </Button>
              </AlertDescription>
            </Alert>
          ) : isLoading || !data ? (
            <Skeleton className="h-64 w-full" />
          ) : needsAck ? (
            <FirstRunDialog
              adapter={adapter}
              onAccepted={() => {
                // First run continues in Settings (design spec, "Flows" 1).
                if (!data.hasSettings) setTab('settings');
                refresh();
              }}
            />
          ) : (
            <Tabs value={tab} onValueChange={(v) => setTab(String(v))}>
              <TabsList>
                <TabsTrigger value="summary">Summary</TabsTrigger>
                <TabsTrigger value="cgt">Capital gains</TabsTrigger>
                <TabsTrigger value="income">Income</TabsTrigger>
                <TabsTrigger value="statements">Tax statements</TabsTrigger>
                <TabsTrigger value="parcels">Parcels</TabsTrigger>
                <TabsTrigger value="inbox">
                  Needs data{' '}
                  {data.result.issues.length > 0 && <Badge variant="warning-subtle">{data.result.issues.length}</Badge>}
                </TabsTrigger>
                <TabsTrigger value="settings">Settings</TabsTrigger>
                <TabsTrigger value="diagnostics">Diagnostics</TabsTrigger>
              </TabsList>
              <TabsContent value="summary">
                {yearResults.length === 0 ? <Empty /> : yearResults.map((y) => <Summary key={y.taxpayer.id} year={y} />)}
              </TabsContent>
              <TabsContent value="cgt">
                {yearResults.length === 0 ? <Empty /> : yearResults.map((y) => <CapitalGains key={y.taxpayer.id} year={y} />)}
              </TabsContent>
              <TabsContent value="income">
                {yearResults.length === 0 ? (
                  <Empty />
                ) : (
                  yearResults.map((y) => <Income key={y.taxpayer.id} year={y} onEdit={setEditing} />)
                )}
              </TabsContent>
              <TabsContent value="statements">
                <StatementsTab result={data.result} accounts={data.portfolio.accounts} onOpen={setStatementTarget} />
              </TabsContent>
              <TabsContent value="parcels">
                <Parcels parcels={data.result.parcels.filter((p) => p.units > 1e-9)} />
              </TabsContent>
              <TabsContent value="inbox">
                <Inbox
                  issues={data.result.issues}
                  activities={data.portfolio.activities}
                  onEdit={setEditing}
                  onOpenStatement={setStatementTarget}
                  onOpenSettings={() => setTab('settings')}
                  onDeleteAnnotation={async (key) => {
                    await adapter.store.removeByKey(key);
                    refresh();
                  }}
                />
              </TabsContent>
              <TabsContent value="settings">
                <SettingsTab
                  adapter={adapter}
                  settings={data.settings}
                  accounts={data.portfolio.accounts}
                  activities={data.portfolio.activities}
                  assetDefaults={data.assetDefaults}
                  years={years}
                  ack={data.ack}
                  onSaved={refresh}
                />
              </TabsContent>
              <TabsContent value="diagnostics">
                <Diagnostics shapes={data.portfolio.shapes} timeZone={data.portfolio.timeZone} fyStart={fyStart} />
              </TabsContent>
            </Tabs>
          )}
          {data && editingActivity && (
            <DividendSheet
              key={editingActivity.id}
              adapter={adapter}
              activity={editingActivity}
              annotation={data.annotations.find(
                (a): a is DividendAnnotation => a.kind === 'dividend' && a.activityId === editingActivity.id,
              )}
              defaults={data.assetDefaults.find((d) => d.assetId === editingActivity.assetId)}
              statement={data.result.statements.find((st) => st.statement.payments.some((p) => p.activityId === editingActivity.id))}
              resident={
                (data.settings.taxpayers.find(
                  (t) => t.id === data.settings.accounts.find((a) => a.accountId === editingActivity.accountId)?.taxpayerId,
                ) ?? data.settings.taxpayers[0])?.residency !== 'foreign_resident'
              }
              fyStart={fyStart}
              onOpenStatements={() => {
                setEditing(null);
                setTab('statements');
              }}
              onClose={() => setEditing(null)}
              onSaved={refresh}
            />
          )}
          {data && statementTarget && (
            <StatementSheet
              key={statementTarget.accountId + statementTarget.assetId + statementTarget.fy}
              adapter={adapter}
              accountId={statementTarget.accountId}
              accountName={data.portfolio.accounts.find((a) => a.id === statementTarget.accountId)?.name ?? 'Account'}
              assetId={statementTarget.assetId}
              symbol={
                data.portfolio.activities.find((a) => a.assetId === statementTarget.assetId)?.symbol ?? statementTarget.assetId
              }
              fy={statementTarget.fy}
              existing={data.result.statements.find(
                (st) =>
                  st.statement.accountId === statementTarget.accountId &&
                  st.statement.assetId === statementTarget.assetId &&
                  st.statement.fy === statementTarget.fy,
              )}
              allStatements={data.result.statements}
              activities={data.portfolio.activities}
              dividendAnnotations={data.annotations.filter((a): a is DividendAnnotation => a.kind === 'dividend')}
              defaults={data.assetDefaults.find((d) => d.assetId === statementTarget.assetId)}
              fyStart={fyStart}
              onClose={() => setStatementTarget(null)}
              onSaved={refresh}
            />
          )}
        </div>
      </PageContent>
    </Page>
  );
}

function Empty() {
  return <p className="text-muted-foreground p-6 text-sm">No tax events in this financial year.</p>;
}

function Summary({ year }: { year: TaxYearResult }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {year.taxpayer.name} · {fyLabel(year.fy)}
          <Badge variant={year.status === 'confirmed' ? 'success-subtle' : 'warning'}>
            {year.status === 'confirmed' ? 'Ready' : 'Draft'}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Label</TableHead>
              <TableHead>Description</TableHead>
              <TableHead className="text-right">Amount</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {year.labels.map((l) => (
              <TableRow key={l.label}>
                <TableCell className="font-medium">{l.label}</TableCell>
                <TableCell>{l.description}</TableCell>
                <TableCell className="text-right">
                  <Money value={l.amountAud} />
                </TableCell>
                <TableCell>
                  <StatusChip status={l.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="text-muted-foreground mt-3 text-xs">
          Items 13 and 20, and trust capital gains in 18H and 18A, come from the annual tax statements entered in Tax statements.
        </p>
      </CardContent>
    </Card>
  );
}

function CapitalGains({ year }: { year: TaxYearResult }) {
  if (year.disposals.length === 0) return <Empty />;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          CGT events · net capital gain <Money value={year.cgt.netCapitalGain} />
        </CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Asset</TableHead>
              <TableHead>Acquired</TableHead>
              <TableHead>Disposed</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Cost base</TableHead>
              <TableHead className="text-right">Proceeds</TableHead>
              <TableHead className="text-right">Gain / loss</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {year.disposals.map((d) => (
              <TableRow key={`${d.activityId}-${d.parcelId}`}>
                <TableCell>{d.symbol}</TableCell>
                <TableCell>{d.acquired}</TableCell>
                <TableCell>{d.disposed}</TableCell>
                <TableCell className="text-right">{formatUnits(d.units)}</TableCell>
                <TableCell className="text-right">
                  <Money value={d.costBase} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={d.proceeds} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={d.gainOrLoss} />
                </TableCell>
                <TableCell>{d.discountEligible ? `Yes (${d.heldDays} days)` : 'No'}</TableCell>
                <TableCell>
                  <StatusChip status={d.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Income({ year, onEdit }: { year: TaxYearResult; onEdit: (activityId: string) => void }) {
  if (year.income.length === 0) return <Empty />;
  return (
    <Card>
      <CardContent className="pt-6">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Paid</TableHead>
              <TableHead>Asset</TableHead>
              <TableHead>Period end</TableHead>
              <TableHead className="text-right">Cash</TableHead>
              <TableHead className="text-right">Franked</TableHead>
              <TableHead className="text-right">Unfranked</TableHead>
              <TableHead className="text-right">Credit</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {year.income.map((i) => (
              <TableRow key={i.activityId}>
                <TableCell>{i.paymentDate}</TableCell>
                <TableCell>{i.symbol}</TableCell>
                <TableCell>{i.periodEnd ?? '—'}</TableCell>
                <TableCell className="text-right">
                  <Money value={i.cashAud} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={i.frankedAud} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={i.unfrankedAud} />
                </TableCell>
                <TableCell className="text-right" title={i.creditNote ?? undefined}>
                  <Money value={i.frankingCreditAud} />
                </TableCell>
                <TableCell>
                  <StatusChip status={worstStatus(i.amountsStatus, i.fyStatus, i.creditStatus)} />
                </TableCell>
                <TableCell className="text-right">
                  <Button variant="ghost" size="sm" onClick={() => onEdit(i.activityId)}>
                    Edit
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Parcels({ parcels }: { parcels: Parcel[] }) {
  if (parcels.length === 0) return <p className="text-muted-foreground p-6 text-sm">No open parcels.</p>;
  return (
    <Card>
      <CardContent className="pt-6">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Asset</TableHead>
              <TableHead>Acquired</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Cost base</TableHead>
              <TableHead className="text-right">Adjustments</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {parcels.map((p) => (
              <TableRow key={p.id}>
                <TableCell>{p.symbol}</TableCell>
                <TableCell>{p.acquired}</TableCell>
                <TableCell className="text-right">{formatUnits(p.units)}</TableCell>
                <TableCell className="text-right">
                  <Money value={p.costBase} />
                </TableCell>
                <TableCell className="text-right">{p.adjustments.length}</TableCell>
                <TableCell>
                  <StatusChip status={worstStatus(p.status, ...p.adjustments.map((a) => a.status))} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** Group titles for the Needs data inbox (design spec, "UI and screens"). */
const INBOX_TITLES: Partial<Record<IssueCode, string>> = {
  asset_structure_unknown: 'Holdings without a type (company share, ETF or managed fund)',
  dividend_without_franking: 'Dividends without franking details',
  trust_distribution_without_period_end: 'Trust distributions without a period end (year is estimated)',
  tax_field_unknown: 'Payments with tax withheld of an unknown kind',
  tax_field_inferred: 'Payments with tax taken out: confirm what it was',
  trust_statement_missing: 'Annual tax statements (AMMA) not entered',
  statement_does_not_add_up: 'Annual tax statements whose figures don’t add up',
  statement_payments_changed: 'Annual tax statements whose payments changed in Wealthfolio',
  amit_adjustment_not_posted: 'AMIT cost base changes not yet in Wealthfolio',
  annotation_stale: 'Saved details for activities changed in Wealthfolio',
  annotation_orphaned: 'Saved details for activities that no longer exist',
};

/** Codes fixed in the dividend editor. */
const DIVIDEND_CODES = new Set<IssueCode>([
  'asset_structure_unknown',
  'dividend_without_franking',
  'trust_distribution_without_period_end',
  'tax_field_unknown',
  'tax_field_inferred',
  'annotation_stale',
]);

/** Codes fixed in the statement form. */
const STATEMENT_CODES = new Set<IssueCode>(['trust_statement_missing', 'statement_does_not_add_up', 'statement_payments_changed']);

function Inbox({
  issues,
  activities,
  onEdit,
  onOpenStatement,
  onOpenSettings,
  onDeleteAnnotation,
}: {
  issues: Issue[];
  activities: TaxActivity[];
  onEdit: (activityId: string) => void;
  onOpenStatement: (target: StatementTarget) => void;
  onOpenSettings: () => void;
  onDeleteAnnotation: (key: string) => void;
}) {
  if (issues.length === 0) return <p className="text-muted-foreground p-6 text-sm">Nothing needs attention.</p>;
  const byId = new Map(activities.map((a) => [a.id, a]));
  const groups = new Map<IssueCode, Issue[]>();
  for (const i of issues) groups.set(i.code, [...(groups.get(i.code) ?? []), i]);
  return (
    <div className="space-y-3">
      {[...groups].map(([code, list]) => (
        <Card key={code}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              {INBOX_TITLES[code] ?? list[0]!.message} <Badge variant="secondary">{list.length}</Badge>
              {code === 'asset_structure_unknown' && (
                <Button variant="link" size="sm" onClick={onOpenSettings}>
                  Set holding types in Settings
                </Button>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableBody>
                {list.map((i) => {
                  const a = i.activityId ? byId.get(i.activityId) : undefined;
                  const fixable = a?.type === 'DIVIDEND' && DIVIDEND_CODES.has(code);
                  const statementTarget =
                    STATEMENT_CODES.has(code) && i.accountId && i.assetId && i.fy != null
                      ? { accountId: i.accountId, assetId: i.assetId, fy: i.fy }
                      : null;
                  return (
                    <TableRow key={`${i.activityId ?? ''}-${i.annotationKey ?? ''}-${i.assetId ?? ''}-${i.fy ?? ''}`}>
                      <TableCell className="w-28">{a?.date ?? '—'}</TableCell>
                      <TableCell className="w-28 font-medium">{a?.symbol ?? '—'}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {a && (
                          <>
                            {a.type} {a.amount != null && <Money value={Math.abs(a.amount)} />}
                          </>
                        )}
                        {!a && i.activityId && <span className="font-mono text-xs">{i.activityId}</span>}
                        <div className="text-xs">{i.message}</div>
                      </TableCell>
                      <TableCell className="w-28 text-right">
                        {statementTarget && (
                          <Button variant="outline" size="sm" onClick={() => onOpenStatement(statementTarget)}>
                            {code === 'trust_statement_missing' ? 'Enter' : 'Open'}
                          </Button>
                        )}
                        {fixable && !statementTarget && (
                          <Button variant="outline" size="sm" onClick={() => onEdit(a.id)}>
                            Fix
                          </Button>
                        )}
                        {code === 'annotation_orphaned' && i.annotationKey && (
                          <Button variant="ghost" size="sm" onClick={() => onDeleteAnnotation(i.annotationKey!)}>
                            Delete
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

function Diagnostics({ shapes, timeZone, fyStart }: { shapes: ShapeReport; timeZone: string; fyStart: string }) {
  const section = (title: string, map: Record<string, number>) => (
    <Card key={title}>
      <CardHeader>
        <CardTitle className="text-base">{title}</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableBody>
            {Object.entries(map)
              .sort((a, b) => b[1] - a[1])
              .map(([k, v]) => (
                <TableRow key={k}>
                  <TableCell className="font-mono text-xs">{k}</TableCell>
                  <TableCell className="text-right">{v}</TableCell>
                </TableRow>
              ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground text-sm">
        Phase 0 check of the data Wealthfolio returns: counts only, no amounts. {shapes.total} activities · timezone{' '}
        {timeZone} · tax year starts {fyStart}.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {section('Status', shapes.byStatus)}
        {section('Type / subtype', shapes.byTypeSubtype)}
        {section('Date encodings', shapes.dateEncodings)}
        {section('Currencies', shapes.currencies)}
        {section('Fields filled', shapes.fieldFill)}
        {section('Metadata keys', shapes.metadataKeys)}
      </div>
    </div>
  );
}
