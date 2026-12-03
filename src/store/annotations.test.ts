import { describe, expect, it } from 'vitest';
import { divAnn } from '../engine/test-helpers';
import type { OpeningParcel } from '../engine/types';
import { AnnotationStore, KEYS, MemoryStore, SHARD_LIMIT_BYTES, annotationKey, backupReminderDue, latestOpeningSets, parseBackup } from './annotations';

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
    expect(kv.data.has(KEYS.shard(2026))).toBe(false);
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
    expect((await store.loadAll()).map((a) => ('activityId' in a ? a.activityId : ''))).toEqual(['d1']);
  });

  it('rejects a file that is not a backup, or has foreign keys, before writing anything', async () => {
    const { kv, store } = await seed();
    const snapshot = new Map(kv.data);
    await expect(store.importBackup('{"hello":1}')).rejects.toThrow('Not an Australian Investor Toolkit backup');
    await expect(
      store.importBackup(JSON.stringify({ format: 'au-investor-toolkit-backup', version: 1, exportedAt: '', values: { other: 1 } })),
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
    expect(kv.data.has(KEYS.shard(2024))).toBe(false);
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
    await store.save({ ...divAnn('y'), updatedAt: '2026-01-01T00:00:00Z' }, 2025);
    const key2025 = KEYS.shard(2025);
    const map = JSON.parse((await kv.get(key2025))!);
    map['dividend:x'] = { ...divAnn('x'), updatedAt: '2026-01-01T00:00:00Z', frankingCreditAud: 1 };
    await kv.set(key2025, JSON.stringify(map));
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
    const file = (values: Record<string, unknown>) => JSON.stringify({ format: 'au-investor-toolkit-backup', version: 1, values });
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

  it('two quick changes to one holding are both kept', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveAssetDefaults({ assetId: 'CO', structure: 'ordinary_share' });
    await Promise.all([store.updateAssetDefaults('CO', { registry: 'computershare' }), store.updateAssetDefaults('CO', { frankingPct: 1 })]);
    expect((await store.loadAssetDefaults())[0]).toMatchObject({ registry: 'computershare', frankingPct: 1 });
  });
});

describe('backup validation and shard discovery', () => {
  const file = (values: Record<string, unknown>) => JSON.stringify({ format: 'au-investor-toolkit-backup', version: 1, values });

  it('a backup with a damaged record is refused before anything is overwritten', () => {
    expect(() => parseBackup(file({ [KEYS.shard(2026)]: { 'dividend:x': null } }))).toThrow(/damaged record/);
    expect(() => parseBackup(file({ [KEYS.settings]: { taxpayers: 'x' } }))).toThrow(/damaged/);
    expect(() => parseBackup(file({ [KEYS.assetDefaults]: { CBA: null } }))).toThrow(/damaged record/);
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
      format: 'au-investor-toolkit-backup',
      version: 1,
      values: { [KEYS.settings]: { taxpayers: [], accounts: [], carriedLosses: [] }, [KEYS.index]: { version: 1, shards: [{ key: KEYS.settings, fy: 2026, bytes: 1 }] } },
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

describe('backup validation of nested fields', () => {
  const file = (values: Record<string, unknown>) => JSON.stringify({ format: 'au-investor-toolkit-backup', version: 1, values });
  const goodSettings = { taxpayers: [{ id: 'me', name: 'Me', entity: 'individual' }], accounts: [{ accountId: 'a', taxpayerId: 'me', ownershipPct: 100 }], carriedLosses: [] };

  it('rejects settings lists holding something other than records', () => {
    expect(() => parseBackup(file({ [KEYS.settings]: { ...goodSettings, accounts: [null] } }))).toThrow(/damaged/);
    expect(() => parseBackup(file({ [KEYS.settings]: { ...goodSettings, taxpayers: [{ name: 'No id' }] } }))).toThrow(/damaged/);
  });

  it('accepts default matching methods, and rejects an unknown method or a bad date', () => {
    const ok = { taxpayerId: 'me', method: 'lifo', from: '2026-12-01' };
    expect(() => parseBackup(file({ [KEYS.settings]: { ...goodSettings, matchingDefaults: [ok] } }))).not.toThrow();
    expect(() => parseBackup(file({ [KEYS.settings]: { ...goodSettings, matchingDefaults: [{ ...ok, method: 'average' }] } }))).toThrow(/damaged/);
    expect(() => parseBackup(file({ [KEYS.settings]: { ...goodSettings, matchingDefaults: [{ ...ok, from: 'today' }] } }))).toThrow(/damaged/);
  });

  it('accepts methods kept for a moved account, and rejects a range without an end date', () => {
    const kept = { accountId: 'a', method: 'lifo', from: '0001-01-01', until: '2026-12-02' };
    expect(() => parseBackup(file({ [KEYS.settings]: { ...goodSettings, accountMatching: [kept] } }))).not.toThrow();
    expect(() => parseBackup(file({ [KEYS.settings]: { ...goodSettings, accountMatching: [{ ...kept, until: undefined }] } }))).toThrow(/damaged/);
  });

  it('a sale’s parcel choice needs its parcels list, and a known method if it has one', () => {
    const sel = { kind: 'parcel_selection', activityId: 's1', fingerprint: 'fp', status: 'confirmed', updatedAt: '' };
    expect(() => parseBackup(file({ [KEYS.shard(2026)]: { 'parcel_selection:s1': { ...sel, method: 'minimise_cgt', picks: [] } } }))).not.toThrow();
    expect(() => parseBackup(file({ [KEYS.shard(2026)]: { 'parcel_selection:s1': { ...sel, picks: [{ parcelId: 'p1', units: 5 }] } } }))).not.toThrow();
    expect(() => parseBackup(file({ [KEYS.shard(2026)]: { 'parcel_selection:s1': sel } }))).toThrow(/damaged record/);
    expect(() => parseBackup(file({ [KEYS.shard(2026)]: { 'parcel_selection:s1': { ...sel, method: 'average', picks: [] } } }))).toThrow(/damaged record/);
  });

  it('rejects saved details missing the fields they are read by', () => {
    expect(() => parseBackup(file({ [KEYS.shard(2026)]: { 'dividend:x': { kind: 'dividend' } } }))).toThrow(/damaged record/);
    expect(() => parseBackup(file({ [KEYS.assetDefaults]: { CBA: { assetId: 'CBA' } } }))).toThrow(/damaged record/);
  });

  it('accepts a backup the add-on exported', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.saveSettings({ ...goodSettings, schemaVersion: 1 } as never);
    await store.saveAssetDefaults({ assetId: 'CBA', structure: 'ordinary_share' });
    await store.save(divAnn('a'), 2026);
    await store.save(
      { kind: 'transition_snapshot', assetId: 'CBA', valuePerUnitAud: 150, valuationSource: 'quote', priceDate: '2027-06-30', status: 'confirmed', updatedAt: '2027-07-01T00:00:00Z' },
      2027,
    );
    const exported = await store.exportBackup();
    expect(() => parseBackup(JSON.stringify(exported))).not.toThrow();
  });

  it('rejects a 30 June 2027 value missing its price', () => {
    expect(() => parseBackup(file({ [KEYS.shard(2027)]: { 'transition_snapshot:CBA': { kind: 'transition_snapshot', assetId: 'CBA' } } }))).toThrow(/damaged record/);
  });

  it('a refused backup leaves saved data unchanged', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.save(divAnn('keep'), 2026);
    await store.saveAssetDefaults({ assetId: 'CBA', structure: 'ordinary_share' });
    await expect(store.importBackup(file({ [KEYS.settings]: { ...goodSettings, accounts: [null] } }))).rejects.toThrow();
    expect((await store.loadAll()).length).toBe(1);
    expect((await store.loadAssetDefaults()).length).toBe(1);
  });
});

describe('replacing a transfer’s opening parcels (design spec, "Onboarding existing holdings")', () => {
  const op = (parcelId: string, activityId = 'tin') => ({
    kind: 'opening_parcel' as const,
    activityId,
    fingerprint: 'fp',
    parcelId,
    acquired: '2020-01-01',
    units: 10,
    costBaseAud: 100,
    status: 'confirmed' as const,
    updatedAt: '2026-01-01T00:00:00Z',
  });

  it('leaves exactly the submitted parcels, removing any left by an earlier failed save', async () => {
    const store = new AnnotationStore(new MemoryStore());
    // A, B and C were saved one by one before a save failed; the retry submits only A.
    for (const id of ['op_tin_1', 'op_tin_2', 'op_tin_3']) await store.save(op(id), 2026);
    await store.save(op('op_other_1', 'other'), 2026);
    await store.replaceOpeningParcels('tin', [op('op_tin_1')], 2026);
    const ids = (await store.loadAll()).filter((a) => a.kind === 'opening_parcel').map((a) => (a as { parcelId: string }).parcelId).sort();
    expect(ids).toEqual(['op_other_1', 'op_tin_1']);
  });

  it('also removes copies in another year’s shard', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.save(op('op_tin_1'), 2025);
    await store.replaceOpeningParcels('tin', [op('op_tin_2')], 2026);
    const ids = (await store.loadAll()).filter((a) => a.kind === 'opening_parcel').map((a) => (a as { parcelId: string }).parcelId);
    expect(ids).toEqual(['op_tin_2']);
  });
});

describe('replacing opening parcels when a write fails', () => {
  it('the new set is written first, so a failed save keeps the old set', async () => {
    class FailingStore extends MemoryStore {
      failKey: string | null = null;
      override async set(key: string, value: string) {
        if (key === this.failKey) throw new Error('disk full');
        return super.set(key, value);
      }
    }
    const kv = new FailingStore();
    const store = new AnnotationStore(kv);
    const op = (parcelId: string) => ({
      kind: 'opening_parcel' as const,
      activityId: 'tin',
      fingerprint: 'fp',
      parcelId,
      acquired: '2020-01-01',
      units: 10,
      costBaseAud: 100,
      status: 'confirmed' as const,
      updatedAt: '2026-01-01T00:00:00Z',
    });
    // The old set is in FY2025; the transfer now dates in FY2026, whose write fails.
    await store.save(op('op_tin_1'), 2025);
    await store.save(op('op_tin_2'), 2025);
    kv.failKey = KEYS.shard(2026);
    await expect(store.replaceOpeningParcels('tin', [op('op_tin_1')], 2026)).rejects.toThrow('disk full');
    const left = (await store.loadAll()).filter((a) => a.kind === 'opening_parcel').map((a) => (a as { parcelId: string }).parcelId);
    expect(left.sort()).toEqual(['op_tin_1', 'op_tin_2']);
  });

  it('a failed clean-up of the old year leaves only the new set loaded, never a mix', async () => {
    class FailingStore extends MemoryStore {
      failKey: string | null = null;
      override async set(key: string, value: string) {
        if (key === this.failKey) throw new Error('disk full');
        return super.set(key, value);
      }
      // A shard left empty is deleted rather than written.
      override async delete(key: string) {
        if (key === this.failKey) throw new Error('disk full');
        return super.delete(key);
      }
    }
    const kv = new FailingStore();
    const store = new AnnotationStore(kv);
    const op = (parcelId: string, updatedAt: string, acquired = '2020-01-01') => ({
      kind: 'opening_parcel' as const,
      activityId: 'tin',
      fingerprint: 'fp',
      parcelId,
      acquired,
      units: 10,
      costBaseAud: 100,
      status: 'confirmed' as const,
      updatedAt,
    });
    await store.replaceOpeningParcels('tin', [op('op_tin_1', '2026-01-01T00:00:00Z'), op('op_tin_2', '2026-01-01T00:00:00Z')], 2025);
    // The new set (one parcel, a new date) goes to FY2026; removing the FY2025 copies fails.
    kv.failKey = KEYS.shard(2025);
    await expect(store.replaceOpeningParcels('tin', [op('op_tin_1', '2026-02-01T00:00:00Z', '2019-06-01')], 2026)).rejects.toThrow('disk full');
    const left = (await store.loadAll()).filter((a) => a.kind === 'opening_parcel') as { parcelId: string; acquired: string }[];
    expect(left).toEqual([expect.objectContaining({ parcelId: 'op_tin_1', acquired: '2019-06-01' })]);
  });

  it('a failed delete never brings back an older set hidden behind the latest one', async () => {
    class FailingStore extends MemoryStore {
      failKey: string | null = null;
      override async set(key: string, value: string) {
        if (key === this.failKey) throw new Error('disk full');
        return super.set(key, value);
      }
      override async delete(key: string) {
        if (key === this.failKey) throw new Error('disk full');
        return super.delete(key);
      }
    }
    const kv = new FailingStore();
    const store = new AnnotationStore(kv);
    const op = (parcelId: string, updatedAt: string, acquired: string) => ({
      kind: 'opening_parcel' as const,
      activityId: 'tin',
      fingerprint: 'fp',
      parcelId,
      acquired,
      units: 10,
      costBaseAud: 100,
      status: 'confirmed' as const,
      updatedAt,
    });
    // Set A in FY2025; the transfer moved to FY2026 and set B was saved, but A's clean-up failed.
    await store.replaceOpeningParcels('tin', [op('op_tin_1', '2026-01-01T00:00:00Z', '2018-01-01')], 2025);
    kv.failKey = KEYS.shard(2025);
    await expect(store.replaceOpeningParcels('tin', [op('op_tin_2', '2026-02-01T00:00:00Z', '2019-06-01')], 2026)).rejects.toThrow('disk full');
    // Now Delete parcels, and FY2025 fails again.
    await expect(store.replaceOpeningParcels('tin', [], 2026)).rejects.toThrow('disk full');
    const left = (await store.loadAll()).filter((a) => a.kind === 'opening_parcel') as { parcelId: string }[];
    expect(left.map((p) => p.parcelId)).toEqual(['op_tin_2']);
    // Once the write works, the delete clears every copy.
    kv.failKey = null;
    await store.replaceOpeningParcels('tin', [], 2026);
    expect((await store.loadAll()).filter((a) => a.kind === 'opening_parcel')).toEqual([]);
  });

  it('a failed delete clears the year with the newest set last, even when that isn’t the transfer’s year', async () => {
    class FailingStore extends MemoryStore {
      failKey: string | null = null;
      override async set(key: string, value: string) {
        if (key === this.failKey) throw new Error('disk full');
        return super.set(key, value);
      }
      override async delete(key: string) {
        if (key === this.failKey) throw new Error('disk full');
        return super.delete(key);
      }
    }
    const kv = new FailingStore();
    const store = new AnnotationStore(kv);
    const op = (parcelId: string, updatedAt: string) => ({
      kind: 'opening_parcel' as const,
      activityId: 'tin',
      fingerprint: 'fp',
      parcelId,
      acquired: '2020-01-01',
      units: 10,
      costBaseAud: 100,
      status: 'confirmed' as const,
      updatedAt,
    });
    // Set A in FY2026; the transfer moved to FY2025 and set B was saved there, but A's clean-up failed.
    await store.replaceOpeningParcels('tin', [op('op_tin_a', '2026-01-01T00:00:00Z')], 2026);
    kv.failKey = KEYS.shard(2026);
    await expect(store.replaceOpeningParcels('tin', [op('op_tin_b', '2026-02-01T00:00:00Z')], 2025)).rejects.toThrow('disk full');
    // The transfer moved back to FY2026 and the user deletes; FY2026 fails again.
    await expect(store.replaceOpeningParcels('tin', [], 2026)).rejects.toThrow('disk full');
    const left = (await store.loadAll()).filter((a) => a.kind === 'opening_parcel') as { parcelId: string }[];
    expect(left.map((p) => p.parcelId)).toEqual(['op_tin_b']);
  });

  it('every transfer keeps its own latest set (latestOpeningSets)', () => {
    const op = (activityId: string, parcelId: string, updatedAt: string) =>
      ({ kind: 'opening_parcel', activityId, fingerprint: 'fp', parcelId, acquired: '2020-01-01', units: 1, costBaseAud: 1, status: 'confirmed', updatedAt }) as const;
    const kept = latestOpeningSets([op('a', 'a1', '2026-01-01'), op('a', 'a2', '2026-02-01'), op('b', 'b1', '2025-01-01')]);
    expect(kept.map((x) => (x as { parcelId: string }).parcelId).sort()).toEqual(['a2', 'b1']);
  });
});
