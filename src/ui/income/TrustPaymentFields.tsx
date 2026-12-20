// The details of an ETF or trust payment: its statement, period end, record date and ex-date (design
// spec, "AMIT apportionment across parcels").
import { Button, Input } from '@wealthfolio/ui';
import { fyLabel, type StatementResult } from '../../engine';
import { Field } from '../shared/forms';

export function TrustPaymentFields({
  statement,
  onOpenStatements,
  periodEnd,
  onPeriodEnd,
  recordDate,
  onRecordDate,
  exDate,
  onExDate,
}: {
  /** The annual tax statement this payment is on, if any. */
  statement: StatementResult | undefined;
  onOpenStatements: () => void;
  periodEnd: string;
  onPeriodEnd: (v: string) => void;
  recordDate: string;
  onRecordDate: (v: string) => void;
  exDate: string;
  onExDate: (v: string) => void;
}) {
  return (
    <div className="space-y-3 rounded-md border p-3 text-sm">
      {statement ? (
        <p>
          On the <strong>{fyLabel(statement.statement.fy)}</strong> annual tax statement. Its
          income, gains, offsets and withholding come from there.
        </p>
      ) : (
        <>
          <p>
            Trust income is taxed from the <strong>annual tax statement</strong> (AMMA), not the
            payment. Enter it in Tax statements and this payment will be matched to it.
          </p>
          <Button variant="outline" size="sm" onClick={onOpenStatements}>
            Go to Tax statements
          </Button>
          <Field
            label="Distribution period end (only without a statement)"
            htmlFor="au-period-end"
            help="Last day of the period on the payment advice. 30 June 2026 is FY 2025/26."
          >
            <Input
              id="au-period-end"
              type="date"
              value={periodEnd}
              onChange={(e) => onPeriodEnd(e.target.value)}
            />
          </Field>
        </>
      )}
      <Field
        label="Record date"
        htmlFor="au-record-date"
        help="From the payment advice. Spreads the year’s AMIT cost base change across your parcels by the units held at each record date."
      >
        <Input
          id="au-record-date"
          type="date"
          value={recordDate}
          onChange={(e) => onRecordDate(e.target.value)}
        />
      </Field>
      <Field
        label="Ex-distribution date (optional)"
        htmlFor="au-ex-date"
        help="From the payment advice. Without it, the day before the record date is used, skipping weekends and ASX holidays."
      >
        <Input
          id="au-ex-date"
          type="date"
          value={exDate}
          onChange={(e) => onExDate(e.target.value)}
        />
      </Field>
    </div>
  );
}
