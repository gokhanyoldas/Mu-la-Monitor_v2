// src/utils/muglaTransitData.ts
// Muğla multimodal ulaşım ağı — veri odaklı grafik (düğüm + kenar) envanteri.
//
// Bu dosya "tek seferlik rota hilesi" içermez; her rota, aşağıdaki ağırlıklı
// yönlü grafik üzerinde zaman-bağımlı Dijkstra ile OTOMATİK keşfedilir.
//
// Kaynaklar (referans tarife, resmi operatör sayfaları):
//   • MUTTAŞ hat tarifeleri — https://ulasim.muttas.com.tr
//   • Muğla Koop / yerel dolmuş koridorları
//   • Mevsimsel feribot seferleri (Bodrum–Datça/Körmen vb.)
//
// ŞEFFAFLIK NOTU: Tarife saatleri ve ücretler resmi tarife referansıdır; canlı
// iptal/gecikme bilgisi scripts/run-autonomous-agent.mjs tarafından
// live_data_cache('muttas_transit_overrides') içine yazılır ve rota motorunda
// "Canlı Uyarı" olarak işaretlenir. Uydurma GPS/araç konumu üretilmez.

export type TransitMode = "bus" | "ferry" | "dolmus" | "road";

export type TransitNodeType = "district" | "airport" | "ferry_pier" | "junction";

export interface TransitNode {
  id: string;
  /** Türkçe görünen ad */
  name: string;
  /** İngilizce görünen ad */
  nameEn: string;
  type: TransitNodeType;
  lat: number;
  lon: number;
  /** Canlı trafik/uyarı eşleştirmesi için ilçe kimliği (varsa) */
  districtId?: string;
}

export interface TransitFrequency {
  first: string; // "HH:MM"
  last: string; // "HH:MM"
  everyMin: number;
}

export interface TransitEdge {
  id: string;
  from: string;
  to: string;
  mode: TransitMode;
  /** Resmi hat kodu (örn. "48-24") */
  lineCode?: string;
  operator?: string;
  /** Yolculuk süresi (dakika) */
  durationMin: number;
  /** Referans ücret (₺) — yaklaşık tarife */
  fareTRY?: number;
  distanceKm?: number;
  /** Açık kalkış saatleri (bus/ferry için) */
  departures?: string[];
  /** Sıklık penceresi (dolmuş için) */
  frequency?: TransitFrequency;
  /** Çalışma günleri: 0=Pazar … 6=Cumartesi (varsayılan: tüm günler) */
  days?: number[];
  /** Sezon ayları: 1=Ocak … 12=Aralık (varsayılan: tüm yıl) */
  months?: number[];
  seasonalNote?: string;
  /** Resmi operatör / tarife bağlantısı */
  url?: string;
  /** true ise kenar çift yönlü olarak da eklenir */
  bidirectional?: boolean;
  /** true ise süre tahminidir (karayolu sürüş segmenti) → "Tahmini Süre" rozeti */
  estimated?: boolean;
  /**
   * Aynı fiziksel hat/koridoru paylaşan parçaları gruplayan kimlik. Ardışık
   * aynı koridor bacakları rota çıktısında tek bacakta birleştirilir.
   */
  corridorId?: string;
  /** Ara durak düğüm kimlikleri — yalnızca talimat/görselleştirme amaçlıdır. */
  via?: string[];
}

const MUTTAS_URL = "https://ulasim.muttas.com.tr";
const FERRY_URL = "https://ulasim.muttas.com.tr";

// ─────────────────────────────────────────────────────────────────────────────
// DÜĞÜMLER: 13 ilçe + 2 havalimanı + 2 iskele + 5 karayolu kavşağı
// ─────────────────────────────────────────────────────────────────────────────
export const MUGLA_TRANSIT_NODES: TransitNode[] = [
  // 13 ilçe
  { id: "mentese", name: "Menteşe", nameEn: "Menteşe", type: "district", lat: 37.2153, lon: 28.3636, districtId: "mentese" },
  { id: "bodrum", name: "Bodrum", nameEn: "Bodrum", type: "district", lat: 37.0344, lon: 27.4305, districtId: "bodrum" },
  { id: "marmaris", name: "Marmaris", nameEn: "Marmaris", type: "district", lat: 36.8555, lon: 28.2742, districtId: "marmaris" },
  { id: "fethiye", name: "Fethiye", nameEn: "Fethiye", type: "district", lat: 36.6213, lon: 29.1164, districtId: "fethiye" },
  { id: "milas", name: "Milas", nameEn: "Milas", type: "district", lat: 37.3163, lon: 27.7839, districtId: "milas" },
  { id: "dalaman", name: "Dalaman", nameEn: "Dalaman", type: "district", lat: 36.7664, lon: 28.7981, districtId: "dalaman" },
  { id: "ortaca", name: "Ortaca", nameEn: "Ortaca", type: "district", lat: 36.8386, lon: 28.7636, districtId: "ortaca" },
  { id: "koycegiz", name: "Köyceğiz", nameEn: "Köyceğiz", type: "district", lat: 36.9730, lon: 28.6886, districtId: "koycegiz" },
  { id: "datca", name: "Datça", nameEn: "Datça", type: "district", lat: 36.7272, lon: 27.6869, districtId: "datca" },
  { id: "yatagan", name: "Yatağan", nameEn: "Yatağan", type: "district", lat: 37.3392, lon: 28.1378, districtId: "yatagan" },
  { id: "ula", name: "Ula", nameEn: "Ula", type: "district", lat: 37.1014, lon: 28.4153, districtId: "ula" },
  { id: "seydikemer", name: "Seydikemer", nameEn: "Seydikemer", type: "district", lat: 36.6446, lon: 29.3653, districtId: "seydikemer" },
  { id: "kavaklidere", name: "Kavaklıdere", nameEn: "Kavaklıdere", type: "district", lat: 37.4422, lon: 28.3636, districtId: "kavaklidere" },

  // Havalimanları
  { id: "dlm", name: "Dalaman Havalimanı (DLM)", nameEn: "Dalaman Airport (DLM)", type: "airport", lat: 36.7167, lon: 28.7833 },
  { id: "bjv", name: "Milas-Bodrum Havalimanı (BJV)", nameEn: "Milas-Bodrum Airport (BJV)", type: "airport", lat: 37.2529, lon: 27.6643 },

  // Feribot iskeleleri
  { id: "bodrum_iskele", name: "Bodrum İskele", nameEn: "Bodrum Ferry Pier", type: "ferry_pier", lat: 37.0344, lon: 27.4250, districtId: "bodrum" },
  { id: "datca_kormen", name: "Datça Körmen İskele", nameEn: "Datça Körmen Ferry Pier", type: "ferry_pier", lat: 36.7272, lon: 27.6869, districtId: "datca" },

  // Karayolu aktarma kavşakları
  { id: "gokova_kavsagi", name: "Gökova Kavşağı", nameEn: "Gökova Junction", type: "junction", lat: 37.0553, lon: 28.3269, districtId: "ula" },
  { id: "yatagan_kavsagi", name: "Yatağan Kavşağı", nameEn: "Yatağan Junction", type: "junction", lat: 37.3400, lon: 28.1400, districtId: "yatagan" },
  { id: "ortaca_d400", name: "Ortaca D400 Kavşağı", nameEn: "Ortaca D400 Junction", type: "junction", lat: 36.8386, lon: 28.7636, districtId: "ortaca" },
  { id: "milas_kavsagi", name: "Milas Kavşağı", nameEn: "Milas Junction", type: "junction", lat: 37.3163, lon: 27.7850, districtId: "milas" },
  { id: "gocek", name: "Göcek", nameEn: "Göcek", type: "junction", lat: 36.7533, lon: 28.9436, districtId: "fethiye" },
];

// ─────────────────────────────────────────────────────────────────────────────
// KENARLAR
// ─────────────────────────────────────────────────────────────────────────────
export const MUGLA_TRANSIT_EDGES: TransitEdge[] = [
  // ── Resmî MUTTAŞ hat bağlamaları (KESİN — uydurma bağlama yapılmaz) ──────
  // 48-22: YALNIZCA Menteşe Otogar ↔ Milas-Bodrum Havalimanı (BJV).
  //        ASLA Dalaman (DLM), Marmaris veya Fethiye ile bağlanmaz.
  {
    id: "muttas-48-22",
    from: "mentese",
    to: "bjv",
    mode: "bus",
    lineCode: "48-22",
    operator: "MUTTAŞ",
    durationMin: 95,
    fareTRY: 180,
    distanceKm: 92,
    departures: ["06:30", "09:00", "11:30", "14:30", "17:30"],
    url: MUTTAS_URL,
    bidirectional: true,
  },
  // 48-24: YALNIZCA Bodrum Merkez ↔ BJV.
  {
    id: "muttas-48-24",
    from: "bodrum",
    to: "bjv",
    mode: "bus",
    lineCode: "48-24",
    operator: "MUTTAŞ",
    durationMin: 40,
    fareTRY: 70,
    distanceKm: 33,
    departures: ["06:00", "08:00", "10:00", "12:00", "14:00", "16:00", "18:00"],
    url: MUTTAS_URL,
    bidirectional: true,
  },
  // 48-25: YALNIZCA Fethiye Otogar ↔ Dalaman Havalimanı (DLM).
  {
    id: "muttas-48-25",
    from: "fethiye",
    to: "dlm",
    mode: "bus",
    lineCode: "48-25",
    operator: "MUTTAŞ",
    durationMin: 65,
    fareTRY: 120,
    distanceKm: 60,
    departures: ["07:00", "09:00", "11:00", "13:00", "15:00", "17:00", "19:00"],
    url: MUTTAS_URL,
    bidirectional: true,
  },
  // 48-26: Marmaris Otogar ↔ Gökova Kavşağı ↔ Köyceğiz ↔ Ortaca ↔ Dalaman ↔ DLM.
  {
    id: "muttas-48-26",
    from: "marmaris",
    to: "dlm",
    mode: "bus",
    lineCode: "48-26",
    operator: "MUTTAŞ",
    durationMin: 150,
    fareTRY: 200,
    distanceKm: 140,
    departures: ["07:00", "10:00", "13:00", "16:00", "19:00"],
    via: ["gokova_kavsagi", "koycegiz", "ortaca", "dalaman"],
    url: MUTTAS_URL,
    bidirectional: true,
  },
  // 8-11: YALNIZCA Dalaman Otogar ↔ Dalaman Havalimanı (DLM).
  {
    id: "muttas-8-11",
    from: "dalaman",
    to: "dlm",
    mode: "bus",
    lineCode: "8-11",
    operator: "MUTTAŞ",
    durationMin: 12,
    fareTRY: 40,
    distanceKm: 6,
    departures: ["06:30", "08:00", "09:30", "11:00", "12:30", "14:00", "15:30", "17:00", "18:30", "20:00"],
    url: MUTTAS_URL,
    bidirectional: true,
  },

  // ── İlçeler arası toplu taşıma koridorları (MUTTAŞ / Muğla Koop) ────────
  // Bu bir gerçek otobüs/minibüs seferidir; özel araç ("road") segmentleri
  // toplu taşıma rotalarına ASLA karıştırılmaz.
  {
    id: "corridor-mentese-marmaris",
    from: "mentese",
    to: "marmaris",
    mode: "bus",
    corridorId: "corridor-mentese-marmaris",
    operator: "MUTTAŞ / Muğla Koop",
    durationMin: 70,
    fareTRY: 110,
    distanceKm: 60,
    departures: ["07:00", "08:30", "10:00", "12:00", "14:00", "16:00", "18:30"],
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "corridor-mentese-fethiye",
    from: "mentese",
    to: "fethiye",
    mode: "bus",
    corridorId: "corridor-mentese-fethiye",
    operator: "MUTTAŞ / Muğla Koop",
    durationMin: 150,
    fareTRY: 200,
    distanceKm: 155,
    departures: ["07:30", "11:00", "15:30"],
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "corridor-fethiye-marmaris",
    from: "fethiye",
    to: "marmaris",
    mode: "bus",
    corridorId: "corridor-fethiye-marmaris",
    operator: "MUTTAŞ / Muğla Koop",
    durationMin: 120,
    fareTRY: 160,
    distanceKm: 120,
    departures: ["07:00", "09:00", "11:30", "14:00", "16:30", "18:30"],
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "corridor-mentese-dalaman",
    from: "mentese",
    to: "dalaman",
    mode: "bus",
    corridorId: "corridor-mentese-dalaman",
    operator: "MUTTAŞ / Muğla Koop",
    durationMin: 75,
    fareTRY: 120,
    distanceKm: 88,
    departures: ["07:00", "09:30", "12:00", "15:00", "18:00"],
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "corridor-bodrum-milas",
    from: "bodrum",
    to: "milas",
    mode: "bus",
    corridorId: "corridor-bodrum-milas",
    operator: "MUTTAŞ / Muğla Koop",
    durationMin: 45,
    fareTRY: 90,
    distanceKm: 40,
    departures: ["06:45", "08:45", "10:45", "13:15", "16:15", "18:45"],
    url: MUTTAS_URL,
    bidirectional: true,
  },

  // ── Muğla Koop / yerel dolmuş koridorları (sıklık bazlı) ─────────────────
  {
    id: "dolmus-mentese-ula",
    from: "mentese",
    to: "ula",
    mode: "dolmus",
    operator: "Muğla Koop",
    durationMin: 25,
    fareTRY: 35,
    distanceKm: 24,
    frequency: { first: "07:00", last: "20:00", everyMin: 30 },
    bidirectional: true,
  },
  {
    id: "dolmus-ortaca-dalaman",
    from: "ortaca",
    to: "dalaman",
    mode: "dolmus",
    operator: "Ortaca-Dalaman Minibüs",
    durationMin: 20,
    fareTRY: 30,
    distanceKm: 16,
    frequency: { first: "07:00", last: "20:00", everyMin: 30 },
    bidirectional: true,
  },
  {
    id: "dolmus-ortaca-koycegiz",
    from: "ortaca",
    to: "koycegiz",
    mode: "dolmus",
    operator: "Köyceğiz-Ortaca Koop",
    durationMin: 30,
    fareTRY: 40,
    distanceKm: 24,
    frequency: { first: "07:30", last: "19:30", everyMin: 45 },
    bidirectional: true,
  },
  {
    id: "dolmus-milas-yatagan",
    from: "milas",
    to: "yatagan",
    mode: "dolmus",
    operator: "Milas-Yatağan Minibüs",
    durationMin: 40,
    fareTRY: 50,
    distanceKm: 34,
    frequency: { first: "07:00", last: "20:00", everyMin: 40 },
    bidirectional: true,
  },
  {
    id: "dolmus-kavaklidere-mentese",
    from: "kavaklidere",
    to: "mentese",
    mode: "dolmus",
    operator: "Kavaklıdere-Menteşe Koop",
    durationMin: 40,
    fareTRY: 45,
    distanceKm: 32,
    frequency: { first: "07:00", last: "19:00", everyMin: 60 },
    bidirectional: true,
  },
  {
    id: "dolmus-bodrum-iskele",
    from: "bodrum",
    to: "bodrum_iskele",
    mode: "dolmus",
    operator: "Bodrum Şehir İçi",
    durationMin: 10,
    fareTRY: 20,
    distanceKm: 3,
    frequency: { first: "06:30", last: "22:00", everyMin: 15 },
    bidirectional: true,
  },
  {
    id: "dolmus-datca-kormen",
    from: "datca",
    to: "datca_kormen",
    mode: "dolmus",
    operator: "Datça Şehir İçi",
    durationMin: 12,
    fareTRY: 20,
    distanceKm: 5,
    frequency: { first: "07:00", last: "21:00", everyMin: 30 },
    bidirectional: true,
  },

  // ── Mevsimsel feribot geçişleri (sezon + gün + saat penceresi) ───────────
  {
    id: "ferry-bodrum-datca",
    from: "bodrum_iskele",
    to: "datca_kormen",
    mode: "ferry",
    operator: "Deniz Otobüsü (Sezonluk)",
    durationMin: 90,
    fareTRY: 350,
    distanceKm: 45,
    departures: ["09:00", "17:00"],
    days: [0, 1, 2, 3, 4, 5, 6],
    months: [5, 6, 7, 8, 9, 10],
    seasonalNote: "Mayıs–Ekim sezonu; kış aylarında çalışmaz",
    url: FERRY_URL,
    bidirectional: true,
  },
  {
    id: "ferry-bodrum-marmaris",
    from: "bodrum_iskele",
    to: "marmaris",
    mode: "ferry",
    operator: "Deniz Otobüsü (Sezonluk)",
    durationMin: 150,
    fareTRY: 450,
    distanceKm: 80,
    departures: ["08:30"],
    days: [1, 3, 5],
    months: [6, 7, 8, 9],
    seasonalNote: "Yaz sezonu; haftada 3 gün (Pzt/Çar/Cum)",
    url: FERRY_URL,
    bidirectional: true,
  },

  // ── Karayolu segmentleri (sürüş tahmini, çift yönlü) ─────────────────────
  // Menteşe → Gökova → Ortaca → Dalaman → Fethiye (D400 omurga)
  { id: "road-ula-gokova", from: "ula", to: "gokova_kavsagi", mode: "road", durationMin: 18, distanceKm: 20, estimated: true, bidirectional: true },
  { id: "road-gokova-ortaca", from: "gokova_kavsagi", to: "ortaca_d400", mode: "road", durationMin: 35, distanceKm: 42, estimated: true, bidirectional: true },
  { id: "road-ortaca-d400-ortaca", from: "ortaca_d400", to: "ortaca", mode: "road", durationMin: 5, distanceKm: 3, estimated: true, bidirectional: true },
  { id: "road-ortaca-dalaman", from: "ortaca", to: "dalaman", mode: "road", durationMin: 18, distanceKm: 16, estimated: true, bidirectional: true },
  { id: "road-dalaman-dlm", from: "dalaman", to: "dlm", mode: "road", durationMin: 12, distanceKm: 6, estimated: true, bidirectional: true },
  { id: "road-dlm-gocek", from: "dlm", to: "gocek", mode: "road", durationMin: 25, distanceKm: 22, estimated: true, bidirectional: true },
  { id: "road-gocek-fethiye", from: "gocek", to: "fethiye", mode: "road", durationMin: 22, distanceKm: 24, estimated: true, bidirectional: true },
  { id: "road-ortaca-koycegiz", from: "ortaca", to: "koycegiz", mode: "road", durationMin: 30, distanceKm: 26, estimated: true, bidirectional: true },
  { id: "road-koycegiz-gokova", from: "koycegiz", to: "gokova_kavsagi", mode: "road", durationMin: 40, distanceKm: 45, estimated: true, bidirectional: true },
  { id: "road-fethiye-seydikemer", from: "fethiye", to: "seydikemer", mode: "road", durationMin: 30, distanceKm: 32, estimated: true, bidirectional: true },
  // Menteşe → Yatağan → Milas → Bodrum (D550 kuzey)
  { id: "road-mentese-yatagan", from: "mentese", to: "yatagan_kavsagi", mode: "road", durationMin: 28, distanceKm: 28, estimated: true, bidirectional: true },
  { id: "road-yatagan-kavsak-yatagan", from: "yatagan_kavsagi", to: "yatagan", mode: "road", durationMin: 4, distanceKm: 2, estimated: true, bidirectional: true },
  { id: "road-yatagan-milas", from: "yatagan_kavsagi", to: "milas_kavsagi", mode: "road", durationMin: 40, distanceKm: 44, estimated: true, bidirectional: true },
  { id: "road-milas-kavsak-milas", from: "milas_kavsagi", to: "milas", mode: "road", durationMin: 5, distanceKm: 3, estimated: true, bidirectional: true },
  { id: "road-milas-bjv", from: "milas_kavsagi", to: "bjv", mode: "road", durationMin: 20, distanceKm: 20, estimated: true, bidirectional: true },
  { id: "road-milas-bodrum", from: "milas", to: "bodrum", mode: "road", durationMin: 45, distanceKm: 44, estimated: true, bidirectional: true },
  // Menteşe → Marmaris → Datça
  { id: "road-mentese-marmaris", from: "mentese", to: "marmaris", mode: "road", durationMin: 55, distanceKm: 58, estimated: true, bidirectional: true },
  { id: "road-marmaris-datca", from: "marmaris", to: "datca", mode: "road", durationMin: 105, distanceKm: 82, estimated: true, bidirectional: true },
];

// Hızlı erişim yardımcıları
export const TRANSIT_NODE_BY_ID: Record<string, TransitNode> = Object.fromEntries(
  MUGLA_TRANSIT_NODES.map((n) => [n.id, n])
);

export const TRANSIT_DISTRICT_IDS: string[] = MUGLA_TRANSIT_NODES.filter(
  (n) => n.type === "district"
).map((n) => n.id);
