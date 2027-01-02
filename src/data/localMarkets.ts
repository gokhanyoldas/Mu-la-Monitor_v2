// src/data/localMarkets.ts
// Muğla'nın 13 ilçesindeki haftalık köy/semt pazarları ve coğrafi işaretli/yerel üretici ürünleri.
// Reklamsız, ticari sponsorluk içermeyen kamusal bilgi kataloğu (Faz B).

export interface LocalMarketEntry {
  id: string;
  district: string;
  districtSlug: string;
  marketNameTr: string;
  marketNameEn: string;
  /** JavaScript getDay() düzeni: 0=Pazar, 1=Pazartesi, ..., 6=Cumartesi */
  dayIndices: number[];
  daysLabelTr: string;
  daysLabelEn: string;
  localProduceTr: string[];
  localProduceEn: string[];
}

export const LOCAL_MARKETS: readonly LocalMarketEntry[] = Object.freeze([
  {
    id: "mentese-persembe",
    district: "Menteşe",
    districtSlug: "mentese",
    marketNameTr: "Menteşe Perşembe Pazarı & Köylü Tezgâhları",
    marketNameEn: "Menteşe Thursday Market & Village Stalls",
    dayIndices: [4],
    daysLabelTr: "Perşembe",
    daysLabelEn: "Thursday",
    localProduceTr: ["Muğla Çam Balı", "Muğla Tarhanası", "Köy Ekmeği", "Mevsim Sebzeleri"],
    localProduceEn: ["Muğla Pine Honey", "Muğla Tarhana", "Village Bread", "Seasonal Produce"],
  },
  {
    id: "bodrum-cuma-sali",
    district: "Bodrum",
    districtSlug: "bodrum",
    marketNameTr: "Bodrum Merkez Üretici & Semt Pazarı",
    marketNameEn: "Bodrum Central Producer & Local Market",
    dayIndices: [2, 5],
    daysLabelTr: "Salı (Tekstil) · Cuma (Gıda)",
    daysLabelEn: "Tuesday (Textiles) · Friday (Food)",
    localProduceTr: ["Bodrum Mandalinası", "Zeytinyağı", "Taze Otlar", "Ev Yapımı Reçeller"],
    localProduceEn: ["Bodrum Mandarin", "Olive Oil", "Wild Greens", "Homemade Jams"],
  },
  {
    id: "datca-cumartesi",
    district: "Datça",
    districtSlug: "datca",
    marketNameTr: "Datça Cumartesi Üretici Pazarı",
    marketNameEn: "Datça Saturday Producers Market",
    dayIndices: [6],
    daysLabelTr: "Cumartesi",
    daysLabelEn: "Saturday",
    localProduceTr: ["Datça Bademi", "Kekik Balı", "Soğuk Sıkım Zeytinyağı", "Keçiboynuzu Pekmezi"],
    localProduceEn: ["Datça Almonds", "Thyme Honey", "Cold-Pressed Olive Oil", "Carob Molasses"],
  },
  {
    id: "fethiye-sali-cuma",
    district: "Fethiye",
    districtSlug: "fethiye",
    marketNameTr: "Fethiye Salı Pazarı & Cuma Köylü Pazarı",
    marketNameEn: "Fethiye Tuesday & Friday Village Market",
    dayIndices: [2, 5],
    daysLabelTr: "Salı · Cuma (Köylü Pazarı)",
    daysLabelEn: "Tuesday · Friday (Village Market)",
    localProduceTr: ["Fethiye Kaya İnciri", "Taze Domates", "Çiçek & Çam Balı", "Köy Peyniri"],
    localProduceEn: ["Fethiye Rock Figs", "Local Tomatoes", "Flower & Pine Honey", "Village Cheese"],
  },
  {
    id: "marmaris-persembe",
    district: "Marmaris",
    districtSlug: "marmaris",
    marketNameTr: "Marmaris Perşembe Semt & Üretici Pazarı",
    marketNameEn: "Marmaris Thursday Local & Producer Market",
    dayIndices: [4],
    daysLabelTr: "Perşembe",
    daysLabelEn: "Thursday",
    localProduceTr: ["Marmaris Çam Balı", "Keçiboynuzu", "Narenciye", "Yöresel Baharatlar"],
    localProduceEn: ["Marmaris Pine Honey", "Carob", "Citrus", "Regional Herbs"],
  },
  {
    id: "milas-sali",
    district: "Milas",
    districtSlug: "milas",
    marketNameTr: "Milas Salı Pazarı & Zeytinyağı Üreticileri",
    marketNameEn: "Milas Tuesday Market & Olive Oil Producers",
    dayIndices: [2],
    daysLabelTr: "Salı",
    daysLabelEn: "Tuesday",
    localProduceTr: ["AB Coğrafi İşaretli Milas Zeytinyağı", "Milas Yağlı Zeytini", "Tepsi Böreği", "Köy Yumurtası"],
    localProduceEn: ["EU-PDO Milas Olive Oil", "Milas Table Olives", "Local Pastry", "Village Eggs"],
  },
  {
    id: "ortaca-cuma",
    district: "Ortaca",
    districtSlug: "ortaca",
    marketNameTr: "Ortaca Cuma Pazarı",
    marketNameEn: "Ortaca Friday Market",
    dayIndices: [5],
    daysLabelTr: "Cuma",
    daysLabelEn: "Friday",
    localProduceTr: ["Dalyan / Ortaca Narı", "Limon & Portakal", "Susam", "Taze Bahçe Ürünleri"],
    localProduceEn: ["Ortaca Pomegranate", "Lemon & Orange", "Sesame", "Fresh Garden Produce"],
  },
  {
    id: "dalaman-cumartesi",
    district: "Dalaman",
    districtSlug: "dalaman",
    marketNameTr: "Dalaman Cumartesi Halk Pazarı",
    marketNameEn: "Dalaman Saturday Public Market",
    dayIndices: [6],
    daysLabelTr: "Cumartesi",
    daysLabelEn: "Saturday",
    localProduceTr: ["Narenciye", "Nar Ekşisi", "Taze Sebze", "Yöresel Süt Ürünleri"],
    localProduceEn: ["Citrus", "Pomegranate Molasses", "Fresh Vegetables", "Local Dairy"],
  },
  {
    id: "koycegiz-pazartesi",
    district: "Köyceğiz",
    districtSlug: "koycegiz",
    marketNameTr: "Köyceğiz Pazartesi Üretici Pazarı",
    marketNameEn: "Köyceğiz Monday Producers Market",
    dayIndices: [1],
    daysLabelTr: "Pazartesi",
    daysLabelEn: "Monday",
    localProduceTr: ["Köyceğiz Portakalı", "Sığla Yağı", "Narenciye Balı", "Doğal Sabun"],
    localProduceEn: ["Köyceğiz Oranges", "Sweetgum Oil", "Citrus Honey", "Natural Soap"],
  },
  {
    id: "ula-carsamba",
    district: "Ula",
    districtSlug: "ula",
    marketNameTr: "Ula & Akyaka Çarşamba Pazarı",
    marketNameEn: "Ula & Akyaka Wednesday Market",
    dayIndices: [3],
    daysLabelTr: "Çarşamba",
    daysLabelEn: "Wednesday",
    localProduceTr: ["Gökova Susamı", "Ula Sarımsağı", "Zeytinyağı", "Köy Tereyağı"],
    localProduceEn: ["Gökova Sesame", "Ula Garlic", "Olive Oil", "Village Butter"],
  },
  {
    id: "yatagan-carsamba",
    district: "Yatağan",
    districtSlug: "yatagan",
    marketNameTr: "Yatağan Çarşamba Semt Pazarı",
    marketNameEn: "Yatağan Wednesday Market",
    dayIndices: [3],
    daysLabelTr: "Çarşamba",
    daysLabelEn: "Wednesday",
    localProduceTr: ["Zeytin & Zeytinyağı", "Bağ Üzümü", "Kuru İncir", "Köy Peyniri"],
    localProduceEn: ["Olives & Olive Oil", "Local Grapes", "Dried Figs", "Village Cheese"],
  },
  {
    id: "seydikemer-persembe",
    district: "Seydikemer",
    districtSlug: "seydikemer",
    marketNameTr: "Seydikemer Perşembe Üretici Pazarı",
    marketNameEn: "Seydikemer Thursday Producers Market",
    dayIndices: [4],
    daysLabelTr: "Perşembe",
    daysLabelEn: "Thursday",
    localProduceTr: ["Yayla Sebzeleri", "Taze Domates", "Çam & Yayla Balı", "Yörük Peyniri"],
    localProduceEn: ["Highland Vegetables", "Fresh Tomatoes", "Highland Honey", "Yörük Cheese"],
  },
  {
    id: "kavaklidere-cuma",
    district: "Kavaklıdere",
    districtSlug: "kavaklidere",
    marketNameTr: "Kavaklıdere Cuma Köy Pazarı",
    marketNameEn: "Kavaklıdere Friday Village Market",
    dayIndices: [5],
    daysLabelTr: "Cuma",
    daysLabelEn: "Friday",
    localProduceTr: ["Kavaklıdere Cevizi", "Bakır El İşçiliği", "Dağ Kekiği", "Köy Pekmezi"],
    localProduceEn: ["Kavaklıdere Walnuts", "Handcrafted Copper", "Mountain Thyme", "Village Molasses"],
  },
]);

/** İstanbul saat dilimine göre bugünün haftalık gün indeksini (0=Pazar..6=Cumartesi) döndürür. */
export function getIstanbulDayIndex(now: Date = new Date()): number {
  const weekday = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Istanbul",
    weekday: "short",
  }).format(now);
  const map: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return map[weekday] ?? now.getDay();
}

export function filterLocalMarkets(options: {
  districtSlug?: string | null;
  onlyOpenToday?: boolean;
  dayIndex?: number;
}): LocalMarketEntry[] {
  const today = options.dayIndex ?? getIstanbulDayIndex();
  return LOCAL_MARKETS.filter((m) => {
    if (options.districtSlug && m.districtSlug !== options.districtSlug) return false;
    if (options.onlyOpenToday && !m.dayIndices.includes(today)) return false;
    return true;
  });
}
