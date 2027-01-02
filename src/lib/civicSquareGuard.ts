// src/lib/civicSquareGuard.ts
// Sivil Şehir Meydanı ("Muğla Pazar") için KVKK kişisel veri maskeleme,
// Türkçe küfür/hakaret/spam ön kontrolü ve kanonik ilçe/kategori tanımları.

import { isHashtagSpam } from "@/components/dashboard/sections/SocialPostFeed";

export type CivicSquareCategory =
  | "ulasim"
  | "kesinti"
  | "cevre"
  | "etkinlik"
  | "pazar_uretici"
  | "oneri";

export type CivicSquareReportReason =
  | "profanity"
  | "spam"
  | "personal_data"
  | "misinformation"
  | "other";

export const CIVIC_SQUARE_DISTRICTS = [
  "Muğla Geneli",
  "Bodrum",
  "Dalaman",
  "Datça",
  "Fethiye",
  "Kavaklıdere",
  "Köyceğiz",
  "Marmaris",
  "Menteşe",
  "Milas",
  "Ortaca",
  "Seydikemer",
  "Ula",
  "Yatağan",
] as const;

export type CivicSquareDistrict = (typeof CIVIC_SQUARE_DISTRICTS)[number];

export const CIVIC_SQUARE_CATEGORIES: Array<{
  id: CivicSquareCategory;
  labelTr: string;
  labelEn: string;
  emoji: string;
}> = [
  { id: "ulasim", labelTr: "Ulaşım", labelEn: "Transport", emoji: "🚌" },
  { id: "kesinti", labelTr: "Kesinti", labelEn: "Outage", emoji: "⚡" },
  { id: "cevre", labelTr: "Çevre", labelEn: "Environment", emoji: "🌿" },
  { id: "etkinlik", labelTr: "Etkinlik", labelEn: "Event", emoji: "🎭" },
  { id: "pazar_uretici", labelTr: "Pazar / Üretici", labelEn: "Market / Producer", emoji: "🫒" },
  { id: "oneri", labelTr: "Öneri", labelEn: "Idea", emoji: "💡" },
];

export const CIVIC_SQUARE_REPORT_REASONS: Array<{
  id: CivicSquareReportReason;
  labelTr: string;
  labelEn: string;
}> = [
  { id: "profanity", labelTr: "Küfür / Hakaret", labelEn: "Profanity / Abuse" },
  { id: "personal_data", labelTr: "Kişisel Veri (KVKK)", labelEn: "Personal Data" },
  { id: "spam", labelTr: "Spam / Reklam", labelEn: "Spam / Ad" },
  { id: "misinformation", labelTr: "Yanıltıcı Bilgi", labelEn: "Misinformation" },
  { id: "other", labelTr: "Diğer", labelEn: "Other" },
];

// Türkçe ve İngilizce ağır küfür/hakaret kalıpları (kelime sınırı ile; yanlış pozitif üretmeyen net kökler)
const PROFANITY_TERMS = [
  "amk", "aq", "amına", "amina", "amq", "orospu", "oç", "oc", "piç", "pic",
  "siktir", "sikerim", "sikim", "sikeyim", "yarrak", "yarak", "götveren", "gotveren",
  "pezevenk", "kahpe", "ibne", "puşt", "pust", "gerizekalı", "gerizekali",
  "salak", "aptal", "ahmak", "şerefsiz", "serefsiz", "haysiyetsiz", "namussuz",
  "alçak", "alcak", "köpek", "it herif", "fuck", "shit", "bitch", "asshole",
];

function turkishFold(value: string): string {
  return value
    .replace(/İ/g, "i")
    .replace(/I/g, "ı")
    .toLowerCase()
    .replace(/[0@]/g, "o")
    .replace(/[!1]/g, "i")
    .replace(/\$/g, "s");
}

/** Metinde küfür / hakaret bulunup bulunmadığını kelime sınırı duyarlı kontrol eder. */
export function containsProfanityOrAbuse(text: string): boolean {
  const folded = turkishFold(text);
  for (const term of PROFANITY_TERMS) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(?:^|[^a-z0-9çğıöşü])${escaped}(?:[^a-z0-9çğıöşü]|$)`, "i");
    if (re.test(folded)) return true;
  }
  return false;
}

/**
 * KVKK koruma maskelemesi: telefon, özel e-posta, IBAN, 11 haneli TC kimlik,
 * Türkiye araç plakası (ör. 48 ABC 123) ve kapı/daire numarası içeren adres parçalarını gizler.
 */
export function sanitizeCivicSquareText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, "[e-posta gizlendi]")
    .replace(/\bTR\s?\d{2}(?:[\s-]?\d){22}\b/giu, "[IBAN gizlendi]")
    .replace(/\b[1-9]\d{10}\b/g, "[kimlik gizlendi]")
    .replace(
      /(?<![\d.:/-])(?:\+\d[\d\s().-]{8,}\d|(?:90[\s.-]?|0[\s.-]?)?\(?[2-58]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2})(?![\d:])/g,
      "[telefon gizlendi]"
    )
    // Türkiye araç plakası: 01-81 + 1-3 harf + 2-4 rakam
    .replace(
      /(?:^|[\s(,;:])(?:0[1-9]|[1-7]\d|8[01])\s?[A-ZÇĞİÖŞÜ]{1,3}\s?\d{2,4}(?=$|[\s).,;:!?])/gu,
      " [plaka gizlendi]"
    )
    .replace(/\b(?:no|kat|daire|d)\s*[:.]?\s*\d{1,4}\b/giu, "[adres detayı gizlendi]")
    .replace(/\s+/g, " ")
    .trim();
}

export interface CivicSquareValidationResult {
  ok: boolean;
  sanitizedContent: string;
  sanitizedHandle: string;
  errorTr?: string;
  errorEn?: string;
}

/**
 * Gönderi veya yanıtı veritabanına yazmadan önce doğrular ve KVKK maskelemesinden geçirir.
 */
export function validateCivicSquareSubmission(params: {
  handle: string;
  content: string;
  district: string;
  category: string;
  isReply?: boolean;
}): CivicSquareValidationResult {
  const sanitizedHandle = sanitizeCivicSquareText(params.handle)
    .replace(/[^\p{L}\p{N}_.\s-]/gu, "")
    .trim();

  if (sanitizedHandle.length < 2 || sanitizedHandle.length > 32) {
    return {
      ok: false,
      sanitizedContent: "",
      sanitizedHandle,
      errorTr: "Takma ad 2 ile 32 karakter arasında olmalıdır.",
      errorEn: "Display handle must be between 2 and 32 characters.",
    };
  }

  if (containsProfanityOrAbuse(sanitizedHandle)) {
    return {
      ok: false,
      sanitizedContent: "",
      sanitizedHandle,
      errorTr: "Takma ad küfür veya hakaret içeremez.",
      errorEn: "Display handle cannot contain profanity or abuse.",
    };
  }

  const sanitizedContent = sanitizeCivicSquareText(params.content);
  const minLen = params.isReply ? 2 : 10;
  const maxLen = params.isReply ? 280 : 400;

  if (sanitizedContent.length < minLen || sanitizedContent.length > maxLen) {
    return {
      ok: false,
      sanitizedContent,
      sanitizedHandle,
      errorTr: params.isReply
        ? `Yanıt ${minLen}–${maxLen} karakter arasında olmalıdır.`
        : `Paylaşım ${minLen}–${maxLen} karakter arasında olmalıdır.`,
      errorEn: params.isReply
        ? `Reply must be between ${minLen} and ${maxLen} characters.`
        : `Post must be between ${minLen} and ${maxLen} characters.`,
    };
  }

  if (containsProfanityOrAbuse(sanitizedContent)) {
    return {
      ok: false,
      sanitizedContent,
      sanitizedHandle,
      errorTr: "Şehir Meydanı'nda küfür, hakaret veya aşağılayıcı dil kullanılamaz.",
      errorEn: "Profanity, insults, or abusive language are not allowed in the Town Square.",
    };
  }

  if (isHashtagSpam(sanitizedContent)) {
    return {
      ok: false,
      sanitizedContent,
      sanitizedHandle,
      errorTr: "Aşırı etiket (hashtag spam) içeren paylaşımlar kabul edilmez.",
      errorEn: "Posts with excessive hashtags are not allowed.",
    };
  }

  if (!CIVIC_SQUARE_DISTRICTS.includes(params.district as CivicSquareDistrict)) {
    return {
      ok: false,
      sanitizedContent,
      sanitizedHandle,
      errorTr: "Geçerli bir Muğla ilçesi seçiniz.",
      errorEn: "Please select a valid Muğla district.",
    };
  }

  if (!CIVIC_SQUARE_CATEGORIES.some((c) => c.id === params.category)) {
    return {
      ok: false,
      sanitizedContent,
      sanitizedHandle,
      errorTr: "Geçerli bir kategori seçiniz.",
      errorEn: "Please select a valid category.",
    };
  }

  return {
    ok: true,
    sanitizedContent,
    sanitizedHandle,
  };
}
