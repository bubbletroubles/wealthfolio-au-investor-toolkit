// The details of an ETF or trust payment: its statement, period end, record date and ex-date (design
// spec, "AMIT apportionment across parcels").
import { Button } from '@wealthfolio/ui';
import { fyLabel, type StatementResult } from '../../engine';
import { StatusChip } from '../shared/bits';
import { DateField } from '../shared/DateField';
import { ExDateHelp } from '../shared/ExDateHelp';

export function TrustPaymentFields({
  statement,
  savedUnder,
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
  /** Where a statement that can move to this payment's account is saved. */
  savedUnder?: string;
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
            {savedUnder
              ? `The statement saved under ${savedUnder} covers payments now in this account: open it in Tax statements and move it here, rather than entering it again.`
              : notIssuedFy
                ? `The fund issues it after 30 June ${notIssuedFy}: enter it in Tax statements then.`
                : 'Enter it in Tax statements and this payment will be matched to it.'}
          </p>
          <Button variant="outline" size="sm" onClick={onOpenStatements}>
            Go to Tax statements
          </Button>
          <DateField
            label="Distribution period end (only without a statement)"
            value={periodEnd}
            onChange={onPeriodEnd}
            help="Last day of the period on the payment advice. 30 June 2026 is FY 2025/26."
          />
        </>
      )}
      <DateField
        label={datesNeeded ? 'Record date - required' : 'Record date (not needed now)'}
        value={recordDate}
        onChange={onRecordDate}
        needed={datesNeeded && !recordDate}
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
      />
      <DateField
        label={
          datesNeeded && exDateNeeded
            ? 'Ex-distribution date - needed'
            : 'Ex-distribution date (optional)'
        }
        value={exDate}
        onChange={onExDate}
        help={
          datesNeeded && exDateNeeded ? (
            <ExDateHelp recordDate={recordDate} exDate={exDate} onUse={onExDate} />
          ) : (
            'The first day a buyer doesn’t get this distribution. Without it, one business day before the record date is used, skipping weekends and ASX holidays.'
          )
        }
      />
    </div>
  );
}
