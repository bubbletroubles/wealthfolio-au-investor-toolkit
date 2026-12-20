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
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@wealthfolio/ui';
import {
  type Annotation,
  type OpeningParcel,
  openingSetReview,
  type Parcel,
  type Issue,
  type ReviewReason,
  type Status,
  type TaxActivity,
} from '../../engine';
import { formatUnits, Money, PINNED_HEADER, PINNED_TABLE, StatusChip } from '../shared/bits';
import { ListRow, ListRows } from '../shared/ListRows';
import { useNarrow } from '../shared/narrow';
import { COST_BASE_CHANGES_HELP, discountToday, parcelReview } from './ParcelDetailSheet';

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
  holding,
}: {
  today: string;
  /** The holding the list is narrowed to, if any: it may have been sold. */
  holding?: string;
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
          {holding ? `${holding} has no open parcels.` : 'No open parcels.'}
        </p>
      ) : (
        <OpenParcels parcels={parcels} accounts={accounts} today={today} onOpen={onOpenParcel} />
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
                    <TableHead className="text-right">Parcels</TableHead>
                    <TableHead className="text-right">Units</TableHead>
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
                      <TableCell className="text-right">{o.parcels.length}</TableCell>
                      <TableCell className="text-right">
                        {formatUnits(o.parcels.reduce((t, p) => t + p.units, 0))}
                      </TableCell>
                      <TableCell>
                        <StatusChip status={o.status} reasons={o.reasons} />
                      </TableCell>
                      <TableCell className="text-right">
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
}: {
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
              meta={`${formatUnits(p.units)} units · ${accountName(p.accountId)} · bought ${p.acquired} · ${discountToday(p.acquired, today).short}`}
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
        <Table containerClassName={PINNED_TABLE}>
          <TableHeader className={PINNED_HEADER}>
            <TableRow>
              <TableHead>Asset</TableHead>
              <TableHead>Account</TableHead>
              <TableHead>Acquired</TableHead>
              <TableHead>Discount</TableHead>
              <TableHead className="text-right">Units</TableHead>
              <TableHead className="text-right">Cost base</TableHead>
              <TableHead className="text-right">Per unit</TableHead>
              <TableHead className="text-right">
                <HeaderHelp label="Cost base changes" help={COST_BASE_CHANGES_HELP} />
              </TableHead>
              <TableHead>
                <HeaderHelp
                  label="Status"
                  help="The least certain of the parcel's purchase and its cost base changes. Select a parcel to see why."
                />
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {sorted.map((p) => (
              <TableRow
                key={p.id}
                className="cursor-pointer"
                tabIndex={0}
                aria-label={`${p.symbol ?? 'Parcel'} bought ${p.acquired}: details`}
                onClick={() => onOpen(p.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onOpen(p.id);
                  }
                }}
              >
                <TableCell>{p.symbol}</TableCell>
                <TableCell>
                  {accounts.find((x) => x.id === p.accountId)?.name ?? 'Account'}
                </TableCell>
                <TableCell>{p.acquired}</TableCell>
                <TableCell className="text-sm">{discountToday(p.acquired, today).short}</TableCell>
                <TableCell className="text-right">{formatUnits(p.units)}</TableCell>
                <TableCell className="text-right">
                  <Money value={p.costBase} />
                </TableCell>
                <TableCell className="text-right">
                  <Money value={p.units > 0 ? p.costBase / p.units : 0} />
                </TableCell>
                <TableCell className="text-right">
                  {p.adjustments.length === 0 ? (
                    '-'
                  ) : (
                    <Money value={p.adjustments.reduce((t, a) => t + a.amountAud, 0)} />
                  )}
                </TableCell>
                <TableCell>
                  <StatusChip {...parcelReview(p)} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

/** A column heading with an explanation on hover or focus. */
export function HeaderHelp({ label, help }: { label: string; help: string }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            tabIndex={0}
            className="cursor-help underline decoration-dotted underline-offset-4"
          />
        }
      >
        {label}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs text-xs">{help}</TooltipContent>
    </Tooltip>
  );
}
