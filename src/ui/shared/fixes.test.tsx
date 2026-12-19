// @vitest-environment jsdom
// Opening a fix (design spec, "Why a figure needs review"): the same buttons in Needs data and in
// a figure's panel, and AU Investor opening on a fix asked for from AU Reports. Synthetic data only.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { defaultSettings, issueKey, type Issue } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import type { DataAdapter } from '../../sdk/adapter';
import type { AnnotationStore } from '../../store/annotations';
import { Inbox } from '../inbox/InboxTab';
import { FixProvider, IssueActions, type FixContextValue } from './FixActions';
import type { Fix } from './fixes';
import { openInvestorOn } from './sections';
import { renderWith } from './test-utils';

const dividend = activity({
  type: 'DIVIDEND',
  date: '2025-10-15',
  assetId: 'CO',
  symbol: 'CO',
  amount: 12,
});
const noFranking: Issue = {
  code: 'dividend_without_franking',
  activityId: dividend.id,
  message: 'No franking details.',
};
const relatedPayments: Issue = {
  code: 'related_payments_undeclared',
  taxpayerId: 'default',
  fy: 2026,
  message: 'No answer on related payments.',
};

function withFixes(ui: React.ReactNode, reporting: boolean) {
  const opened: Fix[] = [];
  const value: FixContextValue = {
    adapter: {} as DataAdapter,
    settings: defaultSettings(['acc1']),
    statements: [],
    accounts: [{ id: 'acc1', name: 'Broker' }],
    postDirectly: false,
    onRefresh: () => undefined,
    open: (fix) => void opened.push(fix),
    deleteAnnotation: () => undefined,
    reporting,
  };
  render(<FixProvider value={value}>{ui}</FixProvider>);
  return opened;
}

describe('the buttons that open a fix', () => {
  it('open the fix a Needs data item names', () => {
    const opened = withFixes(<IssueActions issue={noFranking} activity={dividend} />, false);
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }));
    expect(opened).toEqual([{ kind: 'dividend', activityId: dividend.id }]);
  });

  it('on AU Reports, which has no data entry, a question answered in place opens Needs data', () => {
    const opened = withFixes(<IssueActions issue={relatedPayments} />, true);
    fireEvent.click(screen.getByRole('button', { name: 'Open in Needs data' }));
    expect(opened).toEqual([{ kind: 'inbox', key: issueKey(relatedPayments) }]);
  });

  it('Needs data marks the item a figure opened it on', () => {
    withFixes(
      <Inbox
        issues={[noFranking, relatedPayments]}
        activities={[dividend]}
        settings={defaultSettings(['acc1'])}
        focus={issueKey(noFranking)}
      />,
      false,
    );
    const marked = document.querySelectorAll('tr[aria-current="true"]');
    expect(marked).toHaveLength(1);
    expect(marked[0]!.textContent).toContain('No franking details.');
  });
});

describe('a fix asked for from AU Reports', () => {
  it('AU Investor opens on it once its data has loaded, and only that once', async () => {
    const shares = async (s: AnnotationStore) =>
      s.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
    openInvestorOn({ view: 'income', fix: { kind: 'dividend', activityId: dividend.id } });
    await renderWith([dividend], shares);
    expect(await screen.findByRole('dialog', { name: /^CO · paid/ })).toBeTruthy();
    // Under the sheet, which hides the page from assistive technology while it is open.
    expect(screen.getByRole('tabpanel', { name: 'Income', hidden: true })).toBeTruthy();
    cleanup();
    await renderWith([dividend], shares);
    expect(await screen.findByRole('tabpanel', { name: 'Summary' })).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
