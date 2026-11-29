import type { Account } from '@wealthfolio/addon-sdk';
import { Button } from '@wealthfolio/ui';
import { NativeSelect } from './forms';

export interface RegisterFilter {
  accountId: string;
  assetId: string;
}

export const NO_FILTER: RegisterFilter = { accountId: '', assetId: '' };

export const matchesFilter = (f: RegisterFilter, accountId: string, assetId: string | null | undefined) =>
  (!f.accountId || f.accountId === accountId) && (!f.assetId || f.assetId === assetId);

export const isFiltered = (f: RegisterFilter) => f.accountId !== '' || f.assetId !== '';

/**
 * Account and holding filters for the registers (Capital gains, Income, Tax
 * statements, Parcels). They narrow the lists only; label totals always cover
 * the whole taxpayer, because losses, the CGT discount and the $5,000 franking
 * threshold apply across all holdings (design spec, "Taxpayers and filters").
 */
export function RegisterFilters({
  value,
  onChange,
  accounts,
  holdings,
}: {
  value: RegisterFilter;
  onChange: (f: RegisterFilter) => void;
  accounts: Account[];
  holdings: { assetId: string; symbol: string }[];
}) {
  if (accounts.length <= 1 && holdings.length <= 1) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      {accounts.length > 1 && (
        <div className="w-56">
          <NativeSelect
            aria-label="Account"
            value={value.accountId}
            onChange={(accountId) => onChange({ ...value, accountId })}
            options={accounts.map((a) => ({ value: a.id, label: a.name }))}
            placeholder="All accounts"
          />
        </div>
      )}
      {holdings.length > 1 && (
        <div className="w-44">
          <NativeSelect
            aria-label="Holding"
            value={value.assetId}
            onChange={(assetId) => onChange({ ...value, assetId })}
            options={holdings.map((h) => ({ value: h.assetId, label: h.symbol }))}
            placeholder="All holdings"
          />
        </div>
      )}
      {isFiltered(value) && (
        <Button variant="ghost" size="sm" onClick={() => onChange(NO_FILTER)}>
          Show all
        </Button>
      )}
    </div>
  );
}
