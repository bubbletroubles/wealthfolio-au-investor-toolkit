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
  type EntityType,
  EXCLUDED_TAXPAYER_ID,
  removeTaxpayer,
  type Taxpayer,
  updateTaxpayer,
} from '../../engine';
import { NativeSelect } from '../shared/forms';
import type { Props } from './shared';
import { useSaveSettings } from '../shared/useSaveSettings';

export const RESIDENCY_OPTIONS = [
  { value: 'resident', label: 'Australian resident' },
  { value: 'foreign_resident', label: 'Foreign resident' },
] as const;

export const ENTITY_OPTIONS = [
  { value: 'individual', label: 'Individual' },
  { value: 'super_member_direct', label: 'Super fund member direct (not yet supported)' },
  { value: 'smsf', label: 'SMSF (not yet supported)' },
  { value: 'company', label: 'Company (not yet supported)' },
  { value: 'trust', label: 'Trust (not yet supported)' },
] as const satisfies readonly { value: EntityType; label: string }[];

/** Taxpayers: one tax return each (design spec, "Taxpayers and filters"). */
export function TaxpayersCard({ adapter, settings, onSelectTaxpayer, today, onSaved }: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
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
              <TableHead>Residency for tax</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {settings.taxpayers.map((t) => (
              <TaxpayerRow
                key={t.id}
                taxpayer={t}
                canRemove={settings.taxpayers.length > 1}
                onChange={(patch) => save((s) => updateTaxpayer(s, t.id, patch, today))}
                onRemove={() => save((s) => removeTaxpayer(s, t.id, today))}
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
        <p className="text-muted-foreground text-xs">
          Only individual returns are calculated so far. A child under 18 is taxed at special rates
          on most investment income; the add-on shows their labels but doesn’t apply those rates.
        </p>
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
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
        <NativeSelect
          aria-label="Entity type"
          value={taxpayer.entity}
          onChange={(v) => v && onChange({ entity: v })}
          options={ENTITY_OPTIONS}
        />
      </TableCell>
      <TableCell>
        <NativeSelect
          aria-label="Residency for tax"
          value={taxpayer.residency ?? 'resident'}
          onChange={(v) => v && onChange({ residency: v })}
          options={RESIDENCY_OPTIONS}
        />
      </TableCell>
      <TableCell className="w-24 text-right">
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
export function AccountsCard({ adapter, settings, accounts, today, onSaved }: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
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
          now.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Table>
          <TableBody>
            {accounts.map((a) => (
              <TableRow key={a.id}>
                <TableCell className="font-medium">{a.name}</TableCell>
                <TableCell className="w-72">
                  <NativeSelect
                    aria-label={`Taxpayer for ${a.name}`}
                    value={
                      settings.accounts.find((x) => x.accountId === a.id)?.taxpayerId ??
                      settings.taxpayers[0]?.id ??
                      ''
                    }
                    onChange={(v) => v && save((s) => assignAccount(s, a.id, v, today))}
                    options={options}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}
