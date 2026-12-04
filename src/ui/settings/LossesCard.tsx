// Settings: carried-forward capital losses.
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
  TableRow,
} from '@wealthfolio/ui';
import { useState } from 'react';
import { fyLabel, setCarriedLoss } from '../../engine';
import { Money } from '../shared/bits';
import { Field, NativeSelect, parseAmount } from '../shared/forms';
import { type Props, useCardTaxpayer } from './shared';
import { useSaveSettings } from '../shared/useSaveSettings';

export function fyChoices(years: number[]): number[] {
  const now = new Date();
  const thisFy = now.getMonth() >= 6 ? now.getFullYear() + 1 : now.getFullYear();
  const min = Math.min(thisFy - 6, ...years);
  const out: number[] = [];
  for (let fy = thisFy; fy >= min; fy--) out.push(fy);
  return out;
}

/** Carried-forward net capital losses from lodged returns (ITAA 1997 s 102-15; design spec, onboarding step 4). */
export function LossesCard({
  adapter,
  settings,
  taxpayerId: initialTaxpayer,
  years,
  onSaved,
}: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const { taxpayerId, picker } = useCardTaxpayer(settings, initialTaxpayer);
  const losses = settings.carriedLosses.filter((c) => c.taxpayerId === taxpayerId);
  const choices = fyChoices(years).map((fy) => ({ value: String(fy), label: fyLabel(fy) }));
  const [fy, setFy] = useState('');
  const [amount, setAmount] = useState('');
  const [savingLoss, setSavingLoss] = useState(false);
  const parsed = parseAmount(amount);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Carried-forward capital losses</CardTitle>
          {picker}
        </div>
        <CardDescription>
          The net capital losses carried forward <em>into</em> a year, from your last lodged return.
          A balance entered for a year replaces the add-on's own roll-forward from earlier years.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {losses.length > 0 && (
          <Table>
            <TableBody>
              {losses.map((l) => (
                <TableRow key={l.fy}>
                  <TableCell>Into {fyLabel(l.fy)}</TableCell>
                  <TableCell className="text-right">
                    <Money value={l.amountAud} />
                  </TableCell>
                  <TableCell className="w-24 text-right">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => save((s) => setCarriedLoss(s, taxpayerId, l.fy, null))}
                    >
                      Remove
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-44">
            <Field label="Year" htmlFor="au-loss-fy">
              <NativeSelect
                id="au-loss-fy"
                value={fy}
                onChange={setFy}
                options={choices}
                placeholder="Choose…"
              />
            </Field>
          </div>
          <div className="w-40">
            <Field label="Amount" htmlFor="au-loss-amount">
              <Input
                id="au-loss-amount"
                inputMode="decimal"
                autoComplete="off"
                disabled={savingLoss}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </Field>
          </div>
          <Button
            disabled={savingLoss || !fy || parsed == null || parsed < 0}
            onClick={async () => {
              setSavingLoss(true);
              // Keep the amount if the save failed, so it can be retried.
              const ok = await save((s) => {
                if (!s.taxpayers.some((t) => t.id === taxpayerId))
                  throw new Error(
                    'This taxpayer no longer exists. Choose a taxpayer and try again.',
                  );
                return setCarriedLoss(s, taxpayerId, Number(fy), parsed!);
              });
              setSavingLoss(false);
              if (ok) setAmount('');
            }}
          >
            Save
          </Button>
        </div>
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}
