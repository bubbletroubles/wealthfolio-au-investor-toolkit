import { describe, expect, it } from 'vitest';
import { defaultSettings } from '../engine/settings';
import { divAnn } from '../engine/test-helpers';
import type { OpeningParcel } from '../engine/types';
import { AnnotationStore, KEYS, MemoryStore, SHARD_LIMIT_BYTES, annotationKey, backupReminderDue, parseBackup } from './annotations';

describe('annotation storage (design spec, "Storage keys")', () => {
  it('saves into an FY shard and records it in the index', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('d1'), 2026);
    expect(kv.data.has(KEYS.shard(2026))).toBe(true);
    expect((await store.readIndex()).shards.map((s) => s.key)).toEqual(['au:v1:ann:fy2026']);
    expect(await store.loadAll()).toHaveLength(1);
  });

  it('keys opening parcels by parcel id so one transfer can carry several', () => {
    const base = { fingerprint: 'fp', status: 'confirmed' as const, updatedAt: '', activityId: 't1', acquired: '2020-01-01', units: 1, costBaseAud: 1 };
    const a: OpeningParcel = { ...base, kind: 'opening_parcel', parcelId: 'op1' };
    const b: OpeningParcel = { ...base, kind: 'opening_parcel', parcelId: 'op2' };
    expect(annotationKey(a)).not.toBe(annotationKey(b));
    expect(annotationKey(divAnn('t1'))).toBe('dividend:t1');
  });

  it('splits a shard over the size limit into numbered parts and loads them all back', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    const big = 'x'.repeat(50_000);
    for (let i = 0; i < 6; i++) await store.save(divAnn(`d${i}`, { notes: big }), 2026);
    const index = await store.readIndex();
    expect(index.shards.length).toBeGreaterThan(1);
    for (const s of index.shards) expect(s.bytes).toBeLessThanOrEqual(SHARD_LIMIT_BYTES);
    expect(await store.loadAll()).toHaveLength(6);
  });

  it('removes stale parts and the index entry when an FY empties', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('d1'), 2026);
    await store.remove('dividend:d1', 2026);
    expect(await store.loadFy(2026)).toEqual({});
    expect((await store.readIndex()).shards).toHaveLength(0);
  });

  it('ignores a corrupt value instead of throwing', async () => {
    const kv = new MemoryStore();
    await kv.set(KEYS.index, '{not json');
    expect(await new AnnotationStore(kv).loadAll()).toEqual([]);
  });
});

describe('backup and restore (design spec, "Integrity": Settings → Export / Import)', () => {
  const seed = async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('d1'), 2026);
    await store.saveSettings(defaultSettings(['account']));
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
    expect(await target.loadSettings()).toEqual(defaultSettings(['account']));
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
    expect((await store.loadAll()).map((a) => ('activityId' in a ? a.activityId : ''))).toEqual(['d1']);
  });

  it('rejects a file that is not a backup, or has foreign keys, before writing anything', async () => {
    const { kv, store } = await seed();
    const snapshot = new Map(kv.data);
    await expect(store.importBackup('{"hello":1}')).rejects.toThrow('Not an Australian Tax Tracker backup');
    await expect(
      store.importBackup(JSON.stringify({ format: 'au-tax-tracker-backup', version: 1, exportedAt: '', values: { other: 1 } })),
    ).rejects.toThrow('does not own');
    await expect(store.importBackup('not json')).rejects.toThrow('not valid JSON');
    expect(kv.data).toEqual(snapshot);
  });

  it('rejects a backup whose index points at a missing shard', async () => {
    const { store } = await seed();
    const backup = await store.exportBackup();
    delete backup.values[KEYS.shard(2026)];
    await expect(store.importBackup(JSON.stringify(backup))).rejects.toThrow('missing from the file');
  });
});

describe('removeByKey', () => {
  it('deletes an annotation without knowing its FY (orphans)', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('d1'), 2024);
    await store.save(divAnn('d2'), 2026);
    await store.removeByKey('dividend:d1');
    expect((await store.loadAll()).map((a) => ('activityId' in a ? a.activityId : ''))).toEqual(['d2']);
    expect(await store.loadFy(2024)).toEqual({});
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

describe('one copy per key across year shards (design spec, "Storage keys")', () => {
  it('re-saving details after the activity moved to another year leaves no old copy', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.save({ ...divAnn('a1'), updatedAt: '2026-01-01T00:00:00Z', frankingCreditAud: 1 }, 2026);
    await store.save({ ...divAnn('a1'), updatedAt: '2026-02-01T00:00:00Z', frankingCreditAud: 2 }, 2025);
    const all = await store.loadAll();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ frankingCreditAud: 2 });
    expect(Object.keys(await store.loadFy(2026))).toHaveLength(0);
  });

  it('remove deletes the details whichever year holds them', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.save(divAnn('a1'), 2026);
    await store.remove(annotationKey(divAnn('a1')), 2025);
    expect(await store.loadAll()).toHaveLength(0);
  });

  it('copies left by an older version: the newest wins', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save({ ...divAnn('x'), updatedAt: '2026-03-01T00:00:00Z', frankingCreditAud: 3 }, 2026);
    // Simulate an old duplicate written directly into another shard.
    await kv.set(KEYS.shard(2025), JSON.stringify({
      'dividend:x': divAnn('x', { updatedAt: '2026-01-01T00:00:00Z', frankingCreditAud: 1 }),
    }));
    const x = (await store.loadAll()).filter((a) => 'activityId' in a && a.activityId === 'x');
    expect(x).toHaveLength(1);
    expect(x[0]).toMatchObject({ frankingCreditAud: 3 });
  });
});

describe('storage survives a stale or broken index and failed writes', () => {
  it('a year missing from the index (e.g. lost in a device sync) is still found, and the next save keeps it', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('old'), 2025);
    await store.save(divAnn('other'), 2026);
    // Another device's index wins the sync and lists only FY2026.
    const index = JSON.parse((await kv.get(KEYS.index))!);
    index.shards = index.shards.filter((s: { fy: number }) => s.fy === 2026);
    await kv.set(KEYS.index, JSON.stringify(index));
    expect((await store.loadAll()).length).toBe(2);
    await store.save(divAnn('new'), 2025);
    expect(Object.keys(await store.loadFy(2025)).sort()).toEqual(['dividend:new', 'dividend:old']);
  });

  it('a backup exported with a dangling index entry restores', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('a'), 2026);
    const index = JSON.parse((await kv.get(KEYS.index))!);
    index.shards.push({ key: KEYS.shard(2024), fy: 2024, bytes: 10 });
    await kv.set(KEYS.index, JSON.stringify(index));
    const backup = await store.exportBackup();
    const restored = new AnnotationStore(new MemoryStore());
    await restored.importBackup(JSON.stringify(backup));
    expect((await restored.loadAll()).length).toBe(1);
  });

  it('a backup with a damaged index or defaults is refused before anything is overwritten', () => {
    const file = (values: Record<string, unknown>) => JSON.stringify({ format: 'au-tax-tracker-backup', version: 1, values });
    expect(() => parseBackup(file({ [KEYS.index]: null }))).toThrow(/damaged/);
    expect(() => parseBackup(file({ [KEYS.assetDefaults]: 'x' }))).toThrow(/damaged/);
    expect(() => parseBackup(file({ [KEYS.index]: { version: 1 } }))).toThrow(/damaged/);
  });

  it('if writing the new copy fails, the old copy in the other year is kept', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('a'), 2026);
    const failing = new AnnotationStore({
      get: (k) => kv.get(k),
      delete: (k) => kv.delete(k),
      set: async (k, v) => {
        if (k === KEYS.shard(2025)) throw new Error('write failed');
        return kv.set(k, v);
      },
    });
    await expect(failing.save(divAnn('a'), 2025)).rejects.toThrow();
    expect((await store.loadAll()).length).toBe(1);
  });

  it.each(['second staged shard', 'index', 'generation pointer'])('preserves the entire previous generation if writing the %s fails', async (failure) => {
    const kv = new MemoryStore();
    let fail = false;
    let writes = 0;
    const reader = new AnnotationStore(kv);
    let visibleDuringWrite: Awaited<ReturnType<AnnotationStore['loadAll']>> | undefined;
    const store = new AnnotationStore({
      get: (key) => kv.get(key),
      delete: (key) => kv.delete(key),
      set: async (key, value) => {
        const failingWrite = ++writes === 2 && failure === 'second staged shard'
          || key === KEYS.index && failure === 'index'
          || key === KEYS.shard(2026) && failure === 'generation pointer';
        if (fail && failingWrite) {
          visibleDuringWrite = await reader.loadAll();
          throw new Error('disk full');
        }
        await kv.set(key, value);
      },
    });
    const notes = 'x'.repeat(110_000);
    const a = divAnn('a', { notes });
    const b = divAnn('b', { notes });
    await store.save(a, 2026);
    await store.save(b, 2026);
    const replacement = { ...a, frankingCreditAud: 42 };
    writes = 0;
    fail = true;
    await expect(store.save(replacement, 2026)).rejects.toThrow('disk full');
    expect(visibleDuringWrite).toEqual([a, b]);
    expect(await reader.loadAll()).toEqual([a, b]);
    fail = false;
    await store.save(replacement, 2026);
    expect(await reader.loadAll()).toEqual([replacement, b]);
  });

  it('two quick changes to one holding are both kept', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
    await Promise.all([store.updateAssetDefaults('CO', { registry: 'computershare' }), store.updateAssetDefaults('CO', { frankingPct: 1 })]);
    expect((await store.loadAssetDefaults())[0]).toMatchObject({ registry: 'computershare', frankingPct: 1 });
  });
});

describe('backup validation and shard discovery', () => {
  const file = (values: Record<string, unknown>) => JSON.stringify({ format: 'au-tax-tracker-backup', version: 1, values });

  it('a backup with a damaged record is refused before anything is overwritten', () => {
    expect(() => parseBackup(file({ [KEYS.shard(2026)]: { 'dividend:x': null } }))).toThrow(/damaged record/);
    expect(() => parseBackup(file({ [KEYS.settings]: { taxpayers: 'x' } }))).toThrow(/damaged/);
    expect(() => parseBackup(file({ [KEYS.assetDefaults]: { CBA: null } }))).toThrow(/damaged record/);
  });

  it.each([
    ['null duplicate', KEYS.shard(2026), { 'dividend:x': null }],
    ['invalid update timestamp', KEYS.shard(2026), { 'dividend:x': divAnn('x', { updatedAt: {} as string }) }],
    ['invalid statement payments', KEYS.shard(2026), { 'distribution:a:b:2026': {
      kind: 'distribution', status: 'confirmed', updatedAt: '', accountId: 'a', assetId: 'b', fy: 2026,
      labels: {}, capitalGains: { discountedShownAs: 'grossed_up' }, cash: {}, amit: {}, payments: [null],
    } }],
    ['invalid taxpayer', KEYS.settings, { ...defaultSettings([]), taxpayers: [null] }],
    ['invalid CPI table', KEYS.settings, { ...defaultSettings([]), cpi: { source: 'manual', table: [{ quarter: '2026-Q1', index: '123' }] } }],
    ['invalid holding conventions', KEYS.assetDefaults, { CBA: { assetId: 'CBA', structure: 'ordinary_share', ammaConventions: { l20EIncludesNzCredit: 'yes' } } }],
  ])('rejects %s before writing any values', async (_name, key, value) => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('original'), 2024);
    const before = new Map(kv.data);
    await expect(store.importBackup(file({
      [KEYS.shard(2025)]: { 'dividend:x': divAnn('x') }, [key]: value,
    }))).rejects.toThrow(/damaged/);
    expect(kv.data).toEqual(before);
    expect(await store.loadAll()).toEqual([divAnn('original')]);
  });

  it('a part the index lists is read even when an earlier part is missing (sync order)', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await kv.set(KEYS.shard(2026, 2), JSON.stringify({ 'dividend:b': divAnn('b') }));
    await kv.set(KEYS.index, JSON.stringify({ version: 1, shards: [{ key: KEYS.shard(2026, 2), fy: 2026, bytes: 10 }] }));
    expect((await store.loadAll()).map((a) => ('activityId' in a ? a.activityId : ''))).toEqual(['b']);
  });
});

describe('shard keys', () => {
  it('a backup whose index lists another key as saved details is refused', () => {
    const file = JSON.stringify({
      format: 'au-tax-tracker-backup',
      version: 1,
      values: { [KEYS.settings]: defaultSettings([]), [KEYS.index]: { version: 1, shards: [{ key: KEYS.settings, fy: 2026, bytes: 1 }] } },
    });
    expect(() => parseBackup(file)).toThrow(/not saved details/);
  });

  it('an index entry that is not a shard key is ignored when loading', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await kv.set(KEYS.settings, JSON.stringify({ taxpayers: [], accounts: [] }));
    await kv.set(KEYS.index, JSON.stringify({ version: 1, shards: [{ key: KEYS.settings, fy: 2026, bytes: 1 }] }));
    expect(await store.loadAll()).toEqual([]);
  });
});
