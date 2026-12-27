// Settings: a default parcel method for one holding, in every account or one of them.
import {
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@wealthfolio/ui';
import { useState } from 'react';
import {
  type HoldingMethod,
  keptUntil,
  lockedThrough,
  METHOD_HELP,
  removeHoldingMethod,
  setHoldingMethod,
  taxpayerOfAccount,
} from '../../engine';
import { DateField, isDate } from '../shared/DateField';
import { Field, FieldRow, OptionSelect } from '../shared/forms';
import { METHOD_OPTIONS, useMatchingChange } from './matching-change';
import { type Props, useCardTaxpayer } from './shared';

const ALL = 'all';
const OPTIONS = [...METHOD_OPTIONS, { value: 'default' as const, label: 'Back to the default' }];

/**
 * Methods for single holdings, ahead of the portfolio default (design spec, "Matching sales to
 * parcels"; TD 33 para 4: the parcels are the taxpayer's selection for each sale, so one method
 * needn't cover every holding).
 */
export function HoldingMatchingCard(props: Props) {
  const { settings, accounts, activities, today } = props;
  const { taxpayerId, picker } = useCardTaxpayer(settings, props.taxpayerId);
  const { change, notice } = useMatchingChange(props, taxpayerId);
  const [holding, setHolding] = useState('');
  const [account, setAccount] = useState(ALL);
  const [from, setFrom] = useState(today);
  const [method, setMethod] = useState<HoldingMethod['method']>('fifo');

  const theirs = accounts.filter((a) => taxpayerOfAccount(settings, a.id) === taxpayerId);
  const ids = new Set(theirs.map((a) => a.id));
  const symbols = new Map(
    activities.flatMap((a) => (a.assetId ? [[a.assetId, a.symbol ?? a.assetId] as const] : [])),
  );
  const holdings = [
    ...new Set(activities.flatMap((a) => (a.assetId && ids.has(a.accountId) ? [a.assetId] : []))),
  ]
    .map((value) => ({ value, label: symbols.get(value)! }))
    .sort((a, b) => a.label.localeCompare(b.label));
  // A choice another taxpayer doesn't have is dropped when they are chosen.
  const assetId = holdings.some((h) => h.value === holding) ? holding : '';
  const accountId = ids.has(account) ? account : undefined;
  const accountName = (id: string | undefined) =>
    id == null ? 'All accounts' : (accounts.find((a) => a.id === id)?.name ?? id);
  const saved = (settings.holdingMatching ?? [])
    .filter((m) => m.taxpayerId === taxpayerId)
    .map((m) => ({ ...m, symbol: symbols.get(m.assetId) ?? m.assetId }))
    .sort((a, b) => a.symbol.localeCompare(b.symbol) || a.from.localeCompare(b.from));
  /** Accounts where sales from the date on keep an earlier method, so this one starts later there. */
  const keptNote = (id: string | undefined, start: string) =>
    theirs
      .filter((a) => id == null || a.id === id)
      .flatMap((a) => {
        const until = keptUntil(settings, a.id);
        return until != null && start < until
          ? [`Sales in ${a.name} before ${until} keep the method they had.`]
          : [];
      })
      .join(' ');
  const through = lockedThrough(settings, taxpayerId);

  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Different method for a holding</CardTitle>
          {picker}
        </div>
        <CardDescription>
          Use another method for one holding, in all your accounts or in one of them. It applies
          from its date and comes before the portfolio default; a choice made for a single sale
          still comes first. Parcels are always taken from the account the sale was made in.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {saved.length > 0 && (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Holding</TableHead>
                <TableHead>From</TableHead>
                <TableHead>Method</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {saved.map(({ symbol, ...m }) => {
                const locked = through != null && m.from <= through;
                const where = `${symbol}, ${accountName(m.accountId)}, from ${m.from}`;
                return (
                  <TableRow key={`${m.assetId}|${m.accountId ?? ''}|${m.from}`}>
                    <TableCell>
                      <div className="font-medium">{symbol}</div>
                      <div className="text-muted-foreground text-xs">
                        {accountName(m.accountId)}
                      </div>
                    </TableCell>
                    <TableCell>
                      {m.from}
                      <div className="text-muted-foreground text-xs">
                        {keptNote(m.accountId, m.from)}
                      </div>
                    </TableCell>
                    <TableCell className="min-w-48">
                      <OptionSelect
                        aria-label={`Method: ${where}`}
                        value={m.method}
                        onChange={(v) =>
                          v && change((s) => setHoldingMethod(s, { ...m, method: v }))
                        }
                        options={OPTIONS}
                        disabled={locked}
                      />
                    </TableCell>
                    <TableCell className="w-24 text-end">
                      {locked ? (
                        <span className="text-muted-foreground text-xs">Locked</span>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          aria-label={`Remove: ${where}`}
                          onClick={() => change((s) => removeHoldingMethod(s, m))}
                        >
                          Remove
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
        {holdings.length === 0 ? (
          <p className="text-muted-foreground text-sm">No holdings in this taxpayer’s accounts.</p>
        ) : (
          <>
            <FieldRow>
              <Field label="Holding" htmlFor="au-holding-method-holding">
                <OptionSelect
                  id="au-holding-method-holding"
                  value={assetId}
                  onChange={setHolding}
                  options={holdings}
                  placeholder="Choose a holding"
                />
              </Field>
              <Field label="Account" htmlFor="au-holding-method-account">
                <OptionSelect
                  id="au-holding-method-account"
                  value={accountId ?? ALL}
                  onChange={(v) => v && setAccount(v)}
                  options={[
                    { value: ALL, label: accountName(undefined) },
                    ...theirs.map((a) => ({ value: a.id, label: a.name })),
                  ]}
                />
              </Field>
            </FieldRow>
            <FieldRow>
              <DateField label="Applies from" value={from} onChange={setFrom} />
              <Field label="Holding’s method" htmlFor="au-holding-method">
                <OptionSelect
                  id="au-holding-method"
                  value={method}
                  onChange={(v) => v && setMethod(v)}
                  options={OPTIONS}
                />
              </Field>
            </FieldRow>
            <p className="text-muted-foreground text-xs">
              {method === 'default'
                ? 'From this date the holding goes back to what applies without this method.'
                : METHOD_HELP[method]}{' '}
              {isDate(from) && keptNote(accountId, from)}
            </p>
            <Button
              variant="outline"
              disabled={!assetId || !isDate(from)}
              onClick={() =>
                change((s) => setHoldingMethod(s, { taxpayerId, assetId, accountId, method, from }))
              }
            >
              Add method
            </Button>
          </>
        )}
        {notice}
      </CardContent>
    </Card>
  );
}
