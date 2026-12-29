// Settings: per-holding defaults.
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  TableCell,
  TableHead,
  TableRow,
} from '@wealthfolio/ui';
import { Fragment, useMemo, useState } from 'react';
import { includedActivities, type AssetDefaults, type AssetStructure } from '../../engine';
import { StatusChip } from '../shared/bits';
import { OptionSelect, parseAmount } from '../shared/forms';
import { ISSUER_OPTIONS, REGISTRY_OPTIONS, STRUCTURE_OPTIONS } from '../shared/options';
import { RowNotice, SaveError } from '../shared/RowNotice';
import { StickyTable } from '../shared/StickyTable';
import type { Props } from './shared';

const HIDDEN_HOLDINGS = 'Holdings only in accounts not included in any tax return aren’t shown.';

/**
 * Per-holding defaults (design spec, AssetDefaults): holding type, franking, tax field meaning. A
 * holding only in accounts not in any tax return isn't listed; its defaults stay saved, for when
 * one of its accounts is included again.
 */
export function HoldingsCard({ adapter, settings, activities, assetDefaults, onSaved }: Props) {
  const [error, setError] = useState<{ assetId: string; text: string } | null>(null);
  const assets = useMemo(() => {
    const map = new Map<string, { symbol: string; dividends: number }>();
    for (const a of includedActivities(activities, settings)) {
      if (!a.assetId) continue;
      const row = map.get(a.assetId) ?? { symbol: a.symbol ?? a.assetId, dividends: 0 };
      if (a.type === 'DIVIDEND') row.dividends += 1;
      map.set(a.assetId, row);
    }
    return [...map].sort((a, b) => a[1].symbol.localeCompare(b[1].symbol));
  }, [activities, settings]);
  const listed = new Set(assets.map(([id]) => id));
  const someHidden = activities.some((a) => a.assetId && !listed.has(a.assetId));
  const byId = new Map(assetDefaults.map((d) => [d.assetId, d]));

  const saveDefaults = async (assetId: string, patch: Partial<AssetDefaults>) => {
    setError(null);
    try {
      if (await adapter.store.updateAssetDefaults(assetId, patch)) onSaved();
    } catch (e) {
      setError({ assetId, text: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Holdings</CardTitle>
        <CardDescription>
          Defaults for every payment from a holding. Details entered on a single dividend override
          them. Payments that use a default franking % are <StatusChip status="estimated" /> until
          you enter the payment advice.
        </CardDescription>
        {someHidden && assets.length > 0 && (
          <p className="text-muted-foreground text-sm">{HIDDEN_HOLDINGS}</p>
        )}
      </CardHeader>
      <CardContent>
        {assets.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {someHidden ? HIDDEN_HOLDINGS : 'No holdings in Wealthfolio yet.'}
          </p>
        ) : (
          <StickyTable
            head={
              <>
                <TableHead>Holding</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Share registry</TableHead>
                <TableHead>Statement issued by</TableHead>
                <TableHead>Usual franking %</TableHead>
              </>
            }
          >
            {assets.map(([assetId, info]) => {
              const d = byId.get(assetId);
              const company = d?.structure === 'ordinary_share';
              const trust = d?.structure === 'etf_amit' || d?.structure === 'managed_fund';
              return (
                <Fragment key={assetId}>
                  <TableRow>
                    <TableCell>
                      <div className="font-medium">{info.symbol}</div>
                      <div className="text-muted-foreground text-xs">
                        {info.dividends} {info.dividends === 1 ? 'payment' : 'payments'}
                      </div>
                    </TableCell>
                    <TableCell className="min-w-48">
                      <OptionSelect
                        aria-label={`${info.symbol} type`}
                        value={d?.structure ?? ''}
                        onChange={(v) =>
                          v ? saveDefaults(assetId, { structure: v as AssetStructure }) : undefined
                        }
                        options={STRUCTURE_OPTIONS}
                        placeholder="Not set"
                      />
                    </TableCell>
                    <TableCell className="min-w-40">
                      {d ? (
                        <OptionSelect
                          aria-label={`${info.symbol} share registry`}
                          value={d.registry ?? ''}
                          onChange={(v) => saveDefaults(assetId, { registry: v || undefined })}
                          options={REGISTRY_OPTIONS}
                          placeholder="Not set"
                        />
                      ) : (
                        <span className="text-muted-foreground text-xs">Set the type first</span>
                      )}
                    </TableCell>
                    <TableCell className="min-w-40">
                      {trust ? (
                        <OptionSelect
                          aria-label={`${info.symbol} statement issuer`}
                          value={d.issuer ?? ''}
                          onChange={(v) => saveDefaults(assetId, { issuer: v || undefined })}
                          options={ISSUER_OPTIONS}
                          placeholder="Not set"
                        />
                      ) : (
                        <span className="text-muted-foreground text-xs">—</span>
                      )}
                    </TableCell>
                    <TableCell className="w-28">
                      {company ? (
                        <FrankingInput
                          key={`${assetId}-${d?.frankingPct ?? ''}`}
                          label={`${info.symbol} franking percentage`}
                          value={d?.frankingPct}
                          onSave={(pct) => saveDefaults(assetId, { frankingPct: pct })}
                        />
                      ) : (
                        <span className="text-muted-foreground text-xs">
                          {trust ? 'From the annual statement' : '—'}
                        </span>
                      )}
                    </TableCell>
                  </TableRow>
                  <RowNotice columns={5}>
                    {error?.assetId === assetId && <SaveError error={error.text} />}
                  </RowNotice>
                </Fragment>
              );
            })}
          </StickyTable>
        )}
        {error && !listed.has(error.assetId) && <SaveError error={error.text} />}
      </CardContent>
    </Card>
  );
}

export function FrankingInput({
  label,
  value,
  onSave,
}: {
  label: string;
  value: number | undefined;
  onSave: (pct: number | undefined) => void;
}) {
  const [text, setText] = useState(value == null ? '' : String(Math.round(value * 10000) / 100));
  const [invalid, setInvalid] = useState(false);
  // Only a blank box clears it: text that can't be read is left to be corrected.
  const commit = () => {
    const typed = text.trim().replace(/%$/, '').trim();
    const n = parseAmount(typed);
    const bad = typed !== '' && (n == null || n < 0 || n > 100);
    setInvalid(bad);
    if (bad) return;
    const pct = n == null ? undefined : n / 100;
    if (pct !== value) onSave(pct);
  };
  return (
    <>
      <Input
        aria-label={label}
        aria-invalid={invalid}
        inputMode="decimal"
        autoComplete="off"
        placeholder="—"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
      />
      {invalid && <p className="text-destructive text-xs">Enter a percentage from 0 to 100.</p>}
    </>
  );
}
