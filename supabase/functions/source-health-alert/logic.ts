// supabase/functions/source-health-alert/logic.ts
// Kaynak sağlığı uyarısı için saf seçim + mesaj mantığı.
// Deno/DB/TG bağımlılığı yok: test edilebilir kalsın diye ayrı modülde.

export interface SourceHealthRow {
  source_name: string;
  last_success_at: string | null;
  last_failure_at: string | null;
  consecutive_failures: number;
  last_error: string | null;
  last_http_status: number | null;
  last_status: string | null;
}

export const CONSECUTIVE_FAILURE_THRESHOLD = 3;
export const STALE_AFTER_HOURS = 36;

const HOUR_MS = 60 * 60 * 1000;
const MAX_LISTED_SOURCES = 8;
const MAX_ERROR_CHARS = 120;

function lastSuccessMs(row: SourceHealthRow): number | null {
  if (!row.last_success_at) return null;
  const ms = new Date(row.last_success_at).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Son başarısı 36 saatten eski (ya da hiç yoksa) kaynak "stale" sayılır.
 * Tam 36 saat sınırında staleness başlamaz ("older than 36 hours").
 */
export function isStale(row: SourceHealthRow, nowMs: number): boolean {
  const last = lastSuccessMs(row);
  return last === null || nowMs - last > STALE_AFTER_HOURS * HOUR_MS;
}

/** Ardışık hata eşiği aşılmışsa VEYA 36 saatten uzunsa uyarı listesine girer. */
export function selectAlertSources(
  rows: readonly SourceHealthRow[],
  now: Date = new Date(),
): SourceHealthRow[] {
  const nowMs = now.getTime();
  return rows.filter(
    (row) =>
      row.consecutive_failures >= CONSECUTIVE_FAILURE_THRESHOLD || isStale(row, nowMs),
  );
}

export function formatUtc(iso: string | null | undefined): string {
  if (!iso) return "bilinmiyor";
  const ms = new Date(iso).getTime();
  if (!Number.isFinite(ms)) return "bilinmiyor";
  return new Date(ms)
    .toISOString()
    .replace("T", " ")
    .replace(/\.\d{3}Z$/, "Z")
    .replace(/:\d{2}Z$/, " UTC");
}

function truncate(value: string, max: number): string {
  const flat = value.replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function lastSuccessTime(row: SourceHealthRow): number | null {
  if (!row.last_success_at) return null;
  const ms = new Date(row.last_success_at).getTime();
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Mesaj sıralaması (8 kaynağa kesmeden ÖNCE uygulanır):
 * geçerli bir son başarıya sahip kaynaklar önce — en yeni başarı en üstte —
 * ve hiç başarısı olmayan kaynaklar en sonda.
 */
export function sortAlertSourcesForMessage(
  sources: readonly SourceHealthRow[],
): SourceHealthRow[] {
  return [...sources].sort((a, b) => {
    const ta = lastSuccessTime(a);
    const tb = lastSuccessTime(b);
    if (ta === null && tb === null) return 0;
    if (ta === null) return 1; // hiç başarısı yok → en sonda
    if (tb === null) return -1;
    return tb - ta; // en yeni başarı önce
  });
}

/** Tek kaynak için Türkçe açıklama: nedensellik + en güncel zaman damgası. */
export function describeSource(row: SourceHealthRow, nowMs: number): string {
  const parts: string[] = [];

  if (row.consecutive_failures >= CONSECUTIVE_FAILURE_THRESHOLD) {
    parts.push(`${row.consecutive_failures} ardışık hata`);
  }

  const last = lastSuccessMs(row);
  if (last === null) {
    parts.push("hiç başarı kaydı yok");
  } else {
    const hours = Math.max(0, Math.floor((nowMs - last) / HOUR_MS));
    if (hours > STALE_AFTER_HOURS) parts.push(`${hours} saattir başarılı veri yok`);
  }

  if (row.last_failure_at) parts.push(`son hata ${formatUtc(row.last_failure_at)}`);
  else if (row.last_success_at) parts.push(`son başarı ${formatUtc(row.last_success_at)}`);

  if (row.last_error) parts.push(`hata: ${truncate(row.last_error, MAX_ERROR_CHARS)}`);

  return parts.join(" · ");
}

/**
 * Kısa Türkçe Telegram mesajı. Boş kaynak listesinde boş string döner
 * (çağıran, hiçbir şey göndermemeli).
 */
export function buildAlertMessage(
  sources: readonly SourceHealthRow[],
  now: Date = new Date(),
): string {
  if (sources.length === 0) return "";

  const nowMs = now.getTime();
  const ordered = sortAlertSourcesForMessage(sources);
  const lines = ordered.slice(0, MAX_LISTED_SOURCES).map(
    (row) => `• ${row.source_name} — ${describeSource(row, nowMs)}`,
  );

  const remaining = ordered.length - MAX_LISTED_SOURCES;
  if (remaining > 0) lines.push(`• ve ${remaining} kaynak daha`);

  return [
    "⚠️ Muğla Monitör — kaynak sağlığı uyarısı",
    `${sources.length} kaynak sorunlu:`,
    ...lines,
    "",
    `Son bakış: ${formatUtc(now.toISOString())}`,
  ].join("\n");
}