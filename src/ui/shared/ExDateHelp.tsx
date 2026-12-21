// What an ex-distribution date is, and the one worked out from the record date, offered but never
// filled in (design spec, "AMIT apportionment across parcels").
import { Button } from '@wealthfolio/ui';
import { exDateForRecordDate } from '../../engine';
import { StatusChip } from './bits';

/** Shown inside a paragraph, beside an ex-date box, when units changed just before the record date. */
export function ExDateHelp({
  recordDate,
  exDate,
  onUse,
}: {
  recordDate: string;
  exDate: string;
  onUse: (exDate: string) => void;
}) {
  const { date, certain } = exDateForRecordDate(recordDate);
  return (
    <>
      The first day a buyer doesn’t get this distribution, usually one business day before the
      record date. Your units changed in the days before the record date, so the exact ex-date
      matters.
      {exDate === '' && (
        <>
          {' '}
          Without it, the cost base change is <StatusChip status="estimated" />. Payment advices
          often leave it out. Worked out from the record date, it is {date}
          {certain ? '' : ', but there may have been an ASX holiday in between'}: check it against
          the fund’s distribution announcement.{' '}
          <Button
            variant="link"
            size="xs"
            className="h-auto p-0 text-xs"
            onClick={() => onUse(date)}
          >
            Use {date}
          </Button>
        </>
      )}
    </>
  );
}
