import type { Account } from '@wealthfolio/addon-sdk';
import { Badge, Button, Icons } from '@wealthfolio/ui';
import { type ReactNode, useState } from 'react';
import { fyLabel, type Taxpayer } from '../../engine';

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

/** Whether a list shows one year or every year. */
export type YearScope = 'one' | 'all';

/** What the Year slot does on a tab. */
export type YearMode = 'required' | 'optional' | 'now' | 'none';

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
  yearScope,
  onYearScope,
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
  yearScope: YearScope;
  onYearScope: (s: YearScope) => void;
  /** Account and Holding (list tabs only). */
  showListFilters: boolean;
  filter: RegisterFilter;
  onFilter: (f: RegisterFilter) => void;
  accounts: Account[];
  holdings: { assetId: string; symbol: string }[];
  canReset: boolean;
  onReset: () => void;
  compact?: boolean;
  dense?: boolean;
  leading?: ReactNode;
}) {
  const tight = compact || dense;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const setCount = (filter.accountId ? 1 : 0) + (filter.assetId ? 1 : 0);
  const yearValue =
    yearMode === 'optional' && yearScope === 'all' ? 'all' : fy != null ? String(fy) : '';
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

      {yearMode !== 'none' &&
        (yearMode === 'now' ? (
          <select
            aria-label="Financial year"
            className={`${selectClass} ${tight ? 'w-32' : 'w-40'}`}
            disabled
            value="now"
          >
            <option value="now">Held now</option>
          </select>
        ) : (
          <select
            aria-label="Financial year"
            className={`${selectClass} ${tight ? 'w-32' : 'w-40'}`}
            value={yearValue}
            disabled={years.length === 0}
            onChange={(e) => {
              if (e.target.value === 'all') onYearScope('all');
              else {
                onFy(Number(e.target.value));
                onYearScope('one');
              }
            }}
          >
            {years.length === 0 && <option value="">No years yet</option>}
            {yearMode === 'optional' && <option value="all">All years</option>}
            {years.map((y) => (
              <option key={y} value={y}>
                {fyLabel(y)}
              </option>
            ))}
          </select>
        ))}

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
