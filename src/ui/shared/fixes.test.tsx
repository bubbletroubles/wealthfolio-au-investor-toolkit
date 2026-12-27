// @vitest-environment jsdom
// Opening a fix (design spec, "Why a figure needs review"): the same buttons in Needs data and in
// a figure's panel, over the screen it was opened from. Synthetic data only.
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { defaultSettings, issueKey, type Issue } from '../../engine';
import { act as activity } from '../../engine/test-helpers';
import { Inbox } from '../inbox/InboxTab';
import { IssueActions } from './FixActions';
import { fixesFor, ISSUE_KINDS, severityOf } from './fixes';
import { withFixes } from './test-utils';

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
