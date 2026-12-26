// The buttons and questions that fix a Needs data item (design spec, "Why a figure needs review").
// Needs data shows them on each item, and the panel saying why a figure needs review on each
// reason, so both open a fix the same way. The app shell provides what they need (FixProvider).
import { Button } from '@wealthfolio/ui';
import { createContext, useContext } from 'react';
import {
  issueKey,
  taxpayerOfAccount,
  type Issue,
  type Settings,
  type StatementResult,
  type TaxActivity,
} from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { AmitDraftButton } from './AmitDraftButton';
import { ForeignTaxClaimQuestion } from './ForeignTaxClaimQuestion';
import { canDelete, fixesFor, INLINE_CODES, type Fix } from './fixes';
import { RelatedPaymentsQuestion } from './RelatedPaymentsQuestion';
import { TrustCreditsQuestion } from './TrustCreditsQuestion';

export interface FixContextValue {
  adapter: DataAdapter;
  settings: Settings;
  statements: StatementResult[];
  accounts: { id: string; name: string }[];
  /** Wealthfolio's activities by id, for the fix an item's activity needs. */
  activities: Map<string, TaxActivity>;
  postDirectly: boolean;
  onRefresh: () => void;
  /** Opens a fix: on AU Reports, in AU Investor, where data is entered. */
  open: (fix: Fix) => void;
  deleteAnnotation: (key: string) => void;
  /** On AU Reports, which has no data entry: a fix made in place opens Needs data instead. */
  reporting: boolean;
  /**
   * Set in a sheet with unsaved changes: the panel shows this instead of a way to a fix, since
   * going there closes the sheet and its changes would be lost.
   */
  unsaved?: string;
}

const FixContext = createContext<FixContextValue | null>(null);
export const FixProvider = FixContext.Provider;

/** The fixes, or null outside the app shell (a sheet or note drawn on its own). */
export const useOptionalFixes = () => useContext(FixContext);

export function useFixes(): FixContextValue {
  const value = useContext(FixContext);
  if (!value) throw new Error('useFixes needs a FixProvider');
  return value;
}

/** One taxpayer's statements for a year. */
const statementsOf = (f: FixContextValue, taxpayerId: string, fy: number) =>
  f.statements.filter(
    ({ statement: s }) => s.fy === fy && taxpayerOfAccount(f.settings, s.accountId) === taxpayerId,
  );

/** The question an item asks, answered in place (AU Investor only). */
export function IssueQuestion({ issue: i }: { issue: Issue }) {
  const f = useFixes();
  if (f.reporting || !i.taxpayerId || i.fy == null) return null;
  if (i.code === 'related_payments_undeclared')
    return (
      <div className="pt-2">
        <RelatedPaymentsQuestion
          adapter={f.adapter}
          settings={f.settings}
          taxpayerId={i.taxpayerId}
          fy={i.fy}
          onSaved={f.onRefresh}
        />
      </div>
    );
  if (i.code === 'trust_credits_over_threshold')
    return (
      <div className="pt-2">
        <TrustCreditsQuestion
          adapter={f.adapter}
          settings={f.settings}
          taxpayerId={i.taxpayerId}
          fy={i.fy}
          statements={statementsOf(f, i.taxpayerId, i.fy)}
          accounts={f.accounts}
          onSaved={f.onRefresh}
        />
      </div>
    );
  if (i.code === 'foreign_tax_over_limit' && i.amountAud != null)
    return (
      <div className="pt-2">
        <ForeignTaxClaimQuestion
          adapter={f.adapter}
          settings={f.settings}
          taxpayerId={i.taxpayerId}
          fy={i.fy}
          taxPaidAud={i.amountAud}
          onSaved={f.onRefresh}
        />
      </div>
    );
  return null;
}

/** The buttons that fix one item. */
export function IssueActions({ issue: i, activity: a }: { issue: Issue; activity?: TaxActivity }) {
  const f = useFixes();
  const st =
    i.code === 'amit_adjustment_not_posted'
      ? f.statements.find((x) => x.key === i.annotationKey)
      : undefined;
  const buttons = fixesFor(i, a);
  const deletable = canDelete(i, a);
  return (
    <>
      {f.reporting && (INLINE_CODES.has(i.code) || deletable) && (
        <Button
          variant="outline"
          size="sm"
          onClick={() => f.open({ kind: 'inbox', key: issueKey(i) })}
        >
          Open in Needs data
        </Button>
      )}
      {!f.reporting && st && (
        <AmitDraftButton
          adapter={f.adapter}
          statement={st}
          accountName={f.accounts.find((x) => x.id === st.statement.accountId)?.name ?? 'Account'}
          symbol={st.payments[0]?.symbol ?? st.statement.assetId}
          onDone={f.onRefresh}
          posted={f.postDirectly}
        />
      )}
      {buttons.map((b) => (
        <Button key={b.label} variant="outline" size="sm" onClick={() => f.open(b.fix)}>
          {b.label}
        </Button>
      ))}
      {!f.reporting && deletable && (
        <Button variant="ghost" size="sm" onClick={() => f.deleteAnnotation(i.annotationKey!)}>
          {i.code === 'annotation_orphaned' ? 'Delete' : 'Delete saved details'}
        </Button>
      )}
    </>
  );
}
