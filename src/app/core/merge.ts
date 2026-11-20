const ISO_DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Field equality as the API sees it: dates by instant, arrays/objects by value. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if ((a === null || a === undefined) && (b === null || b === undefined)) return true;
  if (typeof a === 'string' && typeof b === 'string' && ISO_DATE.test(a) && ISO_DATE.test(b)) {
    return new Date(a).getTime() === new Date(b).getTime();
  }
  if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
    return JSON.stringify(a) === JSON.stringify(b);
  }
  return false;
}

export interface MergeResult {
  /** My changes that still have to be sent (fields only I changed). */
  changes: Record<string, unknown>;
  /** Fields changed differently on both sides: the user decides. */
  conflicts: string[];
}

/**
 * Three-way merge of my changed fields with the server's current version, given the version
 * my changes were based on:
 * - the server still has the base value → only I changed it: send mine;
 * - the server already has my value → nothing to do;
 * - otherwise both sides changed it differently → conflict.
 */
export function threeWayMerge(
  base: Record<string, unknown> | undefined,
  mine: Record<string, unknown>,
  theirs: Record<string, unknown>,
): MergeResult {
  const changes: Record<string, unknown> = {};
  const conflicts: string[] = [];
  for (const [field, value] of Object.entries(mine)) {
    // Not actually changed by me (forms send every field), or already the same there.
    if (base && sameValue(base[field], value)) continue;
    if (sameValue(theirs[field], value)) continue;
    if (base && sameValue(theirs[field], base[field])) {
      changes[field] = value;
    } else {
      conflicts.push(field);
    }
  }
  return { changes, conflicts };
}

/** A random UUID (client id of an item created on this device). */
export function newClientId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
