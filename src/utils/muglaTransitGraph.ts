// src/utils/muglaTransitGraph.ts
// Zaman-bağımlı Dijkstra en kısa yol motoru (multimodal, yönlü, ağırlıklı).
//
// Genel çözücüdür: Herhangi bir başlangıç–varış çifti için OPTİMAL otobüs/dolmuş
// hattı, karayolu aktarma kavşağı ve mevsimsel feribot kombinasyonunu otomatik
// keşfeder.
//
// Özellikler:
// • travelMode="transit" → ASLA "road" (özel araç) bacağı üretmez.
// • Canlı trafik gecikme cezası kenar başına en fazla +%40 ile sınırlandırılır.
// • Gece saatlerinde (22:45 vb.) yarınki ilk seferi otomatik hesaplar ve >3s
//   gece beklemesini (22:30–05:30) işaretler.
// • Muğla dışı başlangıç noktalarını en uygun giriş kapısına (Milas/Yatağan/
//   Menteşe/Seydikemer/Fethiye veya >250 km için BJV/DLM) bağlar.
// • Uyarıları normalize ederek tekilleştirir.

import {
  MUGLA_TRANSIT_NODES,
  MUGLA_TRANSIT_EDGES,
  TRANSIT_NODE_BY_ID,
  type TransitEdge,
  type TransitMode,
  type TransitNode,
} from "./muglaTransitData";
import {
  calculateMuglaTaxiEstimate,
  isInsideMugla,
  resolveExternalEntryGate,
  type GeoPlace,
  type TaxiEstimate,
} from "./geo";
import {
  calculateDistanceKm,
  TRANSIT_STOP_SNAP_MAX_DISTANCE_KM,
  findNearestDistrictOrStop,
  type NearestMatchResult,
} from "@/lib/geoUtils";

export type TransitProvenance = "Resmi Tarife" | "Canlı Uyarı" | "Tahmini Süre";
export type TravelMode = "transit" | "driving" | "car" | "walk" | "all";

export interface TransitDisruption {
  id: string;
  kind: "road" | "ferry";
  severity: "low" | "medium" | "high";
  /** Etkilenen kenar kimlikleri (taban id) */
  edgeIds?: string[];
  /** Etkilenen ilçe kimlikleri */
  districtIds?: string[];
  /** Etkilenen düğüm kimlikleri */
  nodeIds?: string[];
  /** Yalnızca bu modlara uygulanır */
  appliesToModes?: TransitMode[];
  /** Süreye eklenecek gecikme (dakika) */
  penaltyMin?: number;
  /** true ise kenar kapalıdır (rota alternatif aramaya zorlanır) */
  disabled?: boolean;
  message: string;
  /** Resmi kaynak adı (örn. "MUTTAŞ Duyurular") */
  source: string;
  sourceUrl?: string;
  updatedAt?: string;
}

export interface RouteLeg {
  fromNodeId: string;
  toNodeId: string;
  /** Özel yer / il dışı şehir / mahalle adı (varsa UI doğrudan bunu gösterir) */
  fromLabel?: string;
  toLabel?: string;
  mode: TransitMode;
  lineCode?: string;
  operator?: string;
  /** Başlangıç anına göre mutlak dakika */
  departMinAbs: number;
  arriveMinAbs: number;
  durationMin: number;
  waitMin: number;
  fareTRY?: number;
  distanceKm?: number;
  url?: string;
  provenance: TransitProvenance;
  /** Bu bacağı etkileyen canlı uyarı mesajları (tekilleştirilmiş) */
  disruptionNotes: string[];
  disruptionSources: { source: string; url?: string }[];
  /** Harita çizimi için özel koordinatlar (grafik dışı düğüm varsa) */
  fromCoord?: [number, number];
  toCoord?: [number, number];
  /** Türkçe biniş / aktarma / iniş talimatı */
  instructionTr: string;
  /** İngilizce biniş / aktarma / iniş talimatı */
  instructionEn: string;
}

export interface RoutePlan {
  found: boolean;
  fromNodeId: string;
  toNodeId: string;
  fromLabel?: string;
  toLabel?: string;
  travelMode: TravelMode;
  /** ISO 8601 (Europe/Istanbul yerel saatinden üretilir) */
  departAtIso: string;
  arriveAtIso: string;
  totalDurationMin: number;
  totalWaitMin: number;
  /** İlk sefere kadar geçen bekleme (gece beklemesi totalDurationMin'e eklenmez) */
  initialWaitMin: number;
  /** İlk kalkış saati (Europe/Istanbul HH:MM) */
  firstDepartureClock: string;
  totalFareTRY: number;
  totalDistanceKm: number;
  taxiEstimate: TaxiEstimate;
  /** İlk sefer ertesi güne sarkıyorsa true (ör. 22:45 gece araması) */
  nextDayDeparture: boolean;
  /** 22:30–05:30 aralığında 3 saatten uzun gece beklemesi varsa true */
  isOvernightWait: boolean;
  /** Gece beklemesinin gerçekleştiği aktarma/kalkış düğümü */
  waitHubNodeId?: string;
  legs: RouteLeg[];
  /** Rotayı kesen aktif uyarılar (tekilleştirilmiş, resmi kaynak bağlantılı) */
  warnings: TransitDisruption[];
  /** Rota bulunamadıysa insan-dili neden */
  reason?: string;
}

const TRANSFER_BUFFER_MIN = 10;
const MAX_DAY_OFFSET = 14;
/** Canlı trafik/yol gecikmesi herhangi bir kenarın temel süresinin en fazla %40'ı kadar olabilir */
export const MAX_TRAFFIC_PENALTY_RATIO = 0.4;

// ── Zaman dilimi yardımcıları ────────────────────────────────────────────────
const ISTANBUL_DTF = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Istanbul",
  weekday: "short",
  year: "numeric",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

export interface IstanbulClock {
  dow: number;
  minutes: number;
  month: number;
  year: number;
}

/** Bir Date için Europe/Istanbul yerel saatini (gün/dakika/ay/yıl) döndürür. */
export function getIstanbulClock(date: Date): IstanbulClock {
  const parts = ISTANBUL_DTF.formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return {
    dow: WEEKDAY_INDEX[get("weekday")] ?? 0,
    minutes: Number(get("hour")) * 60 + Number(get("minute")),
    month: Number(get("month")),
    year: Number(get("year")),
  };
}

function parseHHMM(value: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value).trim());
  if (!m) return NaN;
  return Number(m[1]) * 60 + Number(m[2]);
}

// ── Uyarı normalizasyonu & tekilleştirme ─────────────────────────────────────
const SEVERITY_RANK: Record<TransitDisruption["severity"], number> = {
  high: 3,
  medium: 2,
  low: 1,
};

export function normalizeWarningText(message: string): string {
  return String(message || "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]|\uFE0F/gu, " ")
    .replace(/^\s*(?:uyarı|uyari|trafik|canlı uyarı|canli uyari)\s*[:\-–—]\s*/i, "")
    .toLocaleLowerCase("tr-TR")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeWarningKey(d: Pick<TransitDisruption, "kind" | "districtIds" | "edgeIds" | "message">): string {
  const districtKey = (d.districtIds ?? []).slice().sort().join(",");
  const edgeKey = (d.edgeIds ?? []).slice().sort().join(",");
  const normMsg = normalizeWarningText(d.message);

  // Aynı ilçe için birden fazla "trafik / yoğunluk" uyarısını tekilleştir (örn. "⚠️ Trafik: Bodrum")
  if (
    d.kind === "road" &&
    districtKey &&
    /(trafik|yoğunluk|yogunluk|sıkışık|sikisik|yavaşlama|yavaslama|bodrum|fethiye|marmaris|milas|menteşe|mentese|dalaman|ortaca|datça|datca)/i.test(
      normMsg
    ) &&
    !/çalışma|calisma|heyelan|kapalı|kapali|kaza/i.test(normMsg)
  ) {
    return `road-traffic:${districtKey}`;
  }

  return `${d.kind}|${districtKey}|${edgeKey}|${normMsg}`;
}

/**
 * Tekrar eden uyarıları (ör. birden fazla "⚠️ Trafik: Bodrum" veya aynı kaynak metni)
 * normalize ederek tekilleştirir; yüksek şiddetli kayıt korunur.
 */
export function deduplicateDisruptions(disruptions: TransitDisruption[]): TransitDisruption[] {
  const byKey = new Map<string, TransitDisruption>();
  for (const d of disruptions) {
    if (!d || !d.message) continue;
    const key = normalizeWarningKey(d);
    const existing = byKey.get(key);
    if (!existing || SEVERITY_RANK[d.severity] > SEVERITY_RANK[existing.severity]) {
      byKey.set(key, d);
    }
  }
  return Array.from(byKey.values());
}

export function deduplicateWarningStrings(notes: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const note of notes) {
    const key = normalizeWarningText(note);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(note.trim());
  }
  return out;
}

// ── Grafik genişletme (çift yönlü kenarlar) ──────────────────────────────────
export interface DirectedEdge extends TransitEdge {
  baseId: string;
}

let cachedAdjacency: Map<string, DirectedEdge[]> | null = null;

export function getAdjacency(): Map<string, DirectedEdge[]> {
  if (cachedAdjacency) return cachedAdjacency;
  const adjacency = new Map<string, DirectedEdge[]>();
  const push = (edge: DirectedEdge) => {
    const list = adjacency.get(edge.from);
    if (list) list.push(edge);
    else adjacency.set(edge.from, [edge]);
  };
  for (const edge of MUGLA_TRANSIT_EDGES) {
    push({ ...edge, baseId: edge.id });
    if (edge.bidirectional && edge.from !== edge.to) {
      push({ ...edge, id: `${edge.id}~rev`, baseId: edge.id, from: edge.to, to: edge.from });
    }
  }
  cachedAdjacency = adjacency;
  return adjacency;
}

// ── Tarife çözümleme ─────────────────────────────────────────────────────────
interface ScheduleContext {
  startDow: number;
  startMod: number;
  startDate: Date;
}

function monthAtOffset(startDate: Date, dayOffset: number): number {
  const d = new Date(startDate.getTime() + dayOffset * 86_400_000);
  return getIstanbulClock(d).month;
}

function candidateTimes(edge: DirectedEdge): number[] {
  if (edge.departures && edge.departures.length > 0) {
    return edge.departures.map(parseHHMM).filter((v) => Number.isFinite(v));
  }
  if (edge.frequency) {
    const first = parseHHMM(edge.frequency.first);
    const last = parseHHMM(edge.frequency.last);
    const step = edge.frequency.everyMin > 0 ? edge.frequency.everyMin : 30;
    if (!Number.isFinite(first) || !Number.isFinite(last) || last < first) return [];
    const out: number[] = [];
    for (let t = first; t <= last; t += step) out.push(t);
    return out;
  }
  return [];
}

/**
 * Verilen kenar için `cursorAbs`'ten sonraki ilk kalkış zamanını (mutlak dk)
 * döndürür. Gün ve sezon (ay) kısıtları Europe/Istanbul saatine göre uygulanır.
 * Gece 22:45 gibi saatlerde otomatik olarak ertesi günün ilk seferini bulur.
 */
export function nextDepartureAbs(edge: DirectedEdge, cursorAbs: number, ctx: ScheduleContext): number | null {
  const times = candidateTimes(edge);
  if (times.length === 0) return null;
  const operatingDays = edge.days && edge.days.length > 0 ? edge.days : [0, 1, 2, 3, 4, 5, 6];
  const months = edge.months && edge.months.length > 0 ? edge.months : null;

  let best: number | null = null;
  for (let dayOffset = 0; dayOffset <= MAX_DAY_OFFSET; dayOffset += 1) {
    const dow = (ctx.startDow + dayOffset) % 7;
    if (!operatingDays.includes(dow)) continue;
    if (months && !months.includes(monthAtOffset(ctx.startDate, dayOffset))) continue;
    const midnightAbs = dayOffset * 1440 - ctx.startMod;
    for (const t of times) {
      const abs = midnightAbs + t;
      if (abs < cursorAbs) continue;
      if (best === null || abs < best) best = abs;
      break;
    }
    if (best !== null && dayOffset > 0) {
      break;
    }
  }
  return best;
}

// ── Uyarı eşleştirme ─────────────────────────────────────────────────────────
function disruptionAffectsEdge(disruption: TransitDisruption, edge: DirectedEdge): boolean {
  if (disruption.appliesToModes && !disruption.appliesToModes.includes(edge.mode)) return false;
  if (disruption.edgeIds && disruption.edgeIds.includes(edge.baseId)) return true;
  if (disruption.nodeIds && (disruption.nodeIds.includes(edge.from) || disruption.nodeIds.includes(edge.to))) return true;
  if (disruption.districtIds && disruption.districtIds.length > 0) {
    const fromDistrict = TRANSIT_NODE_BY_ID[edge.from]?.districtId;
    const toDistrict = TRANSIT_NODE_BY_ID[edge.to]?.districtId;
    if (
      (fromDistrict && disruption.districtIds.includes(fromDistrict)) ||
      (toDistrict && disruption.districtIds.includes(toDistrict))
    ) {
      return true;
    }
  }
  return false;
}

// ── Basit ikili min-heap ─────────────────────────────────────────────────────
class MinHeap {
  private heap: { node: string; abs: number }[] = [];

  get size(): number {
    return this.heap.length;
  }

  push(node: string, abs: number): void {
    this.heap.push({ node, abs });
    let i = this.heap.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.heap[parent].abs <= this.heap[i].abs) break;
      [this.heap[parent], this.heap[i]] = [this.heap[i], this.heap[parent]];
      i = parent;
    }
  }

  pop(): { node: string; abs: number } | undefined {
    if (this.heap.length === 0) return undefined;
    const top = this.heap[0];
    const last = this.heap.pop()!;
    if (this.heap.length > 0) {
      this.heap[0] = last;
      let i = 0;
      const n = this.heap.length;
      for (;;) {
        const l = 2 * i + 1;
        const r = 2 * i + 2;
        let smallest = i;
        if (l < n && this.heap[l].abs < this.heap[smallest].abs) smallest = l;
        if (r < n && this.heap[r].abs < this.heap[smallest].abs) smallest = r;
        if (smallest === i) break;
        [this.heap[smallest], this.heap[i]] = [this.heap[i], this.heap[smallest]];
        i = smallest;
      }
    }
    return top;
  }
}

interface PrevEntry {
  from: string;
  edge: DirectedEdge;
  departAbs: number;
  arriveAbs: number;
  disruptionNotes: string[];
  disruptionSources: { source: string; url?: string }[];
  penalty: number;
}

export interface PlanRouteOptions {
  fromNodeId: string;
  toNodeId: string;
  departAt?: Date;
  disruptions?: TransitDisruption[];
  /**
   * "transit": yalnızca toplu taşıma (bus, dolmus, ferry, walk) — ASLA "road" üretmez.
   * "driving": yalnızca özel araç karayolu ("road").
   * "all": tüm kenarlar üzerinden en kısa süre (varsayılan, geriye dönük uyumlu).
   */
  travelMode?: TravelMode;
}

function isEdgeAllowedForMode(edge: DirectedEdge, travelMode: TravelMode): boolean {
  if (travelMode === "transit") {
    return edge.mode !== "road";
  }
  if (travelMode === "driving" || travelMode === "car") {
    return edge.mode === "road";
  }
  return true;
}

function formatClockHHMM(totalMinutesFromMidnight: number): string {
  const mod = ((Math.round(totalMinutesFromMidnight) % 1440) + 1440) % 1440;
  const hh = String(Math.floor(mod / 60)).padStart(2, "0");
  const mm = String(mod % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function buildLegInstructions(
  leg: Pick<RouteLeg, "fromNodeId" | "toNodeId" | "fromLabel" | "toLabel" | "mode" | "lineCode" | "operator">,
  isTransfer: boolean,
): { instructionTr: string; instructionEn: string } {
  const fromTr = leg.fromLabel || TRANSIT_NODE_BY_ID[leg.fromNodeId]?.name || leg.fromNodeId;
  const toTr = leg.toLabel || TRANSIT_NODE_BY_ID[leg.toNodeId]?.name || leg.toNodeId;
  const fromEn = leg.fromLabel || TRANSIT_NODE_BY_ID[leg.fromNodeId]?.nameEn || fromTr;
  const toEn = leg.toLabel || TRANSIT_NODE_BY_ID[leg.toNodeId]?.nameEn || toTr;
  const lineStr = leg.lineCode ? `${leg.lineCode} ` : "";
  const opStr = leg.operator ? `(${leg.operator}) ` : "";

  if (leg.mode === "road") {
    return {
      instructionTr: `${fromTr} çıkışından ${toTr} yönüne karayolunu izleyin.`,
      instructionEn: `Drive from ${fromEn} toward ${toEn}.`,
    };
  }
  if (leg.mode === "walk") {
    return {
      instructionTr: `${fromTr} noktasından ${toTr} yönüne yürüyerek ilerleyin ve hedefe ulaşın.`,
      instructionEn: `Walk from ${fromEn} to ${toEn} to board or transfer.`,
    };
  }
  if (leg.mode === "ferry") {
    return {
      instructionTr: `${fromTr} iskelesinden feribota binin, ${toTr} iskelesinde inin.`,
      instructionEn: `Board the ferry at ${fromEn} and get off at ${toEn}.`,
    };
  }
  if (leg.mode === "flight") {
    return {
      instructionTr: `${fromTr} havalimanından uçağa binin, ${toTr} terminalinde inin.`,
      instructionEn: `Board your flight from ${fromEn} and get off at ${toEn}.`,
    };
  }
  const vehicleTr = leg.mode === "dolmus" ? "dolmuşa" : "otobüse";
  const vehicleEn = leg.mode === "dolmus" ? "dolmuş" : "bus";
  const prefixTr = isTransfer ? `${fromTr} noktasında aktarma yaparak ` : `${fromTr} durağından `;
  const prefixEn = isTransfer ? `Transfer at ${fromEn} and board ` : `Board `;
  return {
    instructionTr: `${prefixTr}${lineStr}${opStr}${vehicleTr} binin, ${toTr} durağında inin.`,
    instructionEn: `${prefixEn}the ${lineStr}${opStr}${vehicleEn} from ${fromEn} and get off at ${toEn}.`,
  };
}

/** Verilen bekleme aralığının gece (22:30–05:30) içinde >180 dk olup olmadığını tespit eder. */
export function detectOvernightWait(
  startMod: number,
  legs: RouteLeg[],
  originNodeId: string
): { isOvernightWait: boolean; nextDayDeparture: boolean; waitHubNodeId?: string } {
  if (legs.length === 0) {
    return { isOvernightWait: false, nextDayDeparture: false };
  }
  const firstDepartMod = startMod + legs[0].departMinAbs;
  const nextDayDeparture = firstDepartMod >= 1440;

  for (let i = 0; i < legs.length; i += 1) {
    const leg = legs[i];
    if (leg.waitMin < 180) continue;
    const waitStartAbs = i === 0 ? 0 : legs[i - 1].arriveMinAbs;
    const waitStartClock = ((startMod + waitStartAbs) % 1440 + 1440) % 1440;
    const waitEndAbs = leg.departMinAbs;
    const crossesNightWindow =
      waitStartClock >= 22 * 60 + 30 ||
      waitStartClock < 5 * 60 + 30 ||
      waitEndAbs - waitStartAbs >= 300 ||
      startMod + waitStartAbs < 1440 && startMod + waitEndAbs >= 1440 + 5 * 60;
    if (crossesNightWindow) {
      return {
        isOvernightWait: true,
        nextDayDeparture,
        waitHubNodeId: i === 0 ? originNodeId : leg.fromNodeId,
      };
    }
  }

  return { isOvernightWait: false, nextDayDeparture };
}

/** Zaman-bağımlı Dijkstra ile multimodal rota planlar. */
export function planRoute(options: PlanRouteOptions): RoutePlan {
  const departAt = options.departAt ?? new Date();
  const travelMode: TravelMode = options.travelMode ?? "all";
  const disruptions = deduplicateDisruptions(options.disruptions ?? []);
  const clock = getIstanbulClock(departAt);
  const ctx: ScheduleContext = { startDow: clock.dow, startMod: clock.minutes, startDate: departAt };

  const fromNode = TRANSIT_NODE_BY_ID[options.fromNodeId];
  const toNode = TRANSIT_NODE_BY_ID[options.toNodeId];
  const fallbackDistKm =
    fromNode && toNode
      ? Math.max(2, Math.round(haversineKm(fromNode.lat, fromNode.lon, toNode.lat, toNode.lon) * 1.25))
      : 10;

  const emptyPlan = (reason: string): RoutePlan => ({
    found: false,
    fromNodeId: options.fromNodeId,
    toNodeId: options.toNodeId,
    travelMode,
    departAtIso: departAt.toISOString(),
    arriveAtIso: departAt.toISOString(),
    totalDurationMin: 0,
    totalWaitMin: 0,
    initialWaitMin: 0,
    firstDepartureClock: formatClockHHMM(clock.minutes),
    totalFareTRY: 0,
    totalDistanceKm: fallbackDistKm,
    taxiEstimate: calculateMuglaTaxiEstimate(fallbackDistKm),
    nextDayDeparture: false,
    isOvernightWait: false,
    legs: [],
    warnings: [],
    reason,
  });

  if (!fromNode || !toNode) {
    return emptyPlan("Geçersiz başlangıç veya varış noktası.");
  }
  if (options.fromNodeId === options.toNodeId) {
    return emptyPlan("Başlangıç ve varış aynı.");
  }

  const adjacency = getAdjacency();
  const bestAbs = new Map<string, number>([[options.fromNodeId, 0]]);
  const prev = new Map<string, PrevEntry>();
  const heap = new MinHeap();
  heap.push(options.fromNodeId, 0);

  const matchedWarnings = new Map<string, TransitDisruption>();

  while (heap.size > 0) {
    const current = heap.pop()!;
    const u = current.node;
    if (current.abs > (bestAbs.get(u) ?? Infinity)) continue;
    if (u === options.toNodeId) break;

    const outgoing = adjacency.get(u) ?? [];
    for (const edge of outgoing) {
      if (!isEdgeAllowedForMode(edge, travelMode)) continue;

      let rawPenalty = 0;
      let disabled = false;
      const notes: string[] = [];
      const sources: { source: string; url?: string }[] = [];
      for (const d of disruptions) {
        if (!disruptionAffectsEdge(d, edge)) continue;
        matchedWarnings.set(d.id, d);
        if (d.disabled) disabled = true;
        rawPenalty += d.penaltyMin ?? 0;
        notes.push(d.message);
        sources.push({ source: d.source, url: d.sourceUrl });
      }
      if (disabled) continue;

      // Gerçekçi trafik gecikme sınırı: kenar süresinin en fazla +%40'ı
      const maxPenalty = Math.max(1, Math.round(edge.durationMin * MAX_TRAFFIC_PENALTY_RATIO));
      const penalty = rawPenalty > 0 ? Math.min(rawPenalty, maxPenalty) : 0;

      const isTransitEdge = Boolean(edge.departures?.length || edge.frequency);
      let departAbs: number;
      if (isTransitEdge) {
        const cursor = u === options.fromNodeId ? 0 : current.abs + TRANSFER_BUFFER_MIN;
        const next = nextDepartureAbs(edge, cursor, ctx);
        if (next === null) continue;
        departAbs = next;
      } else {
        departAbs = current.abs;
      }
      const arriveAbs = departAbs + edge.durationMin + penalty;
      if (arriveAbs < (bestAbs.get(edge.to) ?? Infinity)) {
        bestAbs.set(edge.to, arriveAbs);
        prev.set(edge.to, {
          from: u,
          edge,
          departAbs,
          arriveAbs,
          disruptionNotes: deduplicateWarningStrings(notes),
          disruptionSources: sources,
          penalty,
        });
        heap.push(edge.to, arriveAbs);
      }
    }
  }

  if (!prev.has(options.toNodeId)) {
    return emptyPlan(
      "Bu zaman diliminde kesintisiz bir rota bulunamadı (sefer/feribot penceresi dışında olabilir)."
    );
  }

  // Rota yeniden inşası
  const legs: RouteLeg[] = [];
  let cursorNode = options.toNodeId;
  while (prev.has(cursorNode)) {
    const entry = prev.get(cursorNode)!;
    const departureFrom = entry.from;
    const provenance: TransitProvenance = entry.disruptionNotes.length > 0
      ? "Canlı Uyarı"
      : entry.edge.departures?.length || entry.edge.frequency
        ? "Resmi Tarife"
        : "Tahmini Süre";
    const baseLeg = {
      fromNodeId: departureFrom,
      toNodeId: cursorNode,
      mode: entry.edge.mode,
      lineCode: entry.edge.lineCode,
      operator: entry.edge.operator,
    };
    const instr = buildLegInstructions(baseLeg, false);
    legs.push({
      ...baseLeg,
      departMinAbs: entry.departAbs,
      arriveMinAbs: entry.arriveAbs,
      durationMin: entry.arriveAbs - entry.departAbs,
      waitMin: 0,
      fareTRY: entry.edge.fareTRY,
      distanceKm: entry.edge.distanceKm,
      url: entry.edge.url,
      provenance,
      disruptionNotes: entry.disruptionNotes,
      disruptionSources: entry.disruptionSources,
      instructionTr: instr.instructionTr,
      instructionEn: instr.instructionEn,
    });
    cursorNode = departureFrom;
  }
  legs.reverse();

  let totalWait = 0;
  let totalFare = 0;
  let totalDistanceKm = 0;
  for (let i = 0; i < legs.length; i += 1) {
    const startCursor = i === 0 ? 0 : legs[i - 1].arriveMinAbs;
    legs[i].waitMin = Math.max(0, legs[i].departMinAbs - startCursor);
    totalWait += legs[i].waitMin;
    const updatedInstr = buildLegInstructions(legs[i], i > 0);
    legs[i].instructionTr = updatedInstr.instructionTr;
    legs[i].instructionEn = updatedInstr.instructionEn;
    if (typeof legs[i].fareTRY === "number" && Number.isFinite(legs[i].fareTRY)) {
      totalFare += legs[i].fareTRY!;
    }
    if (typeof legs[i].distanceKm === "number" && Number.isFinite(legs[i].distanceKm)) {
      totalDistanceKm += legs[i].distanceKm!;
    }
  }
  if (totalDistanceKm <= 0) totalDistanceKm = fallbackDistKm;

  const arriveAbs = prev.get(options.toNodeId)!.arriveAbs;
  const initialWaitMin = legs.length > 0 ? legs[0].waitMin : 0;
  const activeJourneyMin = Math.max(0, arriveAbs - initialWaitMin);
  const firstDepartureClock = formatClockHHMM(clock.minutes + (legs[0]?.departMinAbs ?? 0));
  const routeNodeIds = new Set<string>([options.fromNodeId, options.toNodeId]);
  const routeEdgeIds = new Set<string>();
  for (const leg of legs) {
    routeNodeIds.add(leg.fromNodeId);
    routeNodeIds.add(leg.toNodeId);
  }
  for (const leg of legs) {
    const outgoing = adjacency.get(leg.fromNodeId) ?? [];
    for (const edge of outgoing) {
      if (edge.to === leg.toNodeId) routeEdgeIds.add(edge.baseId);
    }
  }

  const rawWarnings = Array.from(matchedWarnings.values()).filter((d) =>
    (d.edgeIds && d.edgeIds.some((id) => routeEdgeIds.has(id))) ||
    (d.nodeIds && d.nodeIds.some((id) => routeNodeIds.has(id))) ||
    (d.districtIds &&
      d.districtIds.some((id) => {
        for (const nid of routeNodeIds) {
          if (TRANSIT_NODE_BY_ID[nid]?.districtId === id) return true;
        }
        return false;
      }))
  );

  const warnings = deduplicateDisruptions(rawWarnings);
  const overnight = detectOvernightWait(clock.minutes, legs, options.fromNodeId);

  return {
    found: true,
    fromNodeId: options.fromNodeId,
    toNodeId: options.toNodeId,
    travelMode,
    departAtIso: departAt.toISOString(),
    arriveAtIso: new Date(departAt.getTime() + arriveAbs * 60_000).toISOString(),
    totalDurationMin: activeJourneyMin,
    totalWaitMin: totalWait,
    initialWaitMin,
    firstDepartureClock,
    totalFareTRY: totalFare,
    totalDistanceKm: Math.round(totalDistanceKm * 10) / 10,
    taxiEstimate: calculateMuglaTaxiEstimate(totalDistanceKm),
    nextDayDeparture: overnight.nextDayDeparture,
    isOvernightWait: overnight.isOvernightWait,
    waitHubNodeId: overnight.waitHubNodeId,
    legs,
    warnings,
  };
}

export interface PlanPlaceRouteOptions {
  fromPlace: GeoPlace;
  toPlace: GeoPlace;
  departAt?: Date;
  disruptions?: TransitDisruption[];
  travelMode?: TravelMode;
}

/**
 * Herhangi bir Muğla mahallesi, oteli, marinası veya il dışı şehri (Didim, İzmir,
 * Antalya, İstanbul vb.) doğrudan Muğla transit ağına bağlayarak uçtan uca rota üretir.
 */
export function planPlaceRoute(options: PlanPlaceRouteOptions): RoutePlan {
  const { fromPlace, toPlace } = options;
  const departAt = options.departAt ?? new Date();
  const travelMode: TravelMode = options.travelMode ?? "transit";
  const disruptions = deduplicateDisruptions(options.disruptions ?? []);

  const fromIsInside =
    Boolean(fromPlace.graphNodeId && TRANSIT_NODE_BY_ID[fromPlace.graphNodeId]) ||
    isInsideMugla(fromPlace.lat, fromPlace.lon, `${fromPlace.name} ${fromPlace.province || ""}`);
  const toIsInside =
    Boolean(toPlace.graphNodeId && TRANSIT_NODE_BY_ID[toPlace.graphNodeId]) ||
    isInsideMugla(toPlace.lat, toPlace.lon, `${toPlace.name} ${toPlace.province || ""}`);

  let preLeg: RouteLeg | null = null;
  let postLeg: RouteLeg | null = null;
  let coreFromId: string;
  let coreToId: string;

  // Hedef düğümü önce belirle (il dışı giriş kapısı seçimi hedefe göre optimize edilir)
  const toSnap =
    toPlace.graphNodeId && TRANSIT_NODE_BY_ID[toPlace.graphNodeId]
      ? null
      : toIsInside
        ? nearestNodeMatch(toPlace.lat, toPlace.lon, TRANSIT_STOP_SNAP_MAX_DISTANCE_KM)
        : null;

  if (toPlace.graphNodeId && TRANSIT_NODE_BY_ID[toPlace.graphNodeId]) {
    coreToId = toPlace.graphNodeId;
  } else if (toIsInside && toSnap?.match) {
    const hub = toSnap.match;
    coreToId = hub.id;
    const dKm = Math.round(toSnap.distanceKm * 10) / 10;
    if (dKm >= 0.3) {
      const isWalk = dKm <= 1.5;
      const isDriving = travelMode === "driving" || travelMode === "car";
      const mode: TransitMode = isDriving ? "road" : isWalk ? "walk" : "dolmus";
      const durMin = isWalk ? Math.max(5, Math.round(dKm * 13)) : Math.max(8, Math.round(dKm * 2.1));
      const postBase = {
        fromNodeId: hub.id,
        toNodeId: toPlace.id,
        fromLabel: hub.name,
        toLabel: toPlace.name,
        mode,
        operator: isWalk ? "Yürüme" : `${hub.name} Bölge Dolmuşu`,
      };
      const postInstr = buildLegInstructions(postBase, true);
      postLeg = {
        ...postBase,
        departMinAbs: 0,
        arriveMinAbs: durMin,
        durationMin: durMin,
        waitMin: isWalk || isDriving ? 0 : 8,
        fareTRY: isWalk || isDriving ? 0 : 30,
        distanceKm: dKm,
        provenance: "Tahmini Süre",
        disruptionNotes: [],
        disruptionSources: [],
        fromCoord: [hub.lat, hub.lon],
        toCoord: [toPlace.lat, toPlace.lon],
        instructionTr: postInstr.instructionTr,
        instructionEn: postInstr.instructionEn,
      };
    }
  } else {
    const gate = resolveExternalEntryGate(toPlace);
    coreToId = gate.gateNodeId;
    const isDriving = travelMode === "driving" || travelMode === "car";
    const postBase = {
      fromNodeId: gate.gateNodeId,
      toNodeId: toPlace.id,
      fromLabel: gate.gateName,
      toLabel: toPlace.name,
      mode: isDriving ? "road" as TransitMode : gate.mode,
      operator: gate.mode === "flight" ? "İç Hat Uçuş" : "Şehirlerarası Otobüs",
    };
    const postInstr = buildLegInstructions(postBase, true);
    postLeg = {
      ...postBase,
      departMinAbs: 0,
      arriveMinAbs: gate.durationMin,
      durationMin: gate.durationMin,
      waitMin: 15,
      fareTRY: isDriving ? 0 : gate.fareTRY,
      distanceKm: gate.distanceKm,
      provenance: "Tahmini Süre",
      disruptionNotes: [],
      disruptionSources: [],
      fromCoord: [TRANSIT_NODE_BY_ID[gate.gateNodeId].lat, TRANSIT_NODE_BY_ID[gate.gateNodeId].lon],
      toCoord: [toPlace.lat, toPlace.lon],
      instructionTr: postInstr.instructionTr,
      instructionEn: postInstr.instructionEn,
    };
  }

  // Başlangıç düğümünü belirle (il dışı veya kapsam dışı ise Muğla giriş kapısına bağla)
  const fromSnap =
    fromPlace.graphNodeId && TRANSIT_NODE_BY_ID[fromPlace.graphNodeId]
      ? null
      : fromIsInside
        ? nearestNodeMatch(fromPlace.lat, fromPlace.lon, TRANSIT_STOP_SNAP_MAX_DISTANCE_KM)
        : null;

  if (fromPlace.graphNodeId && TRANSIT_NODE_BY_ID[fromPlace.graphNodeId]) {
    coreFromId = fromPlace.graphNodeId;
  } else if (fromIsInside && fromSnap?.match) {
    const hub = fromSnap.match;
    coreFromId = hub.id;
    const dKm = Math.round(fromSnap.distanceKm * 10) / 10;
    if (dKm >= 0.3) {
      const isWalk = dKm <= 1.5;
      const isDriving = travelMode === "driving" || travelMode === "car";
      const mode: TransitMode = isDriving ? "road" : isWalk ? "walk" : "dolmus";
      const durMin = isWalk ? Math.max(5, Math.round(dKm * 13)) : Math.max(8, Math.round(dKm * 2.1));
      const preBase = {
        fromNodeId: fromPlace.id,
        toNodeId: hub.id,
        fromLabel: fromPlace.name,
        toLabel: hub.name,
        mode,
        operator: isWalk ? "Yürüme" : `${hub.name} Bölge Dolmuşu`,
      };
      const preInstr = buildLegInstructions(preBase, false);
      preLeg = {
        ...preBase,
        departMinAbs: 0,
        arriveMinAbs: durMin,
        durationMin: durMin,
        waitMin: 0,
        fareTRY: isWalk || isDriving ? 0 : 30,
        distanceKm: dKm,
        provenance: "Tahmini Süre",
        disruptionNotes: [],
        disruptionSources: [],
        fromCoord: [fromPlace.lat, fromPlace.lon],
        toCoord: [hub.lat, hub.lon],
        instructionTr: preInstr.instructionTr,
        instructionEn: preInstr.instructionEn,
      };
    }
  } else {
    const gate = resolveExternalEntryGate(fromPlace, coreToId);
    coreFromId = gate.gateNodeId;
    const isDriving = travelMode === "driving" || travelMode === "car";
    const preBase = {
      fromNodeId: fromPlace.id,
      toNodeId: gate.gateNodeId,
      fromLabel: fromPlace.name,
      toLabel: gate.gateName,
      mode: isDriving ? "road" as TransitMode : gate.mode,
      operator: gate.mode === "flight" ? "İç Hat Uçuş / Giriş Kapısı" : "Şehirlerarası Otobüs / Giriş Kapısı",
    };
    const preInstr = buildLegInstructions(preBase, false);
    preLeg = {
      ...preBase,
      departMinAbs: 0,
      arriveMinAbs: gate.durationMin,
      durationMin: gate.durationMin,
      waitMin: 0,
      fareTRY: isDriving ? 0 : gate.fareTRY,
      distanceKm: gate.distanceKm,
      provenance: "Tahmini Süre",
      disruptionNotes: [],
      disruptionSources: [],
      fromCoord: [fromPlace.lat, fromPlace.lon],
      toCoord: [TRANSIT_NODE_BY_ID[gate.gateNodeId].lat, TRANSIT_NODE_BY_ID[gate.gateNodeId].lon],
      instructionTr: preInstr.instructionTr,
      instructionEn: preInstr.instructionEn,
    };
  }

  // Ön bacak süresi varsa Muğla içi bağlantının kalkış saatini ona göre kaydır
  const preOffsetMin = preLeg ? preLeg.arriveMinAbs + (coreFromId !== coreToId ? TRANSFER_BUFFER_MIN : 0) : 0;
  const innerDepartAt = new Date(departAt.getTime() + preOffsetMin * 60_000);
  const startClock = getIstanbulClock(departAt);

  let innerPlan: RoutePlan;
  if (coreFromId === coreToId) {
    const directKm = Math.max(
      1,
      Math.round(haversineKm(fromPlace.lat, fromPlace.lon, toPlace.lat, toPlace.lon) * 1.25 * 10) / 10
    );
    innerPlan = {
      found: Boolean(preLeg || postLeg),
      fromNodeId: coreFromId,
      toNodeId: coreToId,
      travelMode,
      departAtIso: innerDepartAt.toISOString(),
      arriveAtIso: innerDepartAt.toISOString(),
      totalDurationMin: 0,
      totalWaitMin: 0,
      initialWaitMin: 0,
      firstDepartureClock: formatClockHHMM(startClock.minutes),
      totalFareTRY: 0,
      totalDistanceKm: directKm,
      taxiEstimate: calculateMuglaTaxiEstimate(directKm),
      nextDayDeparture: false,
      isOvernightWait: false,
      legs: [],
      warnings: [],
      reason: preLeg || postLeg ? undefined : "Başlangıç ve varış aynı.",
    };
  } else {
    innerPlan = planRoute({
      fromNodeId: coreFromId,
      toNodeId: coreToId,
      departAt: innerDepartAt,
      disruptions,
      travelMode,
    });
  }

  if (!innerPlan.found) {
    return {
      ...innerPlan,
      fromLabel: fromPlace.name,
      toLabel: toPlace.name,
    };
  }

  const combinedLegs: RouteLeg[] = [];
  if (preLeg) combinedLegs.push(preLeg);

  for (const leg of innerPlan.legs) {
    combinedLegs.push({
      ...leg,
      departMinAbs: leg.departMinAbs + preOffsetMin,
      arriveMinAbs: leg.arriveMinAbs + preOffsetMin,
    });
  }

  if (postLeg) {
    const lastArrive = combinedLegs.length > 0 ? combinedLegs[combinedLegs.length - 1].arriveMinAbs : 0;
    const postDepart = lastArrive + postLeg.waitMin;
    combinedLegs.push({
      ...postLeg,
      departMinAbs: postDepart,
      arriveMinAbs: postDepart + postLeg.durationMin,
    });
  }

  const endArriveAbs =
    combinedLegs.length > 0 ? combinedLegs[combinedLegs.length - 1].arriveMinAbs : 0;
  let totalWaitMin = 0;
  let totalFareTRY = 0;
  let totalDistanceKm = 0;
  for (let i = 0; i < combinedLegs.length; i += 1) {
    const startCursor = i === 0 ? 0 : combinedLegs[i - 1].arriveMinAbs;
    combinedLegs[i].waitMin = Math.max(0, combinedLegs[i].departMinAbs - startCursor);
    totalWaitMin += combinedLegs[i].waitMin;
    totalFareTRY += combinedLegs[i].fareTRY ?? 0;
    totalDistanceKm += combinedLegs[i].distanceKm ?? 0;
  }
  if (totalDistanceKm <= 0) {
    totalDistanceKm = Math.max(
      2,
      Math.round(haversineKm(fromPlace.lat, fromPlace.lon, toPlace.lat, toPlace.lon) * 1.25)
    );
  }

  const initialWaitMin = combinedLegs.length > 0 ? combinedLegs[0].waitMin : 0;
  const totalDurationMin = Math.max(0, endArriveAbs - initialWaitMin);
  const firstDepartureClock = formatClockHHMM(startClock.minutes + (combinedLegs[0]?.departMinAbs ?? 0));
  const overnight = detectOvernightWait(startClock.minutes, combinedLegs, coreFromId);

  return {
    found: true,
    fromNodeId: coreFromId,
    toNodeId: coreToId,
    fromLabel: fromPlace.name,
    toLabel: toPlace.name,
    travelMode,
    departAtIso: departAt.toISOString(),
    arriveAtIso: new Date(departAt.getTime() + endArriveAbs * 60_000).toISOString(),
    totalDurationMin,
    totalWaitMin,
    initialWaitMin,
    firstDepartureClock,
    totalFareTRY,
    totalDistanceKm: Math.round(totalDistanceKm * 10) / 10,
    taxiEstimate: calculateMuglaTaxiEstimate(totalDistanceKm),
    nextDayDeparture: overnight.nextDayDeparture,
    isOvernightWait: overnight.isOvernightWait,
    waitHubNodeId: overnight.waitHubNodeId,
    legs: combinedLegs,
    warnings: deduplicateDisruptions(innerPlan.warnings),
  };
}

// ── Konum yardımcıları (Turf.js jeodezik mesafe + kapsam sınırı) ──────────────
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return calculateDistanceKm({ lat: lat1, lon: lon1 }, { lat: lat2, lon: lon2 });
}

/**
 * Verilen koordinatı `maxDistanceKm` sınırı içinde en yakın Muğla transit düğümüne eşler.
 * Sınır aşılırsa `match: null` ve açık harici/kapsam dışı etiketi döner.
 */
export function nearestNodeMatch(
  lat: number,
  lon: number,
  maxDistanceKm: number = TRANSIT_STOP_SNAP_MAX_DISTANCE_KM
): NearestMatchResult<TransitNode> {
  return findNearestDistrictOrStop({ lat, lon }, MUGLA_TRANSIT_NODES, { maxDistanceKm });
}

/** Verilen koordinata en yakın transit düğümünü döndürür. */
export function nearestNode(lat: number, lon: number): TransitNode {
  const res = findNearestDistrictOrStop({ lat, lon }, MUGLA_TRANSIT_NODES, {
    maxDistanceKm: Infinity,
  });
  return res.nearestCandidate ?? MUGLA_TRANSIT_NODES[0];
}

/** Yerel düğüm listesinde ad ile arama (ağ/çevrimdışı yedek). */
export function searchTransitNodes(query: string, limit = 6): TransitNode[] {
  const q = query.trim().toLocaleLowerCase("tr-TR");
  if (!q) return MUGLA_TRANSIT_NODES.slice(0, limit);
  const scored = MUGLA_TRANSIT_NODES.map((node) => {
    const name = node.name.toLocaleLowerCase("tr-TR");
    const nameEn = node.nameEn.toLocaleLowerCase("tr-TR");
    let score = 0;
    if (name.startsWith(q) || nameEn.startsWith(q)) score = 3;
    else if (name.includes(q) || nameEn.includes(q)) score = 2;
    return { node, score };
  })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((s) => s.node);
}

/** "1s 25dk" biçiminde süre etiketi. */
export function formatDurationTR(minutes: number, lang: "tr" | "en" = "tr"): string {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  const hourUnit = lang === "en" ? "h" : "s";
  const minUnit = lang === "en" ? "min" : "dk";
  if (h === 0) return `${m}${minUnit}`;
  if (m === 0) return `${h}${hourUnit}`;
  return `${h}${hourUnit} ${m}${minUnit}`;
}
