import { Button, Sheet, SheetDescription, SheetTitle } from '@wealthfolio/ui';
import type { ReactNode } from 'react';
import {
  conversionText,
  type CgtRules,
  discountToday,
  fyLabel,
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
import {
  SideSheetBody,
  SideSheetContent,
  SideSheetFooter,
  SideSheetHeader,
} from '../shared/SheetLayout';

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
  takesRecordDate,
  onEditReturn,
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
  /** Whether a cost base change is a return of capital shared by its own record date. */
  takesRecordDate: (activityId: string) => boolean;
  /** Enter or change a return of capital's record date. */
  onEditReturn: (activityId: string) => void;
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
  // The parcel's own reasons too: one can be about an activity that isn't its purchase or a
  // transfer, such as a distribution missing its record date.
  const purchaseReasons = [
    ...new Set([
      ...reasonsFor([parcel.sourceActivityId, ...parcel.via]),
      ...(parcel.reasons ?? []).map((r) => (r.kind === 'issue' ? r.issue.message : r.message)),
    ]),
  ];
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
      <SideSheetContent width="xl">
        <SideSheetHeader>
          <SheetTitle>
            {parcel.symbol ?? 'Holding'} · parcel bought {parcel.acquired}
          </SheetTitle>
          <SheetDescription>
            {formatUnits(parcel.units)} units held in {accountName(parcel.accountId)}, cost base{' '}
            <Money value={parcel.costBase} />.{' '}
            {discountToday(parcel.acquired, today, rulesFor?.(parcel.accountId)).sentence}
          </SheetDescription>
        </SideSheetHeader>

        <SideSheetBody>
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
                      ` The cost base was already nil, so all of it was a capital gain (CGT event ${a && takesRecordDate(a.id) ? 'G1, s 104-135, for a company or E4, s 104-70, for a trust' : 'E10, s 104-107E'}).`}
                  </p>
                  <Reasons
                    reasons={reasonsFor([adj.activityId])}
                    status={adj.status}
                    confirmed="Shared across the parcels by the units each held, with nothing estimated."
                    fallback="Its share is worked out from details that are estimated: see Needs data for this holding."
                  />
                  <div className="flex flex-wrap gap-2">
                    {a && takesRecordDate(a.id) && (
                      <Button variant="outline" size="sm" onClick={() => onEditReturn(a.id)}>
                        Record date
                      </Button>
                    )}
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
        </SideSheetBody>

        <SideSheetFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </SideSheetFooter>
      </SideSheetContent>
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
