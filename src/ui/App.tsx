import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  Page,
  PageContent,
  Skeleton,
  Tabs,
} from '@wealthfolio/ui';
import { useCallback, useMemo, useState } from 'react';
import {
  fyOf,
  includedActivities,
  type DividendAnnotation,
  taxpayerOfAccount,
  statementToOpen,
} from '../engine';
import type { DataAdapter } from '../sdk/adapter';
import { DEFAULT_TIMEZONE } from '../sdk/normalise';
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
} from './shared/filters';
import { ReportsTab } from './reports/ReportsTab';
import { TaxAgentFiles } from './reports/TaxAgentFiles';
import { LIST_TABS, NO_TOOLBAR_TABS, TAB_YEAR_MODE } from './shared/tab-scope';
import { sheetShown, Sheets, useSheets } from './Sheets';
import { nameList } from './shared/names';
import { useNarrow } from './shared/narrow';
import { useSelection } from './shared/selection';
import { isTicked } from './shared/year-ticks';
import { useYearTicks } from './shared/useYearTicks';
import {
  HeaderActions,
  MainTabs,
  SubTabs,
  useNavigation,
  type View,
  ViewPanel,
} from './shared/sections';
import { SetupScreen } from './SetupScreen';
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
import { useNeedsData } from './inbox/useNeedsData';
import { FixProvider } from './shared/FixActions';
import { useFixOpener } from './shared/useFixOpener';
import { Income } from './income/IncomeTab';
import { openingSets, Parcels } from './parcels/ParcelsTab';
import { BackupReminder } from './summary/BackupReminder';
import { Summary } from './summary/SummaryTab';

const REPORTS = ['performance', 'taxable', 'sold', 'unrealised'] as const;

/** The add-on's page, opened from AU Investor in the sidebar. */
export function App({ adapter }: { adapter: DataAdapter }) {
  const { data, error, isLoading, isFetching, dataUpdatedAt, refetch } = useTaxData(adapter);
  const refresh = useRefresh();
  const narrow = useNarrow();
  const { view: tab, go: setTab, viewIn } = useNavigation();
  const sheets = useSheets();
  const { setEditing, setOpeningFor, setReturnFor, openPicker, setViewingParcel } = sheets;
  const [statementTarget, setStatementTarget] = useState<StatementTarget | null>(null);

  // Kept for the session: taxpayer, year, filters and the Performance period.
  const selection = useSelection();
  const { taxpayerId: selectedTaxpayer, fy: selectedFy } = selection;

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
  const currentFy = fyOf(localToday(data?.portfolio.timeZone ?? DEFAULT_TIMEZONE), fyStart);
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
  // Issues for this taxpayer, for the reports; ones not tied to an account (e.g. a holding without a type) always show.
  // Memoised: the reports take it, and work their figures out again whenever it changes.
  const issues = useMemo(
    () =>
      (data?.result.issues ?? []).filter((i) => {
        // It could be anyone's, so everyone is asked.
        if (i.code === 'account_owner_unknown') return true;
        if (i.taxpayerId) return i.taxpayerId === taxpayerId;
        const accountId =
          i.accountId ?? (i.activityId ? byActivity.get(i.activityId)?.accountId : undefined);
        return accountId == null || taxpayerAccountIds.has(accountId);
      }),
    [data, taxpayerId, byActivity, taxpayerAccountIds],
  );
  // The toolbar above the tabs: what each tab offers (design spec, "Taxpayers and filters").
  const yearMode = TAB_YEAR_MODE[tab];
  const showListFilters = LIST_TABS.has(tab);
  const needs = useNeedsData(data, byActivity, fyStart);
  const onInbox = tab === 'inbox';
  const yearTicks = useYearTicks({
    loaded: data != null,
    taxpayerId,
    fy,
    years,
    selectFy: selection.selectFy,
  });
  const canReset = onInbox
    ? needs.canReset
    : showListFilters &&
      (isFiltered(filter) ||
        ((tab === 'income' || tab === 'statements') && yearTicks.incomeChosen));
  const resetFilters = () => {
    setFilter(NO_FILTER);
    yearTicks.reset();
  };
  // For what opens another tab from Needs data, which lists everyone's items: that tab is then on
  // the item's taxpayer, with no filter that hides it.
  const showTaxpayer = (ids: string[]) => {
    const to = ids.includes(taxpayerId) ? undefined : taxpayers.find((t) => ids.includes(t.id));
    if (to) selection.selectTaxpayer(to.id);
  };
  const ownerOf = (accountId: string) => taxpayerOfAccount(data?.settings, accountId);
  // A statement saved elsewhere whose payments moved here is opened, not entered again.
  const openStatement = (target: StatementTarget) =>
    setStatementTarget(statementToOpen(data?.result.statements ?? [], target));
  const showHolding = (accountIds: string[], assetId: string | null | undefined) => {
    if (accountIds.some((id) => shown(id, assetId))) return;
    if (accountIds.some((id) => taxpayerAccountIds.has(id))) setFilter(NO_FILTER);
    else showTaxpayer(accountIds.map(ownerOf));
  };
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
  // Whose each account is, asked before any figure is shown (design spec, "Taxpayers and filters").
  const needsSetup =
    data != null &&
    !needsAck &&
    data.portfolio.accounts.length > 0 &&
    data.settings.confirmedAccounts == null;
  const settingsProps = data && {
    adapter,
    settings: data.settings,
    taxpayerId,
    onSelectTaxpayer: selection.selectTaxpayer,
    accounts: data.portfolio.accounts,
    activities: data.portfolio.activities,
    chosenSaleIds,
    openingParcels: data.result.parcelInput.openingParcels ?? [],
    disposals: data.result.years.flatMap((y) => y.disposals),
    fyStart,
    assetDefaults: data.assetDefaults,
    years,
    ack: data.ack,
    today: localToday(data.portfolio.timeZone),
    onSaved: refresh,
  };
  // The tabs, unless something else has their place: loading, an error, the first run or the
  // statement editor. Needs data and Settings go with them, as they could not show anything.
  const showTabs = data && !error && !needsAck && !needsSetup && !statementTarget;
  // On Performance, where the add-on opens, and on the yearly Summary.
  const backupReminder = data &&
    backupReminderDue(data.lastBackupAt, data.annotations.length > 0 || data.hasSettings) && (
      <BackupReminder lastBackupAt={data.lastBackupAt} onOpenSettings={() => setTab('settings')} />
    );
  const { fixes, inbox, setInbox } = useFixOpener({
    adapter,
    data: data && !error && !needsAck && !needsSetup ? data : null,
    tab,
    setTab,
    refresh,
    resetInbox: needs.reset,
    showTaxpayer,
    showHolding,
    sheets,
    setStatementTarget: openStatement,
  });

  return (
    <FixProvider value={fixes}>
      <Page>
        {/* No title, as Wealthfolio's own pages have none: the tabs come first. The padding is the
            space a phone keeps for its status bar, which a page header would add. */}
        <div className={narrow ? 'pt-safe' : undefined}>
          <h1 className="sr-only">AU Investor</h1>
        </div>
        <PageContent>
          <div className="space-y-4">
            {!showTabs && <DisclaimerBanner ack={data?.ack} />}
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
                  void refresh();
                }}
              />
            ) : needsSetup && settingsProps ? (
              <SetupScreen {...settingsProps} />
            ) : statementTarget ? (
              <StatementEditor
                key={statementTarget.accountId + statementTarget.assetId + statementTarget.fy}
                adapter={adapter}
                accountId={statementTarget.accountId}
                accountName={
                  data.portfolio.accounts.find((a) => a.id === statementTarget.accountId)?.name ??
                  'Account'
                }
                accountNameOf={(id) =>
                  data.portfolio.accounts.find((a) => a.id === id)?.name ?? 'another account'
                }
                returnOf={ownerOf}
                drafts={data.portfolio.drafts}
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
                <div className="flex items-center justify-between gap-2">
                  <MainTabs view={tab} viewIn={viewIn} />
                  <HeaderActions
                    view={tab}
                    go={setTab}
                    viewIn={viewIn}
                    issueCount={needs.all.length}
                  />
                </div>
                {NO_TOOLBAR_TABS.has(tab) ? (
                  <div className="pt-2">
                    <SubTabs view={tab} go={setTab} />
                  </div>
                ) : (
                  <div className="pt-3">
                    <ScopeBar
                      // Needs data lists everyone's items, so there is no one to choose.
                      taxpayers={onInbox ? [] : taxpayers}
                      taxpayerId={taxpayerId}
                      onTaxpayer={selection.selectTaxpayer}
                      years={years}
                      fy={fy}
                      onFy={yearTicks.onYear}
                      yearMode={yearMode}
                      tickYears={onInbox ? needs.years : years}
                      ticks={onInbox ? needs.ticks : yearTicks.income}
                      onTicks={onInbox ? needs.onTicks : yearTicks.onIncome}
                      onTicksDone={yearTicks.done}
                      showListFilters={showListFilters}
                      filter={onInbox ? needs.filter : filter}
                      onFilter={onInbox ? needs.onFilter : setFilter}
                      accounts={onInbox ? needs.accounts : taxpayerAccounts}
                      holdings={onInbox ? needs.holdings : holdings}
                      canReset={canReset}
                      onReset={onInbox ? needs.reset : resetFilters}
                      compact={narrow}
                      leading={<SubTabs view={tab} go={setTab} />}
                    />
                  </div>
                )}
                {/* Under the filters on every screen (CLAUDE.md, "Not tax advice"). */}
                <div className="py-2">
                  <DisclaimerBanner ack={data.ack} plain />
                </div>
                <ViewPanel view="summary" className="space-y-3">
                  {backupReminder}
                  {yearResults.length === 0 ? (
                    <Empty />
                  ) : (
                    yearResults.map((y) => (
                      <Summary
                        key={y.taxpayer.id}
                        year={y}
                        adapter={adapter}
                        settings={data.settings}
                        accounts={data.portfolio.accounts}
                        shown={shown}
                        filter={reportFilter}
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
                        onChooseParcels={openPicker}
                        returns={new Set(data.result.parcelInput.capitalReturns?.keys())}
                        onEditReturn={setReturnFor}
                      />
                    ))
                  )}
                </ViewPanel>
                <ViewPanel view="income" className="space-y-3">
                  <Income
                    // Another taxpayer's table starts afresh, without the Status filter set here.
                    key={taxpayerId}
                    income={taxpayerYears
                      .filter((y) => isTicked(yearTicks.income, y.fy))
                      .sort((a, b) => a.fy - b.fy)
                      .flatMap((y) => y.income)
                      .filter((i) => shown(i.accountId, i.assetId))}
                    noYears={yearTicks.income.length === 0}
                    severalYears={yearTicks.severalYears}
                    statements={data.result.statements}
                    onEdit={setEditing}
                    onStatement={openStatement}
                  />
                </ViewPanel>
                <ViewPanel view="statements" className="space-y-3">
                  <StatementsTab
                    adapter={adapter}
                    onRefresh={refresh}
                    postDirectly={data.settings.coreActivityStatus === 'posted'}
                    result={data.result}
                    accounts={data.portfolio.accounts}
                    include={shown}
                    ticks={yearTicks.income}
                    onOpen={openStatement}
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
                    issues={needs.shown}
                    noYears={needs.ticks.length === 0}
                    activities={data.portfolio.activities}
                    settings={data.settings}
                    total={needs.all.length}
                    view={inbox}
                    onView={setInbox}
                    covered={sheetShown(sheets, data)}
                    checkedAt={dataUpdatedAt}
                    checking={isFetching}
                    onRefresh={() => void refresh()}
                  />
                </ViewPanel>
                {REPORTS.map((report) => (
                  <ViewPanel key={report} view={report} className="space-y-3">
                    {report === 'performance' && backupReminder}
                    <ReportsTab
                      adapter={adapter}
                      years={yearResults}
                      allYears={taxpayerYears}
                      parcels={data.result.parcels.filter((p) =>
                        taxpayerAccountIds.has(p.accountId),
                      )}
                      activities={taxpayerActivities}
                      statements={data.result.statements}
                      exDates={data.result.exDates}
                      issues={issues}
                      ownersOf={data.result.ownersOf}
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
                ))}
                <ViewPanel view="files" className="space-y-3">
                  <TaxAgentFiles
                    adapter={adapter}
                    years={yearResults}
                    parcels={data.result.parcels.filter((p) => taxpayerAccountIds.has(p.accountId))}
                    accounts={data.portfolio.accounts}
                    today={localToday(data.portfolio.timeZone)}
                  />
                </ViewPanel>
                <ViewPanel view="settings">
                  {settingsProps && <SettingsTab {...settingsProps} />}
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
                onOpenStatement={openStatement}
                onOpenStatements={(payment, year) => {
                  showHolding([payment.accountId], payment.assetId);
                  yearTicks.showIncomeYear(year, ownerOf(payment.accountId));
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
