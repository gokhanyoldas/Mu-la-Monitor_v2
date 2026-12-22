// src/lib/verificationMatching.ts
// Açık metin temelli kişi / resmî makam eşleştirmesi.
//
// Kural: bir politikacı ya da protokol üyesi yalnızca ilgili paylaşım/uyarı
// metninde ADı veya TAM unvanı geçiyorsa ilişkilendirilir. İlçe etiketi
// paylaşılması tek başına yeterli değildir; bu yüzden yalnızca ilçe adı
// eşleşen düğümler arasında bağlantı kurulmaz.
//
// Türkçe ekler (kaynaklı/-den, -de/-da, iyelik -i/-ı, -yla/-yle) kabul edilir
// ki "Bodrum'un kaymakamı" ifadesi "Bodrum Kaymakamı" unvanıyla eşleşsin.

import type { MonitorProtocolMemberRecord } from "@/store/useMonitorStore";
import { normalizeMuğlaText } from "@/lib/muglaRelevance";

export interface PersonOrRoleMatchable {
  isim?: string | null;
  unvan?: string | null;
}

const CASE_SUFFIX =
  "(?:mı|mi|mu|mü|nı|ni|nu|nü|sı|si|su|sa|se|ta|te|da|de|dan|den|tan|ten|nın|nün|nin|nu|nun|yla|yle)?";

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Yaylı eki basitçe kaldırır; kaldırmazsa orijinali döner. */
function stripTurkishSuffix(token: string): string {
  const suffixes = [
    "mı",
    "mi",
    "mu",
    "mü",
    "nı",
    "ni",
    "nu",
    "nü",
    "sı",
    "si",
    "su",
    "sa",
    "se",
    "ta",
    "te",
    "da",
    "de",
    "dan",
    "den",
    "tan",
    "ten",
    "nın",
    "nün",
    "nin",
    "nu",
    "nun",
    "yla",
    "yle",
  ];
  for (const suffix of suffixes) {
    if (token.length > suffix.length + 2 && token.endsWith(suffix)) {
      return token.slice(0, -suffix.length);
    }
  }
  // Üçüncü tekil iyelik eki (ör. kaymakamı -> kaymakam).
  if (token.length > 4 && /[iü]/.test(token.slice(-1))) return token.slice(0, -1);
  return token;
}

/**
 * Normalleştirilmiş bir ifadeyi normalleştirilmiş metinde arar.
 * - allowBetweenParticles: tokenlar arasından kısa bir iyelik/zarf fiiline
 *   izin verir ("Bodrum'un kaymakamı").
 * - Son kelime üzerinden Türkçe hâl/iyelik ekleri kabul edilir.
 */
function buildPhraseRegex(tokens: string[], allowBetweenParticles: boolean): RegExp {
  if (tokens.length === 0) return /(?!)x/;
  const escaped = tokens.map(escapeRegExp);

  let pattern = "(^|\\s)" + escaped[0];

  for (let i = 1; i < tokens.length; i += 1) {
    pattern += "\\s+";
    if (allowBetweenParticles) {
      // İyelik/araç kelime ara birikimine izin ver, bu da son kelime öncesi de
      // geçerlidir ("Bodrum'un kaymakamı").
      pattern += `(?:(?:[a-z]{1,3})\\s+)?`;
    }
    if (i === tokens.length - 1) {
      const stem = escapeRegExp(stripTurkishSuffix(tokens[i]));
      const alternatives = stem === escaped[i] ? escaped[i] : `${escaped[i]}|${stem}`;
      pattern += `(?:${alternatives})${CASE_SUFFIX}`;
    } else {
      pattern += escaped[i];
    }
  }

  pattern += "(?:\\s|$)";
  return new RegExp(pattern, "i");
}

export function containsTurkishPhrase(
  text: string,
  phrase: string,
  options?: { allowBetweenParticles?: boolean }
): boolean {
  const tokens = normalizeMuğlaText(phrase).split(" ").filter(Boolean);
  if (tokens.length === 0) return false;
  return buildPhraseRegex(tokens, options?.allowBetweenParticles ?? false).test(text);
}

/**
 * Metinde kişinin adı veya tam unvanı açıkça geçiyorsa o ifadeyi döner;
 * aksi halde null. Dönen değer, bağlantı kanıt alıntısı olarak kullanılabilir.
 */
export function findExplicitPersonOrRoleMatch(
  text: string,
  member: PersonOrRoleMatchable
): string | null {
  const normalizedText = normalizeMuğlaText(text);
  const name = normalizeMuğlaText(member.isim ?? "");
  const role = normalizeMuğlaText(member.unvan ?? "");

  // Ad: tokenlar arkasında ek/ayrı kelime olmamalı (kesin ad eşleşmesi).
  if (name && containsTurkishPhrase(normalizedText, name, { allowBetweenParticles: false })) {
    return member.isim ?? null;
  }

  // Unvan: ilçe/ek ayrıştırmasına izin verilir, ancak tam unvan aranır.
  if (role && containsTurkishPhrase(normalizedText, role, { allowBetweenParticles: true })) {
    return member.unvan ?? null;
  }

  return null;
}

export function hasExplicitPersonOrRoleMatch(
  text: string,
  member: PersonOrRoleMatchable
): boolean {
  return findExplicitPersonOrRoleMatch(text, member) !== null;
}

/** ProtocolMemberRecord ile eşleşme kontrolü (store tipine goma). */
export function protocolMemberExplicitlyMentioned(
  text: string,
  member: MonitorProtocolMemberRecord
): boolean {
  return hasExplicitPersonOrRoleMatch(text, { isim: member.isim, unvan: member.unvan });
}