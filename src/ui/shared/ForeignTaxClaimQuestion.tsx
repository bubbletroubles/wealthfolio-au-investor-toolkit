import { Button, Input, Label } from '@wealthfolio/ui';
import { useState } from 'react';
import { fyLabel, setForeignTaxClaim, type Settings } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { Money } from './bits';
import { amountOk, parseAmount } from './forms';
import { useSaveSettings } from './useSaveSettings';

interface Props {
  adapter: DataAdapter;
  settings: Settings;
  taxpayerId: string;
  fy: number;
  onSaved: () => void;
}

/**
 * What the taxpayer claims at 20O for a year with over $1,000 of foreign tax (ITAA 1997
 * s 770-75(2); ATO question 20 Part H Step 2): $1,000, or the offset limit they worked out.
 * Asked in Needs data and on the Summary.
 */
export function ForeignTaxClaimQuestion({ adapter, settings, taxpayerId, fy, onSaved }: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const claim = settings.foreignTaxClaim?.find(
    (c) => c.taxpayerId === taxpayerId && c.fy === fy,
  )?.claimAud;
  const [limit, setLimit] = useState('');
  const id = `au-fito-${taxpayerId}-${fy}`;
  const set = (v: number | null) => save((s) => setForeignTaxClaim(s, taxpayerId, fy, v));
  const typed = parseAmount(limit);
  return (
    <div className="space-y-2">
      <p className="text-sm">
        Foreign income tax offset claimed for {fyLabel(fy)}:{' '}
        {claim == null ? 'not answered' : <Money value={claim} />}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <Button variant="outline" size="sm" onClick={() => set(1000)}>
          Claim $1,000
        </Button>
        <div className="space-y-1">
          <Label htmlFor={id}>Or my worked-out limit</Label>
          <Input
            id={id}
            inputMode="decimal"
            value={limit}
            onChange={(e) => setLimit(e.target.value)}
          />
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={typed == null || !amountOk(limit)}
          onClick={() => typed != null && set(typed)}
        >
          Use this limit
        </Button>
        {claim != null && (
          <Button variant="ghost" size="sm" onClick={() => set(null)}>
            Clear
          </Button>
        )}
      </div>
      <p className="text-muted-foreground text-xs">
        Over $1,000 of foreign tax, the offset is capped at a limit worked out from your whole
        return. Claiming $1,000 is simpler, but the rest can’t be claimed in a later year. The ATO’s
        Guide to foreign income tax offset rules shows how to work out the limit.
      </p>
      {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
    </div>
  );
}
