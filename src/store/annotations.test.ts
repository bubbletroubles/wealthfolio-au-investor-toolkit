import { describe, expect, it } from 'vitest';
import { divAnn } from '../engine/test-helpers';
import type { Annotation, OpeningParcel } from '../engine/types';
import {
  AnnotationStore,
  KEYS,
  MemoryStore,
  SHARD_LIMIT_BYTES,
  annotationKey,
  latestOpeningSets,
  parseBackup,
} from './annotations';

describe('annotation storage (design spec, "Storage keys")', () => {
  it('updateDividend changes the details as stored now, wherever they are, keeping the rest', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.save(divAnn('d1', { notes: 'Old' }), 2025);
    const both = [
      store.save(divAnn('d1', { notes: 'Newer' }), 2025),
      store.updateDividend('d1', 2026, (saved) => ({ ...saved!, recordDate: '2025-10-01' })),
    ];
    await Promise.all(both);
    expect(await store.loadAll()).toEqual([
      expect.objectContaining({ notes: 'Newer', recordDate: '2025-10-01' }),
    ]);
    expect(await store.loadFy(2025)).toEqual({});
  });

  it.each([
    ['longer', 'n'.repeat(2000), 'n'.repeat(9000)],
    ['shorter', 'n'.repeat(9000), ''],
  ])(
    'keeps every other payment’s details when one gets %s and a write fails',
    async (change, from, to) => {
      for (const part of [1, 2]) {
        const kv = new MemoryStore();
        const store = new AnnotationStore(kv);
        await store.save(divAnn('first', { notes: from }), 2026);
        const notes = 'n'.repeat(2000);
        for (let i = 0; i * notes.length < SHARD_LIMIT_BYTES * 1.5; i++)
          await store.save(divAnn(`p${i}`, { notes }), 2026);
        const saved = async () =>
          Object.fromEntries((await store.loadAll()).map((a) => [annotationKey(a), a]));
        const { 'dividend:first': _, ...others } = await saved();
        const inPart2 = async () => Object.keys(JSON.parse((await kv.get(KEYS.shard(2026, 2)))!));
        const was = await inPart2();
        const write = kv.set.bind(kv);
        kv.set = async (key, value) => {
          if (key === KEYS.shard(2026, part)) throw new Error('disk full');
          await write(key, value);
        };
        const saving = () => store.save(divAnn('first', { notes: to }), 2026);
        await expect(saving()).rejects.toThrow('disk full');
        expect(await saved()).toMatchObject(others);
        kv.set = write;
        await saving();
        expect(await saved()).toEqual({
          ...others,
          'dividend:first': divAnn('first', { notes: to }),
        });
        // Only a part that is too big sends any on to the next.
        if (change === 'longer') expect((await inPart2()).length).toBeGreaterThan(was.length);
        else expect(await inPart2()).toEqual(was);
      }
    },
  );

  it('with an older copy left in a later part, saving another payment keeps the newest', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    const newer = divAnn('d1', { notes: 'Newer', updatedAt: '2026-02-01T00:00:00Z' });
    const older = divAnn('d1', { notes: 'Older', updatedAt: '2026-01-01T00:00:00Z' });
    await kv.set(KEYS.shard(2026), JSON.stringify({ 'dividend:d1': newer }));
    await kv.set(KEYS.shard(2026, 2), JSON.stringify({ 'dividend:d1': older }));
    await store.save(divAnn('d2'), 2026);
    expect(await store.loadAll()).toContainEqual(newer);
    expect(Object.keys(JSON.parse((await kv.get(KEYS.shard(2026)))!))).toEqual([]);
  });

  it('saves into an FY shard and records it in the index', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('d1'), 2026);
    expect(kv.data.has(KEYS.shard(2026))).toBe(true);
    expect((await store.readIndex()).shards.map((s) => s.key)).toEqual(['au:v1:ann:fy2026']);
    expect(await store.loadAll()).toHaveLength(1);
  });

  it('keys opening parcels by parcel id so one transfer can carry several', () => {
    const base = {
      fingerprint: 'fp',
      status: 'confirmed' as const,
      updatedAt: '',
      activityId: 't1',
      acquired: '2020-01-01',
      units: 1,
      costBaseAud: 1,
    };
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

describe('removeByKey', () => {
  it('deletes an annotation without knowing its FY (orphans)', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('d1'), 2024);
    await store.save(divAnn('d2'), 2026);
    await store.removeByKey('dividend:d1');
    expect((await store.loadAll()).map((a) => ('activityId' in a ? a.activityId : ''))).toEqual([
      'd2',
    ]);
    expect(kv.data.has(KEYS.shard(2024))).toBe(false);
  });
});

describe('one copy per key across year shards (design spec, "Storage keys")', () => {
  it('re-saving details after the activity moved to another year leaves no old copy', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.save(
      { ...divAnn('a1'), updatedAt: '2026-01-01T00:00:00Z', frankingCreditAud: 1 },
      2026,
    );
    await store.save(
      { ...divAnn('a1'), updatedAt: '2026-02-01T00:00:00Z', frankingCreditAud: 2 },
      2025,
    );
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
    await store.save(
      { ...divAnn('x'), updatedAt: '2026-03-01T00:00:00Z', frankingCreditAud: 3 },
      2026,
    );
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
    const file = (values: Record<string, unknown>) =>
      JSON.stringify({ format: 'au-investor-toolkit-backup', version: 1, values });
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
    await Promise.all([
      store.updateAssetDefaults('CO', { registry: 'computershare' }),
      store.updateAssetDefaults('CO', { frankingPct: 1 }),
    ]);
    expect((await store.loadAssetDefaults())[0]).toMatchObject({
      registry: 'computershare',
      frankingPct: 1,
    });
  });
});

describe('shard keys', () => {
  it('a backup whose index lists another key as saved details is refused', () => {
    const file = JSON.stringify({
      format: 'au-investor-toolkit-backup',
      version: 1,
      values: {
        [KEYS.settings]: { taxpayers: [], accounts: [], carriedLosses: [] },
        [KEYS.index]: { version: 1, shards: [{ key: KEYS.settings, fy: 2026, bytes: 1 }] },
      },
    });
    expect(() => parseBackup(file)).toThrow(/not saved details/);
  });

  it('an index entry that is not a shard key is ignored when loading', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await kv.set(KEYS.settings, JSON.stringify({ taxpayers: [], accounts: [] }));
    await kv.set(
      KEYS.index,
      JSON.stringify({ version: 1, shards: [{ key: KEYS.settings, fy: 2026, bytes: 1 }] }),
    );
    expect(await store.loadAll()).toEqual([]);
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
    const ids = (await store.loadAll())
      .filter((a) => a.kind === 'opening_parcel')
      .map((a) => (a as { parcelId: string }).parcelId)
      .sort();
    expect(ids).toEqual(['op_other_1', 'op_tin_1']);
  });

  it('also removes copies in another year’s shard', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.save(op('op_tin_1'), 2025);
    await store.replaceOpeningParcels('tin', [op('op_tin_2')], 2026);
    const ids = (await store.loadAll())
      .filter((a) => a.kind === 'opening_parcel')
      .map((a) => (a as { parcelId: string }).parcelId);
    expect(ids).toEqual(['op_tin_2']);
  });
});

describe('replacing opening parcels when a write fails', () => {
  it.each([1, 2])(
    'other details in the year are all kept when writing part %i fails',
    async (part) => {
      const kv = new MemoryStore();
      const store = new AnnotationStore(kv);
      const parcel = (costBaseAud: number) => ({
        kind: 'opening_parcel' as const,
        activityId: 'tin',
        fingerprint: 'fp',
        parcelId: 'op_tin_1',
        acquired: '2020-01-01',
        units: 10,
        costBaseAud,
        status: 'confirmed' as const,
        updatedAt: '2026-01-01T00:00:00Z',
      });
      const sized = (id: string, share: number) =>
        divAnn(id, { notes: 'n'.repeat(SHARD_LIMIT_BYTES * share) });
      // Packed again from the start, b would move to the first part and the parcel to the second.
      const [a, b, c] = [sized('a', 0.75), sized('b', 0.2), sized('c', 0.6)];
      const stored = (...all: Annotation[]) =>
        JSON.stringify(Object.fromEntries(all.map((x) => [annotationKey(x), x])));
      await kv.set(KEYS.shard(2026), stored(parcel(100), a));
      await kv.set(KEYS.shard(2026, 2), stored(b, c));
      const write = kv.set.bind(kv);
      kv.set = async (key, value) => {
        if (key === KEYS.shard(2026, part)) throw new Error('disk full');
        await write(key, value);
      };
      const saving = () => store.replaceOpeningParcels('tin', [parcel(200)], 2026);
      await expect(saving()).rejects.toThrow('disk full');
      expect(await store.loadAll()).toEqual(expect.arrayContaining([a, b, c]));
      kv.set = write;
      await saving();
      expect(await store.loadAll()).toEqual(expect.arrayContaining([a, b, c, parcel(200)]));
    },
  );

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
    await expect(store.replaceOpeningParcels('tin', [op('op_tin_1')], 2026)).rejects.toThrow(
      'disk full',
    );
    const left = (await store.loadAll())
      .filter((a) => a.kind === 'opening_parcel')
      .map((a) => (a as { parcelId: string }).parcelId);
    expect(left.sort()).toEqual(['op_tin_1', 'op_tin_2']);
  });

  it.each([1, 2])(
    'a set split across a year’s parts is never half replaced: part %i fails',
    async (part) => {
      const kv = new MemoryStore();
      const store = new AnnotationStore(kv);
      const op = (parcelId: string, units: number, updatedAt: string): Annotation => ({
        kind: 'opening_parcel',
        activityId: 'tin',
        fingerprint: 'fp',
        parcelId,
        acquired: '2020-01-01',
        units,
        costBaseAud: 100,
        status: 'confirmed',
        updatedAt,
      });
      const before = [op('op_1', 100, '2026-01-01T00:00:00Z')];
      const after = [
        op('op_1', 60, '2026-02-01T00:00:00Z'),
        op('op_2', 40, '2026-02-01T00:00:00Z'),
      ];
      const stored = (...all: Annotation[]) =>
        JSON.stringify(Object.fromEntries(all.map((x) => [annotationKey(x), x])));
      await kv.set(KEYS.shard(2026), stored(...before));
      // Full, so that the new set only just goes past it.
      const full = divAnn('full', { notes: 'n'.repeat(SHARD_LIMIT_BYTES - 500) });
      await kv.set(KEYS.shard(2026, 2), stored(full));
      const units = async () =>
        (await store.loadAll())
          .flatMap((a) => (a.kind === 'opening_parcel' ? [a.units] : []))
          .sort();
      const write = kv.set.bind(kv);
      kv.set = async (key, value) => {
        if (key === KEYS.shard(2026, part)) throw new Error('disk full');
        await write(key, value);
      };
      await expect(store.replaceOpeningParcels('tin', after, 2026)).rejects.toThrow('disk full');
      expect([[100], [40, 60]]).toContainEqual(await units());
      kv.set = write;
      await store.replaceOpeningParcels('tin', after, 2026);
      expect(await units()).toEqual([40, 60]);
      expect(await store.loadAll()).toContainEqual(full);
    },
  );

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
    await store.replaceOpeningParcels(
      'tin',
      [op('op_tin_1', '2026-01-01T00:00:00Z'), op('op_tin_2', '2026-01-01T00:00:00Z')],
      2025,
    );
    // The new set (one parcel, a new date) goes to FY2026; removing the FY2025 copies fails.
    kv.failKey = KEYS.shard(2025);
    await expect(
      store.replaceOpeningParcels(
        'tin',
        [op('op_tin_1', '2026-02-01T00:00:00Z', '2019-06-01')],
        2026,
      ),
    ).rejects.toThrow('disk full');
    const left = (await store.loadAll()).filter((a) => a.kind === 'opening_parcel') as {
      parcelId: string;
      acquired: string;
    }[];
    expect(left).toEqual([
      expect.objectContaining({ parcelId: 'op_tin_1', acquired: '2019-06-01' }),
    ]);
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
    await store.replaceOpeningParcels(
      'tin',
      [op('op_tin_1', '2026-01-01T00:00:00Z', '2018-01-01')],
      2025,
    );
    kv.failKey = KEYS.shard(2025);
    await expect(
      store.replaceOpeningParcels(
        'tin',
        [op('op_tin_2', '2026-02-01T00:00:00Z', '2019-06-01')],
        2026,
      ),
    ).rejects.toThrow('disk full');
    // Now Delete parcels, and FY2025 fails again.
    await expect(store.replaceOpeningParcels('tin', [], 2026)).rejects.toThrow('disk full');
    const left = (await store.loadAll()).filter((a) => a.kind === 'opening_parcel') as {
      parcelId: string;
    }[];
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
    await expect(
      store.replaceOpeningParcels('tin', [op('op_tin_b', '2026-02-01T00:00:00Z')], 2025),
    ).rejects.toThrow('disk full');
    // The transfer moved back to FY2026 and the user deletes; FY2026 fails again.
    await expect(store.replaceOpeningParcels('tin', [], 2026)).rejects.toThrow('disk full');
    const left = (await store.loadAll()).filter((a) => a.kind === 'opening_parcel') as {
      parcelId: string;
    }[];
    expect(left.map((p) => p.parcelId)).toEqual(['op_tin_b']);
  });

  it('every transfer keeps its own latest set (latestOpeningSets)', () => {
    const op = (activityId: string, parcelId: string, updatedAt: string) =>
      ({
        kind: 'opening_parcel',
        activityId,
        fingerprint: 'fp',
        parcelId,
        acquired: '2020-01-01',
        units: 1,
        costBaseAud: 1,
        status: 'confirmed',
        updatedAt,
      }) as const;
    const kept = latestOpeningSets([
      op('a', 'a1', '2026-01-01'),
      op('a', 'a2', '2026-02-01'),
      op('b', 'b1', '2025-01-01'),
    ]);
    expect(kept.map((x) => (x as { parcelId: string }).parcelId).sort()).toEqual(['a2', 'b1']);
  });
});
