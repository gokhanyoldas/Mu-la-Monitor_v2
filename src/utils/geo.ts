// src/utils/geo.ts
// Muğla + Türkiye geneli coğrafi arama, mahalle/marina son-mil bağlantısı,
// il dışı giriş kapısı eşleştirmesi, Muğla UKOME taksi tahmini ve
// gece beklemesi için Overpass API konaklama alternatifleri.

import {
  MUGLA_TRANSIT_NODES,
  TRANSIT_NODE_BY_ID,
  type TransitNode,
} from "./muglaTransitData";
import { calculateDistanceKm, findNearestDistrictOrStop } from "@/lib/geoUtils";

export interface GeoPlace {
  id: string;
  name: string;
  nameEn: string;
  lat: number;
  lon: number;
  source: "graph" | "offline" | "nominatim";
  kind: "district" | "airport" | "ferry_pier" | "junction" | "neighborhood" | "marina" | "external" | "poi";
  province?: string;
  /** Doğrudan bir transit grafik düğümüne karşılık geliyorsa id */
  graphNodeId?: string;
  subtitle?: string;
}

export interface ExternalGateConnection {
  gateNodeId: string;
  gateName: string;
  mode: "bus" | "flight";
  distanceKm: number;
  durationMin: number;
  fareTRY: number;
  label: string;
  labelEn: string;
}

export interface TaxiEstimate {
  distanceKm: number;
  durationMin: number;
  fareTRY: number;
  minFareTRY: number;
  maxFareTRY: number;
  tariffNote: string;
  tariffNoteEn: string;
}

export interface NearbyAccommodation {
  id: string;
  name: string;
  kind: "hotel" | "hostel" | "motel" | "guest_house";
  distanceKm: number;
  lat: number;
  lon: number;
  source: "overpass" | "reference";
  mapUrl: string;
}

export function haversineKmGeo(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return calculateDistanceKm({ lat: lat1, lon: lon1 }, { lat: lat2, lon: lon2 });
}

// ── Çevrimdışı Türkiye / il dışı önemli kalkış noktaları ─────────────────────
export const EXTERNAL_TURKEY_PLACES: GeoPlace[] = [
  { id: "ext-didim", name: "Didim", nameEn: "Didim (Aydın)", lat: 37.3755, lon: 27.2675, source: "offline", kind: "external", province: "Aydın", subtitle: "Aydın · İl Dışı" },
  { id: "ext-kusadasi", name: "Kuşadası", nameEn: "Kuşadası (Aydın)", lat: 37.8579, lon: 27.2610, source: "offline", kind: "external", province: "Aydın", subtitle: "Aydın · İl Dışı" },
  { id: "ext-aydin", name: "Aydın", nameEn: "Aydın", lat: 37.8444, lon: 27.8458, source: "offline", kind: "external", province: "Aydın", subtitle: "Aydın · İl Dışı" },
  { id: "ext-soke", name: "Söke", nameEn: "Söke (Aydın)", lat: 37.7508, lon: 27.4103, source: "offline", kind: "external", province: "Aydın", subtitle: "Aydın · İl Dışı" },
  { id: "ext-izmir", name: "İzmir", nameEn: "İzmir", lat: 38.4237, lon: 27.1428, source: "offline", kind: "external", province: "İzmir", subtitle: "İzmir · İl Dışı" },
  { id: "ext-denizli", name: "Denizli", nameEn: "Denizli", lat: 37.7765, lon: 29.0864, source: "offline", kind: "external", province: "Denizli", subtitle: "Denizli · İl Dışı" },
  { id: "ext-kas", name: "Kaş", nameEn: "Kaş (Antalya)", lat: 36.2018, lon: 29.6377, source: "offline", kind: "external", province: "Antalya", subtitle: "Antalya · İl Dışı" },
  { id: "ext-antalya", name: "Antalya", nameEn: "Antalya", lat: 36.8969, lon: 30.7133, source: "offline", kind: "external", province: "Antalya", subtitle: "Antalya · İl Dışı" },
  { id: "ext-istanbul", name: "İstanbul", nameEn: "Istanbul", lat: 41.0082, lon: 28.9784, source: "offline", kind: "external", province: "İstanbul", subtitle: "İstanbul · İl Dışı" },
  { id: "ext-ankara", name: "Ankara", nameEn: "Ankara", lat: 39.9334, lon: 32.8597, source: "offline", kind: "external", province: "Ankara", subtitle: "Ankara · İl Dışı" },
  { id: "ext-bursa", name: "Bursa", nameEn: "Bursa", lat: 40.1885, lon: 29.0610, source: "offline", kind: "external", province: "Bursa", subtitle: "Bursa · İl Dışı" },
];

function nodeToGeoPlace(node: TransitNode): GeoPlace {
  const subtitleMap: Record<TransitNode["type"], string> = {
    district: "Muğla · İlçe",
    airport: "Muğla · Havalimanı",
    ferry_pier: "Muğla · Feribot İskelesi",
    junction: "Muğla · Aktarma / Belde",
    neighborhood: "Muğla · Mahalle / Belde",
    marina: "Muğla · Marina / İskele",
  };
  return {
    id: node.id,
    name: node.name,
    nameEn: node.nameEn,
    lat: node.lat,
    lon: node.lon,
    source: "graph",
    kind: node.type,
    province: "Muğla",
    graphNodeId: node.id,
    subtitle: subtitleMap[node.type],
  };
}

export function getOfflineGeoCatalog(): GeoPlace[] {
  return [...MUGLA_TRANSIT_NODES.map(nodeToGeoPlace), ...EXTERNAL_TURKEY_PLACES];
}

const NON_MUGLA_PROVINCE_RE =
  /\b(aydın|aydin|izmir|antalya|denizli|istanbul|i̇stanbul|ankara|bursa|manisa|burdur|isparta|didim|kuşadası|kusadasi|söke|soke|kaş|kas)\b/i;

/**
 * Verilen konumun Muğla il sınırları içinde olup olmadığını belirler.
 * Kuzeybatıdaki Didim / Akbük / Söke (Aydın) köşesini doğru biçimde il dışı sayar.
 */
export function isInsideMugla(lat: number, lon: number, labelOrProvince?: string): boolean {
  if (labelOrProvince) {
    const low = labelOrProvince.toLocaleLowerCase("tr-TR");
    if (low.includes("muğla") || low.includes("mugla")) {
      // Yalnızca açıkça başka il + Muğla değilse
      if (!NON_MUGLA_PROVINCE_RE.test(low)) return true;
    }
    if (NON_MUGLA_PROVINCE_RE.test(low)) return false;
  }

  // Temel Muğla sınır kutusu
  if (lat < 36.28 || lat > 37.56 || lon < 27.15 || lon > 29.55) {
    return false;
  }
  // Didim / Akbük / Söke (Aydın) kuzeybatı köşesi hariç tutulur
  if (lat > 37.28 && lon < 27.55) {
    return false;
  }
  // Kaş / Kalkan (Antalya) güneydoğu köşesi hariç tutulur
  if (lat < 36.38 && lon > 29.35) {
    return false;
  }
  return true;
}

/** Çevrimdışı katalogda Muğla öncelikli arama */
export function searchOfflinePlaces(query: string, limit = 10): GeoPlace[] {
  const catalog = getOfflineGeoCatalog();
  const q = query.trim().toLocaleLowerCase("tr-TR");
  if (!q) return catalog.slice(0, limit);

  const scored = catalog
    .map((place) => {
      const name = place.name.toLocaleLowerCase("tr-TR");
      const nameEn = place.nameEn.toLocaleLowerCase("tr-TR");
      const sub = (place.subtitle || "").toLocaleLowerCase("tr-TR");
      let score = 0;
      if (name === q || nameEn === q) score = 100;
      else if (name.startsWith(q) || nameEn.startsWith(q)) score = 60;
      else if (name.includes(q) || nameEn.includes(q)) score = 35;
      else if (sub.includes(q)) score = 15;
      if (score > 0 && place.province === "Muğla") score += 10;
      return { place, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score);

  return scored.slice(0, limit).map((e) => e.place);
}

/**
 * Arama isteğini çağıran sinyali (abort) ile birlikte 8 sn timeout ile kısaltır.
 * Sınır: AbortSignal.timeout(8000).
 */
function withSearchAbortSignal(signal?: AbortSignal): AbortSignal | undefined {
  if (!signal) return AbortSignal.timeout(8000);
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  }
  return signal;
}

/**
 * Türkiye geneli Nominatim araması (Muğla viewbox öncelikli, bounded=1).
 * Ağ erişilemezse sessizce boş dizi döner; çağıran taraf çevrimdışı listeyi gösterir.
 */
export async function searchTurkeyNominatim(
  query: string,
  signal?: AbortSignal,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<GeoPlace[]> {
  if (!query || query.trim().length < 2 || typeof fetchImpl !== "function") return [];
  const url = new URL("https://nominatim.openstreetmap.org/search");
  url.searchParams.set("q", query.trim());
  url.searchParams.set("format", "jsonv2");
  url.searchParams.set("addressdetails", "1");
  url.searchParams.set("limit", "8");
  url.searchParams.set("countrycodes", "tr");
  // bounded=1 → arama Muğla viewbox içinde sınırlanır
  url.searchParams.set("viewbox", "27.0,36.3,29.5,37.6");
  url.searchParams.set("bounded", "1");

  try {
    const resp = await fetchImpl(url.toString(), {
      signal: withSearchAbortSignal(signal),
      headers: { Accept: "application/json" },
    });
    if (!resp.ok) return [];
    const json = (await resp.json()) as unknown;
    if (!Array.isArray(json)) return [];

    const results: GeoPlace[] = [];
    for (const raw of json) {
      const item = raw as Record<string, unknown>;
      const lat = Number(item.lat);
      const lon = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      const displayName = String(item.display_name ?? "");
      const name = displayName.split(",")[0]?.trim() || String(item.name ?? "Konum");
      const addr = (item.address as Record<string, unknown> | undefined) ?? {};
      const province = String(addr.province ?? addr.state ?? addr.city ?? "").trim();
      const inside = isInsideMugla(lat, lon, `${name} ${province} ${displayName}`);
      results.push({
        id: `nominatim-${String(item.place_id ?? `${lat.toFixed(4)},${lon.toFixed(4)}`)}`,
        name,
        nameEn: name,
        lat,
        lon,
        source: "nominatim",
        kind: inside ? "poi" : "external",
        province: inside ? "Muğla" : province || "Türkiye",
        subtitle: inside ? "Muğla · OSM" : `${province || "Türkiye"} · İl Dışı`,
      });
    }

    // Muğla sonuçlarını öne al
    return results.sort((a, b) => {
      const aMugla = a.province === "Muğla" ? 0 : 1;
      const bMugla = b.province === "Muğla" ? 0 : 1;
      return aMugla - bMugla;
    });
  } catch {
    return [];
  }
}

const MUGLA_CENTER = { lat: 37.05, lon: 28.35 };

const LAND_ENTRY_GATES = [
  { id: "milas", name: "Milas Otogar", lat: 37.3163, lon: 27.7839 },
  { id: "yatagan_kavsagi", name: "Yatağan Kavşağı", lat: 37.3400, lon: 28.1400 },
  { id: "mentese", name: "Menteşe Otogar", lat: 37.2153, lon: 28.3636 },
  { id: "seydikemer", name: "Seydikemer", lat: 36.6446, lon: 29.3653 },
  { id: "fethiye", name: "Fethiye Otogar", lat: 36.6213, lon: 29.1164 },
] as const;

const AIR_ENTRY_GATES = [
  { id: "bjv", name: "Milas-Bodrum Havalimanı (BJV)", lat: 37.2529, lon: 27.6643 },
  { id: "dlm", name: "Dalaman Havalimanı (DLM)", lat: 36.7167, lon: 28.7833 },
] as const;

/**
 * Muğla dışındaki bir başlangıç veya varış noktasını en uygun Muğla giriş kapısına bağlar:
 * - > 250 km mesafeler (İstanbul, Ankara vb.) → en yakın Muğla havalimanı (BJV / DLM)
 * - ≤ 250 km mesafeler (Didim, İzmir, Aydın, Denizli, Antalya batısı) → en yakın karayolu giriş kapısı
 */
export function resolveExternalEntryGate(
  origin: Pick<GeoPlace, "name" | "lat" | "lon">,
  targetNodeId?: string
): ExternalGateConnection {
  const distToMugla = haversineKmGeo(origin.lat, origin.lon, MUGLA_CENTER.lat, MUGLA_CENTER.lon);
  const targetNode = targetNodeId ? TRANSIT_NODE_BY_ID[targetNodeId] : undefined;

  if (distToMugla > 250) {
    // Uzun mesafe → hedefe veya kalkışa göre en uygun Muğla havalimanı
    const refLat = targetNode?.lat ?? origin.lat;
    const refLon = targetNode?.lon ?? origin.lon;
    const airMatch = findNearestDistrictOrStop(
      { lat: refLat, lon: refLon },
      AIR_ENTRY_GATES,
      { maxDistanceKm: Infinity }
    );
    const bestAir = airMatch.nearestCandidate ?? AIR_ENTRY_GATES[0];
    const flightKm = Math.round(
      calculateDistanceKm({ lat: origin.lat, lon: origin.lon }, { lat: bestAir.lat, lon: bestAir.lon })
    );
    const durationMin = Math.max(65, Math.round(45 + flightKm / 12));
    return {
      gateNodeId: bestAir.id,
      gateName: bestAir.name,
      mode: "flight",
      distanceKm: flightKm,
      durationMin,
      fareTRY: Math.round(1450 + flightKm * 0.9),
      label: `${origin.name} → ${bestAir.name} (Uçuş / Giriş Kapısı)`,
      labelEn: `${origin.name} → ${bestAir.name} (Flight / Entry Gate)`,
    };
  }

  // ≤ 250 km → en yakın Muğla karayolu giriş kapısı (Milas / Yatağan / Menteşe / Seydikemer / Fethiye)
  const gateMatch = findNearestDistrictOrStop(
    { lat: origin.lat, lon: origin.lon },
    LAND_ENTRY_GATES,
    { maxDistanceKm: Infinity }
  );
  const bestGate = gateMatch.nearestCandidate ?? LAND_ENTRY_GATES[0];
  const bestDist = Number.isFinite(gateMatch.distanceKm)
    ? gateMatch.distanceKm
    : calculateDistanceKm({ lat: origin.lat, lon: origin.lon }, { lat: bestGate.lat, lon: bestGate.lon });
  const roadKm = Math.max(15, Math.round(bestDist * 1.25));
  const durationMin = Math.max(25, Math.round((roadKm / 65) * 60));
  const fareTRY = Math.max(90, Math.round(roadKm * 2.1));

  return {
    gateNodeId: bestGate.id,
    gateName: bestGate.name,
    mode: "bus",
    distanceKm: roadKm,
    durationMin,
    fareTRY,
    label: `${origin.name} → ${bestGate.name} (Şehirlerarası Giriş)`,
    labelEn: `${origin.name} → ${bestGate.name} (Intercity Entry Gate)`,
  };
}

/**
 * Muğla UKOME taksi tarifesi × mesafe üzerinden tahmini taksi / özel transfer bedeli hesaplar.
 * Referans: Açılış 40 ₺ + 32 ₺/km, kısa mesafe indi-bindi 130 ₺.
 */
export function calculateMuglaTaxiEstimate(distanceKm: number): TaxiEstimate {
  const safeKm = Math.max(1, Math.round(distanceKm * 10) / 10);
  const openingTRY = 40;
  const perKmTRY = 32;
  const minDropTRY = 130;
  const rawFare = Math.max(minDropTRY, Math.round(openingTRY + safeKm * perKmTRY));
  const minFareTRY = Math.max(minDropTRY, Math.round(rawFare * 0.9));
  const maxFareTRY = Math.round(rawFare * 1.15);
  const durationMin = Math.max(8, Math.round((safeKm / 58) * 60));

  return {
    distanceKm: safeKm,
    durationMin,
    fareTRY: rawFare,
    minFareTRY,
    maxFareTRY,
    tariffNote: "Muğla UKOME referans taksi tarifesi (açılış 40 ₺ + 32 ₺/km)",
    tariffNoteEn: "Muğla UKOME reference taxi tariff (40 ₺ base + 32 ₺/km)",
  };
}

// Çevrimdışı / Overpass erişim hatası yedeği: ana aktarma merkezleri için otogar çevresi referansları
const FALLBACK_STAYS_BY_HUB: Record<string, Array<{ name: string; kind: NearbyAccommodation["kind"]; lat: number; lon: number }>> = {
  mentese: [
    { name: "Menteşe Merkez Otel Bölgesi", kind: "hotel", lat: 37.2148, lon: 28.3630 },
    { name: "Muğla Otogar Çevresi Pansiyonları", kind: "guest_house", lat: 37.2095, lon: 28.3672 },
  ],
  bodrum: [
    { name: "Bodrum Otogar & Merkez Konaklama", kind: "hotel", lat: 37.0378, lon: 27.4310 },
    { name: "Bodrum Çarşı Pansiyon & Hostel Bölgesi", kind: "hostel", lat: 37.0332, lon: 27.4295 },
  ],
  fethiye: [
    { name: "Fethiye Otogar Yakını Oteller", kind: "hotel", lat: 36.6238, lon: 29.1245 },
    { name: "Fethiye Merkez Pansiyon Bölgesi", kind: "guest_house", lat: 36.6210, lon: 29.1155 },
  ],
  marmaris: [
    { name: "Marmaris Otogar Çevresi Oteller", kind: "hotel", lat: 36.8615, lon: 28.2680 },
    { name: "Marmaris Merkez Konaklama", kind: "hotel", lat: 36.8540, lon: 28.2735 },
  ],
  milas: [
    { name: "Milas Merkez Otelleri", kind: "hotel", lat: 37.3160, lon: 27.7830 },
  ],
  dalaman: [
    { name: "Dalaman Merkez & Havalimanı Yakını Oteller", kind: "hotel", lat: 36.7660, lon: 28.7975 },
  ],
  datca: [
    { name: "Datça Merkez Pansiyon & Otelleri", kind: "guest_house", lat: 36.7265, lon: 27.6860 },
  ],
};

/**
 * Gece beklemesi >3 saat olduğunda ücretsiz OpenStreetMap Overpass API'den
 * 5 km yarıçapındaki otel/hostel/motel noktalarını çeker; ağ hatasında güvenli
 * çevrimdışı yedek listesine düşer.
 */
export async function fetchNearbyAccommodations(
  lat: number,
  lon: number,
  hubNodeId?: string,
  fetchImpl: typeof fetch = globalThis.fetch
): Promise<NearbyAccommodation[]> {
  const buildFallback = (): NearbyAccommodation[] => {
    const list =
      (hubNodeId && FALLBACK_STAYS_BY_HUB[hubNodeId]) ||
      FALLBACK_STAYS_BY_HUB.mentese;
    return list.map((item, idx) => ({
      id: `ref-stay-${hubNodeId || "mugla"}-${idx}`,
      name: item.name,
      kind: item.kind,
      distanceKm: Math.round(haversineKmGeo(lat, lon, item.lat, item.lon) * 10) / 10,
      lat: item.lat,
      lon: item.lon,
      source: "reference",
      mapUrl: `https://www.openstreetmap.org/?mlat=${item.lat}&mlon=${item.lon}#map=15/${item.lat}/${item.lon}`,
    }));
  };

  if (typeof fetchImpl !== "function") return buildFallback();

  const query = `[out:json][timeout:6];(node["tourism"~"^(hotel|hostel|motel|guest_house)$"](around:5000,${lat.toFixed(5)},${lon.toFixed(5)});way["tourism"~"^(hotel|hostel|motel|guest_house)$"](around:5000,${lat.toFixed(5)},${lon.toFixed(5)}););out center 8;`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const resp = await fetchImpl("https://overpass-api.de/api/interpreter", {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
        Accept: "application/json",
      },
      body: `data=${encodeURIComponent(query)}`,
    });
    if (!resp.ok) return buildFallback();
    const json = (await resp.json()) as { elements?: unknown[] };
    const elements = Array.isArray(json?.elements) ? json.elements : [];
    const results: NearbyAccommodation[] = [];
    const seenNames = new Set<string>();

    for (const raw of elements) {
      const el = raw as {
        id?: number;
        lat?: number;
        lon?: number;
        center?: { lat?: number; lon?: number };
        tags?: Record<string, string>;
      };
      const name = String(el.tags?.name ?? "").trim();
      if (!name) continue;
      const key = name.toLocaleLowerCase("tr-TR");
      if (seenNames.has(key)) continue;
      const elLat = typeof el.lat === "number" ? el.lat : el.center?.lat;
      const elLon = typeof el.lon === "number" ? el.lon : el.center?.lon;
      if (typeof elLat !== "number" || typeof elLon !== "number") continue;
      seenNames.add(key);
      const rawTourism = String(el.tags?.tourism ?? "hotel");
      const kind: NearbyAccommodation["kind"] =
        rawTourism === "hostel" || rawTourism === "motel" || rawTourism === "guest_house"
          ? rawTourism
          : "hotel";
      results.push({
        id: `osm-stay-${el.id ?? results.length}`,
        name,
        kind,
        distanceKm: Math.round(haversineKmGeo(lat, lon, elLat, elLon) * 10) / 10,
        lat: elLat,
        lon: elLon,
        source: "overpass",
        mapUrl: `https://www.openstreetmap.org/?mlat=${elLat}&mlon=${elLon}#map=16/${elLat}/${elLon}`,
      });
    }

    if (results.length === 0) return buildFallback();
    return results.sort((a, b) => a.distanceKm - b.distanceKm).slice(0, 5);
  } catch {
    return buildFallback();
  } finally {
    clearTimeout(timer);
  }
}
