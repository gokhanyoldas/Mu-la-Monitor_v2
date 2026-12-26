// src/lib/verifiedLines.ts
// Doğrulanmış MUTTAŞ hat seferleri (public.bus_schedule) üzerinden rotaların
// bacağıyla eşleştirme ve "sonraki kalkış" hesaplama.
//
// Katman: planlayıcı (frontend). Supabase public.bus_schedule'dan okur (public read RLS).
// Hiçbir zaman saat/durak uydurmaz: eşleşme yoksa null döner ve planlayıcı
// bacağa özel "doğrulanmış hat kodu bulunamadı" uyarısı gösterir.

import { istanbulNow } from "./istanbulTime";
import { TZDate } from "@date-fns/tz";
import { supabase, isSupabaseClientConfigured } from "@/integrations/supabase/client";

export type DayType = "weekday" | "weekend";
export type Direction = 0 | 1;

export interface VerifiedStop {
  stopOrder: number;
  name: string;
  lat?: number;
  lon?: number;
}

export interface VerifiedLine {
  line_code: string;
  route_name: string;
  operator: "MUTTAŞ" | "ÖTT";
  direction: Direction;
  day_type: DayType;
  departures: string[]; // "HH:MM", sıralı
  stops: VerifiedStop[];
  source_url: string;
  content_hash: string;
  fetched_at: string;
}

/** Eşleşen bir bacağın doğrulanmış hat bilgileri. */
export interface LegVerifiedMatch {
  lineCode: string;
  routeName: string;
  operator: "MUTTAŞ" | "ÖTT";
  /** ÖTT rozeti gösterilsin mi. */
  isOtt: boolean;
  direction: Direction;
  directionLabel: string;
  dayType: DayType;
  /** Seçilen gün tipine ait tüm kalkışlar (sıralı). */
  departures: string[];
  /** Yakınaki kalkış ve dakika cinsinden gerişsayım. */
  nextDeparture: { time: string; countdownMin: number } | null;
  /** Tüm gün tipleri (expandable takvim için). */
  timetable: Array<{ dayType: DayType; departures: string[] }>;
  /** Seçilen yönün sıralı durakları. */
  stops: VerifiedStop[];
  /** Hat sayfası (tarife / duraklar / canlı konum linki). */
  sourceUrl: string;
}

export function normalizeStopName(s: string): string {
  return s
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("tr-TR");
}

function stopMatches(stopName: string, query: string): boolean {
  const s = normalizeStopName(stopName);
  const q = normalizeStopName(query);
  if (!q || !s) return false;
  return s.includes(q) || q.includes(s);
}

/** Europe/Istanbul'da bugün hafta sonu mu? */
export function isWeekend(date: Date): boolean {
  const d = new TZDate(date, "Europe/Istanbul");
  return d.getDay() === 0 || d.getDay() === 6;
}

export function dayTypeFor(date: Date): DayType {
  return isWeekend(date) ? "weekend" : "weekday";
}

/**
 * departures ("HH:MM") listesinden, Istanbul saatine göre sonraki yaklaşan
 * kalkışı ve dakika cinsinden gerişsayımı döner. Bugün için kalkış kalmadıysa null.
 */
export function nextDeparture(
  departures: string[],
  now: Date = istanbulNow()
): { time: string; countdownMin: number } | null {
  const istanbul = new TZDate(now, "Europe/Istanbul");
  const nowLocalMin = istanbul.getHours() * 60 + istanbul.getMinutes();

  for (const t of [...departures].sort()) {
    const [h, m] = t.split(":").map(Number);
    const tMin = h * 60 + m;
    if (tMin >= nowLocalMin) {
      return { time: t, countdownMin: Math.max(0, tMin - nowLocalMin) };
    }
  }
  return null;
}

/** Tüm doğrulanış sefer satırlarını Supabase'den çeker. Hata/session yoksa boş dizi. */
export async function loadVerifiedLines(): Promise<VerifiedLine[]> {
  if (!isSupabaseClientConfigured) return [];
  try {
    const { data, error } = await supabase
      .from("bus_schedule")
      .select("*")
      .order("line_code", { ascending: true })
      .order("direction", { ascending: true })
      .order("day_type", { ascending: true });
    if (error || !data) return [];
    // `stops` veritabanında jsonb; uygulama seviyesinde VerifiedStop[] olarak
    // parse et. Sıra/limit/contenth_hash alanları DB şemasıyla birebir.
    return (data as unknown as Array<Omit<VerifiedLine, "stops"> & { stops: unknown }>).map((row) => ({
      ...row,
      stops: Array.isArray(row.stops) ? (row.stops as VerifiedStop[]) : [],
    }));
  } catch {
    return [];
  }
}

/**
 * fromQuery → toQuery için en iyi doğrulanmuş hat eşleşmesini bulur.
 * Aynı yönün durak listesinde from'dan to'ya doğru (sıralı) ilerleme gerektirir.
 * En az ara durağa sahip (en doğrudan) eşleşme seçilir.
 */
export function findVerifiedLineForLeg(
  fromQuery: string,
  toQuery: string,
  lines: VerifiedLine[],
  now: Date = istanbulNow()
): LegVerifiedMatch | null {
  const f = normalizeStopName(fromQuery);
  const t = normalizeStopName(toQuery);
  if (!f || !t) return null;

  const dayType = dayTypeFor(now);

  // Satırları line_code + direction anahtarında topla (durak listesi yön bazlı).
  const byLineDir = new Map<string, VerifiedLine[]>();
  for (const line of lines) {
    const key = `${line.line_code}|${line.direction}`;
    const arr = byLineDir.get(key) ?? [];
    arr.push(line);
    byLineDir.set(key, arr);
  }

  let best: { score: number; match: LegVerifiedMatch } | null = null;

  for (const [, dirLines] of byLineDir) {
    // Bu (line, direction) için tüm durak listesi (her gün tipi aynıdır).
    const stops = dirLines[0].stops;
    if (stops.length < 2) continue;

    let fromIdx = -1;
    let toIdx = -1;
    for (let i = 0; i < stops.length; i += 1) {
      if (fromIdx < 0 && stopMatches(stops[i].name, fromQuery)) fromIdx = i;
      if (toIdx < 0 && stopMatches(stops[i].name, toQuery)) toIdx = i;
      if (fromIdx >= 0 && toIdx >= 0) break;
    }
    if (fromIdx < 0 || toIdx < 0 || fromIdx >= toIdx) continue;

    const score = toIdx - fromIdx; // küçük = doğrudan
    const weekdayLine = dirLines.find((l) => l.day_type === "weekday");
    const weekendLine = dirLines.find((l) => l.day_type === "weekend");
    const active = dayType === "weekday" ? weekdayLine : weekendLine;
    const departures = active?.departures ?? [];
    if (!departures.length) continue; // Bu gün tipi için verified sefer yok
    const next = nextDeparture(departures, now);

    const timetable = [
      { dayType: "weekday" as DayType, departures: weekdayLine?.departures ?? [] },
      { dayType: "weekend" as DayType, departures: weekendLine?.departures ?? [] },
    ];

    const match: LegVerifiedMatch = {
      lineCode: dirLines[0].line_code,
      routeName: dirLines[0].route_name,
      operator: dirLines[0].operator,
      isOtt: dirLines[0].operator === "ÖTT",
      direction: dirLines[0].direction,
      directionLabel: dirLines[0].route_name,
      dayType,
      departures,
      nextDeparture: next,
      timetable,
      stops: stops.slice(fromIdx, toIdx + 1),
      sourceUrl: dirLines[0].source_url,
    };

    if (!best || score < best.score) best = { score, match };
  }

  return best?.match ?? null;
}
