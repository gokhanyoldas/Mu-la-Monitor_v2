// Deno-free core logic for live_data_cache writes.
// This module imports nothing from esm.sh and uses no Deno globals, so it can be
// type-checked by `tsc` and unit-tested without mocking the Deno edge-function
// runtime. The client is injected (structural type, not SupabaseClient).
//
// cache.ts (Deno edge-function wrapper) imports this module and supplies the
// real Supabase client obtained via getServiceClient().

import { hashContent } from "./content-hash.ts";
import { logError } from "./log.ts";

export interface CacheClient {
  from(table: string): CacheQuery;
}

export interface CacheQuery {
  select(columns?: string): CacheQuery;
  eq(column: string, value: unknown): CacheQuery;
  limit(n: number): CacheQuery;
  maybeSingle(): Promise<{ data: Record<string, unknown> | null; error: { message: string } | null }>;
  update(payload: Record<string, unknown>): CacheUpdate;
  upsert(
    payload: Record<string, unknown>,
    opts?: { onConflict?: string },
  ): Promise<{ error: { message: string } | null }>;
}

export interface CacheUpdate {
  eq(column: string, value: unknown): Promise<{ error: { message: string } | null }>;
}

export interface CacheWriteResult {
  written: boolean;
  skipped: boolean;
  hash: string;
  lastCheckedAt?: string | null;
  reason?: "no-client" | "unchanged" | "error";
  error?: string;
}

/**
 * `last_checked_at` sütunu migration henüz uygulanmamışsa olmayabilir.
 * Bu bayrak ilk hatada tespit edilir ve sonraki çağrılar için yeniden kullanılır.
 */
let supportsLastCheckedAtCache: boolean | null = null;

/** Test yardımı: sütun-desteği önbelleğini sıfırlar. */
export function __resetSupportsLastCheckedAt(): void {
  supportsLastCheckedAtCache = null;
}

async function supportsLastCheckedAt(client: CacheClient): Promise<boolean> {
  if (supportsLastCheckedAtCache !== null) return supportsLastCheckedAtCache;
  try {
    const { error } = await client
      .from("live_data_cache")
      .select("last_checked_at")
      .limit(1)
      .maybeSingle();
    supportsLastCheckedAtCache = !error;
  } catch {
    supportsLastCheckedAtCache = false;
  }
  return supportsLastCheckedAtCache;
}

async function safeHash(value: unknown): Promise<string> {
  try {
    return await hashContent(value);
  } catch (err) {
    logError("_shared/content-hash", err, { phase: "hash" });
    return "";
  }
}

/**
 * Write a live_data_cache row only when its content changed.
 * Volatile timestamps are ignored for the comparison, so a cron run that
 * returns identical data does not write (or Realtime-broadcast) the row.
 *
 * `last_checked_at` sütunu mevcut değilse (migration henüz uygulanmamışsa)
 * eski select/update/upsert şeklinde çalışır; `lastCheckedAt` null döner.
 */
export async function writeLiveCacheCore(
  client: CacheClient,
  dataType: string,
  payload: unknown,
  ttlMs: number,
  source?: string,
  forceWrites = false,
): Promise<CacheWriteResult> {
  if (!client) return { written: false, skipped: true, hash: "", reason: "no-client" };

  const supportsLC = await supportsLastCheckedAt(client);

  const hash = await safeHash(payload);
  const selectCols = supportsLC ? "data, error, last_checked_at" : "data, error";
  const { data: existing, error: selectError } = await client
    .from("live_data_cache")
    .select(selectCols)
    .eq("data_type", dataType)
    .maybeSingle();

  if (selectError) {
    // Fail open: a failed read must not prevent the refresh.
    logError("live_data_cache", selectError, { dataType, phase: "hash-check" });
  } else if (!forceWrites && existing?.data && !existing.error && hash) {
    const existingHash = await safeHash(existing.data);
    if (existingHash && existingHash === hash) {
      // Veri değişmedi ancak çekim başarılı: yalnızca "son kontrol" zamanını tazele.
      const now = new Date().toISOString();
      if (supportsLC) {
        const { error: touchError } = await client
          .from("live_data_cache")
          .update({ last_checked_at: now })
          .eq("data_type", dataType);
        if (touchError) {
          logError("live_data_cache", touchError, { dataType, phase: "touch-last-checked" });
          return { written: false, skipped: false, hash, reason: "error", error: touchError.message };
        }
      }
      return { written: false, skipped: true, hash, lastCheckedAt: supportsLC ? now : null, reason: "unchanged" };
    }
  }

  const now = new Date().toISOString();
  const upsertPayload: Record<string, unknown> = {
    data_type: dataType,
    data: payload,
    fetched_at: now,
    expires_at: new Date(Date.now() + ttlMs).toISOString(),
    source: source ?? null,
    error: null,
  };
  if (supportsLC) upsertPayload.last_checked_at = now;
  const { error } = await client.from("live_data_cache").upsert(upsertPayload, { onConflict: "data_type" });
  if (error) {
    logError("live_data_cache", error, { dataType, phase: "write" });
    return { written: false, skipped: false, hash, reason: "error", error: error.message };
  }
  return { written: true, skipped: false, hash, lastCheckedAt: supportsLC ? now : null };
}
