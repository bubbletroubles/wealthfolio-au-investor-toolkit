import { Checkbox, Label } from '@wealthfolio/ui';
import { dividendParts, type TaxActivity } from '../../engine';
import { Money } from '../shared/bits';

/**
 * Whether a dividend's reinvested and cash parts, two activities in Wealthfolio, are one dividend
 * with one statement (design spec, "Reinvested dividends").
 */
export function CombineParts({
  activity,
  other,
  otherHasDetails,
  checked,
  onChange,
}: {
  activity: TaxActivity;
  other: TaxActivity;
  /** The other part has details of its own, which these would replace. */
  otherHasDetails: boolean;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { reinvestedAud, cashAud } = dividendParts(activity, other);
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <Checkbox id="au-combine" checked={checked} onCheckedChange={(v) => onChange(v === true)} />
        <Label htmlFor="au-combine">Reinvested and cash parts are one dividend</Label>
      </div>
      <p className="text-muted-foreground text-xs">
        Wealthfolio has two entries that day: <Money value={reinvestedAud} /> reinvested and{' '}
        <Money value={cashAud} /> in cash, <Money value={reinvestedAud + cashAud} /> together. If
        one statement covers both, tick this and enter its figures once.
      </p>
      {checked && otherHasDetails && (
        <p className="text-warning text-xs">
          The other entry has saved details of its own. Saving these replaces them. To keep those
          instead, cancel and combine from that entry.
        </p>
      )}
    </div>
  );
}
