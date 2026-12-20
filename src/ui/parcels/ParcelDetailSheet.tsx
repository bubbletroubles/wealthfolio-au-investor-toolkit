import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@wealthfolio/ui';
import type { ReactNode } from 'react';
import {
  conversionText,
  cgtRulesFor,
  type CgtRules,
  discountEligibleFrom,
  isPreCgt,
  fyLabel,
  requiresPost2027Rules,
  SUBTYPE_DRIP,
  SUBTYPE_NOTIONAL_DISTRIBUTION,
  SUBTYPE_RETURN_OF_CAPITAL,
  combine,
  type Reviewed,
  type ReviewReason,
  type Issue,
  type Parcel,
  type Status,
  type TaxActivity,
} from '../../engine';
import { formatUnits, Money, StatusChip } from '../shared/bits';
import type { StatementTarget } from '../shared/navigation';

const INDIVIDUAL = cgtRulesFor({ entity: 'individual' });

/**
 * Whether a sale of the parcel today gets the CGT discount, by the rules of the account's
 * taxpayer (cgtRulesFor): the 12-month test (s 115-25(1)). From 1 July 2027 an individual or
 * trust gets it only on the deferred gain to 30 June 2027, for a parcel held that day and 12
 * months to the sale (s 112-160(3)); the gain after it is indexed instead (s 110-36(1A)), and a
 * foreign resident gets neither. Super funds keep the discount (s 115-100(b)); companies have
 * none (s 115-10). A pre-CGT parcel's gain to 30 June 2027 is disregarded (s 112-175).
 */
export function discountToday(
  acquired: string,
  today: string,
  rules: CgtRules = INDIVIDUAL,
): { short: string; sentence: string } {
  const from = discountEligibleFrom(acquired);
  const after2027 = requiresPost2027Rules(today) || requiresPost2027Rules(from);
  if (isPreCgt(acquired)) {
    if (!requiresPost2027Rules(today))
      return {
        short: 'Not needed (pre-CGT)',
        sentence:
          'Bought before 20 September 1985: a gain or loss on a sale before 1 July 2027 is disregarded (s 104-10(5)). From then its cost base is its value on 30 June 2027 (s 112-175).',
      };
    return {
      short: 'Reset at 30 June 2027',
      sentence:
        'Bought before 20 September 1985: the gain to 30 June 2027 is disregarded, and the cost base is its value that day (s 112-175).' +
        (rules.indexation ? ' The gain after it is indexed (s 110-36(1A)).' : ''),
    };
  }
  if (rules.discountRate === 0)
    return { short: 'None', sentence: 'This taxpayer gets no CGT discount (s 115-10, s 115-105).' };
  if (rules.post2027Regime && after2027) {
    if (!rules.indexation)
      return {
        short: 'None from 1 July 2027',
        sentence:
          'A foreign resident gets no CGT discount and no indexation on a CGT event from 1 July 2027 (s 115-100, s 114-25).',
      };
    if (requiresPost2027Rules(acquired))
      return {
        short: 'Indexed instead',
        sentence:
          'Bought from 1 July 2027: no discount, and the cost base is indexed once held 12 months (s 110-36(1A)).',
      };
    return {
      short: from <= today ? 'Gain to 30 June 2027' : `Gain to 30 June 2027, from ${from}`,
      sentence:
        (from <= today ? '' : `It reaches 12 months on ${from}. `) +
        'From 1 July 2027 only the gain to 30 June 2027 (the deferred gain) gets the discount, once held 12 months; the gain after it is indexed instead (s 112-160, s 110-36(1A)).',
    };
  }
  return from <= today
    ? { short: 'Eligible', sentence: 'Eligible for the CGT discount if sold now.' }
    : { short: `From ${from}`, sentence: `Eligible for the CGT discount from ${from}.` };
}

/** What a cost base change is, for the Parcels column header and this sheet. */
export const COST_BASE_CHANGES_HELP =
  'Changes to the cost base after purchase: a return of capital lowers it, and an AMIT amount taxed but not paid out raises it (from the annual tax statement).';

/**
 * Why a parcel has its status (design spec, "Parcel management": Parcels page). A
 * parcel's status is the least certain of its purchase (with any transfers it came
 * through) and each cost base change, so each is listed with the Needs data items
 * raised on its activity.
 */
export function ParcelDetailSheet({
  parcel,
  issues,
  activities,
  accounts,
  today,
  statementFor,
  onEditOpening,
  onOpenActivity,
  onOpenStatement,
  onClose,
  rulesFor,
}: {
  /** The CGT rules of the account's taxpayer (cgtRulesFor), for the discount sentence. */
  rulesFor?: (accountId: string) => CgtRules;
  parcel: Parcel;
  issues: Issue[];
  activities: Map<string, TaxActivity>;
  accounts: { id: string; name: string }[];
  today: string;
  /** The annual tax statement an adjustment was matched to, if any. */
  statementFor: (activityId: string) => StatementTarget | undefined;
  onEditOpening: (activityId: string) => void;
  /** Show the activity in Wealthfolio. */
  onOpenActivity: (activityId: string) => void;
  onOpenStatement: (target: StatementTarget) => void;
  onClose: () => void;
}) {
  const accountName = (id: string | undefined) =>
    accounts.find((a) => a.id === id)?.name ?? 'Account';
  const reasonsFor = (ids: string[]) => [
    ...new Set(
      issues
        .filter(
          (i) =>
            i.activityId != null &&
            ids.includes(i.activityId) &&
            (i.assetId == null || i.assetId === parcel.assetId),
        )
        .map((i) => i.message),
    ),
  ];
  const source = activities.get(parcel.sourceActivityId);
  // An opening parcel keeps the id saved with it; one made from an activity is p_<activity id>.
  const opening =
    source?.type === 'TRANSFER_IN' && parcel.id.split('@')[0] !== `p_${parcel.sourceActivityId}`;
  const noHistory = source?.type === 'TRANSFER_IN' && !opening;
  const adjusted = parcel.adjustments.reduce((t, a) => t + a.amountAud, 0);
  const purchaseReasons = reasonsFor([parcel.sourceActivityId, ...parcel.via]);
  const transfers: { out?: TaxActivity; in?: TaxActivity }[] = [];
  for (let i = 0; i < parcel.via.length; i += 2)
    transfers.push({ out: activities.get(parcel.via[i]!), in: activities.get(parcel.via[i + 1]!) });

  const origin = opening
    ? `Opening parcel you entered for the transfer in on ${source?.date}: bought ${parcel.acquired}`
    : noHistory
      ? `Transferred in on ${parcel.acquired} with no purchase history`
      : source?.type === 'DIVIDEND' && source.subtype === SUBTYPE_DRIP
        ? `Dividend reinvested on ${parcel.acquired}`
        : `Bought on ${parcel.acquired}`;

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-xl">
        <SheetHeader>
          <SheetTitle>
            {parcel.symbol ?? 'Holding'} · parcel bought {parcel.acquired}
          </SheetTitle>
          <SheetDescription>
            {formatUnits(parcel.units)} units held in {accountName(parcel.accountId)}, cost base{' '}
            <Money value={parcel.costBase} />.{' '}
            {discountToday(parcel.acquired, today, rulesFor?.(parcel.accountId)).sentence}
          </SheetDescription>
        </SheetHeader>

        <div className="space-y-6 px-4">
          <p className="text-sm">
            This parcel is <StatusChip {...parcelReview(parcel)} />: the least certain of its
            purchase and each change to its cost base, below.
          </p>

          <Step title="Purchase" status={parcel.status} reasons={parcel.reasons}>
            <p className="text-sm">
              {origin} in {accountName(source?.accountId)}. Cost of the units still held:{' '}
              <Money value={parcel.costBase - adjusted} />.
            </p>
            {transfers.map((t, i) => (
              <p key={i} className="text-sm">
                Moved from {accountName(t.out?.accountId)} to {accountName(t.in?.accountId)} on{' '}
                {t.in?.date ?? t.out?.date}, keeping its purchase date and cost.
              </p>
            ))}
            {parcel.converted && parcel.converted.status !== 'needs_review' && (
              <p className="text-sm">{conversionText(parcel.converted)}</p>
            )}
            <Reasons
              reasons={purchaseReasons}
              status={parcel.status}
              confirmed={
                parcel.converted
                  ? 'From Wealthfolio, with nothing missing.'
                  : 'From Wealthfolio, in Australian dollars, with nothing missing.'
              }
              fallback={
                opening
                  ? 'The opening parcel you entered carries this status: open it to check the date and cost.'
                  : parcel.converted?.status === 'estimated'
                    ? 'The exchange rate is a daily market rate, or could not be checked against one.'
                    : 'See Needs data for this holding.'
              }
            />
            <div className="flex flex-wrap gap-2">
              {source && (
                <Button variant="outline" size="sm" onClick={() => onOpenActivity(source.id)}>
                  {source.type === 'TRANSFER_IN'
                    ? 'Open the transfer in Wealthfolio'
                    : 'Open the purchase in Wealthfolio'}
                </Button>
              )}
              {(opening || noHistory) && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onEditOpening(parcel.sourceActivityId)}
                >
                  {opening ? 'Edit opening parcels' : 'Add opening parcels'}
                </Button>
              )}
            </div>
          </Step>

          <div className="space-y-3">
            <div>
              <h3 className="text-base font-semibold">Cost base changes</h3>
              <p className="text-muted-foreground text-sm">{COST_BASE_CHANGES_HELP}</p>
            </div>
            {parcel.adjustments.length === 0 && (
              <p className="text-muted-foreground text-sm">None since it was bought.</p>
            )}
            {parcel.adjustments.map((adj, i) => {
              const a = activities.get(adj.activityId);
              const statement = statementFor(adj.activityId);
              // From the activity where known: a decrease that found the cost base already at
              // nil is recorded as -0, which is not an increase.
              const increase = a ? a.subtype === SUBTYPE_NOTIONAL_DISTRIBUTION : adj.amountAud > 0;
              const kind = increase
                ? 'AMIT cost base increase'
                : statement
                  ? 'AMIT cost base decrease'
                  : a?.subtype === SUBTYPE_RETURN_OF_CAPITAL
                    ? 'Return of capital'
                    : 'Return of capital or AMIT cost base decrease';
              return (
                <Step
                  key={`${adj.activityId}-${i}`}
                  title={`${adj.date}: ${increase ? 'raised by' : 'lowered by'}`}
                  amount={Math.abs(adj.amountAud)}
                  status={adj.status}
                  reasons={adj.reasons}
                >
                  <p className="text-sm">
                    {kind}
                    {a
                      ? `, from the adjustment of ${a.date} for the whole holding in ${accountName(a.accountId)}, shared across its parcels.`
                      : '.'}
                    {statement && ` It matches the ${fyLabel(statement.fy)} annual tax statement.`}
                    {!increase &&
                      adj.amountAud === 0 &&
                      ' The cost base was already nil, so all of it was a capital gain (CGT event E10, s 104-107E).'}
                  </p>
                  <Reasons
                    reasons={reasonsFor([adj.activityId])}
                    status={adj.status}
                    confirmed="Shared across the parcels by the units each held, with nothing estimated."
                    fallback="Its share is worked out from details that are estimated: see Needs data for this holding."
                  />
                  <div className="flex flex-wrap gap-2">
                    {a && (
                      <Button variant="outline" size="sm" onClick={() => onOpenActivity(a.id)}>
                        Open the adjustment in Wealthfolio
                      </Button>
                    )}
                    {statement && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onOpenStatement(statement)}
                      >
                        Open the annual tax statement
                      </Button>
                    )}
                  </div>
                </Step>
              );
            })}
          </div>
        </div>

        <SheetFooter className="flex-row justify-end gap-2">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

/** The parcel's own status with its cost base changes, as the Parcels page shows it. */
export const parcelStatus = (p: Parcel): Status => parcelReview(p).status;

/** parcelStatus with why it needs review (design spec, "Why a figure needs review"). */
export const parcelReview = (p: Parcel): Reviewed => combine([p, ...p.adjustments]);

function Step({
  title,
  amount,
  status,
  reasons,
  children,
}: {
  title: string;
  amount?: number;
  status: Status;
  reasons?: ReviewReason[];
  children: ReactNode;
}) {
  return (
    <div className="space-y-2 rounded-md border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">
          {title}
          {amount != null && (
            <>
              {' '}
              <Money value={amount} />
            </>
          )}
        </p>
        <StatusChip status={status} reasons={reasons} />
      </div>
      {children}
    </div>
  );
}

/** Why a step has its status: the Needs data items on its activity, or a plain note. */
function Reasons({
  reasons,
  status,
  confirmed,
  fallback,
}: {
  reasons: string[];
  status: Status;
  confirmed: string;
  fallback: string;
}) {
  if (reasons.length === 0)
    return (
      <p className="text-muted-foreground text-sm">
        {status === 'confirmed' ? confirmed : fallback}
      </p>
    );
  return (
    <ul className="text-muted-foreground list-disc space-y-1 ps-5 text-sm">
      {reasons.map((r) => (
        <li key={r}>{r}</li>
      ))}
    </ul>
  );
}
