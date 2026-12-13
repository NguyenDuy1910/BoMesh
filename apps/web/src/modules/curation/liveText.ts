/**
 * Exported tables of display text that other areas read as plain records (`VALUE_LABEL[v]`, `FLAG_META[f].label`):
 * each text field is a getter that reads the catalog in the active language at every access, so a table defined at
 * module load never freezes a language.
 */

/** A record of strings, each read through `text(key)` when accessed. */
export function liveRecord<K extends string>(keys: readonly K[], text: (key: K) => string): Readonly<Record<K, string>> {
  const out = {} as Record<K, string>;
  for (const k of keys) Object.defineProperty(out, k, { get: () => text(k), enumerable: true });
  return out;
}

/** `base` entries with the `fields` of `text(key)` added as getters read when accessed. */
export function liveEntries<K extends string, B extends object, T extends object>(
  base: Readonly<Record<K, B>>,
  fields: readonly (keyof T & string)[],
  text: (key: K) => T,
): Readonly<Record<K, B & T>> {
  const out = {} as Record<K, B & T>;
  for (const k of Object.keys(base) as K[]) {
    const entry = { ...base[k] } as B & T;
    for (const f of fields) Object.defineProperty(entry, f, { get: () => text(k)[f], enumerable: true });
    out[k] = entry;
  }
  return out;
}
