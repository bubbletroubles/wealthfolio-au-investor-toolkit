import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Page,
  PageContent,
  PageHeader,
  Skeleton,
  Tabs,
} from '@wealthfolio/ui';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fyOf, includedActivities, type DividendAnnotation } from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import { DISCLAIMER_VERSION, DisclaimerBanner, Empty } from './shared/bits';
import { FirstRunDialog } from './FirstRunDialog';
import {
  holdingsIn,
  isFiltered,
  matchesFilter,
  NO_FILTER,
  possibleFilter,
  ScopeBar,
  type RegisterFilter,
  type YearMode,
} from './shared/filters';
import { FIRST_REPORT, ReportPicker, type ReportId, ReportsNotice } from './reports/ReportsBar';
import { ReportsTab } from './reports/ReportsTab';
import { LIST_TABS, NO_TOOLBAR_TABS, REPORT_YEAR_MODE, TAB_YEAR_MODE } from './shared/tab-scope';
import { Sheets, useSheets } from './Sheets';
import { nameList } from './shared/names';
import { useNarrow } from './shared/narrow';
import { useSelection } from './shared/selection';
import {
  isTicked,
  type TickedYears,
  ticksKept,
  ticksOnOffer,
  type YearTicks,
} from './shared/year-ticks';
import {
  HeaderActions,
  MainTabs,
  type AddonPage,
  firstView,
  openInvestorOn,
  SubTabs,
  useNavigation,
  type View,
  ViewPanel,
} from './shared/sections';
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
import { FixProvider } from './shared/FixActions';
import { useFixOpener } from './shared/useFixOpener';
import type { Fix } from './shared/fixes';
import { Income } from './income/IncomeTab';
import { openingSets, Parcels } from './parcels/ParcelsTab';
import { BackupReminder } from './summary/BackupReminder';
import { Summary } from './summary/SummaryTab';

/** The add-on's page; `page` says which sidebar entry opened it (AU Investor or AU Reports). */
export function App({ adapter, page = 'main' }: { adapter: DataAdapter; page?: AddonPage }) {
  const { data, error, isLoading, refetch } = useTaxData(adapter);
  const refresh = useRefresh();
  const narrow = useNarrow();
  // A link on AU Reports opens AU Investor on a view once; after that it opens as usual.
  useEffect(() => openInvestorOn(null), []);
  const { view: tab, go: setTab, viewIn } = useNavigation(firstView(page));
  const sheets = useSheets();
  const { setEditing, setOpeningFor, openPicker, setViewingParcel } = sheets;
  const [statementTarget, setStatementTarget] = useState<StatementTarget | null>(null);

  // Shared by both sidebar entries: taxpayer, year, filters and the Performance period.
  const selection = useSelection();
  const { taxpayerId: selectedTaxpayer, fy: selectedFy } = selection;
  // Years ticked on Tax statements and Needs data, and the taxpayer they were ticked for.
  const [ticked, setTicked] = useState<TickedYears | null>(null);
  const [report, setReport] = useState<ReportId>(FIRST_REPORT);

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
  const chosenFilter = selection.filterFor(taxpayerId);
  const possible = useCallback(
    (f: RegisterFilter) => possibleFilter(f, data?.portfolio.activities ?? [], taxpayerAccountIds),
    [data, taxpayerAccountIds],
  );
  const filter = useMemo(() => possible(chosenFilter), [possible, chosenFilter]);
  // Holdings left alone are saved as chosen, not as applied: ticking accounts one at a time must
  // not lose those of an account not ticked yet.
  const setFilter = (f: RegisterFilter) =>
    selection.selectFilter(taxpayerId, {
      accountIds: f.accountIds,
      assetIds: f.assetIds === filter.assetIds ? chosenFilter.assetIds : f.assetIds,
    });
  // Only those the chosen accounts have, sold ones included: Gains and Income still list them.
  const holdings = useMemo(
    () =>
      holdingsIn(
        data?.portfolio.activities ?? [],
        (id) =>
          taxpayerAccountIds.has(id) &&
          matchesFilter({ ...NO_FILTER, accountIds: filter.accountIds }, id, null),
      ),
    [data, taxpayerAccountIds, filter.accountIds],
  );
  const shown = useCallback(
    (accountId: string, assetId: string | null | undefined) =>
      taxpayerAccountIds.has(accountId) && matchesFilter(filter, accountId, assetId),
    [taxpayerAccountIds, filter],
  );
  // Who and what the reports cover, for their headings and file names.
  const chosenHoldings = holdings
    .filter((h) => filter.assetIds.includes(h.assetId))
    .map((h) => h.symbol);
  const reportFilter =
    [
      taxpayerAccounts.filter((a) => filter.accountIds.includes(a.id)).map((a) => a.name),
      chosenHoldings,
    ]
      .filter((names) => names.length > 0)
      .map(nameList)
      .join(', ') || null;

  // Memoised: the performance report is worked out again whenever these change.
  const taxpayerYears = useMemo(
    () => data?.result.years.filter((y) => y.taxpayer.id === taxpayerId) ?? [],
    [data, taxpayerId],
  );
  const taxpayerActivities = useMemo(
    // With foreign currency trades in Australian dollars, as the parcels use them.
    () =>
      (data?.result.parcelInput.activities ?? []).filter((a) =>
        taxpayerAccountIds.has(a.accountId),
      ),
    [data, taxpayerAccountIds],
  );
  const years = useMemo(
    () => [...new Set(taxpayerYears.map((y) => y.fy))].sort((a, b) => b - a),
    [taxpayerYears],
  );
  const fyStart = data?.portfolio.fyStart ?? '07-01';
  // Default to the latest completed year that has data (design spec, "UI and screens").
  const currentFy = fyOf(new Date().toISOString().slice(0, 10), fyStart);
  const fy =
    (selectedFy != null && years.includes(selectedFy) ? selectedFy : null) ??
    years.find((y) => y < currentFy) ??
    years[0] ??
    null;
  const yearResults = taxpayerYears.filter((y) => y.fy === fy);
  const byActivity = useMemo(
    () => new Map((data?.portfolio.activities ?? []).map((a) => [a.id, a])),
    [data],
  );
  // Issues for this taxpayer; ones not tied to an account (e.g. a holding without a type) always show.
  // Memoised: the reports take it, and work their figures out again whenever it changes.
  const issues = useMemo(
    () =>
      (data?.result.issues ?? []).filter((i) => {
        if (i.taxpayerId) return i.taxpayerId === taxpayerId;
        const accountId =
          i.accountId ?? (i.activityId ? byActivity.get(i.activityId)?.accountId : undefined);
        return accountId == null || taxpayerAccountIds.has(accountId);
      }),
    [data, taxpayerId, byActivity, taxpayerAccountIds],
  );
  // The toolbar above the tabs: what each tab offers (design spec, "Taxpayers and filters").
  const yearMode: YearMode =
    (tab === 'reports' ? REPORT_YEAR_MODE[report] : TAB_YEAR_MODE[tab]) ?? 'none';
  // The tax agent files always cover the whole taxpayer, so they offer no list filters.
  const showListFilters = LIST_TABS.has(tab) && !(tab === 'reports' && report === 'files');
  const issueFy = (i: (typeof issues)[number]) => {
    const a = i.activityId ? byActivity.get(i.activityId) : undefined;
    return i.fy ?? (a ? fyOf(a.date, fyStart) : undefined);
  };
  // An item can be in a year with no results: that year can be ticked too.
  const inboxYears = [...new Set([...years, ...issues.map(issueFy).filter((y) => y != null)])].sort(
    (a, b) => b - a,
  );
  const ticks = ticksKept(ticked, taxpayerId, { statements: years, inbox: inboxYears });
  if (data && ticks !== ticked) setTicked(ticks);
  // Tax statements show the toolbar's year until years are ticked there; Needs data, all years.
  const chosenStatementYears = ticksOnOffer(ticks?.statements, years);
  const statementTicks: YearTicks = chosenStatementYears ?? (fy == null ? 'all' : [fy]);
  const inboxTicks: YearTicks = ticksOnOffer(ticks?.inbox, inboxYears) ?? 'all';
  const setTicks = (t: YearTicks) =>
    setTicked({ ...ticks, taxpayerId, [tab === 'statements' ? 'statements' : 'inbox']: t });
  const canReset =
    showListFilters &&
    (isFiltered(filter) ||
      (tab === 'statements' && chosenStatementYears != null) ||
      (tab === 'inbox' && inboxTicks !== 'all'));
  const resetFilters = () => {
    setFilter(NO_FILTER);
    setTicked(null);
  };
  // Needs data, narrowed by the filter bar. An item with no account, holding or year shows whatever is chosen.
  const inboxIssues = issues.filter((i) => {
    const a = i.activityId ? byActivity.get(i.activityId) : undefined;
    const accountId = i.accountId ?? a?.accountId;
    const assetId = i.assetId ?? a?.assetId;
    if (accountId != null && !matchesFilter({ ...filter, assetIds: [] }, accountId, null))
      return false;
    if (assetId != null && filter.assetIds.length > 0 && !filter.assetIds.includes(assetId))
      return false;
    const itemFy = issueFy(i);
    return itemFy == null || isTicked(inboxTicks, itemFy);
  });
  // Sales using their own parcel choice: a change of default method doesn't reach them. A
  // saved choice that no longer fits falls back to the default, so it isn't one of them.
  const chosenSaleIds = useMemo(
    () =>
      new Set(
        Object.values(data?.result.salePools ?? {}).flatMap((p) =>
          p.chosenForSale ? [p.activityId] : [],
        ),
      ),
    [data],
  );
  const needsAck = data != null && (data.ack == null || data.ack.textVersion < DISCLAIMER_VERSION);
  const reporting = page === 'reports';
  // Whether this page is still open, for a step that waits: it must not pull the user back.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const openInvestorAt = (view: View, fix?: Fix) => {
    openInvestorOn({ view, fix });
    return adapter.openInvestor();
  };
  const { fixes, inboxFocus } = useFixOpener({
    adapter,
    data: data && !error && !needsAck ? data : null,
    page,
    tab,
    setTab,
    refresh,
    resetFilters,
    openInvestorAt,
    sheets,
    setStatementTarget,
  });

  return (
    <FixProvider value={fixes}>
      <Page>
        {/* AU Reports starts with its reports and filters, as Wealthfolio's own pages do. */}
        {reporting ? (
          // The space a phone keeps for its status bar, which PageHeader adds on other pages.
          <div className={narrow ? 'pt-safe' : undefined}>
            <h1 className="sr-only">AU Reports</h1>
          </div>
        ) : (
          <PageHeader
            heading="AU Investor"
            // Left out on a phone, where it would be cut off (design spec, "Narrow screens").
            text={
              narrow
                ? undefined
                : 'A toolkit for Australian investors, built on your Wealthfolio transactions'
            }
            actions={
              // Hidden while the statement editor or a load error replaces the tabs, where they could not show anything.
              data &&
              !error &&
              !needsAck &&
              !statementTarget && (
                <HeaderActions view={tab} go={setTab} viewIn={viewIn} issueCount={issues.length} />
              )
            }
          />
        )}
        <PageContent>
          <div className="space-y-4">
            {(!reporting || !data || error || needsAck) && <DisclaimerBanner ack={data?.ack} />}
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
                  // First run continues in Settings (design spec, "Flows" 1), which AU Reports
                  // doesn't have: it goes on to AU Investor, once the acceptance is loaded, so the
                  // notice isn't shown again there.
                  if (!data.hasSettings && !reporting) setTab('settings');
                  const loaded = refresh();
                  if (!data.hasSettings && reporting)
                    void loaded.then(() => {
                      if (mounted.current) void openInvestorAt('settings');
                    });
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
                taxActivities={data.result.parcelInput.activities}
                dividendAnnotations={data.annotations.filter(
                  (a): a is DividendAnnotation => a.kind === 'dividend',
                )}
                defaults={data.assetDefaults.find((d) => d.assetId === statementTarget.assetId)}
                fyStart={fyStart}
                onClose={() => setStatementTarget(null)}
                onSaved={refresh}
              />
            ) : (
              <Tabs value={tab} onValueChange={(v) => setTab(v as View)}>
                {!reporting && <MainTabs viewIn={viewIn} />}
                {NO_TOOLBAR_TABS.has(tab) ? (
                  <div className="pt-2">
                    <SubTabs view={tab} go={setTab} />
                  </div>
                ) : (
                  <div className={reporting ? undefined : 'pt-3 pb-1'}>
                    <ScopeBar
                      taxpayers={taxpayers}
                      taxpayerId={taxpayerId}
                      onTaxpayer={selection.selectTaxpayer}
                      years={years}
                      fy={fy}
                      onFy={selection.selectFy}
                      yearMode={yearMode}
                      tickYears={tab === 'inbox' ? inboxYears : years}
                      ticks={tab === 'inbox' ? inboxTicks : statementTicks}
                      onTicks={setTicks}
                      showListFilters={showListFilters}
                      filter={filter}
                      onFilter={setFilter}
                      accounts={taxpayerAccounts}
                      holdings={holdings}
                      canReset={canReset}
                      onReset={resetFilters}
                      compact={narrow}
                      dense={reporting}
                      leading={
                        reporting ? (
                          <ReportPicker report={report} onReport={setReport} compact={narrow} />
                        ) : (
                          <SubTabs view={tab} go={setTab} />
                        )
                      }
                    />
                    {reporting && (
                      <ReportsNotice
                        ack={data.ack}
                        issues={issues}
                        onNeedsData={() => void openInvestorAt('inbox')}
                      />
                    )}
                  </div>
                )}
                <ViewPanel view="summary" className="space-y-3">
                  {backupReminderDue(
                    data.lastBackupAt,
                    data.annotations.length > 0 || data.hasSettings,
                  ) && (
                    <BackupReminder
                      lastBackupAt={data.lastBackupAt}
                      onOpenSettings={() => setTab('settings')}
                    />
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
                </ViewPanel>
                <ViewPanel view="cgt" className="space-y-3">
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
                </ViewPanel>
                <ViewPanel view="income" className="space-y-3">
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
                </ViewPanel>
                <ViewPanel view="statements" className="space-y-3">
                  <StatementsTab
                    adapter={adapter}
                    onRefresh={refresh}
                    postDirectly={data.settings.coreActivityStatus === 'posted'}
                    result={data.result}
                    accounts={data.portfolio.accounts}
                    include={shown}
                    ticks={statementTicks}
                    onOpen={setStatementTarget}
                  />
                </ViewPanel>
                <ViewPanel view="parcels" className="space-y-3">
                  <Parcels
                    parcels={data.result.parcels.filter(
                      (p) => p.units > 1e-9 && shown(p.accountId, p.assetId),
                    )}
                    openingSets={openingSets(
                      data.annotations,
                      data.portfolio.activities,
                      includedActivities(data.portfolio.activities, data.settings),
                      data.result.issues,
                    ).filter((o) => shown(o.activity.accountId, o.activity.assetId))}
                    accounts={data.portfolio.accounts}
                    onEditOpening={setOpeningFor}
                    onOpenParcel={setViewingParcel}
                    today={localToday(data.portfolio.timeZone)}
                    holdings={chosenHoldings}
                    rulesFor={data.result.post2027?.rulesFor}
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
                </ViewPanel>
                <ViewPanel view="inbox" className="space-y-3">
                  <Inbox
                    issues={inboxIssues}
                    noYears={inboxTicks.length === 0}
                    activities={data.portfolio.activities}
                    settings={data.settings}
                    focus={inboxFocus}
                  />
                </ViewPanel>
                <ViewPanel view="reports" className="space-y-3">
                  <ReportsTab
                    adapter={adapter}
                    years={yearResults}
                    allYears={taxpayerYears}
                    parcels={data.result.parcels.filter((p) => taxpayerAccountIds.has(p.accountId))}
                    activities={taxpayerActivities}
                    statements={data.result.statements}
                    issues={issues}
                    accounts={data.portfolio.accounts}
                    shown={shown}
                    fy={fy}
                    fyStart={fyStart}
                    taxpayer={taxpayers.find((t) => t.id === taxpayerId)}
                    transition={data.result.transition}
                    filter={reportFilter}
                    report={report}
                    range={selection.range}
                    onRange={selection.selectRange}
                    today={localToday(data.portfolio.timeZone)}
                  />
                </ViewPanel>
                <ViewPanel view="settings">
                  <SettingsTab
                    adapter={adapter}
                    settings={data.settings}
                    taxpayerId={taxpayerId}
                    onSelectTaxpayer={selection.selectTaxpayer}
                    accounts={data.portfolio.accounts}
                    activities={data.portfolio.activities}
                    chosenSaleIds={chosenSaleIds}
                    openingParcels={data.result.parcelInput.openingParcels ?? []}
                    disposals={data.result.years.flatMap((y) => y.disposals)}
                    fyStart={fyStart}
                    assetDefaults={data.assetDefaults}
                    years={years}
                    ack={data.ack}
                    today={localToday(data.portfolio.timeZone)}
                    onSaved={refresh}
                  />
                </ViewPanel>
                <ViewPanel view="diagnostics">
                  <Diagnostics
                    shapes={data.portfolio.shapes}
                    timeZone={data.portfolio.timeZone}
                    fyStart={fyStart}
                  />
                </ViewPanel>
              </Tabs>
            )}
            {/* Hidden while a reload has failed, so stale figures can't be edited or saved. */}
            {data && !error && (
              <Sheets
                sheets={sheets}
                adapter={adapter}
                data={data}
                byActivity={byActivity}
                fyStart={fyStart}
                onSaved={refresh}
                onOpenStatement={setStatementTarget}
                onOpenStatements={(year) => {
                  // On the payment's year, whatever was ticked there before.
                  setTicked({
                    ...ticks,
                    taxpayerId,
                    statements: year == null || year === fy ? undefined : [year],
                  });
                  setTab('statements');
                }}
              />
            )}
          </div>
        </PageContent>
      </Page>
    </FixProvider>
  );
}
