import { Checkbox, Label } from '@wealthfolio/ui';
import { fyLabel, setRelatedPayments, type Settings } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { useSaveSettings } from './useSaveSettings';

interface Props {
  adapter: DataAdapter;
  settings: Settings;
  taxpayerId: string;
  fy: number;
  onSaved: () => void;
}

/**
 * The yearly related payments answer (ITAA 1997 s 207-145; design spec, "45-day holding
 * period rule"): a fact about the year's return, asked where its franking credits are,
 * in Needs data and on the Summary. A dividend's own answer, in the dividend editor,
 * overrides it.
 */
export function RelatedPaymentsQuestion({ adapter, settings, taxpayerId, fy, onSaved }: Props) {
  const { save, error } = useSaveSettings(adapter, settings, onSaved);
  const declared =
    settings.relatedPaymentsDeclaration?.some(
      (d) => d.taxpayerId === taxpayerId && d.fy === fy && d.noneMade,
    ) ?? false;
  const id = `au-rp-${taxpayerId}-${fy}`;
  return (
    <div className="space-y-1">
      <div className="flex items-center gap-2">
        <Checkbox
          id={id}
          checked={declared}
          onCheckedChange={(v) =>
            save((s) => setRelatedPayments(s, taxpayerId, fy, v === true ? true : null))
          }
        />
        <Label htmlFor={id}>No related payments were made in {fyLabel(fy)}</Label>
      </div>
      <p className="text-muted-foreground text-xs">
        A related payment passes a dividend’s benefit to someone else, for example under a
        derivative or an arrangement to pay it on. Most people make none. If you made one for a
        particular dividend, say so on that payment in Income.
      </p>
      {error && <p className="text-destructive text-sm">Could not save: {error}</p>}
    </div>
  );
}
