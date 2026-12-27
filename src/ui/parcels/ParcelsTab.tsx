// Parcels: what is held now, and saved opening parcels (design spec, "Parcel management").
import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
import {
  type Annotation,
  type CgtRules,
  type OpeningParcel,
  openingSetReview,
  type Parcel,
  type Issue,
  type ReviewReason,
  type Status,
  type TaxActivity,
  discountToday,
} from '../../engine';
import { formatUnits, Money, StatusChip } from '../shared/bits';
import { ListRow, ListRows } from '../shared/ListRows';
import { nameList } from '../shared/names';
import { useNarrow } from '../shared/narrow';
import { RecordTable } from '../shared/RecordTable';
import { COST_BASE_CHANGES_HELP, parcelReview } from './ParcelDetailSheet';

/** A transfer in's saved opening parcels. */
export interface OpeningSet {
  activity: TaxActivity;
  parcels: OpeningParcel[];
  /** As the parcels see the set (openingSetReview). */
  status: Status;
  reasons?: ReviewReason[];
}

/** Every transfer in with saved opening parcels, newest first. */
/** `included`: the activities the engine uses (excluded accounts left out), so pairing matches. */
export function openingSets(
  annotations: Annotation[],
  activities: TaxActivity[],
  included: TaxActivity[],
  /** Needs data items, so a set in review links to its own. */
  issues: Issue[] = [],
): OpeningSet[] {
  const byActivity = new Map<string, OpeningParcel[]>();
  for (const a of annotations)
    if (a.kind === 'opening_parcel')
      byActivity.set(a.activityId, [...(byActivity.get(a.activityId) ?? []), a]);
  const sets: OpeningSet[] = [];
  for (const [id, parcels] of byActivity) {
    const activity = activities.find((x) => x.id === id);
    if (activity)
      sets.push({ activity, parcels, ...openingSetReview(activity, parcels, included, issues) });
  }
  return sets.sort((x, y) =>
    x.activity.date < y.activity.date ? 1 : x.activity.date > y.activity.date ? -1 : 0,
  );
}

/**
 * Open parcels, and the saved opening parcels of each transfer in. The saved sets are
 * listed on their own, so they can be edited after their units are sold: a sale still
 * uses their acquisition dates and cost bases.
 */
export function Parcels({
  parcels,
  openingSets,
  accounts,
  onEditOpening,
  onOpenParcel,
  today,
  holdings,
  rulesFor,
}: {
  /** The CGT rules of an account's taxpayer (cgtRulesFor), for the discount column. */
  rulesFor?: (accountId: string) => CgtRules;
  today: string;
  /** The holdings the list is narrowed to, if any: they may have been sold. */
  holdings: string[];
  parcels: Parcel[];
  openingSets: OpeningSet[];
  accounts: { id: string; name: string }[];
  onEditOpening: (activityId: string) => void;
  onOpenParcel: (parcelId: string) => void;
}) {
  const narrow = useNarrow();
  const accountName = (id: string) => accounts.find((x) => x.id === id)?.name ?? 'Account';
  return (
    <>
      {parcels.length === 0 ? (
        <p className="text-muted-foreground p-6 text-sm">
          {holdings.length === 0
            ? 'No open parcels.'
            : `${nameList(holdings)} ${holdings.length === 1 ? 'has' : 'have'} no open parcels.`}
        </p>
      ) : (
        <OpenParcels
          parcels={parcels}
          accounts={accounts}
          today={today}
          onOpen={onOpenParcel}
          rulesFor={rulesFor}
        />
      )}
      {openingSets.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Opening parcels</CardTitle>
            <p className="text-muted-foreground text-sm">
              Purchase history you entered for transfers in, including units since sold.
            </p>
          </CardHeader>
          <CardContent>
            {narrow ? (
              <ListRows>
                {openingSets.map((o) => (
                  <ListRow
                    key={o.activity.id}
                    title={o.activity.symbol ?? o.activity.assetId}
                    amount={`${formatUnits(o.parcels.reduce((t, p) => t + p.units, 0))} units`}
                    meta={`${accountName(o.activity.accountId)} · transferred in ${o.activity.date} · ${o.parcels.length} ${o.parcels.length === 1 ? 'parcel' : 'parcels'}`}
                    status={o.status}
                    reasons={o.reasons}
                    onSelect={() => onEditOpening(o.activity.id)}
                  />
                ))}
              </ListRows>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Asset</TableHead>
                    <TableHead>Account</TableHead>
                    <TableHead>Transferred in</TableHead>
                    <TableHead className="text-end">Parcels</TableHead>
                    <TableHead className="text-end">Units</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {openingSets.map((o) => (
                    <TableRow key={o.activity.id}>
                      <TableCell>{o.activity.symbol ?? o.activity.assetId}</TableCell>
                      <TableCell>
                        {accounts.find((x) => x.id === o.activity.accountId)?.name ?? 'Account'}
                      </TableCell>
                      <TableCell>{o.activity.date}</TableCell>
                      <TableCell className="text-end">{o.parcels.length}</TableCell>
                      <TableCell className="text-end">
                        {formatUnits(o.parcels.reduce((t, p) => t + p.units, 0))}
                      </TableCell>
                      <TableCell>
                        <StatusChip status={o.status} reasons={o.reasons} />
                      </TableCell>
                      <TableCell className="text-end">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onEditOpening(o.activity.id)}
                        >
                          Edit
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}
    </>
  );
}

/**
 * Parcels held now (design spec, "Parcel management"): each with its account, cost base and
 * the first day a sale gets the CGT discount (s 115-25(1)).
 */
export function OpenParcels({
  parcels,
  accounts,
  today,
  onOpen,
  rulesFor,
}: {
  rulesFor?: (accountId: string) => CgtRules;
  parcels: Parcel[];
  accounts: { id: string; name: string }[];
  today: string;
  onOpen: (parcelId: string) => void;
}) {
  const narrow = useNarrow();
  const sorted = [...parcels].sort(
    (a, b) =>
      (a.symbol ?? '').localeCompare(b.symbol ?? '') ||
      a.accountId.localeCompare(b.accountId) ||
      a.acquired.localeCompare(b.acquired),
  );
  const accountName = (id: string) => accounts.find((x) => x.id === id)?.name ?? 'Account';
  const perUnit = (p: Parcel) => (p.units > 0 ? p.costBase / p.units : 0);
  const changes = (p: Parcel) => p.adjustments.reduce((t, a) => t + a.amountAud, 0);
  const hint = (
    <p className="text-muted-foreground text-sm">
      Select a parcel to see where its cost base and status come from.
    </p>
  );
  // A phone: a row per parcel, opening the same sheet (design spec, "Narrow screens").
  if (narrow)
    return (
      <div className="space-y-2">
        {hint}
        <ListRows>
          {sorted.map((p) => (
            <ListRow
              key={p.id}
              title={p.symbol ?? p.assetId}
              amount={<Money value={p.costBase} />}
              meta={`${formatUnits(p.units)} units · ${accountName(p.accountId)} · bought ${p.acquired} · ${discountToday(p.acquired, today, rulesFor?.(p.accountId)).short}`}
              {...parcelReview(p)}
              onSelect={() => onOpen(p.id)}
            />
          ))}
        </ListRows>
      </div>
    );
  return (
    <Card>
      <CardContent className="space-y-2 pt-6">
        {hint}
        <RecordTable
          rows={sorted}
          rowKey={(p) => p.id}
          review={parcelReview}
          statusHelp="The least certain of the parcel's purchase and its cost base changes. Select a parcel to see why."
          columns={[
            {
              id: 'asset',
              label: 'Asset',
              sort: (p) => p.symbol ?? p.assetId,
              cell: (p) => (
                <Button
                  variant="link"
                  className="h-auto p-0"
                  aria-label={`${p.symbol ?? 'Parcel'} bought ${p.acquired}: details`}
                  onClick={() => onOpen(p.id)}
                >
                  {p.symbol ?? p.assetId}
                </Button>
              ),
            },
            {
              id: 'account',
              label: 'Account',
              sort: (p) => accountName(p.accountId),
              cell: (p) => accountName(p.accountId),
            },
            {
              id: 'acquired',
              label: 'Acquired',
              nowrap: true,
              sort: (p) => p.acquired,
              cell: (p) => p.acquired,
            },
            {
              id: 'discount',
              label: 'Discount',
              sort: (p) => discountToday(p.acquired, today, rulesFor?.(p.accountId)).short,
              cell: (p) => discountToday(p.acquired, today, rulesFor?.(p.accountId)).short,
            },
            {
              id: 'units',
              label: 'Units',
              right: true,
              sort: (p) => p.units,
              cell: (p) => formatUnits(p.units),
            },
            {
              id: 'costBase',
              label: 'Cost base',
              fold: 'never',
              right: true,
              sort: (p) => p.costBase,
              cell: (p) => <Money value={p.costBase} />,
            },
            {
              id: 'perUnit',
              label: 'Per unit',
              fold: 'first',
              right: true,
              sort: perUnit,
              cell: (p) => <Money value={perUnit(p)} />,
            },
            {
              id: 'changes',
              label: 'Cost base changes',
              right: true,
              help: COST_BASE_CHANGES_HELP,
              sort: changes,
              cell: (p) => (p.adjustments.length === 0 ? '-' : <Money value={changes(p)} />),
            },
          ]}
        />
      </CardContent>
    </Card>
  );
}
