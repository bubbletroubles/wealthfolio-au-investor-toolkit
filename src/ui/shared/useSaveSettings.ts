// Saving settings from any screen: one save at a time, each applied to the latest saved settings.
import { useState } from 'react';
import { type Settings, withAccounts } from '../../engine';
import type { DataAdapter } from '../../sdk/adapter';

/** Settings saves run one at a time, so two quick changes can't overwrite each other. */
let settingsQueue: Promise<unknown> = Promise.resolve();

/** Run a write in the settings queue, after any save already waiting. */
export function inSettingsQueue<T>(write: () => Promise<T>): Promise<T> {
  const run = settingsQueue.then(write);
  settingsQueue = run.catch(() => undefined);
  return run;
}

/**
 * Save a change to settings. The change is applied to the latest saved settings,
 * not to the copy this screen was drawn with, which may be a save behind.
 */
export function useSaveSettings(adapter: DataAdapter, settings: Settings, onSaved: () => void) {
  const [error, setError] = useState<string | null>(null);
  /** Resolves true when saved, false (with the error shown) when not. */
  const save = (update: (latest: Settings) => Settings): Promise<boolean> => {
    setError(null);
    const run = inSettingsQueue(async () => {
      const saved = await adapter.store.loadSettings();
      const latest = saved
        ? withAccounts(
            saved,
            settings.accounts.map((a) => a.accountId),
          )
        : settings;
      await adapter.store.saveSettings(update(latest));
    });
    return run.then(
      () => {
        onSaved();
        return true;
      },
      (e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      },
    );
  };
  return { save, error };
}
