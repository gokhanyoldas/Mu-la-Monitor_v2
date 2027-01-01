// Resmî çok-adresli kaynak tanımları (ana adres + HTML/RSS yedeği).
//
// İki bozuk kaynağın durumu:
//  - Muğla Büyükşehir Belediyesi: yurt dışı/sunucu IP engeli olabilir (Cloudflare
//    522). Zaman aşımı uzatmak tek başına çözüm değil; resmî RSS'e öncelik ver,
//    HTML sayfasına düşeriz.
//  - AFAD Duyurular: sertifika zincirinde eksik ara sertifika olabilir
//    (UnknownIssuer / Cloudflare 526). TLS doğrulaması ASLA kapatılmaz; bu
//    durumda kaynak hata olarak kaydedilir ve sahte veri üretilmez.
//
// Hiçbir ücretli servis/proxy kullanılmaz.

import type { FetchOutcome } from "./fetch.ts";

export interface SourceEndpoint {
  url: string;
  type: "rss" | "html";
}

export interface ResilientSource {
  name: string;
  primary: SourceEndpoint;
  fallback?: SourceEndpoint;
}

export const RESILIENT_SOURCES: ResilientSource[] = [
  {
    name: "AFAD Duyurular",
    primary: { url: "https://afad.gov.tr/rss/haberler.rss", type: "rss" },
    fallback: { url: "https://www.afad.gov.tr/haberler", type: "html" },
  },
  {
    name: "Muğla Büyükşehir Belediyesi",
    primary: { url: "https://www.mugla.bel.tr/rss", type: "rss" },
    fallback: { url: "https://www.mugla.bel.tr/haberler", type: "html" },
  },
];

export function resilientSource(name: string): ResilientSource | undefined {
  return RESILIENT_SOURCES.find((s) => s.name === name);
}

/** Hata metnini zenginleştirir; TLS zinciri sorununu açıkça belirtir. */
export function describeSourceFailure(outcome: FetchOutcome): string {
  if (outcome.certChainIssue) {
    return `${outcome.error} (TLS sertifika zinciri eksik/geçersiz; doğrulama kapatılmadı)`;
  }
  return outcome.error ?? "fetch failed";
}