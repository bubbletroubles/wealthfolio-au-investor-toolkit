// Saving one payment's details with a change to another's: replacing them when two are combined, or
// giving some back when they are separated (design spec, "Reinvested dividends").
import { describe, expect, it } from 'vitest';
import { divAnn } from '../engine/test-helpers';
import {
  AnnotationStore,
  KEYS,
  MemoryStore,
  SHARD_LIMIT_BYTES,
  annotationKey,
} from './annotations';

const replacing = (id: string) => ({
  replaces: { key: `dividend:${id}`, was: divAnn(id) },
});

describe('details saved with a change to another payment’s', () => {
  it('details that replace another payment’s are stored before those are removed, wherever they are', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('drip'), 2026);
    await store.save(divAnn('elsewhere'), 2025);
    const write = kv.set.bind(kv);
    const seen: string[][] = [];
    kv.set = async (key, value) => {
      await write(key, value);
      seen.push((await store.loadAll()).map((a) => annotationKey(a)).sort());
    };
    await store.save(divAnn('cash'), 2026, replacing('drip'));
    // Whichever write was the last to succeed, neither payment's details are lost.
    for (const keys of seen) expect(keys).toContain('dividend:cash');
    expect(seen.at(-1)).toEqual(['dividend:cash', 'dividend:elsewhere']);
    await store.save(divAnn('cash'), 2026, replacing('elsewhere'));
    expect((await store.loadAll()).map((a) => annotationKey(a))).toEqual(['dividend:cash']);
  });

  it('refuses to replace details changed since they were shown, saving nothing', async () => {
    const store = new AnnotationStore(new MemoryStore());
    await store.save(divAnn('drip', { notes: 'Newer' }), 2026);
    const saving = (was: ReturnType<typeof divAnn> | undefined) =>
      store.save(divAnn('cash'), 2026, {
        replaces: { key: 'dividend:drip', was },
        defaults: { assetId: 'CO', patch: { structure: 'etf_amit' } },
      });
    await expect(saving(divAnn('drip'))).rejects.toThrow('have changed');
    await expect(saving(undefined)).rejects.toThrow('have changed');
    expect(await store.loadAll()).toEqual([expect.objectContaining({ notes: 'Newer' })]);
    // Nor the holding's type, which changes how its other payments are taxed.
    expect(await store.loadAssetDefaults()).toEqual([]);
    await saving(divAnn('drip', { notes: 'Newer' }));
    expect(await store.loadAssetDefaults()).toEqual([{ assetId: 'CO', structure: 'etf_amit' }]);
    expect((await store.loadAll()).map((a) => annotationKey(a))).toEqual(['dividend:cash']);
  });

  it('can be tried again when the new details were stored but the old couldn’t be removed', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    await store.save(divAnn('drip'), 2025);
    const write = kv.set.bind(kv);
    const remove = kv.delete.bind(kv);
    const fail = async (key: string) => {
      if (key.startsWith(KEYS.shard(2025))) throw new Error('disk full');
    };
    kv.set = async (key, value) => fail(key).then(() => write(key, value));
    kv.delete = async (key) => fail(key).then(() => remove(key));
    const saving = () => store.save(divAnn('cash'), 2026, replacing('drip'));
    await expect(saving()).rejects.toThrow('disk full');
    const keys = async () => (await store.loadAll()).map((a) => annotationKey(a)).sort();
    expect(await keys()).toEqual(['dividend:cash', 'dividend:drip']);
    kv.set = write;
    kv.delete = remove;
    await saving();
    expect(await keys()).toEqual(['dividend:cash']);
  });

  it('adds another payment’s details, unless it has some in any year', async () => {
    const store = new AnnotationStore(new MemoryStore());
    const adds = divAnn('drip', { notes: 'Given back' });
    await store.save(divAnn('cash'), 2026, { adds });
    expect(await store.loadAll()).toContainEqual(adds);
    // Its date has since moved to another year in Wealthfolio.
    await store.save(divAnn('drip', { notes: 'Own' }), 2025);
    await store.save(divAnn('cash'), 2026, { adds: { ...adds, updatedAt: '2099-01-01' } });
    expect(await store.loadAll()).toContainEqual(expect.objectContaining({ notes: 'Own' }));
  });

  it('gives TFN withheld back to details without any, keeping the rest and their year', async () => {
    const store = new AnnotationStore(new MemoryStore());
    const adds = divAnn('drip', { tfnWithheldAud: 5 });
    await store.save(divAnn('drip', { notes: 'Own' }), 2025);
    await store.save(divAnn('cash'), 2026, { adds });
    const given = divAnn('drip', { notes: 'Own', tfnWithheldAud: 5 });
    expect(Object.values(await store.loadFy(2025))).toEqual([given]);
    expect(Object.keys(await store.loadFy(2026))).toEqual(['dividend:cash']);
    // An amount of its own stays.
    await store.save(divAnn('drip', { tfnWithheldAud: 3 }), 2025);
    await store.save(divAnn('cash'), 2026, { adds });
    expect(await store.loadAll()).toContainEqual(divAnn('drip', { tfnWithheldAud: 3 }));
  });

  it('stores what it adds before changing the details it came from', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    const pairedWith = { activityId: 'drip', fingerprint: 'fp', tfn: { own: 1, other: 5 } };
    await store.save(divAnn('cash', { pairedWith }), 2026);
    // Enough that what is added goes in the second part, written after the first.
    const notes = 'n'.repeat(2000);
    for (let i = 0; i * notes.length < SHARD_LIMIT_BYTES; i++)
      await store.save(divAnn(`p${i}`, { notes }), 2026);
    const write = kv.set.bind(kv);
    kv.set = async (key, value) => {
      if (key === KEYS.shard(2026, 2)) throw new Error('disk full');
      await write(key, value);
    };
    const saving = () => store.save(divAnn('cash'), 2026, { adds: divAnn('drip') });
    await expect(saving()).rejects.toThrow('disk full');
    const saved = (id: string) =>
      store.loadAll().then((all) => all.find((a) => annotationKey(a) === `dividend:${id}`));
    expect(await saved('cash')).toMatchObject({ pairedWith });
    kv.set = write;
    await saving();
    expect(await saved('cash')).not.toHaveProperty('pairedWith');
    expect(await saved('drip')).toEqual(divAnn('drip'));
  });

  it('keeps the details to be replaced when a year in several parts fails part way', async () => {
    const kv = new MemoryStore();
    const store = new AnnotationStore(kv);
    const notes = 'n'.repeat(2000);
    await store.save(divAnn('drip'), 2026);
    // Enough that the new details go in the second part.
    for (let i = 0; i * notes.length < SHARD_LIMIT_BYTES; i++)
      await store.save(divAnn(`p${i}`, { notes }), 2026);
    expect(kv.data.has(KEYS.shard(2026, 2))).toBe(true);
    const write = kv.set.bind(kv);
    kv.set = async (key, value) => {
      if (key === KEYS.shard(2026, 2)) throw new Error('disk full');
      await write(key, value);
    };
    await expect(store.save(divAnn('cash'), 2026, replacing('drip'))).rejects.toThrow('disk full');
    expect((await store.loadAll()).map((a) => annotationKey(a))).toContain('dividend:drip');
  });
});
