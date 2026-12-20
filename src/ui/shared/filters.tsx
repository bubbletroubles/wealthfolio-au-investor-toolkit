import type { Account } from '@wealthfolio/addon-sdk';
import { Badge, Button, Icons } from '@wealthfolio/ui';
import { type ReactNode, useState } from 'react';
import { fyLabel, type Taxpayer } from '../../engine';
import { YearTicksMenu } from './YearTicksMenu';
import type { YearTicks } from './year-ticks';

export interface RegisterFilter {
  accountId: string;
  assetId: string;
}

export const NO_FILTER: RegisterFilter = { accountId: '', assetId: '' };

export const matchesFilter = (
  f: RegisterFilter,
  accountId: string,
  assetId: string | null | undefined,
) => (!f.accountId || f.accountId === accountId) && (!f.assetId || f.assetId === assetId);

export const isFiltered = (f: RegisterFilter) => f.accountId !== '' || f.assetId !== '';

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
 * The filter without a holding the chosen account doesn't have, or an account that isn't the
 * taxpayer's, so an impossible pair is never applied wherever it came from.
 */
export function possibleFilter(
  f: RegisterFilter,
  activities: Parameters<typeof holdingsIn>[0],
  accountIds: Set<string>,
): RegisterFilter {
  const accountId = accountIds.has(f.accountId) ? f.accountId : '';
  const held = activities.some(
    (a) =>
      a.assetId === f.assetId &&
      (accountId ? a.accountId === accountId : accountIds.has(a.accountId)),
  );
  return { accountId, assetId: held ? f.assetId : '' };
}

/** What the Year slot does on a tab: one year, a tick box per year, "Held now", or nothing. */
export type YearMode = 'required' | 'ticks' | 'now' | 'none';

const selectClass =
  'border-input bg-background h-9 rounded-md border px-3 text-sm disabled:opacity-60';

/**
 * The one toolbar above the tabs (design spec, "Taxpayers and filters"). Every
 * control that decides what a tab shows sits here, broad to narrow: Taxpayer,
 * Year, Account, Holding. Controls keep fixed slots; one that doesn't apply on
 * a tab is dropped from the right end, so nothing to its left moves. Account
 * and Holding narrow lists only; label totals always cover the whole taxpayer.
 *
 * `compact` (a phone; design spec, "Narrow screens"): the year stays in view and Account,
 * Holding and Reset move behind a Filters button that counts what is set. The taxpayer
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
  const [filtersOpen, setFiltersOpen] = useState(false);
  const setCount = (filter.accountId ? 1 : 0) + (filter.assetId ? 1 : 0);
  const yearWidth = tight ? 'w-32' : 'w-40';
  return (
    <div className="flex flex-wrap items-center gap-2" role="toolbar" aria-label="What to show">
      {leading}
      {(!tight || taxpayers.length > 1) && (
        <select
          aria-label="Taxpayer"
          className={`${selectClass} ${tight ? 'w-32' : 'w-44'}`}
          value={taxpayerId}
          onChange={(e) => onTaxpayer(e.target.value)}
        >
          {taxpayers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      )}

      {/* Plain text in the same slot: there is nothing to choose. */}
      {yearMode === 'now' && (
        <span className={`flex h-9 items-center px-3 text-sm ${yearWidth}`}>Held now</span>
      )}
      {yearMode === 'ticks' && (
        <YearTicksMenu
          years={tickYears}
          ticks={ticks}
          onTicks={onTicks}
          className={`${selectClass} ${yearWidth}`}
        />
      )}
      {yearMode === 'required' && (
        <select
          aria-label="Financial year"
          className={`${selectClass} ${yearWidth}`}
          value={fy ?? ''}
          disabled={years.length === 0}
          onChange={(e) => onFy(Number(e.target.value))}
        >
          {years.length === 0 && <option value="">No years yet</option>}
          {years.map((y) => (
            <option key={y} value={y}>
              {fyLabel(y)}
            </option>
          ))}
        </select>
      )}

      {compact && showListFilters && (
        <Button
          variant={filtersOpen ? 'secondary' : 'outline'}
          size="sm"
          aria-expanded={filtersOpen}
          onClick={() => setFiltersOpen((o) => !o)}
        >
          <Icons.ListFilter className="size-4" />
          Filters
          {setCount > 0 && <Badge variant="secondary">{setCount}</Badge>}
        </Button>
      )}

      {showListFilters && (!compact || filtersOpen) && (
        <>
          <select
            aria-label="Account"
            className={`${selectClass} ${tight ? 'w-40' : 'w-52'}`}
            value={filter.accountId}
            onChange={(e) => onFilter({ ...filter, accountId: e.target.value })}
          >
            <option value="">All accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Holding"
            className={`${selectClass} w-40`}
            value={filter.assetId}
            onChange={(e) => onFilter({ ...filter, assetId: e.target.value })}
          >
            <option value="">All holdings</option>
            {holdings.map((h) => (
              <option key={h.assetId} value={h.assetId}>
                {h.symbol}
              </option>
            ))}
          </select>
        </>
      )}

      {canReset && (
        <Button variant="ghost" size="sm" onClick={onReset}>
          Reset filters
        </Button>
      )}
    </div>
  );
}
