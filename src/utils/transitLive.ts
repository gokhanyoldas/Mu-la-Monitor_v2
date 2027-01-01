// src/utils/transitLive.ts
// Yaşayan ekosistem köprüsü: Supabase canlı verisini (live_data_cache,
// alert_events) transit grafiği için "bozulma" (disruption) kayıtlarına çevirir.
//
// Her bozulma resmi bir kaynak ve bağlantı taşır; rota motoru etkilenen
// karayolu/feribot kenarlarını cezalandırır veya devre dışı bırakır. Canlı
// otobüs GPS'i UYDURULMAZ — yalnızca doğrulanmış tarife + uyarı katmanı.

import { supabase, isSupabaseClientConfigured } from "@/integrations/supabase/client";
import { deduplicateDisruptions, type TransitDisruption } from "./muglaTransitGraph";
import { MUGLA_TRANSIT_NODES } from "./muglaTransitData";
import {
  filterValidTrafficSources,
  formatAlertSourceLabel,
  isPhysicalTrafficCondition,
  type TrafficCorroborationCandidate,
} from "./trafficVerification";

const DISTRICT_NAME_TO_ID: Record<string, string> = (() => {
  const map: Record<string, string> = {};
  for (const node of MUGLA_TRANSIT_NODES) {
    if (node.type !== "district" || !node.districtId) continue;
    map[node.name.toLocaleLowerCase("tr-TR")] = node.districtId;
    map[node.nameEn.toLocaleLowerCase("tr-TR")] = node.districtId;
  }
  map["merkez"] = "mentese";
  return map;
})();

export function normalizeDistrictId(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const key = name.trim().toLocaleLowerCase("tr-TR");
  return DISTRICT_NAME_TO_ID[key] ?? null;
}

function isMuglaDistrict(name: unknown): string | null {
  const id = normalizeDistrictId(name);
  return id;
}

const TRAFFIC_KEYWORDS = /feribot|ferry|sefer|iptal|kapal[ıi]|kaza|heyelan|trafik|yol|kavşak|kavsak|ulaş|ulas/i;

function nowIso(): string {
  return new Date().toISOString();
}

/**
 * Canlı bozulmaları toplar ve normalize ederek tekilleştirir.
 * Ağ/Supabase erişilemezse sessizce boş dizi döner (rota motoru resmi tarife ile devam eder).
 */
export async function fetchTransitDisruptions(): Promise<TransitDisruption[]> {
  if (!isSupabaseClientConfigured) return [];
  const disruptions: TransitDisruption[] = [];
  const seen = new Set<string>();

  const add = (d: TransitDisruption) => {
    if (seen.has(d.id)) return;
    seen.add(d.id);
    disruptions.push(d);
  };

  // 1. TomTom canlı trafik yoğunluğu → karayolu gecikmesi (gerçekçi sınır: max 18 dk)
  try {
    const { data } = await supabase
      .from("live_data_cache")
      .select("data, fetched_at")
      .eq("data_type", "traffic_density")
      .maybeSingle();
    const hotspots = (data?.data as { hotspots?: unknown[] } | null)?.hotspots;
    if (Array.isArray(hotspots)) {
      for (const raw of hotspots) {
        const zone = raw as Record<string, unknown>;
        const districtId = isMuglaDistrict(zone.name);
        const density = Number(zone.density ?? 0);
        if (!districtId || !Number.isFinite(density) || density < 60) continue;
        const penaltyMin = density >= 80 ? 18 : density >= 70 ? 12 : 8;
        add({
          id: `traffic-${districtId}`,
          kind: "road",
          severity: density >= 80 ? "high" : density >= 70 ? "medium" : "low",
          districtIds: [districtId],
          appliesToModes: ["road", "bus", "dolmus"],
          penaltyMin,
          message: `Trafik: ${zone.name} çevresinde canlı yoğunluk %${Math.round(density)} — karayolu süreleri uzayabilir.`,
          source: "TomTom Trafik Akışı",
          sourceUrl: "https://www.tomtom.com/traffic-index/",
          updatedAt: typeof data?.fetched_at === "string" ? data.fetched_at : nowIso(),
        });
      }
    }
  } catch {
    /* canlı trafik yoksa yalnızca tarife kullanılır */
  }

  // 2. Yol & altyapı projeleri (basın takibi) → bilgilendirici yol notu
  try {
    const { data } = await supabase
      .from("live_data_cache")
      .select("data, fetched_at")
      .eq("data_type", "road_works")
      .maybeSingle();
    const projects = (data?.data as { projects?: unknown[] } | null)?.projects;
    if (Array.isArray(projects)) {
      for (const raw of projects) {
        const project = raw as Record<string, unknown>;
        if (String(project.status ?? "").toLowerCase() !== "devam") continue;
        const name = String(project.name ?? "");
        const districtId = MUGLA_TRANSIT_NODES.find(
          (n) => n.type === "district" && name.toLocaleLowerCase("tr-TR").includes(n.name.toLocaleLowerCase("tr-TR"))
        )?.districtId;
        if (!districtId) continue;
        const news = Array.isArray(project.latest_news) ? (project.latest_news[0] as Record<string, unknown>) : null;
        add({
          id: `roadworks-${districtId}-${name.slice(0, 24)}`,
          kind: "road",
          severity: "low",
          districtIds: [districtId],
          appliesToModes: ["road"],
          penaltyMin: 6,
          message: `${name} — devam eden yol çalışması; bu güzergahta yavaşlama beklenebilir.`,
          source: "KGM / Büyükşehir haber takibi",
          sourceUrl: typeof news?.link === "string" ? news.link : undefined,
          updatedAt: typeof data?.fetched_at === "string" ? data.fetched_at : nowIso(),
        });
      }
    }
  } catch {
    /* yol çalışması verisi yoksa atlanır */
  }

  // 3. MUTTAŞ sefer iptali / tarife uyarıları (otonom ajan tarafından yazılır)
  try {
    const { data } = await supabase
      .from("live_data_cache")
      .select("data, fetched_at")
      .eq("data_type", "muttas_transit_overrides")
      .maybeSingle();
    const overrides = (data?.data as { overrides?: unknown[] } | null)?.overrides;
    if (Array.isArray(overrides)) {
      for (const raw of overrides) {
        const o = raw as Record<string, unknown>;
        const kind = o.kind === "ferry" ? "ferry" : "road";
        const edgeIds = Array.isArray(o.edgeIds) ? o.edgeIds.map((v) => String(v)) : undefined;
        const nodeIds = Array.isArray(o.nodeIds) ? o.nodeIds.map((v) => String(v)) : undefined;
        const suppliedPenalty =
          typeof o.penaltyMin === "number" && Number.isFinite(o.penaltyMin) ? o.penaltyMin : null;
        add({
          id: `muttas-${String(o.id ?? Math.random().toString(36).slice(2, 10))}`,
          kind: kind as "road" | "ferry",
          severity: o.cancelled ? "high" : "medium",
          edgeIds,
          nodeIds,
          appliesToModes: kind === "ferry" ? ["ferry"] : ["road", "bus", "dolmus"],
          disabled: Boolean(o.cancelled),
          // Kaynağın verdiği süreyi koru; yalnızca yoksa varsayılan 10 dk uygula.
          // Eski davranış her feribot duyurusunda 10 dk ekleyip tarifeyi bozuyordu.
          penaltyMin: o.cancelled ? 0 : suppliedPenalty ?? 10,
          message: String(o.message ?? "MUTTAŞ sefer/tarife uyarısı"),
          source: String(o.source ?? "MUTTAŞ Duyurular"),
          sourceUrl: typeof o.sourceUrl === "string" ? o.sourceUrl : "https://ulasim.muttas.com.tr",
          updatedAt: typeof data?.fetched_at === "string" ? data.fetched_at : nowIso(),
        });
      }
    }
  } catch {
    /* MUTTAŞ uyarısı yoksa atlanır */
  }

  // 4. alert_events (trafik teyit katmanı) → yol uyarısı
  try {
    const { data } = await supabase
      .from("alert_events")
      .select("id, title, body, metadata, source, created_at")
      .eq("type", "traffic")
      .order("created_at", { ascending: false })
      .limit(8);
    if (Array.isArray(data)) {
      for (const row of data) {
        const record = row as Record<string, unknown>;
        const title = String(record.title ?? "");
        const body = String(record.body ?? "");
        const meta = record.metadata as {
          district?: unknown;
          density?: unknown;
          verified_sources?: TrafficCorroborationCandidate[];
        } | null;
        const districtName = String(meta?.district ?? "");
        const districtId = isMuglaDistrict(districtName || null);
        const validSources = districtName
          ? filterValidTrafficSources(districtName, meta?.verified_sources)
          : [];
        const hasTomTomFlow = typeof meta?.density === "number" && Number.isFinite(meta.density);
        const isGenuinePhysical =
          hasTomTomFlow || validSources.length > 0 || isPhysicalTrafficCondition(`${title} ${body}`);
        if (!isGenuinePhysical) continue;
        if (!TRAFFIC_KEYWORDS.test(title) && validSources.length === 0) continue;
        add({
          id: `alert-${String(record.id)}`,
          kind: "road",
          severity: "medium",
          districtIds: districtId ? [districtId] : undefined,
          appliesToModes: ["road", "bus", "dolmus"],
          penaltyMin: 10,
          message: title,
          source: formatAlertSourceLabel(record.source, "tr"),
          sourceUrl: validSources[0]?.url ?? "https://mugla.gov.tr",
          updatedAt: typeof record.created_at === "string" ? record.created_at : nowIso(),
        });
      }
    }
  } catch {
    /* uyarı yoksa atlanır */
  }

  return deduplicateDisruptions(disruptions);
}
