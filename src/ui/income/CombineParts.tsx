import { Checkbox, Label } from '@wealthfolio/ui';
import {
  dividendParts,
  type DividendAnnotation,
  type DividendParts,
  type TaxActivity,
  type TaxFieldMeans,
} from '../../engine';
import { Money } from '../shared/bits';
import { nameOf, TAX_TAKEN_OPTIONS } from '../shared/options';

/**
 * Whether a dividend's reinvested and cash parts, two activities in Wealthfolio, are one dividend
 * with one statement (design spec, "Reinvested dividends").
 */
export function CombineParts({
  activity,
  other,
  otherDetails,
  detailsChanged,
  taxMeans,
  checked,
  conflict,
  onChange,
}: {
  activity: TaxActivity;
  other: TaxActivity;
  /** The other part has details of its own, which these would replace. */
  otherDetails: DividendAnnotation | undefined;
  /** They aren't the ones the box was ticked for. */
  detailsChanged: boolean;
  /** What these details say the tax taken out was. */
  taxMeans: TaxFieldMeans | null;
  checked: boolean;
  /** Why they would still be counted separately, or null. */
  conflict: string | null;
  onChange: (checked: boolean) => void;
}) {
  const { reinvestedAud, cashAud } = dividendParts(activity, other);
  const otherMeans = other.tax ? otherDetails?.taxFieldMeans : undefined;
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
      {conflict && <p className="text-warning text-xs">{conflict}</p>}
      {checked && otherDetails && (
        <p className="text-warning text-xs">
          The other entry has saved details of its own (franked{' '}
          <Money value={otherDetails.frankedAud ?? 0} />, unfranked{' '}
          <Money value={otherDetails.unfrankedAud ?? 0} />
          ).{' '}
          {detailsChanged
            ? 'They were saved or changed since the two were combined here. To replace them as they are now, untick it and tick it again.'
            : 'Saving these replaces them. To keep those instead, cancel and combine from that entry.'}
        </p>
      )}
      {checked && otherMeans && otherMeans !== taxMeans && (
        <p className="text-warning text-xs">
          The tax taken out of the other entry was saved as “{nameOf(TAX_TAKEN_OPTIONS, otherMeans)}
          ”.{' '}
          {activity.tax
            ? 'Combined, one answer covers the tax on both, so if they really differ, untick this and keep them separate.'
            : 'These details say something else: check “Tax taken out” below before saving.'}
        </p>
      )}
    </div>
  );
}

/** What Wealthfolio has for the payment, or for both its parts. */
export function Received({
  activity,
  parts,
  taxTaken,
}: {
  activity: TaxActivity;
  parts: DividendParts | undefined;
  taxTaken: number;
}) {
  return (
    <>
      From Wealthfolio:{' '}
      {parts ? (
        <>
          <Money value={parts.reinvestedAud} /> reinvested and <Money value={parts.cashAud} />{' '}
          received in cash
        </>
      ) : (
        <>
          <Money value={Math.abs(activity.amount ?? 0)} /> received
        </>
      )}
      {taxTaken > 0 && (
        <>
          , <Money value={taxTaken} /> tax taken out
        </>
      )}
      {!parts && activity.subtype === 'DRIP' && ', reinvested'}.
    </>
  );
}
