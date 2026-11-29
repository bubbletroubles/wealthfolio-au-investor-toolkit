import type { Account } from '@wealthfolio/addon-sdk';
import { Button } from '@wealthfolio/ui';
import { fyLabel } from '../engine';
import { NativeSelect } from './forms';

export interface RegisterFilter {
  accountId: string;
  assetId: string;
}

export const NO_FILTER: RegisterFilter = { accountId: '', assetId: '' };

export const matchesFilter = (f: RegisterFilter, accountId: string, assetId: string | null | undefined) =>
  (!f.accountId || f.accountId === accountId) && (!f.assetId || f.assetId === assetId);

export const isFiltered = (f: RegisterFilter) => f.accountId !== '' || f.assetId !== '';

/** Whether a list shows the header's year or every year. */
export type YearScope = 'one' | 'all';

const YEAR_SCOPE_OPTIONS = (fy: number | null) =>
  [
    { value: 'one', label: fy != null ? fyLabel(fy) : 'This year' },
    { value: 'all', label: 'All years' },
  ] as const;

/**
 * The filter bar: same place and same controls on every list tab (Capital gains,
 * Income, Tax statements, Parcels, Needs data), even with one account or holding,
 * so the layout never changes. Filters narrow the list only; label totals always
 * cover the whole taxpayer, because losses, the CGT discount and the $5,000
 * franking threshold apply across all holdings (design spec, "Taxpayers and filters").
 */
export function RegisterFilters({
  value,
  onChange,
  accounts,
  holdings,
  fy,
  yearScope,
  onYearScope,
  yearText,
}: {
  value: RegisterFilter;
  onChange: (f: RegisterFilter) => void;
  accounts: Account[];
  holdings: { assetId: string; symbol: string }[];
  /** Year chosen in the header. */
  fy: number | null;
  /** Given on tabs that can show every year (Tax statements, Needs data). */
  yearScope?: YearScope;
  onYearScope?: (s: YearScope) => void;
  /** What the list covers in time when there is no year filter, e.g. "what you hold now". */
  yearText?: string;
}) {
  const accountName = accounts.find((a) => a.id === value.accountId)?.name ?? 'all accounts';
  const holdingName = holdings.find((h) => h.assetId === value.assetId)?.symbol ?? 'all holdings';
  const when =
    yearScope === 'all' ? 'all years' : yearScope === 'one' || yearText == null ? (fy != null ? fyLabel(fy) : 'no year') : yearText;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="w-56">
        <NativeSelect
          aria-label="Account"
          value={value.accountId}
          onChange={(accountId) => onChange({ ...value, accountId })}
          options={accounts.map((a) => ({ value: a.id, label: a.name }))}
          placeholder="All accounts"
        />
      </div>
      <div className="w-44">
        <NativeSelect
          aria-label="Holding"
          value={value.assetId}
          onChange={(assetId) => onChange({ ...value, assetId })}
          options={holdings.map((h) => ({ value: h.assetId, label: h.symbol }))}
          placeholder="All holdings"
        />
      </div>
      {yearScope && onYearScope && (
        <div className="w-40">
          <NativeSelect aria-label="Years" value={yearScope} onChange={(v) => v && onYearScope(v)} options={YEAR_SCOPE_OPTIONS(fy)} />
        </div>
      )}
      {isFiltered(value) && (
        <Button variant="ghost" size="sm" onClick={() => onChange(NO_FILTER)}>
          Show all
        </Button>
      )}
      <span className="text-muted-foreground text-sm">
        Showing {when} · {accountName} · {holdingName}
      </span>
    </div>
  );
}
