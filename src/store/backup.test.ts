// Backup export, restore and validation, and the backup reminder (design spec, "Integrity").
// Synthetic fixtures only.
import { describe, expect, it } from 'vitest';
import { divAnn, settings } from '../engine/test-helpers';
import { AnnotationStore, KEYS, MemoryStore, backupReminderDue, parseBackup } from './annotations';

describe('backup and restore (design spec, "Integrity": Settings → Export / Import)', () => {
  const seed = async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('d1'), 2026);
    await store.saveAssetDefaults({ assetId: 'VAS', structure: 'etf_amit' });
    await store.saveAck({ acceptedAt: '2026-11-29T00:00:00Z', textVersion: 1 });
    return { kv, store };
  };

  it('round-trips every key into an empty store', async () => {
    const { store } = await seed();
    const backup = await store.exportBackup(new Date('2026-11-29T00:00:00Z'));
    const target = new AnnotationStore(new MemoryStore());
    await target.importBackup(JSON.stringify(backup));
    expect(await target.loadAll()).toHaveLength(1);
    expect(await target.loadAssetDefaults()).toEqual([{ assetId: 'VAS', structure: 'etf_amit' }]);
    expect((await target.loadAck())?.textVersion).toBe(1);
  });

  it('restoring removes keys the backup does not have', async () => {
    const { store: source } = await seed();
    const backup = await source.exportBackup();
    const { kv, store } = await seed();
    await store.save(divAnn('d2'), 2025);
    await store.importBackup(JSON.stringify(backup));
    expect(kv.data.has(KEYS.shard(2025))).toBe(false);
    expect((await store.loadAll()).map((a) => ('activityId' in a ? a.activityId : ''))).toEqual([
      'd1',
    ]);
  });

  it('writes settings (and their locks) last, so a restore that stops part way keeps the old ones', async () => {
    const { store: source } = await seed();
    await source.saveSettings(
      settings({ carriedLosses: [{ taxpayerId: 'me', fy: 2025, amountAud: 9 }] }),
    );
    const backup = await source.exportBackup();
    const { kv } = await seed();
    await new AnnotationStore(kv).saveSettings(settings());
    const written: string[] = [];
    const failing = new AnnotationStore({
      get: (k) => kv.get(k),
      delete: (k) => kv.delete(k),
      set: async (k, v) => {
        written.push(k);
        if (k === KEYS.assetDefaults) throw new Error('write failed');
        return kv.set(k, v);
      },
    });
    await expect(failing.importBackup(JSON.stringify(backup))).rejects.toThrow();
    expect((await new AnnotationStore(kv).loadSettings())?.carriedLosses).toEqual([]);
    // And a complete restore writes them, as the last key.
    const order: string[] = [];
    const ok = new AnnotationStore({
      get: (k) => kv.get(k),
      delete: (k) => kv.delete(k),
      set: async (k, v) => {
        order.push(k);
        return kv.set(k, v);
      },
    });
    await ok.importBackup(JSON.stringify(backup));
    expect(order.at(-1)).toBe(KEYS.settings);
    expect((await ok.loadSettings())?.carriedLosses).toHaveLength(1);
  });

  it('rejects a file that is not a backup, or has foreign keys, before writing anything', async () => {
    const { kv, store } = await seed();
    const snapshot = new Map(kv.data);
    await expect(store.importBackup('{"hello":1}')).rejects.toThrow(
      'Not an Australian Investor Toolkit backup',
    );
    await expect(
      store.importBackup(
        JSON.stringify({
          format: 'au-investor-toolkit-backup',
          version: 1,
          exportedAt: '',
          values: { other: 1 },
        }),
      ),
    ).rejects.toThrow('does not own');
    await expect(store.importBackup('not json')).rejects.toThrow('not valid JSON');
    expect(kv.data).toEqual(snapshot);
  });

  it('rejects a backup whose index points at a missing shard', async () => {
    const { store } = await seed();
    const backup = await store.exportBackup();
    delete backup.values[KEYS.shard(2026)];
    await expect(store.importBackup(JSON.stringify(backup))).rejects.toThrow(
      'missing from the file',
    );
  });
});

describe('backup reminder (design spec, "Integrity": every 30 days)', () => {
  const now = new Date('2026-11-29T00:00:00Z');
  it('not shown before anything is saved', () => {
    expect(backupReminderDue(undefined, false, now)).toBe(false);
  });
  it('shown when details are saved and never exported', () => {
    expect(backupReminderDue(undefined, true, now)).toBe(true);
  });
  it('quiet for 30 days after an export, shown after', () => {
    expect(backupReminderDue('2026-10-30T00:00:00Z', true, now)).toBe(false); // 30 days
    expect(backupReminderDue('2026-10-29T00:00:00Z', true, now)).toBe(true); // 31 days
  });
  it('the last-export date is not part of the backup', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveLastBackup('2026-11-01T00:00:00Z');
    const b = await store.exportBackup();
    expect(Object.keys(b.values)).not.toContain(KEYS.lastBackup);
  });
});

describe('backup validation and shard discovery', () => {
  const file = (values: Record<string, unknown>) =>
    JSON.stringify({ format: 'au-investor-toolkit-backup', version: 1, values });

  it('a backup with a damaged record is refused before anything is overwritten', () => {
    expect(() => parseBackup(file({ [KEYS.shard(2026)]: { 'dividend:x': null } }))).toThrow(
      /damaged record/,
    );
    expect(() => parseBackup(file({ [KEYS.settings]: { taxpayers: 'x' } }))).toThrow(/damaged/);
    expect(() => parseBackup(file({ [KEYS.assetDefaults]: { CBA: null } }))).toThrow(
      /damaged record/,
    );
  });

  it('accepts a dividend saved with its other part, and rejects one that names none', () => {
    const file = (pairedWith: unknown) =>
      JSON.stringify({
        format: 'au-investor-toolkit-backup',
        version: 1,
        exportedAt: '2026-08-01T00:00:00Z',
        values: {
          [KEYS.index]: { shards: [{ key: KEYS.shard(2026), fy: 2026 }] },
          [KEYS.shard(2026)]: { 'dividend:cash': { ...divAnn('cash'), pairedWith } },
        },
      });
    expect(() => parseBackup(file({ activityId: 'drip', fingerprint: 'v2:1' }))).not.toThrow();
    expect(() => parseBackup(file({ fingerprint: 'v2:1' }))).toThrow();
    expect(() => parseBackup(file('drip'))).toThrow();
  });

  it('a part the index lists is read even when an earlier part is missing (sync order)', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await kv.set(KEYS.shard(2026, 2), JSON.stringify({ 'dividend:b': divAnn('b') }));
    await kv.set(
      KEYS.index,
      JSON.stringify({ version: 1, shards: [{ key: KEYS.shard(2026, 2), fy: 2026, bytes: 10 }] }),
    );
    expect((await store.loadAll()).map((a) => ('activityId' in a ? a.activityId : ''))).toEqual([
      'b',
    ]);
  });
});

describe('backup validation of nested fields', () => {
  const file = (values: Record<string, unknown>) =>
    JSON.stringify({ format: 'au-investor-toolkit-backup', version: 1, values });
  const goodSettings = {
    taxpayers: [{ id: 'me', name: 'Me', entity: 'individual' }],
    accounts: [{ accountId: 'a', taxpayerId: 'me', ownershipPct: 100 }],
    carriedLosses: [],
  };

  it('rejects settings lists holding something other than records', () => {
    expect(() =>
      parseBackup(file({ [KEYS.settings]: { ...goodSettings, accounts: [null] } })),
    ).toThrow(/damaged/);
    expect(() =>
      parseBackup(file({ [KEYS.settings]: { ...goodSettings, taxpayers: [{ name: 'No id' }] } })),
    ).toThrow(/damaged/);
  });

  it('accepts a foreign tax claim, and rejects a negative amount or two for the same year (s 770-75(2))', () => {
    const ok = { taxpayerId: 'me', fy: 2026, claimAud: 0, taxPaidAud: 1500 };
    const withClaim = (c: object) =>
      parseBackup(file({ [KEYS.settings]: { ...goodSettings, foreignTaxClaim: [c] } }));
    expect(() => withClaim(ok)).not.toThrow();
    expect(() => withClaim({ ...ok, claimAud: -100 })).toThrow(/damaged/);
    expect(() => withClaim({ ...ok, taxPaidAud: -1 })).toThrow(/damaged/);
    expect(() => withClaim({ taxpayerId: 'me', fy: 2026, claimAud: 1000 })).toThrow(/damaged/);
    // Two answers for one year would leave 20O to the order of the list.
    expect(() =>
      parseBackup(
        file({
          [KEYS.settings]: {
            ...goodSettings,
            foreignTaxClaim: [ok, { ...ok, claimAud: 1000 }],
          },
        }),
      ),
    ).toThrow(/damaged/);
    expect(() =>
      parseBackup(
        file({ [KEYS.settings]: { ...goodSettings, foreignTaxClaim: [ok, { ...ok, fy: 2025 }] } }),
      ),
    ).not.toThrow();
  });

  it('accepts default matching methods, and rejects an unknown method or a bad date', () => {
    const ok = { taxpayerId: 'me', method: 'lifo', from: '2026-12-01' };
    expect(() =>
      parseBackup(file({ [KEYS.settings]: { ...goodSettings, matchingDefaults: [ok] } })),
    ).not.toThrow();
    expect(() =>
      parseBackup(
        file({
          [KEYS.settings]: { ...goodSettings, matchingDefaults: [{ ...ok, method: 'average' }] },
        }),
      ),
    ).toThrow(/damaged/);
    expect(() =>
      parseBackup(
        file({
          [KEYS.settings]: { ...goodSettings, matchingDefaults: [{ ...ok, from: 'today' }] },
        }),
      ),
    ).toThrow(/damaged/);
  });

  it('accepts locks and unlocks of past sales, and rejects a lock with a bad date', () => {
    const lock = {
      taxpayerId: 'me',
      through: '2025-06-30',
      at: '2026-12-21T00:00:00Z',
      holdings: [{ assetId: 'VAS', hash: 'abc' }],
    };
    const unlock = { ...lock, through: null, holdings: [] };
    expect(() =>
      parseBackup(file({ [KEYS.settings]: { ...goodSettings, matchingLocks: [lock, unlock] } })),
    ).not.toThrow();
    expect(() =>
      parseBackup(
        file({
          [KEYS.settings]: { ...goodSettings, matchingLocks: [{ ...lock, through: 'June' }] },
        }),
      ),
    ).toThrow(/damaged/);
    const withSales = { ...lock, sales: [{ assetId: 'VAS', hash: 'def', fys: [2025] }] };
    expect(() =>
      parseBackup(file({ [KEYS.settings]: { ...goodSettings, matchingLocks: [withSales] } })),
    ).not.toThrow();
    expect(() =>
      parseBackup(
        file({
          [KEYS.settings]: { ...goodSettings, matchingLocks: [{ ...lock, sales: [{ hash: 1 }] }] },
        }),
      ),
    ).toThrow(/damaged/);
  });

  it('accepts a backup with the methods older versions kept for a moved account, now unused', () => {
    const kept = { accountId: 'a', method: 'lifo', from: '0001-01-01', until: '2026-12-02' };
    expect(() =>
      parseBackup(file({ [KEYS.settings]: { ...goodSettings, accountMatching: [kept] } })),
    ).not.toThrow();
  });

  it('accepts the accounts whose owner was confirmed, or none (from an older version), and rejects a damaged list', () => {
    const restore = (confirmedAccounts?: unknown) => () =>
      parseBackup(file({ [KEYS.settings]: { ...goodSettings, confirmedAccounts } }));
    expect(restore(['a'])).not.toThrow();
    expect(restore()).not.toThrow();
    expect(restore([1])).toThrow(/damaged/);
    expect(restore('a')).toThrow(/damaged/);
  });

  it('accepts a holding’s own method, and rejects an unknown one or one with no holding', () => {
    const own = { taxpayerId: 'default', assetId: 'VAS', method: 'lifo', from: '2026-01-01' };
    const restore = (m: object) => () =>
      parseBackup(file({ [KEYS.settings]: { ...goodSettings, holdingMatching: [m] } }));
    expect(restore(own)).not.toThrow();
    expect(restore({ ...own, accountId: 'a', method: 'default' })).not.toThrow();
    expect(restore({ ...own, method: 'average' })).toThrow(/damaged/);
    expect(restore({ ...own, assetId: undefined })).toThrow(/damaged/);
  });

  it('a sale’s parcel choice needs its parcels list, and a known method if it has one', () => {
    const sel = {
      kind: 'parcel_selection',
      activityId: 's1',
      fingerprint: 'fp',
      status: 'confirmed',
      updatedAt: '',
    };
    expect(() =>
      parseBackup(
        file({
          [KEYS.shard(2026)]: {
            'parcel_selection:s1': { ...sel, method: 'minimise_cgt', picks: [] },
          },
        }),
      ),
    ).not.toThrow();
    expect(() =>
      parseBackup(
        file({
          [KEYS.shard(2026)]: {
            'parcel_selection:s1': { ...sel, picks: [{ parcelId: 'p1', units: 5 }] },
          },
        }),
      ),
    ).not.toThrow();
    expect(() => parseBackup(file({ [KEYS.shard(2026)]: { 'parcel_selection:s1': sel } }))).toThrow(
      /damaged record/,
    );
    expect(() =>
      parseBackup(
        file({
          [KEYS.shard(2026)]: { 'parcel_selection:s1': { ...sel, method: 'average', picks: [] } },
        }),
      ),
    ).toThrow(/damaged record/);
  });

  it('rejects saved details missing the fields they are read by', () => {
    expect(() =>
      parseBackup(file({ [KEYS.shard(2026)]: { 'dividend:x': { kind: 'dividend' } } })),
    ).toThrow(/damaged record/);
    expect(() => parseBackup(file({ [KEYS.assetDefaults]: { CBA: { assetId: 'CBA' } } }))).toThrow(
      /damaged record/,
    );
  });

  it('accepts a backup the add-on exported', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveSettings({ ...goodSettings, schemaVersion: 1 } as never);
    await store.saveAssetDefaults({ assetId: 'CBA', structure: 'ordinary_share' });
    await store.save(divAnn('a'), 2026);
    await store.save(
      {
        kind: 'transition_snapshot',
        assetId: 'CBA',
        valuePerUnitAud: 150,
        valuationSource: 'quote',
        priceDate: '2027-06-30',
        status: 'confirmed',
        updatedAt: '2027-07-01T00:00:00Z',
      },
      2027,
    );
    const exported = await store.exportBackup();
    expect(() => parseBackup(JSON.stringify(exported))).not.toThrow();
  });

  it('rejects a 30 June 2027 value missing its price', () => {
    expect(() =>
      parseBackup(
        file({
          [KEYS.shard(2027)]: {
            'transition_snapshot:CBA': { kind: 'transition_snapshot', assetId: 'CBA' },
          },
        }),
      ),
    ).toThrow(/damaged record/);
  });

  it('a refused backup leaves saved data unchanged', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.save(divAnn('keep'), 2026);
    await store.saveAssetDefaults({ assetId: 'CBA', structure: 'ordinary_share' });
    await expect(
      store.importBackup(file({ [KEYS.settings]: { ...goodSettings, accounts: [null] } })),
    ).rejects.toThrow();
    expect((await store.loadAll()).length).toBe(1);
    expect((await store.loadAssetDefaults()).length).toBe(1);
  });
});
