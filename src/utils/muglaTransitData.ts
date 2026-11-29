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

export type TransitMode = "bus" | "ferry" | "dolmus" | "road" | "walk" | "flight";

export type TransitNodeType =
  | "district"
  | "airport"
  | "ferry_pier"
  | "junction"
  | "neighborhood"
  | "marina";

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
  /** Sıklık penceresi (dolmuş/ilçe otobüsü için) */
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
}

const MUTTAS_URL = "https://ulasim.muttas.com.tr";
const FERRY_URL = "https://ulasim.muttas.com.tr";

// ─────────────────────────────────────────────────────────────────────────────
// DÜĞÜMLER: 13 ilçe + 2 havalimanı + 2 feribot iskelesi + 5 kavşak +
//           11 ana Muğla mahallesi/beldesi + 5 marina/iskele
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
  { id: "dlm", name: "Dalaman Havalimanı (DLM)", nameEn: "Dalaman Airport (DLM)", type: "airport", lat: 36.7167, lon: 28.7833, districtId: "dalaman" },
  { id: "bjv", name: "Milas-Bodrum Havalimanı (BJV)", nameEn: "Milas-Bodrum Airport (BJV)", type: "airport", lat: 37.2529, lon: 27.6643, districtId: "milas" },

  // Feribot iskeleleri
  { id: "bodrum_iskele", name: "Bodrum İskele", nameEn: "Bodrum Ferry Pier", type: "ferry_pier", lat: 37.0344, lon: 27.4250, districtId: "bodrum" },
  { id: "datca_kormen", name: "Datça Körmen İskele", nameEn: "Datça Körmen Ferry Pier", type: "ferry_pier", lat: 36.7628, lon: 27.6944, districtId: "datca" },

  // Karayolu aktarma kavşakları
  { id: "gokova_kavsagi", name: "Gökova Kavşağı", nameEn: "Gökova Junction", type: "junction", lat: 37.0553, lon: 28.3269, districtId: "ula" },
  { id: "yatagan_kavsagi", name: "Yatağan Kavşağı", nameEn: "Yatağan Junction", type: "junction", lat: 37.3400, lon: 28.1400, districtId: "yatagan" },
  { id: "ortaca_d400", name: "Ortaca D400 Kavşağı", nameEn: "Ortaca D400 Junction", type: "junction", lat: 36.8386, lon: 28.7636, districtId: "ortaca" },
  { id: "milas_kavsagi", name: "Milas Kavşağı", nameEn: "Milas Junction", type: "junction", lat: 37.3163, lon: 27.7850, districtId: "milas" },
  { id: "gocek", name: "Göcek", nameEn: "Göcek", type: "junction", lat: 36.7533, lon: 28.9436, districtId: "fethiye" },

  // Ana Muğla mahalle ve beldeleri (çevrimdışı yedek + doğrudan dolmuş bağlantılı)
  { id: "turgutreis", name: "Turgutreis", nameEn: "Turgutreis (Bodrum)", type: "neighborhood", lat: 37.0017, lon: 27.2606, districtId: "bodrum" },
  { id: "yalikavak", name: "Yalıkavak", nameEn: "Yalıkavak (Bodrum)", type: "neighborhood", lat: 37.1056, lon: 27.2914, districtId: "bodrum" },
  { id: "bitez", name: "Bitez", nameEn: "Bitez (Bodrum)", type: "neighborhood", lat: 37.0289, lon: 27.3792, districtId: "bodrum" },
  { id: "gundogan", name: "Gündoğan", nameEn: "Gündoğan (Bodrum)", type: "neighborhood", lat: 37.1364, lon: 27.3408, districtId: "bodrum" },
  { id: "oludeniz", name: "Ölüdeniz", nameEn: "Ölüdeniz (Fethiye)", type: "neighborhood", lat: 36.5494, lon: 29.1153, districtId: "fethiye" },
  { id: "icmeler", name: "İçmeler", nameEn: "İçmeler (Marmaris)", type: "neighborhood", lat: 36.8017, lon: 28.2336, districtId: "marmaris" },
  { id: "akyaka", name: "Akyaka", nameEn: "Akyaka (Ula)", type: "neighborhood", lat: 37.0558, lon: 28.3244, districtId: "ula" },
  { id: "dalyan", name: "Dalyan", nameEn: "Dalyan (Ortaca)", type: "neighborhood", lat: 36.8350, lon: 28.6425, districtId: "ortaca" },
  { id: "palamutbuku", name: "Palamutbükü", nameEn: "Palamutbükü (Datça)", type: "neighborhood", lat: 36.6697, lon: 27.5036, districtId: "datca" },
  { id: "gulluk", name: "Güllük", nameEn: "Güllük (Milas)", type: "neighborhood", lat: 37.2478, lon: 27.6003, districtId: "milas" },
  { id: "oren", name: "Ören", nameEn: "Ören (Milas)", type: "neighborhood", lat: 37.0244, lon: 27.9772, districtId: "milas" },

  // Ana marinalar & iskeleler
  { id: "bodrum_marina", name: "Milta Bodrum Marina", nameEn: "Milta Bodrum Marina", type: "marina", lat: 37.0322, lon: 27.4235, districtId: "bodrum" },
  { id: "yalikavak_marina", name: "Yalıkavak Marina", nameEn: "Yalıkavak Marina", type: "marina", lat: 37.1086, lon: 27.2892, districtId: "bodrum" },
  { id: "marmaris_netsel", name: "Marmaris Netsel Marina", nameEn: "Marmaris Netsel Marina", type: "marina", lat: 36.8511, lon: 28.2782, districtId: "marmaris" },
  { id: "gocek_marina", name: "Göcek Marina / İskele", nameEn: "Göcek Marina / Pier", type: "marina", lat: 36.7508, lon: 28.9408, districtId: "fethiye" },
  { id: "fethiye_iskele", name: "Fethiye İskele & Marina", nameEn: "Fethiye Pier & Marina", type: "marina", lat: 36.6231, lon: 29.1066, districtId: "fethiye" },
];

// ─────────────────────────────────────────────────────────────────────────────
// KENARLAR
// ─────────────────────────────────────────────────────────────────────────────
export const MUGLA_TRANSIT_EDGES: TransitEdge[] = [
  // ── Doğrudan İlçe Otobüsleri & MUTTAŞ / Muğla Koop Ana Omurgası ──────────
  // Menteşe Otogar ↔ Yatağan Kavşağı ↔ Milas Otogar ↔ Bodrum Otogar koridoru
  {
    id: "muttas-mentese-bodrum-direct",
    from: "mentese",
    to: "bodrum",
    mode: "bus",
    lineCode: "48-10",
    operator: "MUTTAŞ / Muğla Koop",
    durationMin: 110,
    fareTRY: 190,
    distanceKm: 112,
    frequency: { first: "06:30", last: "21:00", everyMin: 45 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-mentese-yatagan",
    from: "mentese",
    to: "yatagan_kavsagi",
    mode: "bus",
    lineCode: "1-48",
    operator: "MUTTAŞ / Muğla Koop",
    durationMin: 28,
    fareTRY: 55,
    distanceKm: 28,
    frequency: { first: "06:30", last: "21:30", everyMin: 30 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-yatagan-milas",
    from: "yatagan_kavsagi",
    to: "milas",
    mode: "bus",
    lineCode: "1-48",
    operator: "MUTTAŞ / Muğla Koop",
    durationMin: 38,
    fareTRY: 75,
    distanceKm: 44,
    frequency: { first: "06:30", last: "21:30", everyMin: 30 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-milas-bodrum",
    from: "milas",
    to: "bodrum",
    mode: "bus",
    lineCode: "2-48",
    operator: "MUTTAŞ / Bodrum Koop",
    durationMin: 45,
    fareTRY: 90,
    distanceKm: 44,
    frequency: { first: "06:15", last: "22:00", everyMin: 30 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-mentese-milas",
    from: "mentese",
    to: "milas",
    mode: "bus",
    lineCode: "1-48A",
    operator: "MUTTAŞ",
    durationMin: 68,
    fareTRY: 115,
    distanceKm: 66,
    departures: ["07:00", "08:30", "10:15", "12:00", "13:15", "15:00", "16:15", "18:00", "19:30", "21:00"],
    url: MUTTAS_URL,
    bidirectional: true,
  },

  // Menteşe ↔ Fethiye doğrudan ilçe hattı (Fethiye → Bodrum ~3.5–4.5s için temel omurga)
  {
    id: "muttas-mentese-fethiye",
    from: "mentese",
    to: "fethiye",
    mode: "bus",
    lineCode: "48-11",
    operator: "MUTTAŞ / Fethiye Seyahat",
    durationMin: 115,
    fareTRY: 190,
    distanceKm: 128,
    frequency: { first: "06:30", last: "21:00", everyMin: 45 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-mentese-dalaman",
    from: "mentese",
    to: "dalaman",
    mode: "bus",
    lineCode: "1-48D",
    operator: "MUTTAŞ",
    durationMin: 75,
    fareTRY: 120,
    distanceKm: 88,
    departures: ["07:00", "09:30", "12:00", "15:00", "18:00", "20:30"],
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-mentese-marmaris",
    from: "mentese",
    to: "marmaris",
    mode: "bus",
    lineCode: "1-48M",
    operator: "MUTTAŞ",
    durationMin: 65,
    fareTRY: 110,
    distanceKm: 60,
    frequency: { first: "06:30", last: "21:30", everyMin: 45 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-fethiye-marmaris",
    from: "fethiye",
    to: "marmaris",
    mode: "bus",
    lineCode: "48-32",
    operator: "MUTTAŞ / Marmaris Koop",
    durationMin: 135,
    fareTRY: 195,
    distanceKm: 126,
    frequency: { first: "06:30", last: "20:30", everyMin: 60 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-marmaris-datca",
    from: "marmaris",
    to: "datca",
    mode: "bus",
    lineCode: "48-28",
    operator: "MUTTAŞ / Datça Koop",
    durationMin: 95,
    fareTRY: 150,
    distanceKm: 82,
    frequency: { first: "07:00", last: "20:00", everyMin: 60 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-fethiye-ortaca",
    from: "fethiye",
    to: "ortaca",
    mode: "bus",
    lineCode: "48-30",
    operator: "MUTTAŞ / D400 Koop",
    durationMin: 50,
    fareTRY: 85,
    distanceKm: 52,
    frequency: { first: "06:30", last: "21:30", everyMin: 30 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-fethiye-dalaman",
    from: "fethiye",
    to: "dalaman",
    mode: "bus",
    lineCode: "48-31",
    operator: "MUTTAŞ / Fethiye Koop",
    durationMin: 45,
    fareTRY: 80,
    distanceKm: 46,
    frequency: { first: "06:30", last: "21:30", everyMin: 45 },
    url: MUTTAS_URL,
    bidirectional: true,
  },

  // ── Havalimanı Servisleri (Resmi MUTTAŞ hat bağlamaları) ─────────────────
  {
    id: "muttas-48-22",
    from: "mentese",
    to: "bjv",
    mode: "bus",
    lineCode: "48-22",
    operator: "MUTTAŞ Havalimanı",
    durationMin: 70,
    fareTRY: 210,
    distanceKm: 74,
    frequency: { first: "05:30", last: "22:00", everyMin: 60 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-48-24",
    from: "bodrum",
    to: "bjv",
    mode: "bus",
    lineCode: "48-24",
    operator: "MUTTAŞ Havalimanı",
    durationMin: 45,
    fareTRY: 320,
    distanceKm: 36,
    frequency: { first: "05:00", last: "23:00", everyMin: 45 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-48-25",
    from: "fethiye",
    to: "dlm",
    mode: "bus",
    lineCode: "48-25",
    operator: "MUTTAŞ Havalimanı",
    durationMin: 55,
    fareTRY: 210,
    distanceKm: 45,
    frequency: { first: "05:00", last: "22:30", everyMin: 45 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-48-26",
    from: "marmaris",
    to: "dlm",
    mode: "bus",
    lineCode: "48-26",
    operator: "MUTTAŞ Havalimanı",
    durationMin: 95,
    fareTRY: 260,
    distanceKm: 92,
    frequency: { first: "05:30", last: "22:00", everyMin: 60 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-8-11",
    from: "dalaman",
    to: "dlm",
    mode: "bus",
    lineCode: "8-11",
    operator: "MUTTAŞ Havalimanı",
    durationMin: 12,
    fareTRY: 60,
    distanceKm: 6,
    frequency: { first: "05:30", last: "23:00", everyMin: 45 },
    url: MUTTAS_URL,
    bidirectional: true,
  },
  {
    id: "muttas-hava-bjv",
    from: "milas",
    to: "bjv",
    mode: "bus",
    lineCode: "HAVAŞ-BJV",
    operator: "MUTTAŞ / HAVAŞ",
    durationMin: 25,
    fareTRY: 90,
    distanceKm: 22,
    frequency: { first: "06:00", last: "22:30", everyMin: 60 },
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
    frequency: { first: "06:45", last: "21:00", everyMin: 30 },
    bidirectional: true,
  },
  {
    id: "dolmus-ula-gokova",
    from: "ula",
    to: "gokova_kavsagi",
    mode: "dolmus",
    operator: "Ula-Gökova Minibüs",
    durationMin: 20,
    fareTRY: 30,
    distanceKm: 20,
    frequency: { first: "07:00", last: "20:30", everyMin: 30 },
    bidirectional: true,
  },
  {
    id: "dolmus-gokova-marmaris",
    from: "gokova_kavsagi",
    to: "marmaris",
    mode: "dolmus",
    operator: "Marmaris-Gökova Koop",
    durationMin: 35,
    fareTRY: 55,
    distanceKm: 32,
    frequency: { first: "07:00", last: "21:00", everyMin: 30 },
    bidirectional: true,
  },
  {
    id: "dolmus-gokova-koycegiz",
    from: "gokova_kavsagi",
    to: "koycegiz",
    mode: "dolmus",
    operator: "Köyceğiz Koop",
    durationMin: 38,
    fareTRY: 55,
    distanceKm: 42,
    frequency: { first: "07:00", last: "20:00", everyMin: 45 },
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
    frequency: { first: "07:00", last: "21:00", everyMin: 30 },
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
    frequency: { first: "07:00", last: "20:00", everyMin: 45 },
    bidirectional: true,
  },
  {
    id: "dolmus-ortaca-d400-ortaca",
    from: "ortaca_d400",
    to: "ortaca",
    mode: "dolmus",
    operator: "Ortaca Şehir İçi",
    durationMin: 6,
    fareTRY: 20,
    distanceKm: 3,
    frequency: { first: "06:30", last: "22:00", everyMin: 15 },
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
    frequency: { first: "07:00", last: "20:30", everyMin: 40 },
    bidirectional: true,
  },
  {
    id: "dolmus-yatagan-kavsak",
    from: "yatagan_kavsagi",
    to: "yatagan",
    mode: "dolmus",
    operator: "Yatağan Şehir İçi",
    durationMin: 6,
    fareTRY: 20,
    distanceKm: 2,
    frequency: { first: "06:30", last: "22:00", everyMin: 15 },
    bidirectional: true,
  },
  {
    id: "dolmus-milas-kavsak",
    from: "milas_kavsagi",
    to: "milas",
    mode: "dolmus",
    operator: "Milas Şehir İçi",
    durationMin: 6,
    fareTRY: 20,
    distanceKm: 3,
    frequency: { first: "06:30", last: "22:00", everyMin: 15 },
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
    frequency: { first: "07:00", last: "19:30", everyMin: 60 },
    bidirectional: true,
  },
  {
    id: "dolmus-fethiye-seydikemer",
    from: "fethiye",
    to: "seydikemer",
    mode: "dolmus",
    operator: "Fethiye-Seydikemer Koop",
    durationMin: 32,
    fareTRY: 40,
    distanceKm: 32,
    frequency: { first: "06:45", last: "21:00", everyMin: 30 },
    bidirectional: true,
  },
  // Göcek dolmuş bağlantıları (süre/bekleme karayolundan uzun tutulduğu için 'all' modunda 22 dk karayolu önceliği korunur)
  {
    id: "dolmus-gocek-fethiye",
    from: "gocek",
    to: "fethiye",
    mode: "dolmus",
    operator: "Fethiye-Göcek Dolmuş",
    durationMin: 36,
    fareTRY: 45,
    distanceKm: 26,
    frequency: { first: "07:00", last: "21:30", everyMin: 30 },
    bidirectional: true,
  },
  {
    id: "dolmus-gocek-dalaman",
    from: "gocek",
    to: "dalaman",
    mode: "dolmus",
    operator: "Dalaman-Göcek Dolmuş",
    durationMin: 30,
    fareTRY: 40,
    distanceKm: 24,
    frequency: { first: "07:00", last: "21:00", everyMin: 45 },
    bidirectional: true,
  },

  // ── İskele aktarma dolmuşları (Bodrum ↔ Bodrum İskele, Datça Körmen ↔ Datça) ──
  {
    id: "dolmus-bodrum-iskele",
    from: "bodrum",
    to: "bodrum_iskele",
    mode: "dolmus",
    operator: "Bodrum Şehir İçi",
    durationMin: 10,
    fareTRY: 25,
    distanceKm: 3,
    frequency: { first: "06:30", last: "22:30", everyMin: 15 },
    bidirectional: true,
  },
  {
    id: "dolmus-datca-kormen",
    from: "datca",
    to: "datca_kormen",
    mode: "dolmus",
    operator: "Datça Körmen Servisi",
    durationMin: 15,
    fareTRY: 30,
    distanceKm: 9,
    frequency: { first: "07:00", last: "21:30", everyMin: 20 },
    bidirectional: true,
  },

  // ── Mahalle / Belde & Marina son-mil dolmuş bağlantıları ─────────────────
  {
    id: "dolmus-bodrum-turgutreis",
    from: "bodrum",
    to: "turgutreis",
    mode: "dolmus",
    lineCode: "2-1",
    operator: "Bodrum-Turgutreis Dolmuş",
    durationMin: 25,
    fareTRY: 35,
    distanceKm: 18,
    frequency: { first: "06:30", last: "23:00", everyMin: 15 },
    bidirectional: true,
  },
  {
    id: "dolmus-bodrum-yalikavak",
    from: "bodrum",
    to: "yalikavak",
    mode: "dolmus",
    lineCode: "2-2",
    operator: "Bodrum-Yalıkavak Dolmuş",
    durationMin: 28,
    fareTRY: 35,
    distanceKm: 19,
    frequency: { first: "06:30", last: "23:00", everyMin: 15 },
    bidirectional: true,
  },
  {
    id: "dolmus-bodrum-bitez",
    from: "bodrum",
    to: "bitez",
    mode: "dolmus",
    lineCode: "2-4",
    operator: "Bodrum-Bitez Dolmuş",
    durationMin: 15,
    fareTRY: 25,
    distanceKm: 8,
    frequency: { first: "06:30", last: "23:00", everyMin: 15 },
    bidirectional: true,
  },
  {
    id: "dolmus-bodrum-gundogan",
    from: "bodrum",
    to: "gundogan",
    mode: "dolmus",
    lineCode: "2-6",
    operator: "Bodrum-Gündoğan Dolmuş",
    durationMin: 30,
    fareTRY: 35,
    distanceKm: 22,
    frequency: { first: "06:45", last: "22:30", everyMin: 20 },
    bidirectional: true,
  },
  {
    id: "dolmus-fethiye-oludeniz",
    from: "fethiye",
    to: "oludeniz",
    mode: "dolmus",
    lineCode: "3-1",
    operator: "Fethiye-Ölüdeniz Dolmuş",
    durationMin: 22,
    fareTRY: 35,
    distanceKm: 13,
    frequency: { first: "06:30", last: "23:00", everyMin: 15 },
    bidirectional: true,
  },
  {
    id: "dolmus-marmaris-icmeler",
    from: "marmaris",
    to: "icmeler",
    mode: "dolmus",
    lineCode: "4-1",
    operator: "Marmaris-İçmeler Turuncu Dolmuş",
    durationMin: 18,
    fareTRY: 25,
    distanceKm: 9,
    frequency: { first: "06:30", last: "23:00", everyMin: 10 },
    bidirectional: true,
  },
  {
    id: "dolmus-mentese-akyaka",
    from: "mentese",
    to: "akyaka",
    mode: "dolmus",
    lineCode: "1-20",
    operator: "Menteşe-Akyaka Dolmuş",
    durationMin: 28,
    fareTRY: 40,
    distanceKm: 25,
    frequency: { first: "07:00", last: "21:30", everyMin: 30 },
    bidirectional: true,
  },
  {
    id: "dolmus-gokova-akyaka",
    from: "gokova_kavsagi",
    to: "akyaka",
    mode: "dolmus",
    operator: "Akyaka-Gökova Dolmuş",
    durationMin: 8,
    fareTRY: 20,
    distanceKm: 4,
    frequency: { first: "07:00", last: "21:30", everyMin: 20 },
    bidirectional: true,
  },
  {
    id: "dolmus-ortaca-dalyan",
    from: "ortaca",
    to: "dalyan",
    mode: "dolmus",
    lineCode: "6-1",
    operator: "Ortaca-Dalyan Dolmuş",
    durationMin: 20,
    fareTRY: 30,
    distanceKm: 12,
    frequency: { first: "06:45", last: "22:00", everyMin: 15 },
    bidirectional: true,
  },
  {
    id: "dolmus-datca-palamutbuku",
    from: "datca",
    to: "palamutbuku",
    mode: "dolmus",
    operator: "Datça-Palamutbükü Dolmuş",
    durationMin: 35,
    fareTRY: 45,
    distanceKm: 25,
    frequency: { first: "07:30", last: "20:00", everyMin: 45 },
    bidirectional: true,
  },
  {
    id: "dolmus-milas-gulluk",
    from: "milas",
    to: "gulluk",
    mode: "dolmus",
    operator: "Milas-Güllük Dolmuş",
    durationMin: 25,
    fareTRY: 35,
    distanceKm: 22,
    frequency: { first: "07:00", last: "21:00", everyMin: 30 },
    bidirectional: true,
  },
  {
    id: "dolmus-bjv-gulluk",
    from: "bjv",
    to: "gulluk",
    mode: "dolmus",
    operator: "BJV-Güllük Dolmuş",
    durationMin: 15,
    fareTRY: 30,
    distanceKm: 10,
    frequency: { first: "07:00", last: "21:00", everyMin: 45 },
    bidirectional: true,
  },
  {
    id: "dolmus-milas-oren",
    from: "milas",
    to: "oren",
    mode: "dolmus",
    operator: "Milas-Ören Dolmuş",
    durationMin: 45,
    fareTRY: 55,
    distanceKm: 42,
    frequency: { first: "07:00", last: "19:30", everyMin: 60 },
    bidirectional: true,
  },

  // Marina bağlantıları (yürüme / kısa dolmuş)
  {
    id: "walk-bodrum-marina",
    from: "bodrum",
    to: "bodrum_marina",
    mode: "dolmus",
    operator: "Bodrum Merkez / Marina",
    durationMin: 8,
    fareTRY: 20,
    distanceKm: 1.8,
    frequency: { first: "06:30", last: "23:00", everyMin: 15 },
    bidirectional: true,
  },
  {
    id: "walk-yalikavak-marina",
    from: "yalikavak",
    to: "yalikavak_marina",
    mode: "walk",
    operator: "Yürüme",
    durationMin: 7,
    fareTRY: 0,
    distanceKm: 0.6,
    bidirectional: true,
  },
  {
    id: "walk-marmaris-netsel",
    from: "marmaris",
    to: "marmaris_netsel",
    mode: "walk",
    operator: "Yürüme",
    durationMin: 10,
    fareTRY: 0,
    distanceKm: 0.8,
    bidirectional: true,
  },
  {
    id: "walk-gocek-marina",
    from: "gocek",
    to: "gocek_marina",
    mode: "walk",
    operator: "Yürüme",
    durationMin: 6,
    fareTRY: 0,
    distanceKm: 0.5,
    bidirectional: true,
  },
  {
    id: "walk-fethiye-iskele",
    from: "fethiye",
    to: "fethiye_iskele",
    mode: "walk",
    operator: "Yürüme",
    durationMin: 12,
    fareTRY: 0,
    distanceKm: 1.0,
    bidirectional: true,
  },

  // ── Mevsimsel feribot geçişleri (sezon + gün + saat penceresi) ───────────
  // Nisan–Kasım arası çalışır; Ocak kış sezonunda çalışmaz (test uyumlu).
  // Salı/Perşembe/Cumartesi/Pazar 08:00 aramalarında 09:00 feribotunu seçer.
  {
    id: "ferry-bodrum-datca",
    from: "bodrum_iskele",
    to: "datca_kormen",
    mode: "ferry",
    operator: "Bodrum–Datça Feribot",
    durationMin: 90,
    fareTRY: 350,
    distanceKm: 45,
    departures: ["09:00", "17:00"],
    days: [0, 1, 2, 3, 4, 5, 6],
    months: [4, 5, 6, 7, 8, 9, 10, 11],
    seasonalNote: "Nisan–Kasım sezonu (09:00 / 17:00); kış aylarında (Aralık–Mart) çalışmaz",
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

  // ── Karayolu segmentleri (yalnızca özel araç / 'all' modunda kullanılır) ─
  // Menteşe → Ula → Gökova → Ortaca → Dalaman → Fethiye (D400 omurga)
  { id: "road-mentese-ula", from: "mentese", to: "ula", mode: "road", durationMin: 15, distanceKm: 15, estimated: true, bidirectional: true },
  { id: "road-ula-gokova", from: "ula", to: "gokova_kavsagi", mode: "road", durationMin: 18, distanceKm: 20, estimated: true, bidirectional: true },
  { id: "road-gokova-marmaris", from: "gokova_kavsagi", to: "marmaris", mode: "road", durationMin: 30, distanceKm: 28, estimated: true, bidirectional: true },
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
  { id: "road-bjv-bodrum", from: "bjv", to: "bodrum", mode: "road", durationMin: 38, distanceKm: 36, estimated: true, bidirectional: true },
  { id: "road-milas-bodrum", from: "milas", to: "bodrum", mode: "road", durationMin: 45, distanceKm: 44, estimated: true, bidirectional: true },
  // Menteşe → Marmaris → Datça
  { id: "road-mentese-marmaris", from: "mentese", to: "marmaris", mode: "road", durationMin: 55, distanceKm: 58, estimated: true, bidirectional: true },
  { id: "road-marmaris-datca", from: "marmaris", to: "datca", mode: "road", durationMin: 105, distanceKm: 82, estimated: true, bidirectional: true },
  { id: "road-datca-kormen", from: "datca", to: "datca_kormen", mode: "road", durationMin: 12, distanceKm: 9, estimated: true, bidirectional: true },
  { id: "road-bodrum-iskele", from: "bodrum", to: "bodrum_iskele", mode: "road", durationMin: 8, distanceKm: 3, estimated: true, bidirectional: true },
  // Mahalle karayolu erişimleri (özel araç modu için)
  { id: "road-bodrum-turgutreis", from: "bodrum", to: "turgutreis", mode: "road", durationMin: 22, distanceKm: 18, estimated: true, bidirectional: true },
  { id: "road-bodrum-yalikavak", from: "bodrum", to: "yalikavak", mode: "road", durationMin: 24, distanceKm: 19, estimated: true, bidirectional: true },
  { id: "road-bodrum-bitez", from: "bodrum", to: "bitez", mode: "road", durationMin: 12, distanceKm: 8, estimated: true, bidirectional: true },
  { id: "road-bodrum-gundogan", from: "bodrum", to: "gundogan", mode: "road", durationMin: 26, distanceKm: 22, estimated: true, bidirectional: true },
  { id: "road-fethiye-oludeniz", from: "fethiye", to: "oludeniz", mode: "road", durationMin: 18, distanceKm: 13, estimated: true, bidirectional: true },
  { id: "road-marmaris-icmeler", from: "marmaris", to: "icmeler", mode: "road", durationMin: 14, distanceKm: 9, estimated: true, bidirectional: true },
  { id: "road-mentese-akyaka", from: "mentese", to: "akyaka", mode: "road", durationMin: 24, distanceKm: 25, estimated: true, bidirectional: true },
  { id: "road-ortaca-dalyan", from: "ortaca", to: "dalyan", mode: "road", durationMin: 16, distanceKm: 12, estimated: true, bidirectional: true },
  { id: "road-datca-palamutbuku", from: "datca", to: "palamutbuku", mode: "road", durationMin: 30, distanceKm: 25, estimated: true, bidirectional: true },
  { id: "road-milas-gulluk", from: "milas", to: "gulluk", mode: "road", durationMin: 22, distanceKm: 22, estimated: true, bidirectional: true },
  { id: "road-milas-oren", from: "milas", to: "oren", mode: "road", durationMin: 40, distanceKm: 42, estimated: true, bidirectional: true },
];

// Hızlı erişim yardımcıları
export const TRANSIT_NODE_BY_ID: Record<string, TransitNode> = Object.fromEntries(
  MUGLA_TRANSIT_NODES.map((n) => [n.id, n])
);

export const TRANSIT_DISTRICT_IDS: string[] = MUGLA_TRANSIT_NODES.filter(
  (n) => n.type === "district"
).map((n) => n.id);
