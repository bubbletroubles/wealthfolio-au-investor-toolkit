// @vitest-environment jsdom
// Opening a fix (design spec, "Why a figure needs review"): the same buttons in Needs data and in
// a figure's panel, and AU Investor opening on a fix asked for from AU Reports. Synthetic data only.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { defaultSettings, issueKey, type Issue } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import type { AnnotationStore } from '../../store/annotations';
import { Inbox } from '../inbox/InboxTab';
import { IssueActions } from './FixActions';
import { fixesFor, ISSUE_KINDS, severityOf } from './fixes';
import { openInvestorOn } from './sections';
import { renderWith, withFixes } from './test-utils';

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

describe('the buttons that open a fix', () => {
  it('open the fix a Needs data item names', () => {
    const opened = withFixes(<IssueActions issue={noFranking} activity={dividend} />, {
      activities: [dividend],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Fix' }));
    expect(opened).toEqual([{ kind: 'dividend', activityId: dividend.id }]);
  });

  it('on AU Reports, which has no data entry, a question answered in place opens Needs data', () => {
    const opened = withFixes(<IssueActions issue={relatedPayments} />, { reporting: true });
    fireEvent.click(screen.getByRole('button', { name: 'Open in Needs data' }));
    expect(opened).toEqual([{ kind: 'inbox', key: issueKey(relatedPayments) }]);
  });

  it('Needs data marks the item a figure opened it on', () => {
    withFixes(
      <Inbox
        issues={[noFranking, relatedPayments]}
        activities={[dividend]}
        settings={defaultSettings(['acc1'])}
        view={{ code: noFranking.code, focus: issueKey(noFranking) }}
        onView={() => undefined}
        checkedAt={0}
        onRefresh={() => undefined}
      />,
    );
    const marked = document.querySelectorAll('li[aria-current="true"]');
    expect(marked).toHaveLength(1);
    expect(marked[0]!.textContent).toContain('No franking details.');
  });
});

describe('how serious an item is', () => {
  it('is a warning only when a figure is Needs review until it is fixed', () => {
    expect(severityOf('dividend_without_franking')).toBe('warning');
    expect(severityOf('tax_field_inferred')).toBe('info');
    // Saved details for a deleted activity: no figure reads them.
    expect(ISSUE_KINDS.annotation_orphaned.leaves).toBe('none');
    expect(severityOf('annotation_orphaned')).toBe('info');
  });
});

describe('a cost base change with no distributions to share it by', () => {
  const item: Issue = {
    code: 'amit_apportionment_estimated',
    accountId: 'acc1',
    assetId: 'VAS',
    fy: 2026,
    message: '',
  };
  it('opens the statement when that is what says so, else the adjustment in Wealthfolio', () => {
    expect(fixesFor({ ...item, annotationKey: 'k' }, undefined)).toEqual([
      {
        label: 'Open',
        fix: { kind: 'statement', target: { accountId: 'acc1', assetId: 'VAS', fy: 2026 } },
      },
    ]);
    expect(fixesFor({ ...item, activityId: 'a' }, undefined)).toEqual([
      { label: 'Open in Wealthfolio', fix: { kind: 'activity', activityId: 'a' } },
    ]);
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
