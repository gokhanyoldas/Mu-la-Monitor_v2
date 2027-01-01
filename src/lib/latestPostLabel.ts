/** Akıştaki en yeni kaydın zamanı; "canlı" demek yerine rozette gösterilir. */
export function latestPostLabel(items: Array<{ publishedAt?: string | null }>, lang: string): string {
  const newest = Math.max(0, ...items.map((i) => Date.parse(i.publishedAt ?? "") || 0).filter((t) => t <= Date.now() + 5 * 60_000));
  const isEn = lang === "en";
  if (!newest) return isEn ? "TIME UNKNOWN" : "ZAMAN BİLİNMİYOR";
  const when = new Intl.DateTimeFormat(isEn ? "en-US" : "tr-TR", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Istanbul",
  }).format(newest);
  return `${isEn ? "LATEST" : "SON"}: ${when}`;
}
