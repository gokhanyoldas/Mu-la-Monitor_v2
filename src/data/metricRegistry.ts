// src/data/metricRegistry.ts
// Site-wide Metric Registry — tek bir kaynak doğruluğu (single source of truth).
// Tüm 9 genel sekmede (Genel Bakış, Ekonomi, Çevre, Turizm, Ulaşım, Sosyal,
// Güvenlik, Enerji, İlçeler) gösterilen KPI kartı ve alt-metrikleri kataloğe alır.
// Bu dosya `metric_update_proposals` akışı ve `Veri Tazeliği & Güncelleme Kuyruğu`
// panelinin referansıdır. Uydurma metrik eklenmez; her değerin kaynak/periyot
// bilgisi açıkça tutulur.

import type { DashboardTab } from "@/components/dashboard/DashboardHeader";

export type MetricKind = "live_api" | "reference_official";

export interface MetricEntry {
  id: string;
  tabKey: DashboardTab | "ilceler";
  label: string;
  unit: string;
  currentValue: string | number;
  period: string;
  sourceName: string;
  kind: MetricKind;
  staleAfterDays: number;
  sourceNote?: string;
  /** BJV/DLM ayrımı: 11 aylık havalimanına özgü yolcu sayıları, Turist/Yıl ile karıştırılmaz. */
  airportCode?: "BJV" | "DLM";
}

/** Tüm 9 genel sekmedeki KPI/alt-metrik kataloğu. */
export const METRIC_REGISTRY: ReadonlyArray<MetricEntry> = Object.freeze([
  // ───────── Genel Bakış (genel) — 8 başlık gösterge kartı ─────────
  {
    id: "genel-nufus",
    tabKey: "genel",
    label: "Nüfus",
    unit: "kişi",
    currentValue: "1.066.736",
    period: "TÜİK ADNKS 2024",
    sourceName: "TÜİK ADNKS",
    kind: "reference_official",
    staleAfterDays: 365,
    sourceNote: "TÜİK 2024 Adrese Dayalı Nüfus Kayıt Sistemi",
  },
  {
    id: "genel-turist-yil",
    tabKey: "genel",
    label: "Turist/Yıl",
    unit: "kişi",
    currentValue: "3.740.000",
    period: "Kültür-Turizm Bakanlığı 2024",
    sourceName: "Kültür ve Turizm Bakanlığı",
    kind: "reference_official",
    staleAfterDays: 365,
    sourceNote: "2025/Ç2 projeksiyonu 4.2M (kesin veri Şubat-Mart 2026)",
  },
  {
    id: "genel-issizlik",
    tabKey: "genel",
    label: "İşsizlik",
    unit: "%",
    currentValue: 7.4,
    period: "TÜİK 2024 İşgücü",
    sourceName: "TÜİK",
    kind: "reference_official",
    staleAfterDays: 180,
    sourceNote: "TÜİK 2024 İşgücü İstatistikleri",
  },
  {
    id: "genel-hava",
    tabKey: "genel",
    label: "Hava",
    unit: "°C",
    currentValue: 14,
    period: "canlı (15 dk)",
    sourceName: "Open-Meteo",
    kind: "live_api",
    staleAfterDays: 1,
    sourceNote: "Open-Meteo canlı hava verisi, 15 dk tazeleme",
  },
  {
    id: "genel-aqi",
    tabKey: "genel",
    label: "AQI",
    unit: "İndeks",
    currentValue: 42,
    period: "canlı (30 dk)",
    sourceName: "Open-Meteo EAQI",
    kind: "live_api",
    staleAfterDays: 1,
    sourceNote: "Open-Meteo EAQI, AQI 51 = Orta",
  },
  {
    id: "genel-otel-doluluk",
    tabKey: "genel",
    label: "Otel Doluluk",
    unit: "%",
    currentValue: 68,
    period: "Kültür-Turizm / TÜRSAB 2024",
    sourceName: "Kültür-Turizm Bakanlığı / TÜRSAB",
    kind: "reference_official",
    staleAfterDays: 365,
    sourceNote: "2024 yıllık ortelama",
  },
  {
    id: "genel-baraj",
    tabKey: "genel",
    label: "Baraj",
    unit: "%",
    currentValue: 58,
    period: "DSİ / MUSKİ (8 baraj)",
    sourceName: "DSİ / MUSKİ",
    kind: "reference_official",
    staleAfterDays: 7,
    sourceNote: "8 gerçek Muğla barajının ortalama doluluk oranı",
  },
  {
    id: "genel-guvenlik",
    tabKey: "genel",
    label: "Güvenlik",
    unit: "sınıf",
    currentValue: "Normal",
    period: "canlı",
    sourceName: "AFAD / USGS / Kandilli",
    kind: "live_api",
    staleAfterDays: 1,
    sourceNote: "Son deprem / güvenlik olayı",
  },

  // ───────── Ekonomi (ekonomi) ─────────
  {
    id: "ekonomi-issizlik-orani",
    tabKey: "ekonomi",
    label: "İşsizlik Oranı",
    unit: "%",
    currentValue: 7.4,
    period: "TÜİK 2024 İşgücü",
    sourceName: "TÜİK",
    kind: "reference_official",
    staleAfterDays: 180,
  },
  {
    id: "ekonomi-turizm-geliri",
    tabKey: "ekonomi",
    label: "Turizm Geliri",
    unit: "milyar $",
    currentValue: "142.8",
    period: "Kültür-Turizm Bakanlığı 2024",
    sourceName: "Kültür ve Turizm Bakanlığı",
    kind: "reference_official",
    staleAfterDays: 365,
  },
  {
    id: "ekonomi-yeni-sirket",
    tabKey: "ekonomi",
    label: "Yeni Kurulan Şirket",
    unit: "adet",
    currentValue: 2840,
    period: "TOBB 2024",
    sourceName: "TOBB",
    kind: "reference_official",
    staleAfterDays: 365,
  },
  {
    id: "ekonomi-butce-toplami",
    tabKey: "ekonomi",
    label: "Belediye Bütçesi Toplamı",
    unit: "milyar TL",
    currentValue: 44.8,
    period: "2024",
    sourceName: "Muğla Büyükşehir Belediyesi / MUSKİ / İlçe Belediyeleri",
    kind: "reference_official",
    staleAfterDays: 365,
  },
  {
    id: "ekonomi-butce-yoy",
    tabKey: "ekonomi",
    label: "Bütçe YOY Değişimi",
    unit: "%",
    currentValue: 30.35,
    period: "2024",
    sourceName: "Muğla Büyükşehir Belediyesi",
    kind: "reference_official",
    staleAfterDays: 365,
  },

  // ───────── Çevre (cevre) ─────────
  {
    id: "cevre-baraj-ortalama",
    tabKey: "cevre",
    label: "Baraj Doluluk Ortalaması",
    unit: "%",
    currentValue: 58,
    period: "DSİ / MUSKİ (8 baraj)",
    sourceName: "DSİ / MUSKİ",
    kind: "reference_official",
    staleAfterDays: 7,
  },
  {
    id: "cevre-mumcular-baraj",
    tabKey: "cevre",
    label: "Mumcular Barajı Doluluk",
    unit: "%",
    currentValue: 48,
    period: "DSİ / MUSKİ 2024",
    sourceName: "DSİ / MUSKİ",
    kind: "reference_official",
    staleAfterDays: 7,
  },
  {
    id: "cevre-geyik-baraj",
    tabKey: "cevre",
    label: "Geyik Barajı Doluluk",
    unit: "%",
    currentValue: 54,
    period: "DSİ / MUSKİ 2024",
    sourceName: "DSİ / MUSKİ",
    kind: "reference_official",
    staleAfterDays: 7,
  },
  {
    id: "cevre-akgedik-baraj",
    tabKey: "cevre",
    label: "Akgedik Barajı Doluluk",
    unit: "%",
    currentValue: 62,
    period: "DSİ / MUSKİ 2024",
    sourceName: "DSİ / MUSKİ",
    kind: "reference_official",
    staleAfterDays: 7,
  },
  {
    id: "cevre-marmaris-baraj",
    tabKey: "cevre",
    label: "Marmaris (Atatürk) Barajı Doluluk",
    unit: "%",
    currentValue: 58,
    period: "DSİ / MUSKİ 2024",
    sourceName: "DSİ / MUSKİ",
    kind: "reference_official",
    staleAfterDays: 7,
  },
  {
    id: "cevre-akkopru-baraj",
    tabKey: "cevre",
    label: "Akköprü Barajı Doluluk",
    unit: "%",
    currentValue: 66,
    period: "DSİ / MUSKİ 2024",
    sourceName: "DSİ / MUSKİ",
    kind: "reference_official",
    staleAfterDays: 7,
  },
  {
    id: "cevre-bayir-baraj",
    tabKey: "cevre",
    label: "Bayır Barajı Doluluk",
    unit: "%",
    currentValue: 51,
    period: "DSİ / MUSKİ 2024",
    sourceName: "DSİ / MUSKİ",
    kind: "reference_official",
    staleAfterDays: 7,
  },
  {
    id: "cevre-esen1-baraj",
    tabKey: "cevre",
    label: "Eşen 1 Barajı Doluluk",
    unit: "%",
    currentValue: 71,
    period: "DSİ / MUSKİ 2024",
    sourceName: "DSİ / MUSKİ",
    kind: "reference_official",
    staleAfterDays: 7,
  },
  {
    id: "cevre-esen2-baraj",
    tabKey: "cevre",
    label: "Eşen 2 Barajı Doluluk",
    unit: "%",
    currentValue: 69,
    period: "DSİ / MUSKİ 2024",
    sourceName: "DSİ / MUSKİ",
    kind: "reference_official",
    staleAfterDays: 7,
  },
  {
    id: "cevre-aqi",
    tabKey: "cevre",
    label: "Hava Kalitesi (AQI)",
    unit: "İndeks",
    currentValue: 42,
    period: "canlı",
    sourceName: "Open-Meteo EAQI",
    kind: "live_api",
    staleAfterDays: 1,
  },

  // ───────── Turizm (turizm) ─────────
  {
    id: "turizm-yillik-turist",
    tabKey: "turizm",
    label: "Yıllık Turist Sayısı",
    unit: "kişi",
    currentValue: "3.740.000",
    period: "Kültür-Turizm Bakanlığı 2024",
    sourceName: "Kültür ve Turizm Bakanlığı",
    kind: "reference_official",
    staleAfterDays: 365,
    sourceNote: "2025/Ç2 projeksiyonu 4.2M",
  },
  {
    id: "turizm-bjv-yolcu",
    tabKey: "turizm",
    label: "Milas-Bodrum (BJV) Yıllık Yolcu",
    unit: "kişi",
    currentValue: "4.300.000",
    period: "DHMİ 2024",
    sourceName: "DHMİ",
    kind: "reference_official",
    staleAfterDays: 365,
    airportCode: "BJV",
    sourceNote: "11-aylık/kaçak sayılarla karıştırılmamalı — DHMİ resmî istatistiği",
  },
  {
    id: "turizm-dlm-yolcu",
    tabKey: "turizm",
    label: "Dalaman (DLM) Yıllık Yolcu",
    unit: "kişi",
    currentValue: "5.600.000",
    period: "DHMİ 2024",
    sourceName: "DHMİ",
    kind: "reference_official",
    staleAfterDays: 365,
    airportCode: "DLM",
    sourceNote: "11-aylık/kaçak sayılarla karıştırılmamalı — DHMİ resmî istatistiği",
  },
  {
    id: "turizm-otel-doluluk",
    tabKey: "turizm",
    label: "Otel Doluluk Oranı",
    unit: "%",
    currentValue: 68,
    period: "Kültür-Turizm / TÜRSAB 2024",
    sourceName: "Kültür-Turizm Bakanlığı / TÜRSAB",
    kind: "reference_official",
    staleAfterDays: 365,
  },
  {
    id: "turizm-cruze-gemisi",
    tabKey: "turizm",
    label: "Cruise Gelişi Sayısı",
    unit: "gemi",
    currentValue: 218,
    period: "UAB / Kültür-Turizm 2024",
    sourceName: "UAB / Kültür-Turizm Bakanlığı",
    kind: "reference_official",
    staleAfterDays: 365,
  },
  {
    id: "turizm-toplam-yatak",
    tabKey: "turizm",
    label: "Toplam Tesis Yatak Kapasitesi",
    unit: "bin yatak",
    currentValue: "242",
    period: "Kültür-Turizm Bakanlığı 2024",
    sourceName: "Kültür ve Turizm Bakanlığı",
    kind: "reference_official",
    staleAfterDays: 365,
  },

  // ───────── Ulaşım (ulasim) ─────────
  {
    id: "ulasim-muttas-hat-sayisi",
    tabKey: "ulasim",
    label: "MUTTAŞ Otobüs Hattı",
    unit: "hat",
    currentValue: 7,
    period: "MUTTAŞ resmi hat sayfası",
    sourceName: "MUTTAŞ",
    kind: "reference_official",
    staleAfterDays: 30,
  },
  {
    id: "ulasim-feribot-iptal",
    tabKey: "ulasim",
    label: "Feribot İptal / Gecikme",
    unit: "adet",
    currentValue: 0,
    period: "canlı",
    sourceName: "MUTTAŞ duyuruları",
    kind: "live_api",
    staleAfterDays: 1,
  },
  {
    id: "ulasim-trafik-yogunlugu",
    tabKey: "ulasim",
    label: "Ortalama Trafik Yoğunluğu",
    unit: "%",
    currentValue: 48,
    period: "TomTom Flow (13 ilçe)",
    sourceName: "TomTom",
    kind: "live_api",
    staleAfterDays: 1,
  },

  // ───────── Sosyal (sosyal) ─────────
  {
    id: "sosyal-nufus",
    tabKey: "sosyal",
    label: "Nüfus",
    unit: "kişi",
    currentValue: "1.066.736",
    period: "TÜİK ADNKS 2024",
    sourceName: "TÜİK ADNKS",
    kind: "reference_official",
    staleAfterDays: 365,
  },
  {
    id: "sosyal-ilce-bazli-nufus",
    tabKey: "sosyal",
    label: "İlçe Bazlı Nüfus Dağılımı",
    unit: "kişi",
    currentValue: 13,
    period: "TÜİK ADNKS 2024",
    sourceName: "TÜİK ADNKS",
    kind: "reference_official",
    staleAfterDays: 365,
  },

  // ───────── Güvenlik (guvenlik) ─────────
  {
    id: "guvenlik-son-deprem",
    tabKey: "guvenlik",
    label: "Son Deprem Büyüklüğü",
    unit: "M",
    currentValue: null,
    period: "canlı",
    sourceName: "AFAD / USGS / Kandilli",
    kind: "live_api",
    staleAfterDays: 1,
  },
  {
    id: "guvenlik-gunesi-ozgulu-gun-sayisi",
    tabKey: "guvenlik",
    label: "Aşayiş Olayı Sayısı (24 sa)",
    unit: "adet",
    currentValue: 0,
    period: "son 24 saat",
    sourceName: "Muğla İl Emniyet Müdürlüğü",
    kind: "live_api",
    staleAfterDays: 1,
  },

  // ───────── Enerji (enerji) ─────────
  {
    id: "enerji-gunluk-tuketim",
    tabKey: "enerji",
    label: "Günlük Elektrik Tüketimi",
    unit: "GWh",
    currentValue: 11.8,
    period: "EPİAŞ / ADM Elektrik 2024",
    sourceName: "EPİAŞ / ADM Elektrik",
    kind: "reference_official",
    staleAfterDays: 30,
  },
  {
    id: "enerji-aktif-kesinti",
    tabKey: "enerji",
    label: "Aktif Elektrik Kesintisi",
    unit: "adet",
    currentValue: 0,
    period: "canlı",
    sourceName: "ADM Elektrik",
    kind: "live_api",
    staleAfterDays: 1,
  },

  // ───────── İlçeler (ilceler) ─────────
  {
    id: "ilceler-nufus-dagilimi",
    tabKey: "ilceler",
    label: "İlçe Bazlı Nüfus",
    unit: "kişi",
    currentValue: 13,
    period: "TÜİK ADNKS 2024",
    sourceName: "TÜİK ADNKS",
    kind: "reference_official",
    staleAfterDays: 365,
  },
]);

/** Metric registry özet istatistikleri. */
export const METRIC_REGISTRY_SUMMARY = Object.freeze({
  totalMetrics: METRIC_REGISTRY.length,
  liveApiCount: METRIC_REGISTRY.filter((m) => m.kind === "live_api").length,
  referenceCount: METRIC_REGISTRY.filter((m) => m.kind === "reference_official").length,
  tabCoverage: Object.freeze(
    METRIC_REGISTRY.reduce(
      (acc, m) => {
        acc[m.tabKey] = (acc[m.tabKey] ?? 0) + 1;
        return acc;
      },
      {} as Record<string, number>
    )
  ),
  airportMetrics: METRIC_REGISTRY.filter((m) => m.airportCode).map((m) => m.id),
});

/** `metric_id` -> giriş araması. */
export function findMetricById(metricId: string): MetricEntry | undefined {
  return METRIC_REGISTRY.find((m) => m.id === metricId);
}

/** `tabKey` -> ilgili metrikler. */
export function findMetricsByTab(tabKey: string): MetricEntry[] {
  return METRIC_REGISTRY.filter((m) => m.tabKey === tabKey);
}

/** Aktif onaylanmış/otomatik onaylanmış bir değerin tazelik kontrolü. */
export function isMetricStale(entry: MetricEntry, measuredAt?: string | null): boolean {
  if (!measuredAt) return true;
  const measuredMs = Date.parse(measuredAt);
  if (!Number.isFinite(measuredMs)) return true;
  const ageDays = (Date.now() - measuredMs) / (1000 * 60 * 60 * 24);
  return ageDays > entry.staleAfterDays;
}
