// Stable SHA-256 hashing for cron collectors.
//
// Cron jobs fetch the same upstream data repeatedly. Without a content hash every
// run writes the full row (and broadcasts it over Realtime), even when nothing
// changed. Hashing a canonical, volatile-free view of the payload lets collectors
// skip the write entirely when the content is identical.
//
// Timestamps such as fetched_at / updated_at / scraped_at are deliberately
// excluded: they change on every run but are not content. The row-level
// `fetched_at`/`scraped_at` columns still describe the last *content* write.

const VOLATILE_KEYS = new Set([
  "updated_at",
  "fetched_at",
  "generated_at",
  "scraped_at",
  "collected_at",
  "ingested_at",
  "last_updated",
  "synced_at",
]);

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    // Sort keys so property order from upstream JSON cannot change the hash.
    for (const key of Object.keys(record).sort()) {
      const child = record[key];
      if (child === undefined) continue;
      if (VOLATILE_KEYS.has(key)) continue;
      out[key] = canonicalize(child);
    }
    return out;
  }
  return value;
}

export async function sha256Hex(input: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error("WebCrypto SHA-256 is unavailable");
  const digest = await subtle.digest("SHA-256", new TextEncoder().encode(input));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** SHA-256 of the canonical, volatile-stripped JSON representation. */
export async function hashContent(value: unknown): Promise<string> {
  return sha256Hex(JSON.stringify(canonicalize(value)));
}