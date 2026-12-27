// Settings: taxpayers, and which Wealthfolio accounts belong to each.
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
import { useEffect, useState } from 'react';
import {
  addTaxpayer,
  assignAccount,
  confirmAccounts,
  type EntityType,
  EXCLUDED_TAXPAYER_ID,
  fyOf,
  isNewAccount,
  removeTaxpayer,
  salesReassigned,
  type Taxpayer,
  updateTaxpayer,
} from '../../engine';
import { OptionSelect } from '../shared/forms';
import type { Props } from './shared';
import { type Change, useConfirmedChange } from './confirmed-change';

export const ENTITY_OPTIONS = [
  { value: 'individual', label: 'Individual' },
  { value: 'super_member_direct', label: 'Super fund member direct (not yet supported)' },
  { value: 'smsf', label: 'SMSF (not yet supported)' },
  { value: 'company', label: 'Company (not yet supported)' },
  { value: 'trust', label: 'Trust (not yet supported)' },
] as const satisfies readonly { value: EntityType; label: string }[];

const LODGED =
  ' If a return with these sales is already lodged, its figures would no longer match it.';

/** The past sales a change of owner or entity type affects. */
const reassigned: Change['affects'] = (before, after, { activities }) =>
  salesReassigned(before, after, activities, (d) => fyOf(d));

/** For the setup screen: whether a change waits to be confirmed or shown, and each save as it starts. */
type CardProps = Props & {
  onWaiting?: (waiting: boolean) => void;
  onSaving?: (saved: Promise<boolean>) => void;
};

/** Taxpayers: one tax return each (design spec, "Taxpayers and filters"). */
export function TaxpayersCard({ onWaiting, onSaving, ...props }: CardProps) {
  const { settings, onSelectTaxpayer } = props;
  const { change, notice, save, waiting } = useConfirmedChange(props, '', onSaving);
  useEffect(() => onWaiting?.(waiting), [onWaiting, waiting]);
  // One added but not given an account: their income would stay in someone else's return.
  const unassigned =
    settings.taxpayers.length > 1
      ? settings.taxpayers.filter((t) => !settings.accounts.some((a) => a.taxpayerId === t.id))
      : [];
  const edit = (t: Taxpayer, patch: Partial<Omit<Taxpayer, 'id'>>) => {
    if (patch.entity == null) return void save((s) => updateTaxpayer(s, t.id, patch));
    const type = ENTITY_OPTIONS.find((o) => o.value === patch.entity)!.label;
    change({
      apply: (s) => updateTaxpayer(s, t.id, patch),
      affects: reassigned,
      ask: (sales) =>
        `This changes ${t.name} to ${type} for every year, not from today. The CGT discount and parcels can change for past sales: ${sales}.${LODGED}`,
      confirm: 'Change type',
    });
  };
  const remove = (t: Taxpayer) =>
    change({
      apply: (s) => removeTaxpayer(s, t.id),
      affects: reassigned,
      ask: (sales) =>
        `This moves ${t.name}’s accounts, with their whole history, to ${settings.taxpayers.find((x) => x.id !== t.id)?.name}’s tax returns. Past sales affected: ${sales}.${LODGED}`,
      confirm: 'Remove taxpayer',
    });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Taxpayers</CardTitle>
        <CardDescription>
          Each taxpayer gets their own tax return. Add one for each person whose accounts are in
          this Wealthfolio profile, for example a child, then assign their accounts below. Choose
          whose return you’re viewing at the top of the page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Entity type</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {settings.taxpayers.map((t) => (
              <TaxpayerRow
                key={t.id}
                taxpayer={t}
                canRemove={settings.taxpayers.length > 1}
                onChange={(patch) => edit(t, patch)}
                onRemove={() => remove(t)}
              />
            ))}
          </TableBody>
        </Table>
        <Button
          variant="outline"
          size="sm"
          onClick={async () => {
            let id = '';
            const saved = await save((s) => {
              const added = addTaxpayer(s, `Taxpayer ${s.taxpayers.length + 1}`);
              id = added.id;
              return added.settings;
            });
            if (saved && id) onSelectTaxpayer(id);
          }}
        >
          Add taxpayer
        </Button>
        {unassigned.length > 0 && (
          <p className="text-muted-foreground text-sm">
            No accounts yet for {unassigned.map((t) => t.name).join(', ')}. Choose theirs under
            Accounts.
          </p>
        )}
        <p className="text-muted-foreground text-xs">
          Foreign tax residents are not supported. Only individual returns are calculated so far. A
          child under 18 is taxed at special rates on most investment income; the add-on shows their
          labels but doesn’t apply those rates.
        </p>
        {notice}
      </CardContent>
    </Card>
  );
}

export function TaxpayerRow({
  taxpayer,
  canRemove,
  onChange,
  onRemove,
}: {
  taxpayer: Taxpayer;
  canRemove: boolean;
  onChange: (patch: Partial<Omit<Taxpayer, 'id'>>) => void;
  onRemove: () => void;
}) {
  const [name, setName] = useState(taxpayer.name);
  const [editing, setEditing] = useState(false);
  // A restore (or another device) can change the saved name: show it, unless a newer
  // edit is in progress here.
  useEffect(() => {
    if (!editing) setName(taxpayer.name);
  }, [taxpayer.name, editing]);
  return (
    <TableRow>
      <TableCell>
        <Input
          aria-label="Taxpayer name"
          value={name}
          onChange={(e) => {
            setEditing(true);
            setName(e.target.value);
          }}
          onBlur={() => {
            setEditing(false);
            if (name.trim() && name.trim() !== taxpayer.name) onChange({ name: name.trim() });
          }}
        />
      </TableCell>
      <TableCell>
        <OptionSelect
          aria-label="Entity type"
          value={taxpayer.entity}
          onChange={(v) => v && onChange({ entity: v })}
          options={ENTITY_OPTIONS}
        />
      </TableCell>
      <TableCell className="w-24 text-end">
        {canRemove && (
          <Button variant="ghost" size="sm" onClick={onRemove}>
            Remove
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/** Which taxpayer's return each Wealthfolio account belongs to, or none. */
export function AccountsCard({ onWaiting, onSaving, ...props }: CardProps) {
  const { settings, accounts } = props;
  const { change, notice, save, waiting, saving } = useConfirmedChange(props, '', onSaving);
  useEffect(() => onWaiting?.(waiting), [onWaiting, waiting]);
  const move = (a: Props['accounts'][number], to: string) => {
    const name = settings.taxpayers.find((t) => t.id === to)?.name;
    change({
      apply: (s) => assignAccount(s, a.id, to),
      affects: reassigned,
      ask: (sales) =>
        (name
          ? `This moves ${a.name}, with its whole history, to ${name}’s tax returns, and ${name}’s parcel methods apply to it. Past sales affected: ${sales}.`
          : `This leaves ${a.name}, with its whole history, out of every tax return. Past sales affected: ${sales}.`) +
        LODGED,
      confirm: 'Move account',
    });
  };
  const ownerOf = (s: typeof settings, id: string) =>
    s.accounts.find((x) => x.accountId === id)?.taxpayerId ?? s.taxpayers[0]?.id;
  /** Who the screen says it is, not the id alone: it can be someone else's in a backup. */
  const shownOwner = (s: typeof settings, id: string) => {
    const owner = s.taxpayers.find((t) => t.id === ownerOf(s, id));
    return JSON.stringify([ownerOf(s, id), owner?.name, owner?.entity]);
  };
  /** Only as shown: a restore or another device can have replaced the settings meanwhile. */
  const confirm = (id: string) =>
    save((s) => {
      if (s.confirmedAccounts == null || shownOwner(s, id) !== shownOwner(settings, id))
        throw new Error('The accounts changed meanwhile. Check the list, then confirm again.');
      return confirmAccounts(s, [id]);
    }).then((saved) => {
      if (!saved) props.onSaved();
    });
  if (accounts.length === 0) return null;
  const options = [
    ...settings.taxpayers.map((t) => ({ value: t.id, label: t.name })),
    { value: EXCLUDED_TAXPAYER_ID, label: 'Not included in any tax return' },
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Accounts</CardTitle>
        <CardDescription>
          Whose tax return each account belongs to. An account that isn’t included is left out of
          every figure. Joint accounts aren’t split yet: assign a joint account to one person for
          now. Changing who an account belongs to corrects its whole history. If shares really
          changed hands, record a sale and a purchase in Wealthfolio instead.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableBody>
            {accounts.map((a) => (
              <TableRow key={a.id}>
                <TableCell className="font-medium">
                  {a.name}
                  {isNewAccount(settings, a.id) && (
                    <div className="flex items-center gap-2 text-xs font-normal">
                      <span className="text-muted-foreground">New account: is this right?</span>
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Confirm ${a.name}`}
                        disabled={waiting || saving}
                        onClick={() => confirm(a.id)}
                      >
                        Confirm
                      </Button>
                    </div>
                  )}
                </TableCell>
                <TableCell className="w-72">
                  <OptionSelect
                    aria-label={`Taxpayer for ${a.name}`}
                    value={ownerOf(settings, a.id) ?? ''}
                    onChange={(v) => v && move(a, v)}
                    options={options}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {notice}
      </CardContent>
    </Card>
  );
}
