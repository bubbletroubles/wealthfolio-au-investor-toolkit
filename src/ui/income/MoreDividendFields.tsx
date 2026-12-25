import { type ReactNode, useState } from 'react';
import { Field, FieldRow, OptionSelect } from '../shared/forms';

const RATE_OPTIONS = [
  { value: '0.3', label: '30%' },
  { value: '0.25', label: '25% (base rate entity)' },
] as const;

const RELATED_OPTIONS = [
  { value: 'none', label: 'None made' },
  { value: 'made', label: 'Made' },
  { value: 'unknown', label: 'Not sure' },
] as const;

export type CompanyRate = '0.3' | '0.25' | '';
export type RelatedAnswer = 'none' | 'made' | 'unknown' | '';

/** What a company dividend seldom needs, folded away in the payment editor. */
export function MoreDividendFields({
  rate,
  onRate,
  related,
  onRelated,
  notes,
  startOpen,
}: {
  rate: CompanyRate;
  onRate: (rate: CompanyRate) => void;
  related: RelatedAnswer;
  onRelated: (related: RelatedAnswer) => void;
  notes: ReactNode;
  /** Something saved in here should be seen. */
  startOpen: boolean;
}) {
  const [open] = useState(startOpen);
  return (
    <details className="text-sm" open={open}>
      <summary className="text-muted-foreground cursor-pointer">
        More: tax rate, related payments, notes
      </summary>
      <div className="mt-3 space-y-4">
        <FieldRow>
          <Field
            label="Company tax rate"
            htmlFor="au-rate"
            help="Only used when the credit is blank."
          >
            <OptionSelect
              id="au-rate"
              value={rate}
              onChange={onRate}
              options={RATE_OPTIONS}
              placeholder="30% (default)"
            />
          </Field>
          <Field
            label="Related payments"
            htmlFor="au-related"
            help="Did you pass this dividend’s benefit on to someone else (s 207-145)?"
          >
            <OptionSelect
              id="au-related"
              value={related}
              onChange={onRelated}
              options={RELATED_OPTIONS}
              placeholder="Use the year’s answer"
            />
          </Field>
        </FieldRow>
        {notes}
      </div>
    </details>
  );
}
