import { Fragment } from 'react';
import { type IncomeItem, ratePercent } from '../../engine';
import { Money, StatusChip } from '../shared/bits';
import { DateField } from '../shared/DateField';
import { AmountField, amountOk, FieldRow, parseAmount } from '../shared/forms';

/**
 * A company dividend's franked and unfranked amounts, its credit and its ex-dividend date. What
 * doesn't add up is outlined as on an annual tax statement: amber for a blank box that may be the
 * cause, red for a figure that is wrong. Neither blocks Save (design spec, "Franking credits and
 * dividends").
 */
export function DividendAmounts({
  franked,
  onFranked,
  unfranked,
  onUnfranked,
  credit,
  onCredit,
  exDate,
  onExDate,
  preview,
}: {
  franked: string;
  onFranked: (value: string) => void;
  unfranked: string;
  onUnfranked: (value: string) => void;
  credit: string;
  onCredit: (value: string) => void;
  exDate: string;
  onExDate: (value: string) => void;
  /** What these come to. */
  preview: IncomeItem;
}) {
  const { amountsOff, creditOff } = preview;
  // Text that isn't an amount is a mistake of its own, said below.
  const typed = amountOk(franked) && amountOk(unfranked);
  const off = typed ? amountsOff : undefined;
  const short = off != null && off.enteredAud < off.expectedAud;
  const blanks = [franked, unfranked].some((v) => parseAmount(v) == null);
  const mark = (value: string) => {
    if (!amountOk(value)) return 'invalid';
    if (!off) return undefined;
    if (parseAmount(value) == null) return short ? 'missing' : undefined;
    // Too little with the other box blank: the blank one is the likely cause.
    return short && blanks ? undefined : 'invalid';
  };
  const wrongCredit = typed && amountOk(credit) ? creditOff : undefined;
  return (
    <>
      <div className="space-y-2">
        <FieldRow>
          <AmountField
            id="au-franked"
            label="Franked amount"
            value={franked}
            onChange={onFranked}
            mark={mark(franked)}
            describedBy={off && 'au-amounts-off'}
          />
          <AmountField
            id="au-unfranked"
            label="Unfranked amount"
            value={unfranked}
            onChange={onUnfranked}
            mark={mark(unfranked)}
            describedBy={off && 'au-amounts-off'}
          />
        </FieldRow>
        {off && (
          <p id="au-amounts-off" className="text-xs">
            These should come to <Money value={off.expectedAud} />, but come to{' '}
            <Money value={off.enteredAud} /> (
            <Money value={Math.abs(off.expectedAud - off.enteredAud)} /> {short ? 'short' : 'over'}
            ). You can still save; the payment stays <StatusChip status="needs_review" /> until they
            add up.
          </p>
        )}
      </div>
      <FieldRow>
        <AmountField
          id="au-credit"
          label="Franking credit"
          value={credit}
          onChange={onCredit}
          mark={wrongCredit || !amountOk(credit) ? 'invalid' : undefined}
          help={
            wrongCredit ? (
              <>
                Expected{' '}
                {wrongCredit.map((e, i) => (
                  <Fragment key={e.rate}>
                    {i > 0 && ' or '}
                    <Money value={e.creditAud} /> ({ratePercent(e.rate)} rate)
                  </Fragment>
                ))}
                .
              </>
            ) : (
              'Blank: calculated.'
            )
          }
        />
        <DateField
          label="Ex-dividend date"
          value={exDate}
          onChange={onExDate}
          help="On the payment advice. For the 45-day rule."
        />
      </FieldRow>
    </>
  );
}
