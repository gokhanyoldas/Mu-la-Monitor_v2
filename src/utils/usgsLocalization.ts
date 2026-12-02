// src/utils/usgsLocalization.ts
// USGS deprem verisi için Türkçe kompas yönü çevirici (telegramDigestFormatter.mjs'den uyarlanmış)

const USGS_COMPASS_TO_TR = {
  N: "Kuzey",
  NNE: "Kuzey-Kuzey Doğu",
  NE: "Kuzey Doğu",
  ENE: "Doğu-Kuzey Doğu",
  E: "Doğu",
  ESE: "Doğu-Güney Doğu",
  SE: "Güney Doğu",
  SSE: "Güney-Güney Doğu",
  S: "Güney",
  SSW: "Güney-Güney Batı",
  SW: "Güney Batı",
  WSW: "Batı-Güney Batı",
  W: "Batı",
  WNW: "Batı-Kuzey Batı",
  NW: "Kuzey Batı",
  NNW: "Kuzey-Kuzey Batı",
};

const USGS_COMPASS_ABBR_TR = {
  N: "K",
  NNE: "KKD",
  NE: "KD",
  ENE: "DKD",
  E: "D",
  ESE: "DGD",
  SE: "GD",
  SSE: "GGD",
  S: "G",
  SSW: "GGB",
  SW: "GB",
  WSW: "BGB",
  W: "B",
  WNW: "BKB",
  NW: "KB",
  NNW: "KKB",
};

const USGS_REGION_TO_TR = {
  Greece: "Yunanistan",
  Turkey: "Türkiye",
  "Aegean Sea": "Ege Denizi",
  "Mediterranean Sea": "Akdeniz",
  "Marmara Sea": "Marmara Denizi",
  "Black Sea": "Karadeniz",
  Cyprus: "Kıbrıs",
  Greek: "Yunan",
  Turkish: "Türk",
};

/**
 * USGS deprem konum metnini vatandaş dostu Türkçeye çevirir.
 * Örn: "35 km ESE of Archángelos, Greece" -> "Archángelos (Yunanistan) 35 km DGD"
 * Derinlik (varsa) 1 ondalık basamağa yuvarlanarak eklenir: "45.2 km derinlikte"
 */
export function localizeUsgsLocation(rawLocation: string | null | undefined, depthKm: number | null = null): string {
  if (!rawLocation || typeof rawLocation !== "string") return "";
  const text = rawLocation.trim();
  if (!text) return "";

  // "X km DIR of Place, Country" kalıbını yakala
  const match = text.match(
    /^([\d.,]+)\s*km\s+([A-Z]{1,3})\s+of\s+([^,]+)(?:,\s*(.+))?$/i
  );
  if (!match) return text; // Eşleşmezse orijinal metni döndür (güvenli düşüş)

  const [, distRaw, compassRaw, placeRaw, regionRaw] = match;
  const distance = Number(distRaw.replace(",", "."));
  const compass = compassRaw.toUpperCase();
  const place = placeRaw.trim();
  const region = regionRaw ? regionRaw.trim() : "";

  const compassTr = USGS_COMPASS_TO_TR[compass] || compass;
  // Türkçe kompas kısaltması (DGD, KD, GB, KB vb.)
  const compassAbbr = USGS_COMPASS_ABBR_TR[compass] || "";

  const regionTr = region ? USGS_REGION_TO_TR[region] || region : "";

  let result = "";
  if (place) result += place;
  if (regionTr) result += ` (${regionTr})`;
  if (Number.isFinite(distance)) result += ` ${distance} km`;
  if (compassTr) result += ` ${compassTr}`;
  if (compassAbbr && compassTr !== compassAbbr) result += ` (${compassAbbr})`;

  // Derinlik bilgisi varsa ekle (1 ondalık basamak)
  if (depthKm !== null && depthKm !== undefined) {
    const depth = Number(depthKm);
    if (Number.isFinite(depth)) {
      result += `, ${depth.toFixed(1)} km derinlikte`;
    }
  }

  return result.trim();
}

/**
 * Deprem uyarısı başlığından ham USGS konum metnini ayıklar ve yerelleştirir.
 * Başlıkta "X km DIR of Place, Country" veya "M X - Place, Country" kalıpları aranır.
 */
export function localizeEarthquakeTitle(rawTitle: string | null | undefined, alert?: { metadata?: { depth_km?: number }; depthKm?: number; depth?: number }): string {
  if (!rawTitle || typeof rawTitle !== "string") return rawTitle ?? "";
  let title = rawTitle.trim();

  // 1) "35 km ESE of Archángelos, Greece" kalıbı
  // "Country" kısmında tire veya ek metin olabilir (örn. "Greece - AFAD"), sadece ilk virgül öncesini al
  const usgsMatch = title.match(
    /([\d.,]+)\s*km\s+([A-Z]{1,3})\s+of\s+([^,]+)(?:,\s*([^,-]+))?/i
  );
  if (usgsMatch) {
    const [fullMatch, distRaw, compassRaw, placeRaw, regionRaw] = usgsMatch;
    const depthKm = alert?.metadata?.depth_km ?? alert?.depthKm ?? alert?.depth ?? null;
    const localized = localizeUsgsLocation(fullMatch, depthKm);
    if (localized && localized !== fullMatch) {
      title = title.replace(fullMatch, localized);
    }
  }

  // 2) "M 4.2 - 10 km NE of Datça, Turkey" kalıbı (büyüklük + konum)
  const magLocMatch = title.match(
    /\b[Mm]\s*[\d.]+\s*[-–]\s*([\d.,]+\s*km\s+[A-Z]{1,3}\s+of\s+[^,]+(?:,\s*[^,]+)?)/i
  );
  if (magLocMatch) {
    const [, locPart] = magLocMatch;
    const depthKm = alert?.metadata?.depth_km ?? alert?.depthKm ?? alert?.depth ?? null;
    const localized = localizeUsgsLocation(locPart, depthKm);
    if (localized && localized !== locPart) {
      title = title.replace(locPart, localized);
    }
  }

  return title;
}