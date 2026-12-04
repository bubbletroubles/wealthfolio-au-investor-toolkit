// Settings: the default parcel matching method.
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableRow,
} from '@wealthfolio/ui';
import {
  currentMatchingDefault,
  MATCHING_METHODS,
  type MatchingMethod,
  METHOD_HELP,
  METHOD_LABEL,
  METHOD_TEXT,
  setMatchingDefault,
} from '../../engine';
import { Field, NativeSelect } from '../shared/forms';
import { type Props, useCardTaxpayer } from './shared';
import { useSaveSettings } from '../shared/useSaveSettings';

export const METHOD_OPTIONS = MATCHING_METHODS.map((m) => ({
  value: m,
  label: METHOD_TEXT[METHOD_LABEL[m]],
}));

/**
 * The default way sales pick parcels when none are chosen for the sale (design spec,
 * "Parcel management"; ATO Guide to capital gains tax, "Identifying shares or units sold").
 * A change applies from today, so sales already reported keep their parcels.
 */
export function MatchingCard({
  adapter,
  settings,
  taxpayerId: initialTaxpayer,
  today,
  onSaved,
}: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const { taxpayerId, picker } = useCardTaxpayer(settings, initialTaxpayer);
  const current = currentMatchingDefault(settings, taxpayerId, today);
  const history = (settings.matchingDefaults ?? []).filter((m) => m.taxpayerId === taxpayerId);
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Portfolio default: which parcels a sale uses</CardTitle>
          {picker}
        </div>
        <CardDescription>
          For sales left on the portfolio default (Capital gains → Parcels sold lets you choose for
          one sale). Parcels are always taken from the account the sale was made in. A change
          applies to sales from today, so sales already reported keep their parcels.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="max-w-xl">
          <Field
            label="From today"
            htmlFor="au-matching-method"
            help={METHOD_HELP[current?.method ?? 'fifo']}
          >
            <NativeSelect
              id="au-matching-method"
              value={current?.method ?? 'fifo'}
              onChange={(v) =>
                v &&
                save((s) => {
                  if (!s.taxpayers.some((t) => t.id === taxpayerId))
                    throw new Error(
                      'This taxpayer no longer exists. Choose a taxpayer and try again.',
                    );
                  return setMatchingDefault(s, taxpayerId, v as MatchingMethod, today);
                })
              }
              options={METHOD_OPTIONS}
            />
          </Field>
        </div>
        {history.length > 0 && (
          <Table>
            <TableBody>
              <TableRow>
                <TableCell>Before {history[0]!.from}</TableCell>
                <TableCell>{METHOD_TEXT.FIFO}</TableCell>
              </TableRow>
              {history.map((m) => (
                <TableRow key={m.from}>
                  <TableCell>From {m.from}</TableCell>
                  <TableCell>{METHOD_TEXT[METHOD_LABEL[m.method]]}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
      </CardContent>
    </Card>
  );
}
