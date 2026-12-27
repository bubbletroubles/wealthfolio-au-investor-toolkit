// Shared by the Settings cards: their props and the taxpayer a card is about.
import type { Account } from '@wealthfolio/addon-sdk';
import { useState } from 'react';
import {
  type AssetDefaults,
  type Disposal,
  type OpeningParcel,
  type Settings,
  type TaxActivity,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import type { Acknowledgement } from '../../store/annotations';
import { OptionSelect } from '../shared/forms';

export interface Props {
  adapter: DataAdapter;
  settings: Settings;
  /** Taxpayer chosen in the top bar; losses and declarations are theirs. */
  taxpayerId: string;
  onSelectTaxpayer: (id: string) => void;
  accounts: Account[];
  activities: TaxActivity[];
  assetDefaults: AssetDefaults[];
  years: number[];
  ack: Acknowledgement | undefined;
  /** Sales with a parcel choice of their own, which a change of default method doesn't reach. */
  chosenSaleIds: Set<string>;
  /** Opening parcels in use, which a lock watches with the activities. */
  openingParcels: OpeningParcel[];
  /** Every sale line as worked out now: a lock records the parcels each locked sale uses. */
  disposals: Disposal[];
  /** First day of the financial year (MM-DD): which year a locked sale belongs to. */
  fyStart: string;
  /** Today in the profile's time zone: the date a change of default matching method starts on, until changed. */
  today: string;
  /** Reload the stored data; a promise that settles when the reload is done. */
  onSaved: () => void | Promise<unknown>;
}

/**
 * The person a per-taxpayer card is about. Settings covers the whole profile;
 * only carried losses belong to one taxpayer, so that card chooses the person
 * itself (starting from the one chosen elsewhere).
 */
export function useCardTaxpayer(settings: Settings, initial: string) {
  const [id, setId] = useState(initial);
  const taxpayerId = settings.taxpayers.some((t) => t.id === id)
    ? id
    : (settings.taxpayers[0]?.id ?? initial);
  const picker =
    settings.taxpayers.length > 1 ? (
      <div className="w-44">
        <OptionSelect
          aria-label="Taxpayer"
          value={taxpayerId}
          onChange={(v) => v && setId(v)}
          options={settings.taxpayers.map((t) => ({ value: t.id, label: t.name }))}
        />
      </div>
    ) : null;
  return { taxpayerId, picker };
}
