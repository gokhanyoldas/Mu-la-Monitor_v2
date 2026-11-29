// src/utils/muglaTransitGraph.ts
// Zaman-bağımlı Dijkstra en kısa yol motoru (multimodal, yönlü, ağırlıklı).
//
// Genel çözücüdür: Herhangi bir başlangıç–varış çifti için OPTİMAL otobüs/dolmuş
// hattı, karayolu aktarma kavşağı ve mevsimsel feribot kombinasyonunu otomatik
// keşfeder. Gereksiz terminal dolanması veya geri dönüş (backtracking) üretmez.
//
// Zaman dilimi: Europe/Istanbul. Tarifeler yerel saate göre yorumlanır.

import {
  MUGLA_TRANSIT_NODES,
  MUGLA_TRANSIT_EDGES,
  TRANSIT_NODE_BY_ID,
  type TransitEdge,
  type TransitMode,
  type TransitNode,
} from "./muglaTransitData";

export type TransitProvenance = "Resmi Tarife" | "Canlı Uyarı" | "Tahmini Süre";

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
  mode: TransitMode;
  lineCode?: string;
  operator?: string;
  /** Aynı fiziksel hat/koridor kimliği (ardışık bacakları birleştirmek için) */
  corridorId?: string;
  /** Başlangıç anına göre mutlak dakika */
  departMinAbs: number;
  arriveMinAbs: number;
  /** Yerel (Europe/Istanbul) "HH:MM" biniş saati */
  departClock: string;
  /** Yerel (Europe/Istanbul) "HH:MM" iniş saati */
  arriveClock: string;
  durationMin: number;
  waitMin: number;
  fareTRY?: number;
  distanceKm?: number;
  url?: string;
  /** Bu bacaktaki ara duraklar (yalnızca talimat için) */
  via?: string[];
  /** Yolcuya yönelik biniş/aktarma/iniş talimatı (Türkçe) */
  instructionTr: string;
  /** Yolcuya yönelik biniş/aktarma/iniş talimatı (İngilizce) */
  instructionEn: string;
  provenance: TransitProvenance;
  /** Bu bacağı etkileyen canlı uyarı mesajları */
  disruptionNotes: string[];
  disruptionSources: { source: string; url?: string }[];
}

export interface RoutePlan {
  found: boolean;
  fromNodeId: string;
  toNodeId: string;
  /** ISO 8601 (Europe/Istanbul yerel saatinden üretilir) */
  departAtIso: string;
  arriveAtIso: string;
  /**
   * Yolculuk süresi (araçta geçen + aktarma beklemeleri). İlk kalkışa kadar
   * gece boyu bekleme DAHİL EDİLMEZ — aksi hâlde süre yapay şişer.
   */
  totalDurationMin: number;
  /** İlk binişe kadar bekleme (örn. gece 22:00 aramasında ertesi sabah 07:00'e kadar) */
  initialWaitMin: number;
  /** Aktarmalardaki bekleme toplamı (ilk bekleme hariç) */
  totalWaitMin: number;
  totalFareTRY: number;
  /** İlk seferin yerel saat etiketi "HH:MM" */
  firstDepartureClock?: string;
  legs: RouteLeg[];
  /** Rotayı kesen aktif uyarılar (resmi kaynak bağlantılı) */
  warnings: TransitDisruption[];
  /** Rota bulunamadıysa insan-dili neden */
  reason?: string;
}

const TRANSFER_BUFFER_MIN = 10;
const MAX_DAY_OFFSET = 14;

/**
 * Seyahat modu:
 *  • "transit" → yalnızca toplu taşıma (otobüs/minibüs/feribot); özel araç
 *    ("road") bacakları ASLA üretilmez.
 *  • "car" → karayolu dahil tüm modlar.
 */
export type TravelMode = "transit" | "car";

const MODE_LABEL_TR: Record<TransitMode, string> = {
  bus: "otobüs",
  dolmus: "minibüs",
  ferry: "feribot",
  road: "özel araç",
};

const MODE_LABEL_EN: Record<TransitMode, string> = {
  bus: "bus",
  dolmus: "minibus",
  ferry: "ferry",
  road: "car",
};

/** Mutlak (başlangıca göre) dakikayı yerel "HH:MM" duvar saatine çevirir. */
function clockFromAbs(absMin: number, startMod: number): string {
  const m = ((Math.round(startMod + absMin) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Durak etiketi: toplu taşımada binilen ilçe durağı için "X Otogar" biçimi. */
function stationLabel(nodeId: string, forTransit: boolean, lang: "tr" | "en"): string {
  const node = TRANSIT_NODE_BY_ID[nodeId];
  if (!node) return nodeId;
  const base = lang === "en" ? node.nameEn : node.name;
  if (forTransit && node.type === "district") {
    return lang === "en" ? `${base} Bus Terminal` : `${base} Otogar`;
  }
  return base;
}

/** Her bacağa yolcu-dili biniş/aktarma/iniş talimatı yazar (TR + EN). */
function buildInstructions(legs: RouteLeg[]): void {
  for (let i = 0; i < legs.length; i += 1) {
    const leg = legs[i];
    const next = i + 1 < legs.length ? legs[i + 1] : null;
    const isTransit = leg.mode !== "road";
    const boardTr = stationLabel(leg.fromNodeId, isTransit, "tr");
    const alightTr = stationLabel(leg.toNodeId, isTransit, "tr");
    const boardEn = stationLabel(leg.fromNodeId, isTransit, "en");
    const alightEn = stationLabel(leg.toNodeId, isTransit, "en");

    if (isTransit) {
      const lineTr = leg.lineCode ?? `${leg.operator ?? ""} ${MODE_LABEL_TR[leg.mode]}`.trim();
      const lineEn = leg.lineCode
        ? `line ${leg.lineCode}`
        : `${leg.operator ?? ""} ${MODE_LABEL_EN[leg.mode]}`.trim();
      const viaTr =
        leg.via && leg.via.length > 0
          ? ` (${leg.via.map((v) => TRANSIT_NODE_BY_ID[v]?.name ?? v).join(" → ")} üzerinden)`
          : "";
      const viaEn =
        leg.via && leg.via.length > 0
          ? ` (via ${leg.via.map((v) => TRANSIT_NODE_BY_ID[v]?.nameEn ?? v).join(" → ")})`
          : "";
      let tr = `${boardTr} durağından «${lineTr}» seferine bin → ${alightTr} durağında in${viaTr}.`;
      let en = `Board «${lineEn}» at ${boardEn} → get off at ${alightEn}${viaEn}.`;
      if (next) {
        const nextBoardTr = stationLabel(next.fromNodeId, next.mode !== "road", "tr");
        const nextBoardEn = stationLabel(next.fromNodeId, next.mode !== "road", "en");
        const nextLineTr = next.lineCode ? `${next.lineCode} hattına` : "aktarma aracına";
        const nextLineEn = next.lineCode ? `line ${next.lineCode}` : "the connecting service";
        tr += ` Ardından ${nextBoardTr} durağından ${nextLineTr} aktarma yap.`;
        en += ` Then transfer at ${nextBoardEn} to ${nextLineEn}.`;
      }
      leg.instructionTr = tr;
      leg.instructionEn = en;
    } else {
      leg.instructionTr = `Kendi aracınızla ${boardTr} → ${alightTr} güzergâhını izleyin.`;
      leg.instructionEn = `Drive from ${boardEn} to ${alightEn}.`;
    }
  }
}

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

/** Bir Date için Europe/Istanbul yerel saatini (gün/mini/ay/yıl) döndürür. */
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
      break; // times artan sıralı; bu gün için ilk uygun aday yeterli
    }
    if (best !== null && dayOffset > 0) {
      // İlk uygun gün bulunduğunda daha ileri günler daha geç olacağından dur.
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
   * "transit" → yalnızca toplu taşıma (otobüs/minibüs/feribot); karayolu ("road")
   * bacakları ASLA üretilmez. "car" → karayolu dahil tüm modlar. Varsayılan "car".
   */
  travelMode?: TravelMode;
}

/** Zaman-bağımlı Dijkstra ile multimodal rota planlar. */
export function planRoute(options: PlanRouteOptions): RoutePlan {
  const departAt = options.departAt ?? new Date();
  const disruptions = options.disruptions ?? [];
  const travelMode: TravelMode = options.travelMode ?? "car";
  const clock = getIstanbulClock(departAt);
  const ctx: ScheduleContext = { startDow: clock.dow, startMod: clock.minutes, startDate: departAt };

  const emptyPlan = (reason: string): RoutePlan => ({
    found: false,
    fromNodeId: options.fromNodeId,
    toNodeId: options.toNodeId,
    departAtIso: departAt.toISOString(),
    arriveAtIso: departAt.toISOString(),
    totalDurationMin: 0,
    initialWaitMin: 0,
    totalWaitMin: 0,
    totalFareTRY: 0,
    legs: [],
    warnings: [],
    reason,
  });

  if (!TRANSIT_NODE_BY_ID[options.fromNodeId] || !TRANSIT_NODE_BY_ID[options.toNodeId]) {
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
      // Mod ayrımı: toplu taşıma modunda özel araç ("road") bacakları üretilmez.
      if (travelMode === "transit" && edge.mode === "road") continue;
      let penalty = 0;
      let disabled = false;
      const notes: string[] = [];
      const sources: { source: string; url?: string }[] = [];
      for (const d of disruptions) {
        if (!disruptionAffectsEdge(d, edge)) continue;
        matchedWarnings.set(d.id, d);
        if (d.disabled) disabled = true;
        penalty += d.penaltyMin ?? 0;
        notes.push(d.message);
        sources.push({ source: d.source, url: d.sourceUrl });
      }
      if (disabled) continue;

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
          disruptionNotes: notes,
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
    legs.push({
      fromNodeId: departureFrom,
      toNodeId: cursorNode,
      mode: entry.edge.mode,
      lineCode: entry.edge.lineCode,
      operator: entry.edge.operator,
      corridorId: entry.edge.corridorId,
      departMinAbs: entry.departAbs,
      arriveMinAbs: entry.arriveAbs,
      departClock: clockFromAbs(entry.departAbs, ctx.startMod),
      arriveClock: clockFromAbs(entry.arriveAbs, ctx.startMod),
      durationMin: entry.arriveAbs - entry.departAbs,
      waitMin: 0,
      fareTRY: entry.edge.fareTRY,
      distanceKm: entry.edge.distanceKm,
      url: entry.edge.url,
      via: entry.edge.via,
      instructionTr: "",
      instructionEn: "",
      provenance,
      disruptionNotes: entry.disruptionNotes,
      disruptionSources: entry.disruptionSources,
    });
    cursorNode = departureFrom;
  }
  legs.reverse();

  // Ardışık aynı hat/koridor bacaklarını tek bacakta birleştir (parçalanmayı önler).
  const grouped: RouteLeg[] = [];
  for (const leg of legs) {
    const prevLeg = grouped[grouped.length - 1];
    const sameCorridor =
      prevLeg !== undefined &&
      prevLeg.mode === leg.mode &&
      leg.mode !== "road" &&
      ((leg.lineCode !== undefined && prevLeg.lineCode === leg.lineCode) ||
        (leg.corridorId !== undefined && prevLeg.corridorId === leg.corridorId));
    if (sameCorridor && prevLeg) {
      prevLeg.toNodeId = leg.toNodeId;
      prevLeg.arriveMinAbs = leg.arriveMinAbs;
      prevLeg.arriveClock = leg.arriveClock;
      prevLeg.durationMin = prevLeg.arriveMinAbs - prevLeg.departMinAbs;
      prevLeg.distanceKm = (prevLeg.distanceKm ?? 0) + (leg.distanceKm ?? 0);
      prevLeg.disruptionNotes = [...prevLeg.disruptionNotes, ...leg.disruptionNotes];
      prevLeg.disruptionSources = [...prevLeg.disruptionSources, ...leg.disruptionSources];
      continue;
    }
    grouped.push(leg);
  }

  // Bekleme süreleri: ilk bacak = ilk kalkışa kadar bekleme; sonrakiler aktarma.
  let transferWait = 0;
  for (let i = 0; i < grouped.length; i += 1) {
    const startCursor = i === 0 ? 0 : grouped[i - 1].arriveMinAbs;
    grouped[i].waitMin = Math.max(0, grouped[i].departMinAbs - startCursor);
    if (i > 0) transferWait += grouped[i].waitMin;
  }
  const initialWait = grouped[0].waitMin;

  // Yolculuk süresi = araçta geçen süre + aktarma beklemeleri (gece beklemesi hariç).
  const travelDuration = grouped.reduce((sum, l) => sum + l.durationMin, 0) + transferWait;

  // Her bacağa yolcu-dili biniş/aktarma/iniş talimatı ekle.
  buildInstructions(grouped);

  let totalFare = 0;
  for (const leg of grouped) {
    if (typeof leg.fareTRY === "number" && Number.isFinite(leg.fareTRY)) totalFare += leg.fareTRY;
  }

  const arriveAbs = prev.get(options.toNodeId)!.arriveAbs;
  const routeNodeIds = new Set<string>([options.fromNodeId, options.toNodeId]);
  const routeEdgeIds = new Set<string>();
  for (const leg of grouped) {
    routeNodeIds.add(leg.fromNodeId);
    routeNodeIds.add(leg.toNodeId);
  }
  for (const leg of grouped) {
    const outgoing = adjacency.get(leg.fromNodeId) ?? [];
    for (const edge of outgoing) {
      if (edge.to === leg.toNodeId) routeEdgeIds.add(edge.baseId);
    }
  }

  const warnings = Array.from(matchedWarnings.values()).filter((d) =>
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

  return {
    found: true,
    fromNodeId: options.fromNodeId,
    toNodeId: options.toNodeId,
    departAtIso: departAt.toISOString(),
    arriveAtIso: new Date(departAt.getTime() + arriveAbs * 60_000).toISOString(),
    totalDurationMin: travelDuration,
    initialWaitMin: initialWait,
    totalWaitMin: transferWait,
    totalFareTRY: totalFare,
    firstDepartureClock: grouped[0]?.departClock,
    legs: grouped,
    warnings,
  };
}

// ── Konum yardımcıları ───────────────────────────────────────────────────────
export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

/** Verilen koordinata en yakın transit düğümünü döndürür. */
export function nearestNode(lat: number, lon: number): TransitNode {
  let best = MUGLA_TRANSIT_NODES[0];
  let bestDist = Infinity;
  for (const node of MUGLA_TRANSIT_NODES) {
    const d = haversineKm(lat, lon, node.lat, node.lon);
    if (d < bestDist) {
      bestDist = d;
      best = node;
    }
  }
  return best;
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
