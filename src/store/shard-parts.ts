// Which part of a year's shard each saved detail goes in (design spec, "Storage keys").
import type { Annotation } from '../engine/types';

export type AnnotationMap = Record<string, Annotation>;

export const byteLength = (s: string) => new TextEncoder().encode(s).length;

/**
 * Split a year's details into parts of up to `limit` bytes. Each stays in the part it is stored in
 * (`homes`, counted from 0), new ones go in the last, and a part that is too big sends some on to
 * the next. So details only ever move to a later part, and writing the last part first stores each
 * in its new part before the one it leaves is rewritten: a failed write never loses any.
 */
export function splitIntoParts(
  map: AnnotationMap,
  homes: ReadonlyMap<string, number>,
  limit: number,
): AnnotationMap[] {
  type Entry = [string, Annotation];
  const parts: Entry[][] = [[]];
  const partAt = (i: number) => {
    while (parts.length <= i) parts.push([]);
    return parts[i]!;
  };
  const added: Entry[] = [];
  for (const entry of Object.entries(map)) {
    const home = homes.get(entry[0]);
    if (home == null) added.push(entry);
    else partAt(home).push(entry);
  }
  parts[parts.length - 1]!.push(...added);
  const bytes = ([key, value]: Entry) => byteLength(JSON.stringify({ [key]: value }));
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]!;
    let size = part.reduce((sum, entry) => sum + bytes(entry), 2);
    while (size > limit && part.length > 1) {
      const last = part.pop()!;
      size -= bytes(last);
      partAt(i + 1).push(last);
    }
  }
  return parts.map((part) => Object.fromEntries(part));
}
