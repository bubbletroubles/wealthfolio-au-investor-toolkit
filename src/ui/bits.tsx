import { Alert, AlertDescription, Badge } from '@wealthfolio/ui';
import type { Status } from '../engine';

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

export function StatusChip({ status }: { status: Status }) {
  return <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>;
}

const aud = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });

export function Money({ value }: { value: number }) {
  return <span className="tabular-nums">{aud.format(value)}</span>;
}

export const formatUnits = (u: number) => u.toLocaleString('en-AU', { maximumFractionDigits: 6 });

/** Shown on every page that reports figures (CLAUDE.md, "Not tax advice"). */
export function DisclaimerBanner() {
  return (
    <Alert variant="warning">
      <AlertDescription>
        A calculation aid, not tax advice. Check every figure against your statements and a registered tax agent before
        you lodge.
      </AlertDescription>
    </Alert>
  );
}

/** Bump to ask everyone to accept the disclaimer again after a material change. */
export const DISCLAIMER_VERSION = 4;

/** Full text: first-run dialog and Settings (design spec, "Disclaimer placement"). */
/** When the tax rules in the add-on were last reviewed, and for which financial year (shown in the disclaimer). */
export const RULES_REVIEWED = { date: 'November 2026', fy: '2025-26' } as const;

/** The disclaimer (first-run dialog and Settings), with statuses shown as chips. */
export function DisclaimerParagraphs() {
  return (
    <>
      <p>
        Australian Tax Tracker is a free calculation tool that gives general information only. Its authors are not registered tax agents
        with the Tax Practitioners Board and do not hold an Australian financial services licence. It is not tax advice or
        financial product advice, and it does not lodge anything for you or send anything to the ATO. It is not affiliated with or
        endorsed by the ATO.
      </p>
      <p>
        It doesn’t take into account your objectives, financial situation or needs, and it doesn’t recommend buying, selling or
        holding any investment.
      </p>
      <p>
        Figures are worked out from the transactions in Wealthfolio and the details you enter. They are only as complete and
        accurate as that data. The rules are applied as written in the add-on, which may be wrong or out of date.
      </p>
      <div className="space-y-1">
        <p>
          Every figure is marked <StatusChip status="confirmed" />, <StatusChip status="estimated" /> or{' '}
          <StatusChip status="needs_review" />:
        </p>
        <ul className="list-disc space-y-1 ps-5">
          <li>
            <StatusChip status="estimated" /> and <StatusChip status="needs_review" /> figures are guesses or have missing
            information, and must not be lodged as they are.
          </li>
          <li>
            <StatusChip status="confirmed" /> means the add-on has the data it needs, not that the figure is correct for your
            circumstances.
          </li>
        </ul>
      </div>
      <p>
        You are legally responsible for what you put in your tax return, even if you use a tool or an agent. Check every figure
        against your statements (payment advices, AMMA statements, contract notes) and get advice from a registered tax agent
        before you lodge. You can check an agent’s registration at tpb.gov.au.
      </p>
      <p>
        Provided as is, without warranty of any kind. To the extent the law allows, the authors aren’t liable for any loss from
        using it, including tax shortfalls, penalties or interest.
      </p>
      <p>
        Tax rules last reviewed: {RULES_REVIEWED.date} for the {RULES_REVIEWED.fy} financial year.
      </p>
    </>
  );
}
