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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@wealthfolio/ui';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  fyLabel,
  fyOf,
  includedActivities,
  METHOD_TEXT,
  openingSetStatus,
  worstStatus,
  type Annotation,
  type Disposal,
  type DividendAnnotation,
  type Issue,
  type IssueCode,
  type OpeningParcel,
  type ParcelSelection,
  type Settings,
  type Status,
  type Parcel,
  type StatementResult,
  type TaxActivity,
  type TaxYearResult,
} from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import type { ShapeReport } from '../sdk/shapes';
import { DISCLAIMER_VERSION, DisclaimerBanner, formatUnits, Money, PINNED_HEADER, PINNED_TABLE, StatusChip } from './bits';
import { AmitDraftButton } from './AmitDraftButton';
import { DividendSheet } from './DividendSheet';
import { FirstRunDialog } from './FirstRunDialog';
import { OpeningParcelSheet } from './OpeningParcelSheet';
import { COST_BASE_CHANGES_HELP, discountToday, ParcelDetailSheet, parcelStatus } from './ParcelDetailSheet';
import { ParcelPickerSheet } from './ParcelPickerSheet';
import { isFiltered, matchesFilter, NO_FILTER, ScopeBar, type RegisterFilter, type YearMode, type YearScope } from './filters';
import { RelatedPaymentsQuestion } from './RelatedPaymentsQuestion';
import { ReportsTab } from './ReportsTab';
import { SettingsTab } from './SettingsTab';
import { StatementEditor } from './StatementEditor';
import { StatementsTab, type StatementTarget } from './StatementsTab';
import { TransitionCard } from './TransitionCard';
import { backupReminderDue } from '../store/annotations';
import { localToday, useRefresh, useTaxData } from './useTaxData';

export function App({ adapter }: { adapter: DataAdapter }) {
  const { data, error, isLoading, refetch } = useTaxData(adapter);
  const refresh = useRefresh();
  const [selectedFy, setSelectedFy] = useState<number | null>(null);
  const [tab, setTab] = useState('summary');
  const [editing, setEditing] = useState<string | null>(null);
  const [openingFor, setOpeningFor] = useState<string | null>(null);
  // Which sale's parcel picker is open; `token` tells one opening from the next, even of the same sale.
  const [picking, setPicking] = useState<{ saleId: string; token: number } | null>(null);
  const pickingFor = picking?.saleId ?? null;
  const pickerCount = useRef(0);
  const openPicker = (saleId: string) => setPicking({ saleId, token: (pickerCount.current += 1) });
  const [viewingParcel, setViewingParcel] = useState<string | null>(null);
  const [statementTarget, setStatementTarget] = useState<StatementTarget | null>(null);

  const [selectedTaxpayer, setSelectedTaxpayer] = useState<string | null>(null);
  const [filter, setFilter] = useState<RegisterFilter>(NO_FILTER);
  // Years filter: Tax statements default to the header year, Needs data to all years.
  const [statementYears, setStatementYears] = useState<YearScope>('one');
  const [inboxYears, setInboxYears] = useState<YearScope>('all');

  // One tax return per taxpayer (design spec, "Taxpayers and filters").
  const taxpayers = data?.settings.taxpayers ?? [];
  const taxpayerId =
    (selectedTaxpayer && taxpayers.some((t) => t.id === selectedTaxpayer) ? selectedTaxpayer : null) ??
    taxpayers.find((t) => data?.result.years.some((y) => y.taxpayer.id === t.id))?.id ??
    taxpayers[0]?.id ??
    'default';
  const taxpayerAccountIds = useMemo(
    () => new Set((data?.settings.accounts ?? []).filter((a) => a.taxpayerId === taxpayerId).map((a) => a.accountId)),
    [data, taxpayerId],
  );
  const taxpayerAccounts = (data?.portfolio.accounts ?? []).filter((a) => taxpayerAccountIds.has(a.id));
  const holdings = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of data?.portfolio.activities ?? []) if (a.assetId && taxpayerAccountIds.has(a.accountId)) m.set(a.assetId, a.symbol ?? a.assetId);
    return [...m].map(([assetId, symbol]) => ({ assetId, symbol })).sort((a, b) => a.symbol.localeCompare(b.symbol));
  }, [data, taxpayerAccountIds]);
  useEffect(() => setFilter(NO_FILTER), [taxpayerId]);
  const shown = (accountId: string, assetId: string | null | undefined) =>
    taxpayerAccountIds.has(accountId) && matchesFilter(filter, accountId, assetId);

  const years = useMemo(
    () => [...new Set(data?.result.years.filter((y) => y.taxpayer.id === taxpayerId).map((y) => y.fy) ?? [])].sort((a, b) => b - a),
    [data, taxpayerId],
  );
  const fyStart = data?.portfolio.fyStart ?? '07-01';
  // Default to the latest completed year that has data (design spec, "UI and screens").
  const currentFy = fyOf(new Date().toISOString().slice(0, 10), fyStart);
  const fy = (selectedFy != null && years.includes(selectedFy) ? selectedFy : null) ?? years.find((y) => y < currentFy) ?? years[0] ?? null;
  const yearResults = data?.result.years.filter((y) => y.fy === fy && y.taxpayer.id === taxpayerId) ?? [];
  const byActivity = useMemo(() => new Map((data?.portfolio.activities ?? []).map((a) => [a.id, a])), [data]);
  // Issues for this taxpayer; ones not tied to an account (e.g. a holding without a type) always show.
  const issues = (data?.result.issues ?? []).filter((i) => {
    if (i.taxpayerId) return i.taxpayerId === taxpayerId;
    const accountId = i.accountId ?? (i.activityId ? byActivity.get(i.activityId)?.accountId : undefined);
    return accountId == null || taxpayerAccountIds.has(accountId);
  });
  // The toolbar above the tabs: what each tab offers (design spec, "Taxpayers and filters").
  const yearMode: YearMode = TAB_YEAR_MODE[tab] ?? 'none';
  const showListFilters = LIST_TABS.has(tab);
  const yearScope: YearScope = tab === 'statements' ? statementYears : tab === 'inbox' ? inboxYears : 'one';
  const setYearScope = (v: YearScope) => (tab === 'statements' ? setStatementYears(v) : tab === 'inbox' ? setInboxYears(v) : undefined);
  const canReset =
    showListFilters &&
    (isFiltered(filter) || (tab === 'statements' && statementYears !== 'one') || (tab === 'inbox' && inboxYears !== 'all'));
  const resetFilters = () => {
    setFilter(NO_FILTER);
    setStatementYears('one');
    setInboxYears('all');
  };
  // Needs data, narrowed by the filter bar. An item with no account, holding or year shows whatever is chosen.
  const inboxIssues = issues.filter((i) => {
    const a = i.activityId ? byActivity.get(i.activityId) : undefined;
    const accountId = i.accountId ?? a?.accountId;
    const assetId = i.assetId ?? a?.assetId;
    if (filter.accountId && accountId != null && accountId !== filter.accountId) return false;
    if (filter.assetId && assetId != null && assetId !== filter.assetId) return false;
    if (inboxYears === 'one' && fy != null) {
      const itemFy = i.fy ?? (a ? fyOf(a.date, fyStart) : undefined);
      if (itemFy != null && itemFy !== fy) return false;
    }
    return true;
  });
  const needsAck = data != null && (data.ack == null || data.ack.textVersion < DISCLAIMER_VERSION);
  const editingActivity = editing ? data?.portfolio.activities.find((a) => a.id === editing) : undefined;
  const openingActivity = openingFor ? data?.portfolio.activities.find((a) => a.id === openingFor) : undefined;
  const pickingSale = pickingFor ? data?.portfolio.activities.find((a) => a.id === pickingFor) : undefined;
  const pickingPool = pickingFor ? data?.result.salePools[pickingFor] : undefined;
  const viewedParcel = viewingParcel ? data?.result.parcels.find((p) => p.id === viewingParcel) : undefined;

  return (
    <Page>
      <PageHeader
        heading="AU Investor"
        text="Australian tax figures from your Wealthfolio transactions"
      />
      <PageContent>
        <div className="space-y-4">
          <DisclaimerBanner ack={data?.ack} />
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
          ) : statementTarget ? (
            <StatementEditor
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
                  {issues.length > 0 && <Badge variant="warning-subtle">{issues.length}</Badge>}
                </TabsTrigger>
                <TabsTrigger value="reports">Reports</TabsTrigger>
                <TabsTrigger value="settings">Settings</TabsTrigger>
                <TabsTrigger value="diagnostics">Diagnostics</TabsTrigger>
              </TabsList>
              {!NO_TOOLBAR_TABS.has(tab) && (
                <div className="pt-3 pb-1">
                <ScopeBar
                  taxpayers={taxpayers}
                  taxpayerId={taxpayerId}
                  onTaxpayer={setSelectedTaxpayer}
                  years={years}
                  fy={fy}
                  onFy={setSelectedFy}
                  yearMode={yearMode}
                  yearScope={yearScope}
                  onYearScope={setYearScope}
                  showListFilters={showListFilters}
                  filter={filter}
                  onFilter={setFilter}
                  accounts={taxpayerAccounts}
                  holdings={holdings}
                  canReset={canReset}
                  onReset={resetFilters}
                />
                </div>
              )}
              <TabsContent value="summary" className="space-y-3">
                {backupReminderDue(data.lastBackupAt, data.annotations.length > 0 || data.hasSettings) && (
                  <Alert>
                    <AlertTitle>
                      {data.lastBackupAt ? 'Time to back up your tax details' : 'Back up your tax details'}
                    </AlertTitle>
                    <AlertDescription>
                      {data.lastBackupAt
                        ? `Last exported ${data.lastBackupAt.slice(0, 10)}. `
                        : 'You haven’t exported a backup yet. '}
                      Wealthfolio’s own backups include them, but uninstalling the add-on deletes them.{' '}
                      <Button variant="outline" size="sm" onClick={() => setTab('settings')}>
                        Export in Settings
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}
                {yearResults.length === 0 ? (
                  <Empty />
                ) : (
                  yearResults.map((y) => <Summary key={y.taxpayer.id} year={y} adapter={adapter} settings={data.settings} onSaved={refresh} />)
                )}
              </TabsContent>
              <TabsContent value="cgt" className="space-y-3">
                {yearResults.length === 0 ? (
                  <Empty />
                ) : (
                  yearResults.map((y) => (
                    <CapitalGains
                      key={y.taxpayer.id}
                      year={y}
                      disposals={y.disposals.filter((d) => shown(d.accountId, d.assetId))}
                      filtered={isFiltered(filter)}
                      choosable={new Set(Object.keys(data.result.salePools))}
                      chosenForSale={new Set(Object.values(data.result.salePools).filter((p) => p.chosenForSale).map((p) => p.activityId))}
                      onChooseParcels={openPicker}
                    />
                  ))
                )}
              </TabsContent>
              <TabsContent value="income" className="space-y-3">
                {yearResults.length === 0 ? (
                  <Empty />
                ) : (
                  yearResults.map((y) => (
                    <Income key={y.taxpayer.id} income={y.income.filter((i) => shown(i.accountId, i.assetId))} onEdit={setEditing} />
                  ))
                )}
              </TabsContent>
              <TabsContent value="statements" className="space-y-3">
                <StatementsTab
                  adapter={adapter}
                  onRefresh={refresh}
                  postDirectly={data.settings.coreActivityStatus === 'posted'}
                  result={data.result}
                  accounts={data.portfolio.accounts}
                  include={shown}
                  fy={fy}
                  allYears={statementYears === 'all'}
                  onOpen={setStatementTarget}
                />
              </TabsContent>
              <TabsContent value="parcels" className="space-y-3">
                <Parcels
                  parcels={data.result.parcels.filter((p) => p.units > 1e-9 && shown(p.accountId, p.assetId))}
                  openingSets={openingSets(data.annotations, data.portfolio.activities, includedActivities(data.portfolio.activities, data.settings)).filter((o) => shown(o.activity.accountId, o.activity.assetId))}
                  accounts={data.portfolio.accounts}
                  onEditOpening={setOpeningFor}
                  onOpenParcel={setViewingParcel}
                  today={localToday(data.portfolio.timeZone)}
                />
                <TransitionCard
                  key={data.result.transition.map((h) => h.assetId).join('|')}
                  adapter={adapter}
                  holdings={data.result.transition.filter((h) => h.accountIds.some((id) => shown(id, h.assetId)))}
                  asOf={localToday(data.portfolio.timeZone)}
                  onSaved={refresh}
                />
              </TabsContent>
              <TabsContent value="inbox" className="space-y-3">
                <Inbox
                  issues={inboxIssues}
                  activities={data.portfolio.activities}
                  statements={data.result.statements}
                  accounts={data.portfolio.accounts}
                  adapter={adapter}
                  onRefresh={refresh}
                  postDirectly={data.settings.coreActivityStatus === 'posted'}
                  onEdit={setEditing}
                  onOpeningParcels={setOpeningFor}
                  onChooseParcels={(id) => (data.result.salePools[id] ? openPicker(id) : undefined)}
                  onOpenStatement={setStatementTarget}
                  onOpenSettings={() => setTab('settings')}
                  settings={data.settings}
                  onDeleteAnnotation={async (key) => {
                    await adapter.store.removeByKey(key);
                    refresh();
                  }}
                />
              </TabsContent>
              <TabsContent value="reports" className="space-y-3">
                <ReportsTab
                  adapter={adapter}
                  years={yearResults}
                  parcels={data.result.parcels.filter((p) => taxpayerAccountIds.has(p.accountId))}
                  accounts={data.portfolio.accounts}
                />
              </TabsContent>
              <TabsContent value="settings">
                <SettingsTab
                  adapter={adapter}
                  settings={data.settings}
                  taxpayerId={taxpayerId}
                  onSelectTaxpayer={setSelectedTaxpayer}
                  accounts={data.portfolio.accounts}
                  activities={data.portfolio.activities}
                  assetDefaults={data.assetDefaults}
                  years={years}
                  ack={data.ack}
                  today={localToday(data.portfolio.timeZone)}
                  onSaved={refresh}
                />
              </TabsContent>
              <TabsContent value="diagnostics">
                <Diagnostics shapes={data.portfolio.shapes} timeZone={data.portfolio.timeZone} fyStart={fyStart} />
              </TabsContent>
            </Tabs>
          )}
          {/* Hidden while a reload has failed, so stale figures can't be edited or saved. */}
          {data && !error && openingActivity && (
            <OpeningParcelSheet
              key={openingActivity.id}
              adapter={adapter}
              activity={openingActivity}
              existing={data.annotations.filter((a): a is OpeningParcel => a.kind === 'opening_parcel' && a.activityId === openingActivity.id)}
              fyStart={fyStart}
              onClose={() => setOpeningFor(null)}
              onSaved={refresh}
            />
          )}
          {data && !error && viewedParcel && (
            <ParcelDetailSheet
              key={viewedParcel.id}
              parcel={viewedParcel}
              issues={data.result.issues}
              activities={byActivity}
              accounts={data.portfolio.accounts}
              today={localToday(data.portfolio.timeZone)}
              statementFor={(id) => {
                const st = data.result.statements.find((s) => s.amitPosted.ids?.includes(id));
                return st ? { accountId: st.statement.accountId, assetId: st.statement.assetId, fy: st.statement.fy } : undefined;
              }}
              onEditOpening={(id) => {
                setViewingParcel(null);
                setOpeningFor(id);
              }}
              onOpenActivity={(id) => void adapter.openActivity(id)}
              onOpenStatement={(target) => {
                setViewingParcel(null);
                setStatementTarget(target);
              }}
              onClose={() => setViewingParcel(null)}
            />
          )}
          {data && !error && pickingSale && pickingPool && (
            <ParcelPickerSheet
              key={`${pickingSale.id}#${picking!.token}`}
              adapter={adapter}
              sale={pickingSale}
              pool={pickingPool}
              existing={data.annotations.find((a): a is ParcelSelection => a.kind === 'parcel_selection' && a.activityId === pickingSale.id)}
              parcelInput={data.result.parcelInput}
              accountName={data.portfolio.accounts.find((a) => a.id === pickingSale.accountId)?.name ?? 'Account'}
              fyStart={fyStart}
              onClose={((token) => () => setPicking((cur) => (cur?.token === token ? null : cur)))(picking!.token)}
              onSaved={refresh}
            />
          )}
          {data && !error && editingActivity && (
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
        </div>
      </PageContent>
    </Page>
  );
}

function Empty() {
  return <p className="text-muted-foreground p-6 text-sm">No tax events in this financial year.</p>;
}

function Summary({ year, adapter, settings, onSaved }: { year: TaxYearResult; adapter: DataAdapter; settings: Settings; onSaved: () => void }) {
  // The year's related payments answer is asked wherever it has franking credits (s 207-145).
  const hasCredits = year.labels.some((l) => ['11U', '13Q', '20F'].includes(l.label) && l.amountAud !== 0) || year.income.some((i) => i.frankingCreditAud > 0);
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
        {hasCredits && (
          <div className="mt-4 rounded-md border p-3">
            <RelatedPaymentsQuestion adapter={adapter} settings={settings} taxpayerId={year.taxpayer.id} fy={year.fy} onSaved={onSaved} />
          </div>
        )}
        <p className="text-muted-foreground mt-3 text-xs">
          Items 13 and 20, and trust capital gains in 18H and 18A, come from the annual tax statements entered in Tax statements.
        </p>
      </CardContent>
    </Card>
  );
}

function CapitalGains({
  year,
  disposals,
  filtered,
  choosable,
  chosenForSale,
  onChooseParcels,
}: {
  year: TaxYearResult;
  disposals: Disposal[];
  filtered: boolean;
  /** Sales whose parcels can be chosen. */
  choosable: Set<string>;
  /** Sales with their own choice, not the portfolio default. */
  chosenForSale: Set<string>;
  onChooseParcels: (saleId: string) => void;
}) {
  // The parcel choice is per sale: offered on each sale's first line.
  const firstLine = new Set<Disposal>();
  const seen = new Set<string>();
  for (const d of disposals) {
    if (d.kind !== 'sale' || seen.has(d.activityId)) continue;
    seen.add(d.activityId);
    firstLine.add(d);
  }
  if (disposals.length === 0) return <Empty />;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {filtered ? (
            <>
              CGT events shown · gains less losses <Money value={disposals.reduce((t, d) => t + d.gainOrLoss, 0)} />
            </>
          ) : (
            <>
              CGT events · net capital gain <Money value={year.cgt.netCapitalGain} />
            </>
          )}
        </CardTitle>
        {filtered && (
          <p className="text-muted-foreground text-sm">
            Before carried-forward losses and the CGT discount, which apply to all your holdings together. The net capital gain for
            the year is on the Summary.
          </p>
        )}
      </CardHeader>
      <CardContent>
        <Table containerClassName={PINNED_TABLE}>
          <TableHeader className={PINNED_HEADER}>
            <TableRow>
              <TableHead>Asset</TableHead>
              <TableHead>Acquired</TableHead>
              <TableHead>Disposed</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Cost base</TableHead>
              <TableHead className="text-right">Proceeds</TableHead>
              <TableHead className="text-right">Gain / loss</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead>Parcels</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {disposals.map((d) => (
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
                <TableCell className="text-sm">
                  {d.kind === 'sale' && d.matching ? METHOD_TEXT[d.matching] : '-'}
                  {d.kind === 'sale' && chosenForSale.has(d.activityId) && <div className="text-muted-foreground text-xs">This sale</div>}
                </TableCell>
                <TableCell>
                  <StatusChip status={d.status} />
                </TableCell>
                <TableCell className="text-right">
                  {firstLine.has(d) && choosable.has(d.activityId) && (
                    <Button variant="ghost" size="sm" onClick={() => onChooseParcels(d.activityId)}>
                      Parcels sold
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function Income({ income, onEdit }: { income: TaxYearResult['income']; onEdit: (activityId: string) => void }) {
  if (income.length === 0) return <Empty />;
  return (
    <Card>
      <CardContent className="pt-6">
        <Table containerClassName={PINNED_TABLE}>
          <TableHeader className={PINNED_HEADER}>
            <TableRow>
              <TableHead>Paid</TableHead>
              <TableHead>Asset</TableHead>
              <TableHead>Period end</TableHead>
              <TableHead className="text-right">Cash</TableHead>
              <TableHead className="text-right">Franked</TableHead>
              <TableHead className="text-right">Unfranked</TableHead>
              <TableHead className="text-right">Credit allowed</TableHead>
              <TableHead>45-day rule</TableHead>
              <TableHead>Status</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {income.map((i) => (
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
                  <Money value={i.eligibleCreditAud} />
                  {i.eligibleCreditAud !== i.frankingCreditAud && (
                    <div className="text-muted-foreground text-xs">
                      of <Money value={i.frankingCreditAud} />
                    </div>
                  )}
                </TableCell>
                <TableCell className="text-sm" title={i.creditNote ?? undefined}>
                  {HOLDING_LABEL[i.holdingPeriod?.outcome ?? 'none']}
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

/** The 45-day result per payment (design spec, "UI and screens": Income). */
const HOLDING_LABEL = { pass: 'Passed', fail: 'Failed', partial: 'Part passed', no_units: 'No units', none: '-' } as const;

/** A transfer in's saved opening parcels. */
interface OpeningSet {
  activity: TaxActivity;
  parcels: OpeningParcel[];
  /** As the parcels see the set (openingSetStatus). */
  status: Status;
}

/** Every transfer in with saved opening parcels, newest first. */
/** `included`: the activities the engine uses (excluded accounts left out), so pairing matches. */
function openingSets(annotations: Annotation[], activities: TaxActivity[], included: TaxActivity[]): OpeningSet[] {
  const byActivity = new Map<string, OpeningParcel[]>();
  for (const a of annotations) if (a.kind === 'opening_parcel') byActivity.set(a.activityId, [...(byActivity.get(a.activityId) ?? []), a]);
  const sets: OpeningSet[] = [];
  for (const [id, parcels] of byActivity) {
    const activity = activities.find((x) => x.id === id);
    if (activity) sets.push({ activity, parcels, status: openingSetStatus(activity, parcels, included) });
  }
  return sets.sort((x, y) => (x.activity.date < y.activity.date ? 1 : x.activity.date > y.activity.date ? -1 : 0));
}

/**
 * Open parcels, and the saved opening parcels of each transfer in. The saved sets are
 * listed on their own, so they can be edited after their units are sold: a sale still
 * uses their acquisition dates and cost bases.
 */
function Parcels({
  parcels,
  openingSets,
  accounts,
  onEditOpening,
  onOpenParcel,
  today,
}: {
  today: string;
  parcels: Parcel[];
  openingSets: OpeningSet[];
  accounts: { id: string; name: string }[];
  onEditOpening: (activityId: string) => void;
  onOpenParcel: (parcelId: string) => void;
}) {
  return (
    <>
      {parcels.length === 0 ? <p className="text-muted-foreground p-6 text-sm">No open parcels.</p> : <OpenParcels parcels={parcels} accounts={accounts} today={today} onOpen={onOpenParcel} />}
      {openingSets.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Opening parcels</CardTitle>
            <p className="text-muted-foreground text-sm">Purchase history you entered for transfers in, including units since sold.</p>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Asset</TableHead>
                  <TableHead>Account</TableHead>
                  <TableHead>Transferred in</TableHead>
                  <TableHead className="text-right">Parcels</TableHead>
                  <TableHead className="text-right">Units</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {openingSets.map((o) => (
                  <TableRow key={o.activity.id}>
                    <TableCell>{o.activity.symbol ?? o.activity.assetId}</TableCell>
                    <TableCell>{accounts.find((x) => x.id === o.activity.accountId)?.name ?? 'Account'}</TableCell>
                    <TableCell>{o.activity.date}</TableCell>
                    <TableCell className="text-right">{o.parcels.length}</TableCell>
                    <TableCell className="text-right">{formatUnits(o.parcels.reduce((t, p) => t + p.units, 0))}</TableCell>
                    <TableCell>
                      <StatusChip status={o.status} />
                    </TableCell>
                    <TableCell className="text-right">
                      <Button variant="ghost" size="sm" onClick={() => onEditOpening(o.activity.id)}>
                        Edit
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </>
  );
}

/**
 * Parcels held now (design spec, "Parcel management"): each with its account, cost base and
 * the first day a sale gets the CGT discount (s 115-25(1)).
 */
function OpenParcels({
  parcels,
  accounts,
  today,
  onOpen,
}: {
  parcels: Parcel[];
  accounts: { id: string; name: string }[];
  today: string;
  onOpen: (parcelId: string) => void;
}) {
  const sorted = [...parcels].sort((a, b) => (a.symbol ?? '').localeCompare(b.symbol ?? '') || a.accountId.localeCompare(b.accountId) || a.acquired.localeCompare(b.acquired));
  return (
    <Card>
      <CardContent className="space-y-2 pt-6">
        <p className="text-muted-foreground text-sm">Select a parcel to see where its cost base and status come from.</p>
        <Table containerClassName={PINNED_TABLE}>
          <TableHeader className={PINNED_HEADER}>
            <TableRow>
              <TableHead>Asset</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Acquired</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Cost base</TableHead>
              <TableHead className="text-right">Per unit</TableHead>
              <TableHead className="text-right">
                <HeaderHelp label="Cost base changes" help={COST_BASE_CHANGES_HELP} />
              </TableHead>
              <TableHead>
                <HeaderHelp label="Status" help="The least certain of the parcel's purchase and its cost base changes. Select a parcel to see why." />
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((p) => (
              <TableRow
                key={p.id}
                className="cursor-pointer"
                tabIndex={0}
                aria-label={`${p.symbol ?? 'Parcel'} bought ${p.acquired}: details`}
                onClick={() => onOpen(p.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpen(p.id);
                  }
                }}
              >
                <TableCell>{p.symbol}</TableCell>
                <TableCell>{accounts.find((x) => x.id === p.accountId)?.name ?? 'Account'}</TableCell>
                <TableCell>{p.acquired}</TableCell>
                <TableCell className="text-sm">{discountToday(p.acquired, today).short}</TableCell>
                <TableCell className="text-right">{formatUnits(p.units)}</TableCell>
                <TableCell className="text-right">
                  <Money value={p.costBase} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={p.units > 0 ? p.costBase / p.units : 0} />
                </TableCell>
                <TableCell className="text-right">{p.adjustments.length === 0 ? '-' : <Money value={p.adjustments.reduce((t, a) => t + a.amountAud, 0)} />}</TableCell>
                <TableCell>
                  <StatusChip status={parcelStatus(p)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** A column heading with an explanation on hover or focus. */
function HeaderHelp({ label, help }: { label: string; help: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span tabIndex={0} className="cursor-help underline decoration-dotted underline-offset-4" />}>{label}</TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs">{help}</TooltipContent>
    </Tooltip>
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
  ex_date_missing: 'Dividends needing an ex-dividend date (45-day holding period rule)',
  related_payments_undeclared: 'Years with no answer on related payments (franking credits)',
  related_payment_unsure: 'Dividends with related payments marked "Not sure"',
  trust_credits_over_threshold: 'ETF and managed fund franking credits over $5,000 (45-day rule not checked for trusts)',
  statement_20f_unconfirmed: 'Annual tax statements whose 20F no check confirms',
  holding_period_no_units: 'Dividends with no units held on the ex-dividend date',
  dividend_without_holding: 'Dividends with no holding in Wealthfolio (the 45-day rule can’t be checked)',
  amit_apportionment_estimated: 'AMIT cost base changes for a year with no distributions in that account',
  record_date_missing: 'Trust distributions needing a record date (units changed during the year)',
  missing_opening_parcel: 'Transfers in with no purchase history: add opening parcels',
  opening_parcel_units_mismatch: 'Opening parcels that don’t add up to the units transferred in',
  transition_value_missing: '30 June 2027 values not recorded (Parcels)',
  cost_adjustment_by_units: 'Cost base changes spread by units held on their date',
  amit_adjustment_unmatched: 'AMIT cost base changes not matched to an annual tax statement',
  amit_share_unapplied: 'AMIT cost base changes with a share on units transferred out with no transfer in',
  amit_ex_date_estimated: 'AMIT cost base changes with an estimated ex-date: enter the ex-date on the distribution (Income → Edit)',
  bad_parcel_selection: 'Sales whose chosen parcels no longer fit: choose them again',
  parcel_choice_changed: 'Sales whose method would now pick other parcels: check and save again',
  amit_record_dates_missing: 'Sales in a year with an AMIT cost base change: enter record dates on that year’s distributions (Income → Edit)',
};

/** Codes fixed in the dividend editor. */
const DIVIDEND_CODES = new Set<IssueCode>([
  'asset_structure_unknown',
  'dividend_without_franking',
  'trust_distribution_without_period_end',
  'tax_field_unknown',
  'tax_field_inferred',
  'annotation_stale',
  'ex_date_missing',
  'holding_period_no_units',
  'related_payment_unsure',
  'record_date_missing',
]);

/**
 * The Year slot per tab: one year required (figures belong to a year), optional
 * ("All years" offered), "Held now" for what is held today, or none.
 */
const TAB_YEAR_MODE: Record<string, YearMode> = {
  summary: 'required',
  cgt: 'required',
  income: 'required',
  reports: 'required',
  statements: 'optional',
  parcels: 'now',
  inbox: 'optional',
};

/** Tabs with no toolbar: Settings covers the whole profile, Diagnostics the raw data. */
const NO_TOOLBAR_TABS = new Set(['settings', 'diagnostics']);

/** Tabs with lists, which get the Account and Holding filters. */
const LIST_TABS = new Set(['cgt', 'income', 'statements', 'parcels', 'inbox']);

/** Codes fixed in the statement form. */
const STATEMENT_CODES = new Set<IssueCode>(['trust_statement_missing', 'statement_does_not_add_up', 'statement_payments_changed', 'statement_20f_unconfirmed']);

function Inbox({
  issues,
  activities,
  onEdit,
  onOpeningParcels,
  onChooseParcels,
  onOpenStatement,
  onOpenSettings,
  settings,
  onDeleteAnnotation,
  statements,
  accounts,
  adapter,
  onRefresh,
  postDirectly,
}: {
  postDirectly: boolean;
  issues: Issue[];
  activities: TaxActivity[];
  statements: StatementResult[];
  accounts: { id: string; name: string }[];
  adapter: DataAdapter;
  onRefresh: () => void;
  onEdit: (activityId: string) => void;
  onOpeningParcels: (activityId: string) => void;
  onChooseParcels: (saleId: string) => void;
  onOpenStatement: (target: StatementTarget) => void;
  onOpenSettings: () => void;
  settings: Settings;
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
                      <TableCell className="w-28">{a?.date ?? (i.taxpayerId && i.fy != null ? fyLabel(i.fy) : '—')}</TableCell>
                      <TableCell className="w-28 font-medium">{a?.symbol ?? '—'}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {a && (
                          <>
                            {a.type} {a.amount != null && <Money value={Math.abs(a.amount)} />}
                          </>
                        )}
                        {!a && i.activityId && <span className="font-mono text-xs">{i.activityId}</span>}
                        <div className="text-xs">{i.message}</div>
                        {code === 'related_payments_undeclared' && i.taxpayerId && i.fy != null && (
                          <div className="pt-2">
                            <RelatedPaymentsQuestion adapter={adapter} settings={settings} taxpayerId={i.taxpayerId} fy={i.fy} onSaved={onRefresh} />
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="w-28 text-right">
                        {code === 'amit_adjustment_not_posted' &&
                          (() => {
                            const st = statements.find((x) => x.key === i.annotationKey);
                            return st ? (
                              <AmitDraftButton
                                adapter={adapter}
                                statement={st}
                                accountName={accounts.find((x) => x.id === st.statement.accountId)?.name ?? 'Account'}
                                symbol={st.payments[0]?.symbol ?? st.statement.assetId}
                                onDone={onRefresh}
                                posted={postDirectly}
                              />
                            ) : null;
                          })()}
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
                        {(code === 'missing_opening_parcel' ||
                          code === 'opening_parcel_units_mismatch' ||
                          (code === 'annotation_stale' && i.annotationKey?.startsWith('opening_parcel:'))) &&
                          a?.type === 'TRANSFER_IN' && (
                          <Button variant="outline" size="sm" onClick={() => onOpeningParcels(a.id)}>
                            {code === 'missing_opening_parcel' ? 'Add parcels' : 'Open'}
                          </Button>
                        )}
                        {(code === 'bad_parcel_selection' || code === 'parcel_choice_changed' || (code === 'annotation_stale' && i.annotationKey?.startsWith('parcel_selection:'))) &&
                          a?.type === 'SELL' && (
                          <Button variant="outline" size="sm" onClick={() => onChooseParcels(a.id)}>
                            Choose parcels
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
