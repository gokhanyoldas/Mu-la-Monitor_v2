// src/utils/transitTransferGraph.ts
// Graph-based transfer discovery for the Muğla multimodal transit network.
//
// Amaç: origin → destination (node id'leri) için 0-transfer (doğrudan),
// 1-transfer ve en fazla maxTransfers transfer (3 leg) adayları,
// "ortak aktarma durakları" (shared intermediate stops) üzerinden otomatik
// keşfedilir. Her aday data'daki kenarlar (MUGLA_TRANSIT_EDGES) üzerinden
// birleşir; uydurma satır kodu (lineCode) üretilmez — yalnızca mevcut
// kenar verisi kullanılır.
//
// Aday üretimi: cut seti (aktarma noktaları) seçilir, sonra cut'ler arası
// kenarlar sırasında en kısa path'ler (Dijkstra, min kenar süreleri)
// leg olarak bağlanır. Bütün rota tekil (tekrarlanmış node içermez) olmalı.
//
// Veri kaynağı notu: bu modül, data'daki node/kenar envanterinden
// ("durak" düğümleri = MUGLA_TRANSIT_NODES, kenarlar = MUGLA_TRANSIT_EDGES)
// türetir. transport-scrape'in bus_schedule cache'i (route düzey,
// endpoint çiftleri) frontend tarafından tüketilir; duraç seviyesi
// metadata'sı Supabase'de ayrı tablo olarak yok, bu yüzden yerel doğrulanan
// stop grafiği bu modülün tek kaynağıdır (fallback dahil).

import {
  MUGLA_TRANSIT_EDGES,
  MUGLA_TRANSIT_NODES,
  TRANSIT_NODE_BY_ID,
  TransitEdge,
} from "./muglaTransitData";

/** Aktarma başına eklenen ceza (dakika) — muglaTransitGraph'taki
 * TRANSFER_BUFFER_MIN ile aynı değer korunur. */
export const TRANSFER_PENALTY_MIN = 10;

/** Varış noktası havalimanıysa (dlm/bjv) eklenen "shuttle" uygunluk bonusu (dakika). */
export const AIRPORT_SHUTTLE_BONUS = 20;

export interface TransferRouteOption {
  /** Benzersiz kimlik (cut seti "|" ile ayrılmış) */
  id: string;
  origin: string;
  destination: string;
  /** Aktarma (aktarma noktası) düğümleri — node id'leri */
  transferStops: string[];
  /** Tüm leg'ların toplam yol süresi (dakika) */
  totalRideMin: number;
  /** Toplam mesafe (km) */
  totalDistanceKm: number;
  /** transfer cezası (dakika) = TRANSFER_PENALTY_MIN * transferStops.length */
  transferPenaltyMin: number;
  /** Ranking skoru (küçük = önce) */
  score: number;
  /** Rota üzerindeki node id sırası (origin → destination) */
  nodePath: string[];
  /** Her leg'in kenar id listesi (legs = origin → transferStops... → destination) */
  legEdgeIds: string[][];
}

export interface DiscoverTransferRoutesOptions {
  /** Başlangıç node id */
  origin: string;
  /** Varış node id */
  destination: string;
  /** Maksimum aktarma sayısı (varsayılan 2 → en fazla 3 leg) */
  maxTransfers?: number;
  /** Dönen en fazla aday sayısı (varsayılan 3) */
  limit?: number;
}

interface AdjEntry {
  to: string;
  edge: TransitEdge;
}

function buildAdjacency(): Map<string, AdjEntry[]> {
  const adj = new Map<string, AdjEntry[]>();
  for (const node of MUGLA_TRANSIT_NODES) {
    if (!adj.has(node.id)) adj.set(node.id, []);
  }
  for (const edge of MUGLA_TRANSIT_EDGES) {
    if (!adj.has(edge.from)) adj.set(edge.from, []);
    adj.get(edge.from)!.push({ to: edge.to, edge });
    if (edge.bidirectional) {
      if (!adj.has(edge.to)) adj.set(edge.to, []);
      adj.get(edge.to)!.push({ to: edge.from, edge });
    }
  }
  // Kısa yolları ilk bulabilmek için kenarları süreye göre sırala
  for (const list of adj.values()) {
    list.sort((a, b) => a.edge.durationMin - b.edge.durationMin);
  }
  return adj;
}

const ADJ: Map<string, AdjEntry[]> = buildAdjacency();

const ALL_NODE_IDS: string[] = MUGLA_TRANSIT_NODES.map((n) => n.id);

/** Aynı from/to arasındaki en kısa kenarı döndürür (kısa yol için). */
function minEdgeBetween(from: string, to: string): TransitEdge | undefined {
  let best: TransitEdge | undefined;
  for (const entry of ADJ.get(from) ?? []) {
    if (entry.to !== to) continue;
    if (!best || entry.edge.durationMin < best.durationMin) {
      best = entry.edge;
    }
  }
  return best;
}

interface LegPath {
  /** Node id sırası (from → to, basit path) */
  nodes: string[];
  /** Bu legte kullanılan kenar id'leri */
  edgeIds: string[];
  durationMin: number;
  distanceKm: number;
}

/** from → to için en kısa basit path'i bulur (min kenar süreleri). */
function shortestLegPath(from: string, to: string): LegPath | null {
  if (from === to) return null;
  const dist = new Map<string, number>();
  const prev = new Map<string, string>();
  const done = new Set<string>();
  for (const n of ALL_NODE_IDS) dist.set(n, Infinity);
  dist.set(from, 0);
  for (;;) {
    let u: string | null = null;
    let best = Infinity;
    for (const n of ALL_NODE_IDS) {
      if (done.has(n)) continue;
      const d = dist.get(n)!;
      if (d < best) {
        best = d;
        u = n;
      }
    }
    if (u === null || u === to) break;
    if (best === Infinity) break;
    done.add(u);
    for (const entry of ADJ.get(u) ?? []) {
      const nd = best + entry.edge.durationMin;
      if (nd < dist.get(entry.to)!) {
        dist.set(entry.to, nd);
        prev.set(entry.to, u);
      }
    }
  }
  if (!isFinite(dist.get(to)!)) return null;
  // path'i geri reconstruct et
  const nodes: string[] = [];
  let cur: string | null = to;
  while (cur !== null && cur !== from) {
    nodes.push(cur);
    cur = prev.get(cur) ?? null;
  }
  if (cur !== from) return null;
  nodes.push(from);
  nodes.reverse();
  // kenar id'leri ve toplam süre/mesafe
  const edgeIds: string[] = [];
  let durationMin = 0;
  let distanceKm = 0;
  for (let i = 0; i < nodes.length - 1; i++) {
    const e = minEdgeBetween(nodes[i], nodes[i + 1]);
    if (!e) return null;
    edgeIds.push(e.id);
    durationMin += e.durationMin;
    if (typeof e.distanceKm === "number") distanceKm += e.distanceKm;
  }
  return { nodes, edgeIds, durationMin, distanceKm };
}

/** n choose k kombinasyonlarını (deterministik) üretir. */
function* combinations(n: number, k: number): Generator<number[]> {
  if (k < 0 || k > n) return;
  const combo: number[] = [];
  const res: number[][] = [];
  const dfs = (start: number) => {
    if (combo.length === k) {
      res.push([...combo]);
      return;
    }
    for (let i = start; i <= n - (k - combo.length); i++) {
      combo.push(i);
      dfs(i + 1);
      combo.pop();
    }
  };
  dfs(0);
  yield* res;
}

/** Verilen listedeki node'ları en fazla maxCuts adetinde seçilmiş tüm alt küçükleri üretir. */
function* cutCombinations(intermediate: string[], maxCuts: number): Generator<string[]> {
  if (maxCuts < 0) return;
  const n = intermediate.length;
  for (let size = 0; size <= Math.min(maxCuts, n); size++) {
    for (const idx of combinations(n, size)) {
      yield idx.map((i) => intermediate[i]);
    }
  }
}

/** cuts altında bir aday üretir; geçersizse null döner. */
function buildCandidate(
  origin: string,
  destination: string,
  cuts: string[]
): TransferRouteOption | null {
  const boundaries = [origin, ...cuts, destination];
  const legPaths: LegPath[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    if (cuts.length === 0 && i === 0) {
      // 0-transfer (cuts boş) yalnızca doğrudan kenarla mümkündür.
      const direct = minEdgeBetween(origin, destination);
      if (!direct) return null;
      legPaths.push({
        nodes: [origin, destination],
        edgeIds: [direct.id],
        durationMin: direct.durationMin,
        distanceKm: typeof direct.distanceKm === "number" ? direct.distanceKm : 0,
      });
      continue;
    }
    const leg = shortestLegPath(boundaries[i], boundaries[i + 1]);
    if (!leg) return null;
    legPaths.push(leg);
  }

  // Bütün rota tekil olmalı: leg'ler arasında tekrarlanan node yok.
  const visited = new Set<string>([origin]);
  const nodePath: string[] = [origin];
  for (const leg of legPaths) {
    for (let j = 1; j < leg.nodes.length; j++) {
      if (visited.has(leg.nodes[j])) return null;
      visited.add(leg.nodes[j]);
      nodePath.push(leg.nodes[j]);
    }
  }

  let totalRideMin = 0;
  let totalDistanceKm = 0;
  const legEdgeIds: string[][] = [];
  for (const leg of legPaths) {
    legEdgeIds.push(leg.edgeIds);
    totalRideMin += leg.durationMin;
    totalDistanceKm += leg.distanceKm;
  }
  const transferPenaltyMin = TRANSFER_PENALTY_MIN * cuts.length;
  const destNode = TRANSIT_NODE_BY_ID[destination];
  const score =
    totalRideMin + transferPenaltyMin + (destNode && destNode.type === "airport" ? -AIRPORT_SHUTTLE_BONUS : 0);
  return {
    id: cuts.join("|"),
    origin,
    destination,
    transferStops: cuts,
    totalRideMin,
    totalDistanceKm,
    transferPenaltyMin,
    score,
    nodePath,
    legEdgeIds,
  };
}

/**
 * origin → destination için 0-transfer (doğrudan), 1-transfer ve en fazla
 * maxTransfers transferli adayları döner (skorun küçük olan ilk `limit`).
 * Adaylar node yollarının ortak aktarma duraklarına göre bölenlerden
 * oluşur; her aday data'daki kenarları eklersin (kendine ait id'si yok).
 */
export function discoverTransferRoutes(options: DiscoverTransferRoutesOptions): TransferRouteOption[] {
  const { origin, destination } = options;
  const maxTransfers = options.maxTransfers ?? 2;
  const limit = options.limit ?? 3;
  const out: TransferRouteOption[] = [];
  const seen = new Set<string>();

  if (!TRANSIT_NODE_BY_ID[origin] || !TRANSIT_NODE_BY_ID[destination]) return out;

  const intermediates = ALL_NODE_IDS.filter((id) => id !== origin && id !== destination);
  for (const cuts of cutCombinations(intermediates, maxTransfers)) {
    const candidate = buildCandidate(origin, destination, cuts);
    if (!candidate) continue;
    if (seen.has(candidate.id)) continue;
    seen.add(candidate.id);
    out.push(candidate);
  }
  out.sort((a, b) => (a.score - b.score) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out.slice(0, limit);
}
