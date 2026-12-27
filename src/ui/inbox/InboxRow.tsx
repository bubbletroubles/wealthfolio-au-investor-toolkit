// One kind of item on Needs data, drawn as Wealthfolio's Data Health draws an issue
// (apps/frontend/src/pages/health/health-page.tsx).
import { Badge, Icons } from '@wealthfolio/ui';
import type { ComponentType } from 'react';
import type { IssueCode } from '../../engine';
import {
  INBOX_TITLES,
  ISSUE_KINDS,
  severityOf,
  type IssueCategory,
  type Severity,
} from '../shared/fixes';

export const SEVERITY: Record<
  Severity,
  { label: string; dot: string; chip: string; text: string }
> = {
  warning: {
    label: 'Warning',
    dot: 'bg-warning',
    chip: 'bg-warning-subtle text-warning-subtle-foreground',
    text: 'text-warning',
  },
  info: {
    label: 'Info',
    dot: 'bg-muted-foreground',
    chip: 'bg-muted text-muted-foreground',
    text: 'text-muted-foreground',
  },
};

export const CATEGORY: Record<
  IssueCategory,
  { label: string; icon: ComponentType<{ className?: string }> }
> = {
  accounts: { label: 'Accounts', icon: Icons.Wallet },
  holdings: { label: 'Holdings', icon: Icons.Tag },
  payments: { label: 'Dividends and distributions', icon: Icons.Coins },
  statements: { label: 'Annual tax statements', icon: Icons.FileText },
  parcels: { label: 'Parcels and sales', icon: Icons.Package },
  prices: { label: 'Prices and exchange rates', icon: Icons.ArrowLeftRight },
  saved: { label: 'Saved details', icon: Icons.Database },
  year: { label: 'Year questions', icon: Icons.Calendar },
};

export function SeverityDot({ severity }: { severity: Severity }) {
  return <span className={`h-2 w-2 shrink-0 rounded-full ${SEVERITY[severity].dot}`} />;
}

export function InboxRow({
  code,
  count,
  message,
  onOpen,
}: {
  code: IssueCode;
  count: number;
  message: string;
  onOpen: () => void;
}) {
  const severity = severityOf(code);
  const category = CATEGORY[ISSUE_KINDS[code].category];
  return (
    <button
      type="button"
      className="hover:bg-muted/50 flex w-full cursor-pointer items-center gap-3 px-3 py-2.5 text-start transition-colors"
      onClick={onOpen}
    >
      <SeverityDot severity={severity} />
      <span className="sr-only">{SEVERITY[severity].label}:</span>{' '}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="line-clamp-2 text-sm font-medium sm:line-clamp-1">
            {INBOX_TITLES[code]}
          </span>
          <Badge variant="secondary" className="text-2xs h-5 shrink-0 px-1.5 font-medium">
            {count}
          </Badge>
        </span>
        <span className="text-muted-foreground mt-0.5 line-clamp-1 text-xs">{message}</span>
      </span>
      {/* On a phone the title needs the room; the sheet names the category. */}
      <Badge
        variant="outline"
        className="text-muted-foreground text-2xs hidden h-6 gap-1 px-2 font-normal sm:inline-flex"
      >
        <category.icon className="h-3 w-3" />
        {category.label}
      </Badge>
    </button>
  );
}
