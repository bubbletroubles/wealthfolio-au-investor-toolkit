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
import { Fragment, useState } from 'react';
import { fyLabel, setCarriedLoss } from '../../engine';
import { Money } from '../shared/bits';
import { Field, OptionSelect, parseAmount } from '../shared/forms';
import { NOTICE_AREA, RowNotice, SaveError } from '../shared/RowNotice';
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
  const { save, error, errorAt } = useSaveSettings(adapter, settings, onSaved);
  const { taxpayerId, picker } = useCardTaxpayer(settings, initialTaxpayer);
  const losses = settings.carriedLosses.filter((c) => c.taxpayerId === taxpayerId);
  const rowOf = (l: { fy: number }) => `${taxpayerId}|${l.fy}`;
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
          <div style={NOTICE_AREA}>
            <Table>
              <TableBody>
                {losses.map((l) => (
                  <Fragment key={l.fy}>
                    <TableRow>
                      <TableCell>Into {fyLabel(l.fy)}</TableCell>
                      <TableCell className="text-end">
                        <Money value={l.amountAud} />
                      </TableCell>
                      <TableCell className="w-24 text-end">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            save((s) => setCarriedLoss(s, taxpayerId, l.fy, null), rowOf(l))
                          }
                        >
                          Remove
                        </Button>
                      </TableCell>
                    </TableRow>
                    <RowNotice columns={3}>
                      {error && errorAt === rowOf(l) && <SaveError error={error} />}
                    </RowNotice>
                  </Fragment>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <div className="w-44">
            <Field label="Year" htmlFor="au-loss-fy">
              <OptionSelect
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
        {error && !losses.some((l) => rowOf(l) === errorAt) && <SaveError error={error} />}
      </CardContent>
    </Card>
  );
}
