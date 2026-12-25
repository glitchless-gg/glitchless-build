const FNV1A_64_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV1A_64_PRIME = 0x100000001b3n;
const FNV1A_64_MASK = 0xffffffffffffffffn;

function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`).join(",")}}`;
}

/**
 * Digest of canonical JSON for values too large for `canonicalJsonDigest`, whose BigInt arithmetic
 * is about ten times slower. Two 32-bit lanes plus the length; it detects change, not tampering.
 */
export function largeJsonDigest(value: unknown): string {
  const canonical = canonicalizeJson(value);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let index = 0; index < canonical.length; index += 1) {
    const code = canonical.charCodeAt(index);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  const hex = (lane: number) => (lane >>> 0).toString(16).padStart(8, "0");
  return `${canonical.length.toString(36)}-${hex(b)}${hex(a)}`;
}

/** Deterministic 64-bit FNV-1a hex digest of canonical JSON, safe across Node, web, and Hermes. */
export function canonicalJsonDigest(value: unknown): string {
  const canonical = canonicalizeJson(value);
  let hash = FNV1A_64_OFFSET_BASIS;
  for (let index = 0; index < canonical.length; index += 1) {
    const code = canonical.charCodeAt(index);
    hash ^= BigInt(code & 0xff);
    hash = (hash * FNV1A_64_PRIME) & FNV1A_64_MASK;
    hash ^= BigInt((code >>> 8) & 0xff);
    hash = (hash * FNV1A_64_PRIME) & FNV1A_64_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}
