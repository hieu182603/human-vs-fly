import vi from './vi.json' with { type: 'json' };

/**
 * String table lookup (MVP-L10N-01). The MVP is Vietnamese only. Every text the player reads is a
 * key in vi.json; adding English later means adding en.json and choosing the table by language.
 * No i18n library: the stack is locked (ADR 0005).
 */
export type StringKey = keyof typeof vi;
export type StringParams = Readonly<Record<string, string | number>>;

const TABLE: Readonly<Record<string, string>> = vi;

export function hasKey(key: string): key is StringKey {
  return Object.prototype.hasOwnProperty.call(TABLE, key);
}

/** Looks up a key and fills `{name}` placeholders. A missing key shows the key so it is noticed. */
export function t(key: StringKey, params?: StringParams): string {
  const text = TABLE[key] ?? key;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = params[name];
    return v === undefined ? whole : String(v);
  });
}

/** For keys built at run time (`score.part.<id>`); falls back to the id itself, never throws. */
export function tDynamic(prefix: string, id: string, params?: StringParams): string {
  const key = `${prefix}${id}`;
  return hasKey(key) ? t(key, params) : id;
}

export const allKeys: readonly string[] = Object.keys(TABLE);
