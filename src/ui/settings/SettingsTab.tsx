// Settings: the cards, in order (design spec, "UI and screens").
import { BackupCard, CoreWritesCard, DisclaimerCard } from './DataCards';
import { HoldingMatchingCard } from './HoldingMatchingCard';
import { HoldingsCard } from './HoldingsCard';
import { LossesCard } from './LossesCard';
import { LocksCard } from './LocksCard';
import { MatchingCard } from './MatchingCard';
import { AccountsCard, TaxpayersCard } from './TaxpayersCard';
import type { Props } from './shared';

export function SettingsTab(props: Props) {
  return (
    <div className="space-y-4">
      <TaxpayersCard {...props} />
      <AccountsCard {...props} />
      <HoldingsCard {...props} />
      <LossesCard {...props} />
      <MatchingCard {...props} />
      <HoldingMatchingCard {...props} />
      <LocksCard {...props} />
      <CoreWritesCard {...props} />
      <BackupCard {...props} />
      <DisclaimerCard ack={props.ack} />
    </div>
  );
}
