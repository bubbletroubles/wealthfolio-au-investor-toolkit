// How the app opens a fix (design spec, "Why a figure needs review"): the sheets, the statement
// editor, Settings, or Needs data on the item.
import { useEffect, useState } from 'react';
import { issueKey, type IssueCode, type TaxActivity } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import type { FixContextValue } from './FixActions';
import type { Fix, Severity } from './fixes';
import type { StatementTarget } from './navigation';
import type { View } from './sections';
import type { TaxData } from './useTaxData';

/**
 * What Needs data shows: the kind of item whose sheet is open, the item marked in it, and the
 * severity the list is narrowed to. Kept by the app shell, so the sheet is still open after a fix
 * that replaces the page (the statement editor).
 */
export interface InboxView {
  code?: IssueCode;
  focus?: string;
  severity?: Severity;
}

const ids = new WeakMap<TaxData, Map<string, TaxActivity>>();
/** The activities by id, worked out once per load. */
const byId = (data: TaxData) => {
  let m = ids.get(data);
  if (!m) ids.set(data, (m = new Map(data.portfolio.activities.map((a) => [a.id, a]))));
  return m;
};

export function useFixOpener(p: {
  adapter: DataAdapter;
  /** The loaded data, or null while it loads, has failed, or waits for the notice to be accepted. */
  data: TaxData | null;
  tab: View;
  setTab: (v: View) => void;
  refresh: () => unknown;
  /** Clear Needs data's filters, so an item opened there is in the list. */
  resetInbox: () => void;
  /** Another taxpayer for the other tabs, when none of these is the one chosen. */
  showTaxpayer: (taxpayerIds: string[]) => void;
  /** Make sure a holding in one of these accounts is listed on the other tabs. */
  showHolding: (accountIds: string[], assetId: string) => void;
  sheets: {
    setEditing: (activityId: string | null) => void;
    setOpeningFor: (activityId: string | null) => void;
    setReturnFor: (activityId: string | null) => void;
    openPicker: (saleId: string) => void;
    setPicking: (picking: null) => void;
    setViewingParcel: (parcelId: string | null) => void;
  };
  setStatementTarget: (t: StatementTarget) => void;
}): {
  fixes: FixContextValue | null;
  inbox: InboxView;
  setInbox: (v: InboxView) => void;
} {
  const { data, tab } = p;
  // Starts afresh each time Needs data is opened.
  const [inbox, setInbox] = useState<InboxView>({});
  useEffect(() => {
    if (tab !== 'inbox') setInbox({});
  }, [tab]);

  const open = (fix: Fix) => {
    // Wealthfolio's own page.
    if (fix.kind === 'activity') {
      void p.adapter.openActivity(fix.activityId);
      return;
    }
    if (fix.kind === 'addons') {
      void p.adapter.openAddons();
      return;
    }
    // A fix opened from a sheet (the dividend editor's panel, say) closes that sheet first, so
    // the fix isn't left behind it.
    p.sheets.setEditing(null);
    p.sheets.setOpeningFor(null);
    p.sheets.setReturnFor(null);
    p.sheets.setPicking(null);
    p.sheets.setViewingParcel(null);
    switch (fix.kind) {
      case 'dividend':
        p.sheets.setEditing(fix.activityId);
        break;
      case 'opening':
        p.sheets.setOpeningFor(fix.activityId);
        break;
      case 'return':
        p.sheets.setReturnFor(fix.activityId);
        break;
      case 'parcels':
        // A sale with no parcels to choose from (all from other accounts) has no picker.
        if (data?.result.salePools[fix.saleId]) p.sheets.openPicker(fix.saleId);
        break;
      case 'statement':
        p.setStatementTarget(fix.target);
        break;
      case 'settings':
        if (fix.taxpayerId) p.showTaxpayer([fix.taxpayerId]);
        p.setTab('settings');
        break;
      case 'transition': {
        const held = data?.result.transition.find((h) => h.assetId === fix.assetId);
        if (held) p.showHolding(held.accountIds, held.assetId);
        p.setTab('parcels');
        break;
      }
      case 'inbox':
        p.resetInbox();
        setInbox({
          code: data?.result.issues.find((i) => issueKey(i) === fix.key)?.code,
          focus: fix.key,
        });
        p.setTab('inbox');
        break;
    }
  };

  const fixes: FixContextValue | null = data
    ? {
        adapter: p.adapter,
        settings: data.settings,
        statements: data.result.statements,
        accounts: data.portfolio.accounts,
        activities: byId(data),
        postDirectly: data.settings.coreActivityStatus === 'posted',
        onRefresh: () => void p.refresh(),
        open,
        deleteAnnotation: async (key) => {
          await p.adapter.store.removeByKey(key);
          p.refresh();
        },
      }
    : null;
  return { fixes, inbox, setInbox };
}
