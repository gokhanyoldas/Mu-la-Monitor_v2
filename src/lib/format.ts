// Tek yerden sayı/date/birim biçimlendirme. TR modunda ondalık ayırıcı
// virgül, bin ayırıcı nokta; EN modunda tam tersi. Bileşenlerde özgü
// toLocaleString/toFixed çağrıları yerine bu yardımcı kullanılır.

export type FormatLang = "tr" | "en" | "de";

const localeFor = (lang: FormatLang) => (lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "tr-TR");

export function toFiniteNumber(value: number | string | null | undefined): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  // "1.074.605", "10,8", "4,2 Mn", "3.74M", "—" gibi girdileri güvenle ayrıştırır.
  // "M" / "k" sonekli compact dizelerde (örn. "3.74M" = 3.740.000) sonek
  // silinmeden önce çarpan olarak yakalanır, aksi halde 3.74 gibi yanlış bir
  // değer elde edilir ve biçimlendirme "4" şeklinde bozulur.
  let multiplier = 1;
  let core = trimmed;
  const suffixMatch = trimmed.match(/^([\d.,]+)\s*([MkK])$/);
  if (suffixMatch) {
    core = suffixMatch[1];
    multiplier = suffixMatch[2].toUpperCase() === "M" ? 1_000_000 : 1_000;
  }
  const cleaned = core.replace(/\s/g, "").replace(/[^\d.,-]/g, "");
  if (!cleaned) return null;
  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");
  const commaCount = (cleaned.match(/,/g) ?? []).length;
  const dotCount = (cleaned.match(/\./g) ?? []).length;
  let normalized = cleaned;
  if (commaCount > 0 && dotCount > 0) {
    // İki ayırıcı birlikteyse sonuncusu ondalık, diğeri bin ayırıcıdır.
    normalized =
      lastComma > lastDot
        ? cleaned.replace(/\./g, "").replace(",", ".")
        : cleaned.replace(/,/g, "");
  } else if (commaCount > 1) {
    normalized = cleaned.replace(/,/g, "");
  } else if (dotCount > 1) {
    normalized = cleaned.replace(/\./g, "");
  } else if (commaCount === 1) {
    normalized = cleaned.replace(",", ".");
  }
  // Tek ayırıcı (virgül veya nokta) ondalık değerdir.
  const num = Number(normalized);
  return Number.isFinite(num) ? num * multiplier : null;
}

export function formatNumber(
  value: number | string | null | undefined,
  lang: FormatLang,
  options: { maximumFractionDigits?: number; minimumFractionDigits?: number } = {}
): string {
  const num = toFiniteNumber(value);
  if (num === null) return "—";
  return new Intl.NumberFormat(localeFor(lang), {
    maximumFractionDigits: options.maximumFractionDigits ?? 0,
    minimumFractionDigits: options.minimumFractionDigits ?? 0,
  }).format(num);
}

export function formatPercent(
  value: number | string | null | undefined,
  lang: FormatLang,
  digits = 1
): string {
  const num = toFiniteNumber(value);
  if (num === null) return "—";
  // TR yazımında perde simgesi sayıdan önce gelir: %10,8
  const formatted = new Intl.NumberFormat(localeFor(lang), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(num);
  return lang === "en" ? `${formatted}%` : `%${formatted}`;
}

export function formatTemperature(
  value: number | string | null | undefined,
  lang: FormatLang
): string {
  const num = toFiniteNumber(value);
  if (num === null) return "—";
  return `${formatNumber(num, lang, { maximumFractionDigits: 1 })}°C`;
}

export function formatMagnitude(
  magnitude: number | string | null | undefined,
  lang: FormatLang
): string {
  const num = toFiniteNumber(magnitude);
  if (num === null) return "—";
  return `M${formatNumber(num, lang, { maximumFractionDigits: 1 })}`;
}

export function formatCompact(
  value: number | string | null | undefined,
  lang: FormatLang
): string {
  const num = toFiniteNumber(value);
  if (num === null) return "—";
  const compact = new Intl.NumberFormat(localeFor(lang), {
    notation: "compact",
    compactDisplay: "short",
    maximumFractionDigits: 2,
  }).format(num);
  // TR compact çıktısı "4,2 Mn" biçiminde gelir; EN "4.2M".
  // NBSP düzeltmesi ve iki ondalıkla hassasiyet korunur.
  return compact.replace(/\u00A0/g, " ");
}

export function formatCurrencyTRY(
  value: number | string | null | undefined,
  lang: FormatLang,
  options: { maximumFractionDigits?: number } = {}
): string {
  const num = toFiniteNumber(value);
  if (num === null) return "—";
  return `${new Intl.NumberFormat(localeFor(lang), {
    maximumFractionDigits: options.maximumFractionDigits ?? 0,
  }).format(num)} ₺`;
}

/** m² fiyatı için "24,5K ₺" (TR) / "24.5K ₺" (EN) biçimi. */
export function formatKilogramPrice(
  value: number | string | null | undefined,
  lang: FormatLang
): string {
  const num = toFiniteNumber(value);
  if (num === null) return "—";
  const k = num / 1000;
  return `${formatNumber(k, lang, { maximumFractionDigits: 1 })}K ₺`;
}

/**
 * Değişim oranı için işaretli biçim: TR "▲ %30,35" / "▼ %5,20", EN "▲ +30.35%" / "▼ -5.20%".
 * TR yazımında yüzde simgesi sayıdan önce gelir.
 */
export function formatDelta(
  value: number | string | null | undefined,
  lang: FormatLang,
  digits = 2
): string {
  const num = toFiniteNumber(value);
  if (num === null) return "—";
  const abs = Math.abs(num);
  const formatted = new Intl.NumberFormat(localeFor(lang), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(abs);
  const sign = num >= 0 ? (lang === "en" ? "+" : "▲ ") : (lang === "en" ? "-" : "▼ ");
  return lang === "en" ? `${sign}${formatted}%` : `${sign}%${formatted}`;
}