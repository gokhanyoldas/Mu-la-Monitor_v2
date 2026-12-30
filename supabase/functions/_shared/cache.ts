// Shared read-through/write-through cache helpers for the live_data_cache table.
// Edge functions call readLiveCache before hitting external APIs and
// writeLiveCache after a successful fetch, so the dashboard keeps working
// (with stale data) even when an upstream API is down.
//
// writeLiveCache compares a SHA-256 hash of the incoming payload (volatile
// timestamps excluded) with the stored payload and skips the upsert when the
// content is unchanged. saveRowIfChanged does the same for row-level tables
// (social_trends, ai_summaries, anomaly_alerts, protocol_scrape_status).

import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { hashContent } from "./content-hash.ts";
import { logError } from "./log.ts";

let client: SupabaseClient | null = null;

export function getServiceClient(): SupabaseClient | null {
  if (client) return client;
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  client = createClient(url, key);
  return client;
}

export interface CacheRead<T> {
  data: T;
  fetched_at: string;
  expires_at: string | null;
  last_checked_at: string | null;
  fresh: boolean;
  ageMs: number;
}

export interface CacheWriteOptions {
  /**
   * Volatile feeds (traffic density, live flight/boat counts) must refresh their
   * `fetched_at`/`expires_at` even when the measured values are unchanged.
   * Without this, the hash comparison sees identical densities and the cron row
   * keeps its old timestamp while the response reports a fresh payload.
   */
  force?: boolean;
}

export async function readLiveCache<T = unknown>(
  dataType: string,
  ttlMs: number,
): Promise<CacheRead<T> | null> {
  const sb = getServiceClient();
  if (!sb) return null;
  const { data, error } = await sb
    .from("live_data_cache")
    .select("data, fetched_at, expires_at, last_checked_at")
    .eq("data_type", dataType)
    .maybeSingle();
  if (error || !data) return null;
  const fetchedMs = new Date(data.fetched_at).getTime();
  const expiresMs = data.expires_at ? new Date(data.expires_at).getTime() : NaN;
  const ageMs = Number.isFinite(fetchedMs) ? Date.now() - fetchedMs : Number.POSITIVE_INFINITY;
  // `expires_at` is authoritative when present; `ttlMs` guards older rows written
  // before that column existed or rows with a missing/corrupt expiry.
  const fresh =
    Number.isFinite(fetchedMs) &&
    ageMs >= 0 &&
    ageMs < ttlMs &&
    (!Number.isFinite(expiresMs) || Date.now() < expiresMs);
  return {
    data: data.data as T,
    fetched_at: data.fetched_at,
    expires_at: data.expires_at ?? null,
    last_checked_at: data.last_checked_at ?? null,
    fresh,
    ageMs,
  };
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

async function supportsLastCheckedAt(client: SupabaseClient): Promise<boolean> {
  if (supportsLastCheckedAtCache !== null) return supportsLastCheckedAtCache;
  try {
    const { error } = await client
      .from("live_data_cache")
      .select("last_checked_at")
      .limit(1);
    supportsLastCheckedAtCache = !error;
  } catch {
    supportsLastCheckedAtCache = false;
  }
  return supportsLastCheckedAtCache;
}

/**
 * Write a live_data_cache row only when its content changed.
 * Volatile timestamps are ignored for the comparison, so a cron run that
 * returns identical data does not write (or Realtime-broadcast) the row.
 *
 * `last_checked_at` sütunu mevcut değilse (migration henüz uygulanmamışsa)
 * eski select/update/upsert şeklinde çalışır; `lastCheckedAt` null döner.
 */
export async function writeLiveCache(
  dataType: string,
  payload: unknown,
  ttlMs: number,
  source?: string,
  forceWrites = false,
  sb?: SupabaseClient,
): Promise<CacheWriteResult> {
  const client = sb ?? getServiceClient();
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

export async function writeCacheError(dataType: string, message: string): Promise<void> {
  const sb = getServiceClient();
  if (!sb) return;
  const now = new Date().toISOString();
  const { data: updated, error } = await sb
    .from("live_data_cache")
    .update({ error: message })
    .eq("data_type", dataType)
    .select("id");
  if (error) {
    logError("live_data_cache", error, { dataType, phase: "error-write" });
    return;
  }
  if (updated && updated.length > 0) return;
  // No row yet (or it was deleted between the update and the select): insert an
  // explicit error heartbeat so the dashboard shows "unavailable", not stale/live.
  const { error: insertError } = await sb.from("live_data_cache").upsert(
    {
      data_type: dataType,
      data: {},
      fetched_at: now,
      expires_at: now,
      source: null,
      error: message,
    },
    { onConflict: "data_type" },
  );
  if (insertError) logError("live_data_cache", insertError, { dataType, phase: "error-insert" });
}

async function safeHash(value: unknown): Promise<string> {
  try {
    return await hashContent(value);
  } catch (err) {
    logError("_shared/content-hash", err, { phase: "hash" });
    return "";
  }
}

export interface SaveIfChangedOptions<T extends Record<string, unknown>> {
  table: string;
  /** Column values used to find the row (and to update it if it has no id). */
  match: Record<string, unknown>;
  /** Full row to insert when no match exists. */
  row: T;
  /** When the row exists, update only these columns (defaults to the full row). */
  fields?: Record<string, unknown>;
  /** Pick the latest matching row when the key is not unique. */
  orderBy?: string;
  /** Stable hash input for both the new and existing row. Defaults to `fields ?? row`. */
  hashInput?: (row: T) => unknown;
  select?: string;
}

export interface SaveResult {
  written: boolean;
  skipped: boolean;
  hash: string;
  reason?: "no-client" | "unchanged" | "error";
  error?: string;
}

type Row = Record<string, any>;

function pick(
  source: Record<string, unknown>,
  keys: Record<string, unknown> | undefined,
): Record<string, unknown> {
  if (!keys) return source;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(keys)) out[key] = source[key];
  return out;
}

/**
 * Insert or update a row only when its stable content differs from the stored
 * row. Used by cron collectors so unchanged snapshots do not cause writes or
 * Realtime broadcasts. The update is scoped to the row id (or the match key).
 */
export async function saveRowIfChanged<T extends Record<string, unknown>>(
  opts: SaveIfChangedOptions<T>,
): Promise<SaveResult> {
  const sb = getServiceClient();
  if (!sb) return { written: false, skipped: true, hash: "", reason: "no-client" };

  const hashInput = opts.hashInput
    ?? ((row: T) => pick(row as Record<string, unknown>, opts.fields));
  const hash = await safeHash(hashInput(opts.row));
  const selectCols = opts.select ?? "*";

  let query = sb.from(opts.table).select(selectCols).match(opts.match);
  if (opts.orderBy) query = query.order(opts.orderBy, { ascending: false }).limit(1);
  const { data: existingRows, error: selectError } = await query;
  if (selectError) {
    logError(opts.table, selectError, { phase: "select", table: opts.table });
    return { written: false, skipped: false, hash, reason: "error", error: selectError.message };
  }

  const existing = (Array.isArray(existingRows) ? existingRows[0] : existingRows) as Row | undefined;
  if (existing) {
    const existingHash = opts.hashInput
      ? await safeHash(opts.hashInput(existing as T))
      : await safeHash(pick(existing, opts.fields));
    if (hash && existingHash && existingHash === hash) {
      return { written: false, skipped: true, hash, reason: "unchanged" };
    }

    const payload = opts.fields ?? opts.row;
    const update = sb.from(opts.table).update(payload);
    const { id } = existing;
    const { error } = id
      ? await update.eq("id", id)
      : await update.match(opts.match);
    if (error) {
      logError(opts.table, error, { phase: "update", table: opts.table });
      return { written: false, skipped: false, hash, reason: "error", error: error.message };
    }
    return { written: true, skipped: false, hash };
  }

  const { error } = await sb.from(opts.table).insert(opts.row);
  if (error) {
    logError(opts.table, error, { phase: "insert", table: opts.table });
    return { written: false, skipped: false, hash, reason: "error", error: error.message };
  }
  return { written: true, skipped: false, hash };
}