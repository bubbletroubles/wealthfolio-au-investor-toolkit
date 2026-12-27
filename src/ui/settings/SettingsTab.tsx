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
  // have the same ids as other people: a restore starts these cards again without it, and they
  // can't be used until what it restored is shown.
  const [restores, setRestores] = useState(0);
  const [restoring, setRestoring] = useState(false);
  const onRestoring = (running: boolean) => {
    setRestoring(running);
    if (running) setRestores((n) => n + 1);
  };
  return (
    <div className="space-y-4">
      <fieldset key={restores} disabled={restoring} className="min-w-0 space-y-4">
        <TaxpayersCard {...props} />
        <AccountsCard {...props} />
        <HoldingsCard {...props} />
        <LossesCard {...props} />
        <MatchingCard {...props} />
        <HoldingMatchingCard {...props} />
        <LocksCard {...props} />
        <CoreWritesCard {...props} />
      </fieldset>
      <BackupCard {...props} onRestoring={onRestoring} />
      <DisclaimerCard ack={props.ack} />
    </div>
  );
}
