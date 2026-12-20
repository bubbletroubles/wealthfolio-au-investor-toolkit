// The payments an annual tax statement covers, ticked in its editor (design spec, "AMMA statements").
import { Card, CardContent, CardHeader, CardTitle, Checkbox, Label } from '@wealthfolio/ui';
import type { Dispatch, SetStateAction } from 'react';
import { fyLabel, type TaxActivity } from '../../engine';
import { Money } from '../shared/bits';

export function StatementPayments({
  symbol,
  fy,
  candidates,
  selected,
  onSelect,
}: {
  symbol: string;
  fy: number;
  /** Payments for the holding in the account, near the statement's year. */
  candidates: TaxActivity[];
  selected: Set<string>;
  onSelect: Dispatch<SetStateAction<Set<string>>>;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Payments this statement covers</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <p className="text-muted-foreground text-xs">
          Usually four quarterly payments, the last paid in July after the year ends. Ticked ones
          count in {fyLabel(fy)}.
        </p>
        {candidates.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No payments from {symbol} in this account near this year.
          </p>
        ) : (
          candidates.map((a) => (
            <div key={a.id} className="flex items-center gap-2 text-sm">
              <Checkbox
                id={`au-st-p-${a.id}`}
                checked={selected.has(a.id)}
                onCheckedChange={(v) =>
                  onSelect((cur) => {
                    const next = new Set(cur);
                    if (v === true) next.add(a.id);
                    else next.delete(a.id);
                    return next;
                  })
                }
              />
              <Label htmlFor={`au-st-p-${a.id}`} className="font-normal">
                Paid {a.date} · <Money value={Math.abs(a.amount ?? 0)} />
              </Label>
            </div>
          ))
        )}
      </CardContent>
    </Card>
  );
}
