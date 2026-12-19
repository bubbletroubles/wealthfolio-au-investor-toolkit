// Needs data: everything blocking a confirmed report (design spec, "UI and screens").
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Table,
  TableBody,
  TableCell,
  TableRow,
} from '@wealthfolio/ui';
import {
  fyLabel,
  type Issue,
  type IssueCode,
  type Settings,
  type StatementResult,
  type TaxActivity,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { ForeignTaxClaimQuestion } from '../shared/ForeignTaxClaimQuestion';
import { RelatedPaymentsQuestion } from '../shared/RelatedPaymentsQuestion';
import { Money } from '../shared/bits';
import { AmitDraftButton } from '../shared/AmitDraftButton';
import type { StatementTarget } from '../shared/navigation';

/** Group titles for the Needs data inbox (design spec, "UI and screens"). */
export const INBOX_TITLES: Partial<Record<IssueCode, string>> = {
  asset_structure_unknown: 'Holdings without a type (company share, ETF or managed fund)',
  dividend_without_franking: 'Dividends without franking details',
  dividend_amounts_mismatch: 'Dividends whose franked and unfranked amounts don’t add up',
  trust_distribution_without_period_end:
    'Trust distributions without a period end (year is estimated)',
  tax_field_unknown: 'Payments with tax withheld of an unknown kind',
  tax_field_inferred: 'Payments with tax taken out: confirm what it was',
  trust_statement_missing: 'Annual tax statements (AMMA) not entered',
  statement_does_not_add_up: 'Annual tax statements whose figures don’t add up',
  statement_payments_changed: 'Annual tax statements whose payments changed in Wealthfolio',
  amit_adjustment_not_posted: 'AMIT cost base changes not yet in Wealthfolio',
  annotation_stale: 'Saved details for activities changed in Wealthfolio',
  annotation_orphaned: 'Saved details for activities that no longer exist',
  ex_date_missing: 'Dividends needing an ex-dividend date (45-day holding period rule)',
  related_payments_undeclared: 'Years with no answer on related payments (franking credits)',
  related_payment_unsure: 'Dividends with related payments marked "Not sure"',
  trust_credits_over_threshold:
    'ETF and managed fund franking credits over $5,000 (45-day rule not checked for trusts)',
  foreign_tax_over_limit: 'Years with over $1,000 of foreign tax (offset limit to work out)',
  statement_20f_unconfirmed: 'Annual tax statements whose 20F no check confirms',
  holding_period_no_units: 'Dividends with no units held on the ex-dividend date',
  dividend_without_holding:
    'Dividends with no holding in Wealthfolio (the 45-day rule can’t be checked)',
  amit_apportionment_estimated:
    'AMIT cost base changes for a year with no distributions in that account',
  record_date_missing: 'Trust distributions needing a record date (units changed during the year)',
  missing_opening_parcel: 'Transfers in with no purchase history: add opening parcels',
  opening_parcel_units_mismatch: 'Opening parcels that don’t add up to the units transferred in',
  non_aud_currency: 'Amounts in a foreign currency that are not converted',
  fx_rate_check: 'Foreign currency trades whose exchange rate needs checking',
  transition_value_missing: '30 June 2027 values not recorded (Parcels)',
  cost_adjustment_by_units: 'Cost base changes spread by units held on their date',
  amit_adjustment_unmatched: 'AMIT cost base changes not matched to an annual tax statement',
  amit_share_unapplied:
    'AMIT cost base changes with a share on units transferred out with no transfer in',
  amit_ex_date_estimated:
    'AMIT cost base changes with an estimated ex-date: enter the ex-date on the distribution (Income → Edit)',
  bad_parcel_selection: 'Sales whose chosen parcels no longer fit: choose them again',
  parcel_choice_changed: 'Sales whose method would now pick other parcels: check and save again',
  amit_record_dates_missing:
    'Sales in a year with an AMIT cost base change: enter record dates on that year’s distributions (Income → Edit)',
};

/** Codes fixed in the dividend editor. */
export const DIVIDEND_CODES = new Set<IssueCode>([
  'asset_structure_unknown',
  'dividend_without_franking',
  'dividend_amounts_mismatch',
  'trust_distribution_without_period_end',
  'tax_field_unknown',
  'tax_field_inferred',
  'annotation_stale',
  'ex_date_missing',
  'holding_period_no_units',
  'related_payment_unsure',
  'record_date_missing',
]);

/** Codes fixed in the statement form. */
export const STATEMENT_CODES = new Set<IssueCode>([
  'trust_statement_missing',
  'statement_does_not_add_up',
  'statement_payments_changed',
  'statement_20f_unconfirmed',
]);

export function Inbox({
  issues,
  activities,
  onEdit,
  onOpeningParcels,
  onChooseParcels,
  onOpenStatement,
  onOpenSettings,
  settings,
  onDeleteAnnotation,
  statements,
  accounts,
  adapter,
  onRefresh,
  postDirectly,
}: {
  postDirectly: boolean;
  issues: Issue[];
  activities: TaxActivity[];
  statements: StatementResult[];
  accounts: { id: string; name: string }[];
  adapter: DataAdapter;
  onRefresh: () => void;
  onEdit: (activityId: string) => void;
  onOpeningParcels: (activityId: string) => void;
  onChooseParcels: (saleId: string) => void;
  onOpenStatement: (target: StatementTarget) => void;
  onOpenSettings: () => void;
  settings: Settings;
  onDeleteAnnotation: (key: string) => void;
}) {
  if (issues.length === 0)
    return <p className="text-muted-foreground p-6 text-sm">Nothing needs attention.</p>;
  const byId = new Map(activities.map((a) => [a.id, a]));
  const groups = new Map<IssueCode, Issue[]>();
  for (const i of issues) groups.set(i.code, [...(groups.get(i.code) ?? []), i]);
  return (
    <div className="space-y-3">
      {[...groups].map(([code, list]) => (
        <Card key={code}>
          <CardHeader>
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              {INBOX_TITLES[code] ?? list[0]!.message}{' '}
              <Badge variant="secondary">{list.length}</Badge>
              {code === 'asset_structure_unknown' && (
                <Button variant="link" size="sm" onClick={onOpenSettings}>
                  Set holding types in Settings
                </Button>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableBody>
                {list.map((i) => {
                  const a = i.activityId ? byId.get(i.activityId) : undefined;
                  const fixable = a?.type === 'DIVIDEND' && DIVIDEND_CODES.has(code);
                  const statementTarget =
                    STATEMENT_CODES.has(code) && i.accountId && i.assetId && i.fy != null
                      ? { accountId: i.accountId, assetId: i.assetId, fy: i.fy }
                      : null;
                  return (
                    <TableRow
                      key={`${i.activityId ?? ''}-${i.annotationKey ?? ''}-${i.assetId ?? ''}-${i.fy ?? ''}-${i.taxpayerId ?? ''}`}
                    >
                      <TableCell className="w-28">
                        {a?.date ?? (i.taxpayerId && i.fy != null ? fyLabel(i.fy) : '—')}
                        {/* A year's item belongs to one taxpayer: name them when there are several. */}
                        {!a && i.taxpayerId && settings.taxpayers.length > 1 && (
                          <div className="text-muted-foreground text-xs">
                            {settings.taxpayers.find((t) => t.id === i.taxpayerId)?.name}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="w-28 font-medium">{a?.symbol ?? '—'}</TableCell>
                      <TableCell className="text-muted-foreground text-sm">
                        {a && (
                          <>
                            {a.type} {a.amount != null && <Money value={Math.abs(a.amount)} />}
                          </>
                        )}
                        {!a && i.activityId && (
                          <span className="font-mono text-xs">{i.activityId}</span>
                        )}
                        <div className="text-xs">{i.message}</div>
                        {code === 'related_payments_undeclared' && i.taxpayerId && i.fy != null && (
                          <div className="pt-2">
                            <RelatedPaymentsQuestion
                              adapter={adapter}
                              settings={settings}
                              taxpayerId={i.taxpayerId}
                              fy={i.fy}
                              onSaved={onRefresh}
                            />
                          </div>
                        )}
                        {code === 'foreign_tax_over_limit' &&
                          i.taxpayerId &&
                          i.fy != null &&
                          i.amountAud != null && (
                            <div className="pt-2">
                              <ForeignTaxClaimQuestion
                                adapter={adapter}
                                settings={settings}
                                taxpayerId={i.taxpayerId}
                                fy={i.fy}
                                taxPaidAud={i.amountAud}
                                onSaved={onRefresh}
                              />
                            </div>
                          )}
                      </TableCell>
                      <TableCell className="w-28 text-right">
                        {code === 'amit_adjustment_not_posted' &&
                          (() => {
                            const st = statements.find((x) => x.key === i.annotationKey);
                            return st ? (
                              <AmitDraftButton
                                adapter={adapter}
                                statement={st}
                                accountName={
                                  accounts.find((x) => x.id === st.statement.accountId)?.name ??
                                  'Account'
                                }
                                symbol={st.payments[0]?.symbol ?? st.statement.assetId}
                                onDone={onRefresh}
                                posted={postDirectly}
                              />
                            ) : null;
                          })()}
                        {statementTarget && (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => onOpenStatement(statementTarget)}
                          >
                            {code === 'trust_statement_missing' ? 'Enter' : 'Open'}
                          </Button>
                        )}
                        {fixable && !statementTarget && (
                          <Button variant="outline" size="sm" onClick={() => onEdit(a.id)}>
                            Fix
                          </Button>
                        )}
                        {(code === 'missing_opening_parcel' ||
                          code === 'opening_parcel_units_mismatch' ||
                          (code === 'annotation_stale' &&
                            i.annotationKey?.startsWith('opening_parcel:'))) &&
                          a?.type === 'TRANSFER_IN' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => onOpeningParcels(a.id)}
                            >
                              {code === 'missing_opening_parcel' ? 'Add parcels' : 'Open'}
                            </Button>
                          )}
                        {(code === 'bad_parcel_selection' ||
                          code === 'parcel_choice_changed' ||
                          (code === 'annotation_stale' &&
                            i.annotationKey?.startsWith('parcel_selection:'))) &&
                          a?.type === 'SELL' && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => onChooseParcels(a.id)}
                            >
                              Choose parcels
                            </Button>
                          )}
                        {code === 'annotation_orphaned' && i.annotationKey && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onDeleteAnnotation(i.annotationKey!)}
                          >
                            Delete
                          </Button>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
