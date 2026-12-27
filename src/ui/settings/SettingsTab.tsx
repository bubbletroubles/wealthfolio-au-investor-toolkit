// Settings: the cards, in order (design spec, "UI and screens").
import { useState } from 'react';
import { BackupCard, CoreWritesCard, DisclaimerCard } from './DataCards';
import { HoldingMatchingCard } from './HoldingMatchingCard';
import { HoldingsCard } from './HoldingsCard';
import { LossesCard } from './LossesCard';
import { LocksCard } from './LocksCard';
import { MatchingCard } from './MatchingCard';
import { AccountsCard, TaxpayersCard } from './TaxpayersCard';
import type { Props } from './shared';

export function SettingsTab(props: Props) {
  // A question waiting for an answer is about the settings before a restore, whose taxpayers can
  // have the same ids as other people: a restore starts these cards again without it.
  const [restores, setRestores] = useState(0);
  return (
    <div className="space-y-4">
      <TaxpayersCard key={`taxpayers-${restores}`} {...props} />
      <AccountsCard key={`accounts-${restores}`} {...props} />
      <HoldingsCard {...props} />
      <LossesCard {...props} />
      <MatchingCard key={`matching-${restores}`} {...props} />
      <HoldingMatchingCard key={`holdings-${restores}`} {...props} />
      <LocksCard {...props} />
      <CoreWritesCard {...props} />
      <BackupCard {...props} onRestoring={() => setRestores((n) => n + 1)} />
      <DisclaimerCard ack={props.ack} />
    </div>
  );
}
