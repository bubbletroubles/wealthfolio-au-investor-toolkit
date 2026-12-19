import {
  Alert,
  AlertDescription,
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Badge,
  Button,
} from '@wealthfolio/ui';
import { useState } from 'react';
import type { ReviewReason, Status } from '../../engine';
import type { Acknowledgement } from '../../store/annotations';
import { useNarrow } from './narrow';
import { ReviewChip } from './ReviewPanel';

const STATUS_LABEL: Record<Status, string> = {
  confirmed: 'Confirmed',
  estimated: 'Estimated',
  needs_review: 'Needs review',
};

const STATUS_VARIANT = {
  confirmed: 'success-subtle',
  estimated: 'info-subtle',
  needs_review: 'warning-subtle',
} as const;

/**
 * A figure's status. Needs review with the figure's reasons is a button that opens them (design
 * spec, "Why a figure needs review").
 */
export function StatusChip({ status, reasons }: { status: Status; reasons?: ReviewReason[] }) {
  if (status === 'needs_review')
    return <ReviewChip reasons={reasons} label={STATUS_LABEL[status]} />;
  return <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>;
}

const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

export function Money({ value }: { value: number }) {
  return <span className="tabular-nums">{aud.format(value)}</span>;
}

export const formatUnits = (u: number) => u.toLocaleString('en-AU', { maximumFractionDigits: 6 });

/**
 * A long table's header row stays in view while the page scrolls, just under the page
 * header (Wealthfolio's own activity table does the same). Use
 * `<Table containerClassName={PINNED_TABLE}>` with `<TableHeader className={PINNED_HEADER}>`:
 * otherwise the table's own sideways scroller is what the header sticks to.
 */
export const PINNED_TABLE = 'overflow-visible';
export const PINNED_HEADER =
  'bg-card sticky top-0 z-10 [&_th]:shadow-[inset_0_-1px_0_var(--color-border)] [&_tr]:border-b-0 supports-[overflow:clip]:top-[var(--page-header-height,0px)] [@media(width>1024px)]:top-[var(--page-header-height,0px)]';

/**
 * Shown on every page that reports figures (CLAUDE.md, "Not tax advice"). "Full
 * notice" opens the notice the user accepted, word for word, with when they did.
 */
export function DisclaimerBanner({
  ack,
  plain = false,
}: {
  ack: Acknowledgement | undefined;
  plain?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const narrow = useNarrow();
  const text = (
    <>
      {narrow
        ? 'Not tax or financial advice'
        : 'Not tax or financial advice. Check every figure against your statements and a registered tax agent before you lodge.'}{' '}
      ·{' '}
      <Button
        variant="link"
        size="xs"
        className={plain ? 'h-auto p-0 text-xs' : 'h-auto p-0'}
        onClick={() => setOpen(true)}
      >
        Full notice
      </Button>
    </>
  );
  return (
    <>
      {plain ? (
        <p className="text-muted-foreground text-xs">{text}</p>
      ) : (
        <Alert variant="warning" className={narrow ? 'py-2' : undefined}>
          <AlertDescription>{text}</AlertDescription>
        </Alert>
      )}
      {open && <DisclaimerNoticeDialog ack={ack} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Title of the notice, the same in the first-run dialog and when reopened. */
export const DISCLAIMER_TITLE = 'Before you start: not tax advice';

/** "29 Nov 2026", in the user's local time. */
const acceptedDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });

/** The notice as accepted, reopened from the banner, with the acceptance line. */
function DisclaimerNoticeDialog({
  ack,
  onClose,
}: {
  ack: Acknowledgement | undefined;
  onClose: () => void;
}) {
  return (
    <AlertDialog open onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent className="sm:max-w-2xl lg:max-w-3xl">
        <AlertDialogHeader>
          <AlertDialogTitle>{DISCLAIMER_TITLE}</AlertDialogTitle>
          <AlertDialogDescription render={<div className="space-y-2 text-left" />}>
            <DisclaimerParagraphs />
            <p className="text-muted-foreground pt-2 text-xs">
              {ack
                ? `You accepted this on ${acceptedDate(ack.acceptedAt)} (notice v${ack.textVersion}).`
                : 'You haven’t accepted this notice yet.'}
            </p>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Bump to ask everyone to accept the disclaimer again after a material change. */
export const DISCLAIMER_VERSION = 5;

/** Full text: first-run dialog and Settings (design spec, "Disclaimer placement"). */
/** When the tax rules in the add-on were last reviewed, and for which financial year (shown in the disclaimer). */
export const RULES_REVIEWED = { date: 'November 2026', fy: '2025-26' } as const;

/** The disclaimer (first-run dialog and Settings), with statuses shown as chips. */
export function DisclaimerParagraphs() {
  return (
    <>
      <p>
        Australian Investor Toolkit is a free calculation tool that gives general information only.
        Its authors are not registered tax agents with the Tax Practitioners Board and do not hold
        an Australian financial services licence. It is not tax advice or financial product advice,
        and it does not lodge anything for you or send anything to the ATO. It is not affiliated
        with or endorsed by the ATO.
      </p>
      <p>
        It doesn’t take into account your objectives, financial situation or needs, and it doesn’t
        recommend buying, selling or holding any investment.
      </p>
      <p>
        Figures are worked out from the transactions in Wealthfolio and the details you enter. They
        are only as complete and accurate as that data. The rules are applied as written in the
        add-on, which may be wrong or out of date.
      </p>
      <div className="space-y-1">
        <p>
          Every figure is marked <StatusChip status="confirmed" />,{' '}
          <StatusChip status="estimated" /> or <StatusChip status="needs_review" />:
        </p>
        <ul className="list-disc space-y-1 ps-5">
          <li>
            <StatusChip status="estimated" /> and <StatusChip status="needs_review" /> figures are
            guesses or have missing information, and must not be lodged as they are.
          </li>
          <li>
            <StatusChip status="confirmed" /> means the add-on has the data it needs, not that the
            figure is correct for your circumstances.
          </li>
        </ul>
      </div>
      <p>
        You are legally responsible for what you put in your tax return, even if you use a tool or
        an agent. Check every figure against your statements (payment advices, AMMA statements,
        contract notes) and get advice from a registered tax agent before you lodge. You can check
        an agent’s registration at tpb.gov.au.
      </p>
      <p>
        Provided as is, without warranty of any kind. To the extent the law allows, the authors
        aren’t liable for any loss from using it, including tax shortfalls, penalties or interest.
      </p>
      <p>
        Tax rules last reviewed: {RULES_REVIEWED.date} for the {RULES_REVIEWED.fy} financial year.
      </p>
    </>
  );
}

/** A tab with nothing for the chosen year. */
export function Empty() {
  return <p className="text-muted-foreground p-6 text-sm">No tax events in this financial year.</p>;
}
