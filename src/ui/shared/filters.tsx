import type { Account } from '@wealthfolio/addon-sdk';
import {
  Button,
  FacetedFilter,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@wealthfolio/ui';
import type { ReactNode } from 'react';
import { fyLabel, type Taxpayer } from '../../engine';
import { FilterSheet } from './FilterSheet';
import { YearTicksMenu } from './YearTicksMenu';
import type { YearTicks } from './year-ticks';

/** The accounts and holdings picked; none picked is all of them. */
export interface RegisterFilter {
  accountIds: string[];
  assetIds: string[];
}

export const NO_FILTER: RegisterFilter = { accountIds: [], assetIds: [] };

const picked = (ids: string[], id: string | null | undefined) =>
  ids.length === 0 || (id != null && ids.includes(id));

export const matchesFilter = (
  f: RegisterFilter,
  accountId: string,
  assetId: string | null | undefined,
) => picked(f.accountIds, accountId) && picked(f.assetIds, assetId);

export const isFiltered = (f: RegisterFilter) => f.accountIds.length + f.assetIds.length > 0;

export interface Holding {
  assetId: string;
  symbol: string;
}

/** The holdings with activity in any of the accounts, sold ones included, by name. */
export function holdingsIn(
  activities: { accountId: string; assetId?: string | null; symbol?: string | null }[],
  hasAccount: (accountId: string) => boolean,
): Holding[] {
  const m = new Map<string, string>();
  for (const a of activities)
    if (a.assetId && hasAccount(a.accountId)) m.set(a.assetId, a.symbol ?? a.assetId);
  return [...m]
    .map(([assetId, symbol]) => ({ assetId, symbol }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol));
}

/**
 * The filter without holdings none of the chosen accounts has, or accounts that aren't the
 * taxpayer's, so an impossible pair is never applied wherever it came from.
 */
export function possibleFilter(
  f: RegisterFilter,
  activities: Parameters<typeof holdingsIn>[0],
  taxpayerAccountIds: Set<string>,
): RegisterFilter {
  const accountIds = f.accountIds.filter((id) => taxpayerAccountIds.has(id));
  const held = new Set(
    activities.flatMap((a) =>
      a.assetId && taxpayerAccountIds.has(a.accountId) && picked(accountIds, a.accountId)
        ? [a.assetId]
        : [],
    ),
  );
  return { accountIds, assetIds: f.assetIds.filter((id) => held.has(id)) };
}

/** What the Year slot does on a tab: one year, a tick box per year, "Held now", or nothing. */
export type YearMode = 'required' | 'ticks' | 'now' | 'none';

/**
 * The one toolbar above the tabs (design spec, "Taxpayers and filters"). Every
 * control that decides what a tab shows sits here, broad to narrow: Taxpayer,
 * Year, Account, Holding. Controls keep their order; one that doesn't apply on
 * a tab is dropped from the right end, so nothing to its left moves. Account
 * and Holding narrow lists only; label totals always cover the whole taxpayer.
 *
 * `compact` (a phone; design spec, "Narrow screens"): the year stays in view and Account,
 * Holding move into a sheet behind a Filters button that counts what is set. The taxpayer
 * shows only when there is more than one to choose. `leading` (a tab's own toggle) goes
 * first on the same row.
 *
 * `dense` (AU Reports): narrower controls, and the taxpayer only when there is more than one,
 * so the reports and their filters fit one row at the top of the page.
 */
export function ScopeBar({
  taxpayers,
  taxpayerId,
  onTaxpayer,
  years,
  fy,
  onFy,
  yearMode,
  tickYears,
  ticks,
  onTicks,
  onTicksDone,
  showListFilters,
  filter,
  onFilter,
  accounts,
  holdings,
  canReset,
  onReset,
  compact = false,
  dense = false,
  leading,
}: {
  taxpayers: Taxpayer[];
  taxpayerId: string;
  onTaxpayer: (id: string) => void;
  years: number[];
  fy: number | null;
  onFy: (fy: number) => void;
  yearMode: YearMode;
  /** Where years are ticked: those on offer, and those chosen. */
  tickYears: number[];
  ticks: YearTicks;
  onTicks: (t: YearTicks) => void;
  /** The year menu was closed. */
  onTicksDone: () => void;
  /** Account and Holding (list tabs only). */
  showListFilters: boolean;
  filter: RegisterFilter;
  onFilter: (f: RegisterFilter) => void;
  accounts: Account[];
  holdings: Holding[];
  canReset: boolean;
  onReset: () => void;
  compact?: boolean;
  dense?: boolean;
  leading?: ReactNode;
}) {
  const tight = compact || dense;
  const yearWidth = tight ? 'w-32' : 'w-40';
  const accountOptions = accounts.map((a) => ({ value: a.id, label: a.name }));
  const holdingOptions = holdings.map((h) => ({ value: h.assetId, label: h.symbol }));
  const setAccounts = (ids: string[]) => onFilter({ ...filter, accountIds: ids });
  const setHoldings = (ids: string[]) => onFilter({ ...filter, assetIds: ids });
  return (
    <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="What to show">
      {leading}
      {(!tight || taxpayers.length > 1) && (
        <ToolbarSelect
          label="Taxpayer"
          className={tight ? 'w-32' : 'w-44'}
          value={taxpayerId}
          onValue={onTaxpayer}
          options={taxpayers.map((t) => ({ value: t.id, label: t.name }))}
        />
      )}

      {/* Plain text in the same slot: there is nothing to choose. */}
      {yearMode === 'now' && (
        <span className={`flex h-8 items-center px-3 text-sm ${yearWidth}`}>Held now</span>
      )}
      {yearMode === 'ticks' && (
        <YearTicksMenu
          years={tickYears}
          ticks={ticks}
          onTicks={onTicks}
          onDone={onTicksDone}
          className={yearWidth}
        />
      )}
      {yearMode === 'required' && (
        <ToolbarSelect
          label="Financial year"
          className={yearWidth}
          value={fy == null ? '' : String(fy)}
          onValue={(v) => onFy(Number(v))}
          placeholder="No years yet"
          options={years.map((y) => ({ value: String(y), label: fyLabel(y) }))}
        />
      )}

      {showListFilters &&
        (compact ? (
          <FilterSheet
            groups={[
              {
                title: 'Account',
                options: accountOptions,
                chosen: filter.accountIds,
                onChosen: setAccounts,
              },
              {
                title: 'Holding',
                options: holdingOptions,
                chosen: filter.assetIds,
                onChosen: setHoldings,
              },
            ]}
          />
        ) : (
          <>
            <FacetedFilter
              title="Account"
              options={accountOptions}
              selectedValues={new Set(filter.accountIds)}
              onFilterChange={(v) => setAccounts([...v])}
            />
            <FacetedFilter
              title="Holding"
              options={holdingOptions}
              selectedValues={new Set(filter.assetIds)}
              onFilterChange={(v) => setHoldings([...v])}
            />
          </>
        ))}

      {canReset && (
        <Button variant="ghost" size="sm" onClick={onReset}>
          Reset filters
        </Button>
      )}
    </div>
  );
}

/** One choice from a list, as Wealthfolio's own forms draw it. */
function ToolbarSelect({
  label,
  className,
  value,
  onValue,
  options,
  placeholder,
}: {
  label: string;
  className: string;
  value: string;
  onValue: (v: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string;
}) {
  return (
    <Select
      items={options}
      value={value || null}
      onValueChange={(v) => v != null && onValue(v)}
      disabled={options.length === 0}
    >
      {/* As tall as the filter buttons beside it, at every width; a plain h-8 loses to the theme's
          field height. */}
      <SelectTrigger
        aria-label={label}
        className={`!h-8 max-lg:min-h-11 pointer-coarse:min-h-11 ${className}`}
      >
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
