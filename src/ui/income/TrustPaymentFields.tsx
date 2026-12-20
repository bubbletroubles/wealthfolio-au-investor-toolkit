// The details of an ETF or trust payment: its statement, period end, record date and ex-date (design
// spec, "AMIT apportionment across parcels").
import { Button, Input } from '@wealthfolio/ui';
import { fyLabel, type StatementResult } from '../../engine';
import { StatusChip } from '../shared/bits';
import { Field } from '../shared/forms';

export function TrustPaymentFields({
  statement,
  notIssuedFy,
  datesNeeded,
  exDateNeeded,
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
  /** The payment's year, while it hasn't ended and so has no statement yet. */
  notIssuedFy?: number;
  /** The year's AMIT cost base change needs this payment's record date. */
  datesNeeded: boolean;
  /** Units changed just before the record date, so the exact ex-date matters. */
  exDateNeeded: boolean;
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
            payment.{' '}
            {notIssuedFy
              ? `The fund issues it after 30 June ${notIssuedFy}: enter it in Tax statements then.`
              : 'Enter it in Tax statements and this payment will be matched to it.'}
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
        label={datesNeeded ? 'Record date - required' : 'Record date (not needed now)'}
        htmlFor="au-record-date"
        help={
          datesNeeded ? (
            <>
              From the payment advice. Your units changed during the year, so its AMIT cost base
              change is shared between your parcels by the units held at each record date. Until it
              is entered, that change is <StatusChip status="needs_review" />. The payment’s income
              isn’t affected.
            </>
          ) : (
            'Only matters when the year’s annual tax statement has an AMIT cost base change and your units changed during the year. Needs data asks for it then.'
          )
        }
      >
        <Input
          id="au-record-date"
          type="date"
          className={datesNeeded && !recordDate ? 'border-warning' : undefined}
          value={recordDate}
          onChange={(e) => onRecordDate(e.target.value)}
        />
      </Field>
      <Field
        label={
          datesNeeded && exDateNeeded
            ? 'Ex-distribution date - needed'
            : 'Ex-distribution date (optional)'
        }
        htmlFor="au-ex-date"
        help={
          datesNeeded && exDateNeeded ? (
            <>
              From the payment advice. Your units changed in the days before the record date, so the
              exact ex-date matters. Without it, the cost base change is{' '}
              <StatusChip status="estimated" />.
            </>
          ) : (
            'From the payment advice. Without it, the day before the record date is used, skipping weekends and ASX holidays.'
          )
        }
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
