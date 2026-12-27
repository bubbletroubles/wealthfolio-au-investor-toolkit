// Summary: the myTax labels for the year (design spec, "UI and screens").
import { useMemo } from 'react';
import {
  AnimatedToggleGroup,
  Badge,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@wealthfolio/ui';
import {
  FIRST_UNPUBLISHED_RETURN_FY,
  FITO_DE_MINIMIS_AUD,
  foreignTaxPaid,
  fyLabel,
  holdingRuleCoversTrusts,
  labelBreakdown,
  returnEntries,
  type Settings,
  type TaxYearResult,
  trustCreditsOf,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { ForeignTaxClaimQuestion } from '../shared/ForeignTaxClaimQuestion';
import { RelatedPaymentsQuestion } from '../shared/RelatedPaymentsQuestion';
import { TrustCreditsQuestion } from '../shared/TrustCreditsQuestion';
import { StatusChip } from '../shared/bits';
import { StickyTable } from '../shared/StickyTable';
import { type SummaryBy, useSelection } from '../shared/selection';
import { ByHolding } from './ByHolding';
import { SummaryHead } from './figures';
import { LabelRows } from './LabelRows';

export function Summary({
  year,
  adapter,
  settings,
  accounts,
  shown,
  filter,
  onSaved,
}: {
  year: TaxYearResult;
  adapter: DataAdapter;
  settings: Settings;
  accounts: { id: string; name: string }[];
  /** The Account and Holding filters, which narrow what a label lists, never its amount. */
  shown: (accountId: string, assetId: string | null | undefined) => boolean;
  /** Those filters in words, or null while nothing is picked. */
  filter: string | null;
  onSaved: () => void;
}) {
  // The year's related payments answer is asked wherever it has franking credits (s 207-145).
  const hasCredits =
    year.labels.some((l) => ['11U', '13Q', '20F'].includes(l.label) && l.amountAud !== 0) ||
    year.income.some((i) => i.frankingCreditAud > 0) ||
    // Claiming none of a trust's credits leaves its labels at $0, but the answer is still needed.
    trustCreditsOf(year.statements).length > 0;
  // Trust credits the 45-day rule applies to: what is claimed is the taxpayer's answer.
  const asksTrustCredits =
    trustCreditsOf(year.statements).length > 0 &&
    holdingRuleCoversTrusts(year.income, year.statements, year.taxpayer.entity);
  // Over $1,000 of foreign tax, what is claimed at 20O is the taxpayer's answer (s 770-75(2)).
  const foreignTax = foreignTaxPaid(year.income, year.statements);
  const overFitoLimit = foreignTax > FITO_DE_MINIMIS_AUD;
  const breakdown = useMemo(() => labelBreakdown(year, shown), [year, shown]);
  const entries = useMemo(() => returnEntries(year, shown), [year, shown]);
  const { summaryBy, selectSummaryBy } = useSelection();
  const accountName = (id: string) => accounts.find((a) => a.id === id)?.name ?? 'Account';
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {year.taxpayer.name} · {fyLabel(year.fy)}
          <Badge variant={year.status === 'confirmed' ? 'success-subtle' : 'warning'}>
            {year.status === 'confirmed' ? 'Ready' : 'Draft'}
          </Badge>
        </CardTitle>
      </CardHeader>
      <CardContent>
        <AnimatedToggleGroup<SummaryBy>
          aria-label="Lay out"
          size="sm"
          value={summaryBy}
          onValueChange={selectSummaryBy}
          items={[
            { value: 'label', label: 'By label' },
            { value: 'holding', label: 'By holding' },
          ]}
        />
        <p className="text-muted-foreground my-3 text-sm">
          {summaryBy === 'holding'
            ? `What to enter for each account, company and fund, in the order of myTax’s sections.${filter == null ? '' : ` Showing only ${filter}; the capital gains totals are still the whole return’s.`}`
            : filter == null
              ? 'Select a label to see what makes it up.'
              : `Each label’s amount is for the whole return. The lists under them show only ${filter}.`}
        </p>
        {summaryBy === 'holding' ? (
          <ByHolding entries={entries} accountName={accountName} />
        ) : (
          <StickyTable head={<SummaryHead />}>
            {year.labels.map((l) => (
              <LabelRows
                key={l.label}
                line={l}
                breakdown={breakdown.get(l.label)!}
                filter={filter}
                accountName={accountName}
              />
            ))}
          </StickyTable>
        )}
        {hasCredits && (
          <div className="mt-4 rounded-md border p-3">
            <RelatedPaymentsQuestion
              adapter={adapter}
              settings={settings}
              taxpayerId={year.taxpayer.id}
              fy={year.fy}
              onSaved={onSaved}
            />
          </div>
        )}
        {asksTrustCredits && (
          <div className="mt-4 rounded-md border p-3">
            <TrustCreditsQuestion
              key={`${year.taxpayer.id}-${year.fy}`}
              adapter={adapter}
              settings={settings}
              taxpayerId={year.taxpayer.id}
              fy={year.fy}
              statements={year.statements}
              accounts={accounts}
              onSaved={onSaved}
            />
          </div>
        )}
        {overFitoLimit && (
          <div className="mt-4 rounded-md border p-3">
            <ForeignTaxClaimQuestion
              // A limit typed for one year never carries into another.
              key={`${year.taxpayer.id}-${year.fy}`}
              adapter={adapter}
              settings={settings}
              taxpayerId={year.taxpayer.id}
              fy={year.fy}
              taxPaidAud={foreignTax}
              onSaved={onSaved}
            />
          </div>
        )}
        <p className="text-muted-foreground mt-3 text-xs">
          Items 13 and 20, and trust capital gains in 18H and 18A, come from the annual tax
          statements entered in Tax statements.
        </p>
        {year.fy >= FIRST_UNPUBLISHED_RETURN_FY && (
          <p className="text-muted-foreground mt-2 text-xs">
            18H and 18A are <StatusChip status="estimated" /> for this year: the ATO has not
            published its tax return yet. They follow the CGT rules from 1 July 2027 (deferred
            gains, no discount after 30 June 2027, indexation), but the return may ask for them
            differently.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
