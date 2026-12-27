// @vitest-environment jsdom
// Synthetic fixtures only (CLAUDE.md, "Data privacy").
// Settings: backup export and adding a taxpayer.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { addTaxpayer, defaultSettings } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';
import { AnnotationStore, MemoryStore } from '../../store/annotations';
import { DISCLAIMER_VERSION } from '../shared/bits';
import { App } from '../App';
import { finishSetup, openView, renderWith, selected } from '../shared/test-utils'; // also the matchMedia shim, and cleanup after each test

describe('taxpayers (design spec, "Out of scope")', () => {
  it('says foreign tax residents are not supported, and offers no residency to choose', async () => {
    await renderWith([], (s) => s.saveSettings(defaultSettings(['acc1'])));
    await openView('Settings');
    expect(await screen.findByText(/Foreign tax residents are not supported/)).toBeTruthy();
    expect(screen.queryByLabelText('Residency for tax')).toBeNull();
  });
});

describe('backup export', () => {
  it('a cancelled save dialog does not count as a backup', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    await store.saveSettings(defaultSettings(['acc1']));
    let asked = 0;
    const adapter = {
      store,
      load: async () => ({
        accounts: [{ id: 'acc1', name: 'Broker' }],
        activities: [],
        drafts: [],
        shapes: { activityTypes: [], subtypes: [], currencies: [], samples: [] },
        timeZone: 'Australia/Sydney',
        fyStart: '07-01',
      }),
      onPortfolioUpdated: async () => () => undefined,
      saveFile: async () => {
        asked += 1;
        return false;
      },
      log: () => undefined,
    } as unknown as DataAdapter;
    await finishSetup(store);
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <App adapter={adapter} />
      </QueryClientProvider>,
    );
    await openView('Settings');
    fireEvent.click(await screen.findByRole('button', { name: 'Export backup' }));
    await waitFor(() => expect(asked).toBe(1));
    await new Promise((r) => setTimeout(r, 20));
    expect(await store.loadLastBackup()).toBeUndefined();
  });
});

describe('adding a taxpayer', () => {
  it('a failed save keeps the current taxpayer selected', async () => {
    class FailingStore extends AnnotationStore {
      fail = false;
      override async saveSettings(s: Parameters<AnnotationStore['saveSettings']>[0]) {
        if (this.fail) throw new Error('disk full');
        return super.saveSettings(s);
      }
    }
    const store = new FailingStore(new MemoryStore());
    await store.saveAck({ acceptedAt: '2026-01-01T00:00:00Z', textVersion: DISCLAIMER_VERSION });
    // Two already, so the choice is on screen.
    await store.saveSettings(addTaxpayer(defaultSettings(['acc1']), 'Kid').settings);
    await finishSetup(store);
    store.fail = true;
    const adapter = {
      store,
      load: async () => ({
        accounts: [{ id: 'acc1', name: 'Broker' }],
        activities: [],
        drafts: [],
        shapes: { activityTypes: [], subtypes: [], currencies: [], samples: [] },
        timeZone: 'Australia/Sydney',
        fyStart: '07-01',
      }),
      onPortfolioUpdated: async () => () => undefined,
      saveFile: async () => true,
      log: () => undefined,
    } as unknown as DataAdapter;
    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <App adapter={adapter} />
      </QueryClientProvider>,
    );
    await openView('Settings');
    fireEvent.click(await screen.findByRole('button', { name: 'Add taxpayer' }));
    expect(await screen.findByText(/Could not save: disk full/)).toBeTruthy();
    await openView('Summary');
    expect(selected('Taxpayer')).toBe('Me');
  });
});
