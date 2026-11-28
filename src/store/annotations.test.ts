import { describe, expect, it } from 'vitest';
import { divAnn } from '../engine/test-helpers';
import type { OpeningParcel } from '../engine/types';
import { AnnotationStore, KEYS, MemoryStore, SHARD_LIMIT_BYTES, annotationKey } from './annotations';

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
