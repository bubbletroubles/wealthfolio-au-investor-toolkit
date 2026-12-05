import {
  Alert,
  AlertDescription,
  AlertTitle,
  Badge,
  Button,
  Page,
  PageContent,
  PageHeader,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@wealthfolio/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  fyOf,
  includedActivities,
  type DividendAnnotation,
  type OpeningParcel,
  type ParcelSelection,
} from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import { DISCLAIMER_VERSION, DisclaimerBanner, Empty } from './shared/bits';
import { DividendSheet } from './income/DividendSheet';
import { FirstRunDialog } from './FirstRunDialog';
import { OpeningParcelSheet } from './parcels/OpeningParcelSheet';
import { ParcelDetailSheet } from './parcels/ParcelDetailSheet';
import { ParcelPickerSheet } from './capital-gains/ParcelPickerSheet';
import {
  isFiltered,
  matchesFilter,
  NO_FILTER,
  ScopeBar,
  type RegisterFilter,
  type YearMode,
  type YearScope,
} from './shared/filters';
import { type ReportId, ReportsTab } from './reports/ReportsTab';
import { LIST_TABS, NO_TOOLBAR_TABS, REPORT_YEAR_MODE, TAB_YEAR_MODE } from './shared/tab-scope';
import { SettingsTab } from './settings/SettingsTab';
import { StatementEditor } from './statements/StatementEditor';
import { StatementsTab } from './statements/StatementsTab';
import type { StatementTarget } from './shared/navigation';
import { TransitionCard } from './parcels/TransitionCard';
import { backupReminderDue } from '../store/annotations';
import { localToday, useRefresh, useTaxData } from './shared/useTaxData';
import { CapitalGains } from './capital-gains/CapitalGainsTab';
import { Diagnostics } from './diagnostics/DiagnosticsTab';
import { Inbox } from './inbox/InboxTab';
import { Income } from './income/IncomeTab';
import { openingSets, Parcels } from './parcels/ParcelsTab';
import { Summary } from './summary/SummaryTab';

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
  const [report, setReport] = useState<ReportId>('files');
  const [performanceYears, setPerformanceYears] = useState<YearScope>('one');

  // One tax return per taxpayer (design spec, "Taxpayers and filters").
  const taxpayers = data?.settings.taxpayers ?? [];
  const taxpayerId =
    (selectedTaxpayer && taxpayers.some((t) => t.id === selectedTaxpayer)
      ? selectedTaxpayer
      : null) ??
    taxpayers.find((t) => data?.result.years.some((y) => y.taxpayer.id === t.id))?.id ??
    taxpayers[0]?.id ??
    'default';
  const taxpayerAccountIds = useMemo(
    () =>
      new Set(
        (data?.settings.accounts ?? [])
          .filter((a) => a.taxpayerId === taxpayerId)
          .map((a) => a.accountId),
      ),
    [data, taxpayerId],
  );
  const taxpayerAccounts = (data?.portfolio.accounts ?? []).filter((a) =>
    taxpayerAccountIds.has(a.id),
  );
  const holdings = useMemo(() => {
    const m = new Map<string, string>();
    for (const a of data?.portfolio.activities ?? [])
      if (a.assetId && taxpayerAccountIds.has(a.accountId)) m.set(a.assetId, a.symbol ?? a.assetId);
    return [...m]
      .map(([assetId, symbol]) => ({ assetId, symbol }))
      .sort((a, b) => a.symbol.localeCompare(b.symbol));
  }, [data, taxpayerAccountIds]);
  useEffect(() => setFilter(NO_FILTER), [taxpayerId]);
  const shown = useCallback(
    (accountId: string, assetId: string | null | undefined) =>
      taxpayerAccountIds.has(accountId) && matchesFilter(filter, accountId, assetId),
    [taxpayerAccountIds, filter],
  );
  // Who and what the reports cover, for their headings and file names.
  const reportFilter =
    [
      taxpayerAccounts.find((a) => a.id === filter.accountId)?.name,
      holdings.find((h) => h.assetId === filter.assetId)?.symbol,
    ]
      .filter(Boolean)
      .join(', ') || null;

  const years = useMemo(
    () =>
      [
        ...new Set(
          data?.result.years.filter((y) => y.taxpayer.id === taxpayerId).map((y) => y.fy) ?? [],
        ),
      ].sort((a, b) => b - a),
    [data, taxpayerId],
  );
  const fyStart = data?.portfolio.fyStart ?? '07-01';
  // Default to the latest completed year that has data (design spec, "UI and screens").
  const currentFy = fyOf(new Date().toISOString().slice(0, 10), fyStart);
  const fy =
    (selectedFy != null && years.includes(selectedFy) ? selectedFy : null) ??
    years.find((y) => y < currentFy) ??
    years[0] ??
    null;
  const yearResults =
    data?.result.years.filter((y) => y.fy === fy && y.taxpayer.id === taxpayerId) ?? [];
  const byActivity = useMemo(
    () => new Map((data?.portfolio.activities ?? []).map((a) => [a.id, a])),
    [data],
  );
  // Issues for this taxpayer; ones not tied to an account (e.g. a holding without a type) always show.
  const issues = (data?.result.issues ?? []).filter((i) => {
    if (i.taxpayerId) return i.taxpayerId === taxpayerId;
    const accountId =
      i.accountId ?? (i.activityId ? byActivity.get(i.activityId)?.accountId : undefined);
    return accountId == null || taxpayerAccountIds.has(accountId);
  });
  // The toolbar above the tabs: what each tab offers (design spec, "Taxpayers and filters").
  const yearMode: YearMode =
    (tab === 'reports' ? REPORT_YEAR_MODE[report] : TAB_YEAR_MODE[tab]) ?? 'none';
  const performanceTab = tab === 'reports' && report === 'performance';
  // The tax agent files always cover the whole taxpayer, so they offer no list filters.
  const showListFilters = LIST_TABS.has(tab) && !(tab === 'reports' && report === 'files');
  const yearScope: YearScope =
    tab === 'statements'
      ? statementYears
      : tab === 'inbox'
        ? inboxYears
        : performanceTab
          ? performanceYears
          : 'one';
  const setYearScope = (v: YearScope) =>
    tab === 'statements'
      ? setStatementYears(v)
      : tab === 'inbox'
        ? setInboxYears(v)
        : performanceTab
          ? setPerformanceYears(v)
          : undefined;
  const canReset =
    showListFilters &&
    (isFiltered(filter) ||
      (tab === 'statements' && statementYears !== 'one') ||
      (tab === 'inbox' && inboxYears !== 'all') ||
      (performanceTab && performanceYears !== 'one'));
  const resetFilters = () => {
    setFilter(NO_FILTER);
    setStatementYears('one');
    setInboxYears('all');
    setPerformanceYears('one');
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
  const editingActivity = editing
    ? data?.portfolio.activities.find((a) => a.id === editing)
    : undefined;
  const openingActivity = openingFor
    ? data?.portfolio.activities.find((a) => a.id === openingFor)
    : undefined;
  const pickingSale = pickingFor
    ? data?.portfolio.activities.find((a) => a.id === pickingFor)
    : undefined;
  const pickingPool = pickingFor ? data?.result.salePools[pickingFor] : undefined;
  const viewedParcel = viewingParcel
    ? data?.result.parcels.find((p) => p.id === viewingParcel)
    : undefined;

  return (
    <Page>
      <PageHeader
        heading="AU Investor"
        text="A toolkit for Australian investors, built on your Wealthfolio transactions"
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
              accountName={
                data.portfolio.accounts.find((a) => a.id === statementTarget.accountId)?.name ??
                'Account'
              }
              assetId={statementTarget.assetId}
              symbol={
                data.portfolio.activities.find((a) => a.assetId === statementTarget.assetId)
                  ?.symbol ?? statementTarget.assetId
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
              dividendAnnotations={data.annotations.filter(
                (a): a is DividendAnnotation => a.kind === 'dividend',
              )}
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
                {backupReminderDue(
                  data.lastBackupAt,
                  data.annotations.length > 0 || data.hasSettings,
                ) && (
                  <Alert>
                    <AlertTitle>
                      {data.lastBackupAt
                        ? 'Time to back up your tax details'
                        : 'Back up your tax details'}
                    </AlertTitle>
                    <AlertDescription>
                      {data.lastBackupAt
                        ? `Last exported ${data.lastBackupAt.slice(0, 10)}. `
                        : 'You haven’t exported a backup yet. '}
                      Wealthfolio’s own backups include them, but uninstalling the add-on deletes
                      them.{' '}
                      <Button variant="outline" size="sm" onClick={() => setTab('settings')}>
                        Export in Settings
                      </Button>
                    </AlertDescription>
                  </Alert>
                )}
                {yearResults.length === 0 ? (
                  <Empty />
                ) : (
                  yearResults.map((y) => (
                    <Summary
                      key={y.taxpayer.id}
                      year={y}
                      adapter={adapter}
                      settings={data.settings}
                      onSaved={refresh}
                    />
                  ))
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
                      chosenForSale={
                        new Set(
                          Object.values(data.result.salePools)
                            .filter((p) => p.chosenForSale)
                            .map((p) => p.activityId),
                        )
                      }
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
                    <Income
                      key={y.taxpayer.id}
                      income={y.income.filter((i) => shown(i.accountId, i.assetId))}
                      onEdit={setEditing}
                    />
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
                  parcels={data.result.parcels.filter(
                    (p) => p.units > 1e-9 && shown(p.accountId, p.assetId),
                  )}
                  openingSets={openingSets(
                    data.annotations,
                    data.portfolio.activities,
                    includedActivities(data.portfolio.activities, data.settings),
                  ).filter((o) => shown(o.activity.accountId, o.activity.assetId))}
                  accounts={data.portfolio.accounts}
                  onEditOpening={setOpeningFor}
                  onOpenParcel={setViewingParcel}
                  today={localToday(data.portfolio.timeZone)}
                />
                <TransitionCard
                  key={data.result.transition.map((h) => h.assetId).join('|')}
                  adapter={adapter}
                  holdings={data.result.transition.filter((h) =>
                    h.accountIds.some((id) => shown(id, h.assetId)),
                  )}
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
                  allYears={data.result.years.filter((y) => y.taxpayer.id === taxpayerId)}
                  parcels={data.result.parcels.filter((p) => taxpayerAccountIds.has(p.accountId))}
                  activities={data.portfolio.activities.filter((a) =>
                    taxpayerAccountIds.has(a.accountId),
                  )}
                  statements={data.result.statements}
                  accounts={data.portfolio.accounts}
                  shown={shown}
                  fy={fy}
                  fyStart={fyStart}
                  taxpayer={taxpayers.find((t) => t.id === taxpayerId)}
                  transition={data.result.transition}
                  filter={reportFilter}
                  report={report}
                  onReport={setReport}
                  sinceFirstPurchase={performanceYears === 'all'}
                  today={localToday(data.portfolio.timeZone)}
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
                <Diagnostics
                  shapes={data.portfolio.shapes}
                  timeZone={data.portfolio.timeZone}
                  fyStart={fyStart}
                />
              </TabsContent>
            </Tabs>
          )}
          {/* Hidden while a reload has failed, so stale figures can't be edited or saved. */}
          {data && !error && openingActivity && (
            <OpeningParcelSheet
              key={openingActivity.id}
              adapter={adapter}
              activity={openingActivity}
              existing={data.annotations.filter(
                (a): a is OpeningParcel =>
                  a.kind === 'opening_parcel' && a.activityId === openingActivity.id,
              )}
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
                return st
                  ? {
                      accountId: st.statement.accountId,
                      assetId: st.statement.assetId,
                      fy: st.statement.fy,
                    }
                  : undefined;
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
              existing={data.annotations.find(
                (a): a is ParcelSelection =>
                  a.kind === 'parcel_selection' && a.activityId === pickingSale.id,
              )}
              parcelInput={data.result.parcelInput}
              accountName={
                data.portfolio.accounts.find((a) => a.id === pickingSale.accountId)?.name ??
                'Account'
              }
              fyStart={fyStart}
              onClose={(
                (token) => () =>
                  setPicking((cur) => (cur?.token === token ? null : cur))
              )(picking!.token)}
              onSaved={refresh}
            />
          )}
          {data && !error && editingActivity && (
            <DividendSheet
              key={editingActivity.id}
              adapter={adapter}
              activity={editingActivity}
              annotation={data.annotations.find(
                (a): a is DividendAnnotation =>
                  a.kind === 'dividend' && a.activityId === editingActivity.id,
              )}
              defaults={data.assetDefaults.find((d) => d.assetId === editingActivity.assetId)}
              statement={data.result.statements.find((st) =>
                st.statement.payments.some((p) => p.activityId === editingActivity.id),
              )}
              resident={
                (
                  data.settings.taxpayers.find(
                    (t) =>
                      t.id ===
                      data.settings.accounts.find((a) => a.accountId === editingActivity.accountId)
                        ?.taxpayerId,
                  ) ?? data.settings.taxpayers[0]
                )?.residency !== 'foreign_resident'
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
