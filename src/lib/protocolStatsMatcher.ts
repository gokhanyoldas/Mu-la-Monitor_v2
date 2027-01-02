// src/lib/protocolStatsMatcher.ts
// Muğla Protokol kişi, kurum ve ünvanlarının sosyal medya & yerel basın
// geçiş istatistiklerini hesaplayan saf, deterministik ($0) eşleştirme motoru.
// Node.js (scripts/protocol-mention-rollup.ts) ve tarayıcı/Vitest ile tam uyumludur.

import { decodeHtmlEntities, hasNonMuğlaCity, isMuğlaRelevant } from "./muglaRelevance";

export type ProtocolEntityKind = "person" | "institution" | "title";

export interface ProtocolEntityDef {
  entityKind: ProtocolEntityKind;
  entityKey: string;
  displayName: string;
  titleOrCategory: string | null;
  district: string | null;
  /** Kurum/ünvan için tam ifade alias listesi; kişi için temizlenmiş ad-soyad */
  aliases: string[];
}

export interface ProtocolMemberInput {
  isim: string;
  unvan: string;
  kategori?: string | null;
  district?: string | null;
}

export interface RollupSocialPostInput {
  id: string;
  platform: string;
  content: string;
  author?: string | null;
  url?: string | null;
  sentiment?: string | null;
  district?: string | null;
  published_at?: string | null;
  collected_at?: string | null;
}

export interface ProtocolRollupRow {
  day: string;
  entity_kind: ProtocolEntityKind;
  entity_key: string;
  display_name: string;
  title_or_category: string | null;
  district: string | null;
  platform: string;
  mention_count: number;
  unique_story_count: number;
  positive_count: number;
  neutral_count: number;
  negative_count: number;
}

export interface ProtocolEvidenceRow {
  entity_kind: ProtocolEntityKind;
  entity_key: string;
  post_id: string;
  day: string;
  platform: string;
  title_snippet: string;
  headline_key: string;
  source_url: string | null;
  source_name: string | null;
  sentiment: "positive" | "neutral" | "negative";
  district: string | null;
  published_at: string;
}

const CANONICAL_DISTRICTS = [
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

const TITLE_PREFIXES = [
  "dr.", "doç.dr.", "doç.", "prof.dr.", "prof.", "op.dr.", "op.",
  "uzm.dr.", "uzm.", "yrd.doç.dr.", "yrd.doç.", "avukat", "av.",
  "mühendis", "müh.", "flt.kom.", "tüm.", "tuğ.", "org.", "kor.",
  "j.general", "j.tuğg.", "j.kor.", "j.tüm.",
];

export function turkishLower(s: string): string {
  return s.replace(/İ/g, "i").replace(/I/g, "ı").toLowerCase();
}

export function slugifyTr(s: string): string {
  return turkishLower(s)
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ı/g, "i")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function containsExactPhrase(haystack: string, phrase: string): boolean {
  if (!haystack || !phrase) return false;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(?:^|[^a-z0-9çğıöşü])${escaped}(?:[^a-z0-9çğıöşü]|$)`, "i");
  return regex.test(haystack);
}

function stripTitlePrefix(rawName: string): string {
  let name = rawName.trim();
  let lower = turkishLower(name);
  for (const t of TITLE_PREFIXES) {
    if (lower.startsWith(t + " ")) {
      name = name.slice(t.length).trim();
      lower = turkishLower(name);
    } else if (lower.startsWith(t)) {
      name = name.slice(t.length).trim();
      lower = turkishLower(name);
    }
  }
  return name;
}

/** Metindeki resmi ünvanın (ör. "vali", "kaymakam") protokol üyesinin kendi ünvanıyla uyuşup uyuşmadığını denetler. */
function isTitleCompatibleWithMember(matchedTitleRaw: string, memberTitleRaw?: string | null): boolean {
  if (!memberTitleRaw || !memberTitleRaw.trim()) return true;
  const mt = turkishLower(matchedTitleRaw.trim());
  const role = turkishLower(memberTitleRaw);

  if (mt === "vali") {
    return (
      containsExactPhrase(role, "vali") ||
      role.includes("valisi")
    ) && !role.includes("vali yard");
  }
  if (mt === "kaymakam") return role.includes("kaymakam");
  if (mt === "belediye başkanı") return role.includes("belediye başkan") || role.includes("belediye baskan");
  if (mt === "başkan" || mt === "baskan" || mt === "bşk") {
    return role.includes("başkan") || role.includes("baskan");
  }
  if (mt === "milletvekili" || mt === "vekil") return role.includes("milletvekili");
  if (mt === "başsavcı" || mt === "savcı") return role.includes("savcı") || role.includes("savci");
  if (mt === "müdür" || mt === "müdürü") return role.includes("müdür") || role.includes("mudur");
  if (mt === "komutan" || mt === "komutanı") return role.includes("komutan");
  if (mt === "rektör" || mt === "rektörü") return role.includes("rektör") || role.includes("rektor");
  if (mt === "müftü" || mt === "müftüsü") return role.includes("müftü") || role.includes("muftu");
  return true;
}

/**
 * Sıkı kişi eşleştirmesi (PR #177 + PR A rol-ünvan uyumu):
 * Yalnızca tam ad, ad+soyad veya üyesinin kendi göreviyle uyuşan ünvan+soyad
 * eşleşmelerini kabul eder; ilçe/sıfat/ön-ad ve farklı görevdeki adaş soyadı
 * yanlış pozitiflerini engeller.
 */
export function matchesStrictPerson(
  content: string,
  cleanName: string,
  memberTitle?: string | null
): boolean {
  const haystack = turkishLower(content);
  const needle = turkishLower(cleanName).trim();
  if (!needle || !haystack) return false;

  if (containsExactPhrase(haystack, needle)) return true;

  const parts = needle.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return false;

  const firstName = parts[0];
  const lastName = parts[parts.length - 1];
  if (containsExactPhrase(haystack, firstName) && containsExactPhrase(haystack, lastName)) {
    return true;
  }

  const escapedLast = lastName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const titleRegex = new RegExp(
    `(?:^|[^a-z0-9çğıöşü])(milletvekili|vekil|vali|kaymakam|baskan|başkan|bşk|belediye başkanı|başsavcı|savcı|müdür|müdürü|komutan|komutanı|rektör|rektörü|müftü|müftüsü)\\s+${escapedLast}(?=[^a-z0-9çğıöşü]|$)`,
    "gi"
  );
  let m: RegExpExecArray | null;
  while ((m = titleRegex.exec(haystack)) !== null) {
    const matchedTitle = m[1] ?? "";
    if (!isTitleCompatibleWithMember(matchedTitle, memberTitle)) continue;

    const afterIdx = m.index + m[0].length;
    const tailOriginal = content.slice(afterIdx);
    const nextToken = tailOriginal.match(/^\s+([A-ZÇĞİÖŞÜ][a-zçğıöşüA-ZÇĞİÖŞÜ'’]*)/)?.[1];
    const isLikelySurname =
      Boolean(nextToken) &&
      !nextToken!.includes("'") &&
      !nextToken!.includes("’") &&
      !CANONICAL_DISTRICTS.some((d) => turkishLower(d) === turkishLower(nextToken!)) &&
      turkishLower(nextToken!) !== "muğla";
    if (!isLikelySurname) {
      return true;
    }
  }
  return false;
}

function isHashtagSpamText(value: string): boolean {
  const tags = value.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  if (tags.length >= 5) return true;
  if (tags.length >= 3) {
    const words = value.trim().split(/\s+/).filter(Boolean);
    if (words.length > 0 && tags.length / words.length >= 0.4) return true;
  }
  return false;
}

function cleanSnippet(value: string): string {
  const text = decodeHtmlEntities(value.replace(/&nbsp;/g, " "))
    .replace(/<[^>]*>/g, " ")
    .replace(/(?:https?:\/\/\s*|www\.)\S+/gi, " ")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, "[gizlendi]")
    .replace(/\b[1-9]\d{10}\b/g, "[gizlendi]")
    .replace(
      /(?<![\d.:/-])(?:\+\d[\d\s().-]{8,}\d|(?:90[\s.-]?|0[\s.-]?)?\(?[2-58]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2})(?![\d:])/g,
      "[gizlendi]"
    )
    .replace(/\s+/g, " ")
    .trim();
  const repeatAt = text.length > 50 ? text.indexOf(text.slice(0, 25), 25) : -1;
  return (repeatAt > 0 ? text.slice(0, repeatAt).trim() : text).slice(0, 240);
}

function computeHeadlineKey(text: string): string {
  return text
    .replace(/\s[-|]\s[^-|]{2,40}$/u, "")
    .toLocaleLowerCase("tr-TR")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .slice(0, 120);
}

/** Muğla'nın temel kamu kurumları + alias sözlüğü (MBB, MUSKİ, MUTTAŞ, MSKÜ, 13 belediye & kaymakamlık). */
export const CURATED_MUGLA_INSTITUTIONS: ProtocolEntityDef[] = [
  {
    entityKind: "institution",
    entityKey: "inst:mugla-buyuksehir-belediyesi",
    displayName: "Muğla Büyükşehir Belediyesi",
    titleOrCategory: "Büyükşehir Belediyesi",
    district: "Muğla Geneli",
    aliases: ["Muğla Büyükşehir Belediyesi", "Muğla Büyükşehir", "Muğla BB", "MBB"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:mugla-valiligi",
    displayName: "Muğla Valiliği",
    titleOrCategory: "İl Mülki İdaresi",
    district: "Muğla Geneli",
    aliases: ["Muğla Valiliği", "Muğla Valisi"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:muski",
    displayName: "MUSKİ (Muğla Su ve Kanalizasyon İdaresi)",
    titleOrCategory: "Su & Altyapı",
    district: "Muğla Geneli",
    aliases: ["MUSKİ", "Muğla Su ve Kanalizasyon İdaresi"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:muttas",
    displayName: "MUTTAŞ (Muğla Büyükşehir Ulaşım)",
    titleOrCategory: "Toplu Ulaşım",
    district: "Muğla Geneli",
    aliases: ["MUTTAŞ", "Muğla Büyükşehir Belediyesi Ulaşım"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:msku",
    displayName: "Muğla Sıtkı Koçman Üniversitesi (MSKÜ)",
    titleOrCategory: "Üniversite",
    district: "Menteşe",
    aliases: ["Muğla Sıtkı Koçman Üniversitesi", "MSKÜ", "Sıtkı Koçman Üniversitesi"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:mugla-emniyet",
    displayName: "Muğla İl Emniyet Müdürlüğü",
    titleOrCategory: "Emniyet",
    district: "Muğla Geneli",
    aliases: ["Muğla İl Emniyet Müdürlüğü", "Muğla Emniyet Müdürlüğü", "Muğla Emniyeti"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:mugla-jandarma",
    displayName: "Muğla İl Jandarma Komutanlığı",
    titleOrCategory: "Jandarma",
    district: "Muğla Geneli",
    aliases: ["Muğla İl Jandarma Komutanlığı", "Muğla Jandarma"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:mugla-orman-bolge",
    displayName: "Muğla Orman Bölge Müdürlüğü",
    titleOrCategory: "Orman & Çevre",
    district: "Muğla Geneli",
    aliases: ["Muğla Orman Bölge Müdürlüğü", "Orman Bölge Müdürlüğü"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:mugla-il-saglik",
    displayName: "Muğla İl Sağlık Müdürlüğü",
    titleOrCategory: "Sağlık",
    district: "Muğla Geneli",
    aliases: ["Muğla İl Sağlık Müdürlüğü", "İl Sağlık Müdürlüğü"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:mugla-il-meb",
    displayName: "Muğla İl Milli Eğitim Müdürlüğü",
    titleOrCategory: "Eğitim",
    district: "Muğla Geneli",
    aliases: ["Muğla İl Milli Eğitim Müdürlüğü", "Muğla Milli Eğitim"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:mugla-bassavcilik",
    displayName: "Muğla Cumhuriyet Başsavcılığı",
    titleOrCategory: "Yargı",
    district: "Muğla Geneli",
    aliases: ["Muğla Cumhuriyet Başsavcılığı"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:adm-elektrik",
    displayName: "ADM Elektrik Dağıtım",
    titleOrCategory: "Enerji",
    district: "Muğla Geneli",
    aliases: ["ADM Elektrik", "Aydem Elektrik", "ADM EDAŞ"],
  },
  {
    entityKind: "institution",
    entityKey: "inst:afad-mugla",
    displayName: "AFAD Muğla",
    titleOrCategory: "Afet Yönetimi",
    district: "Muğla Geneli",
    aliases: ["AFAD Muğla", "Muğla AFAD"],
  },
  ...CANONICAL_DISTRICTS.map((d) => ({
    entityKind: "institution" as const,
    entityKey: `inst:${slugifyTr(d)}-belediyesi`,
    displayName: `${d} Belediyesi`,
    titleOrCategory: "İlçe Belediyesi",
    district: d,
    aliases: [`${d} Belediyesi`],
  })),
  ...CANONICAL_DISTRICTS.map((d) => ({
    entityKind: "institution" as const,
    entityKey: `inst:${slugifyTr(d)}-kaymakamligi`,
    displayName: `${d} Kaymakamlığı`,
    titleOrCategory: "İlçe Kaymakamlığı",
    district: d,
    aliases: [`${d} Kaymakamlığı`],
  })),
];

export const CURATED_MUGLA_TITLES: ProtocolEntityDef[] = [
  {
    entityKind: "title",
    entityKey: "title:mugla-valisi",
    displayName: "Muğla Valisi",
    titleOrCategory: "Ünvan",
    district: "Muğla Geneli",
    aliases: ["Muğla Valisi"],
  },
  {
    entityKind: "title",
    entityKey: "title:mugla-buyuksehir-belediye-baskani",
    displayName: "Muğla Büyükşehir Belediye Başkanı",
    titleOrCategory: "Ünvan",
    district: "Muğla Geneli",
    aliases: ["Muğla Büyükşehir Belediye Başkanı", "Büyükşehir Belediye Başkanı"],
  },
  {
    entityKind: "title",
    entityKey: "title:mugla-milletvekili",
    displayName: "Muğla Milletvekili",
    titleOrCategory: "Ünvan",
    district: "Muğla Geneli",
    aliases: ["Muğla Milletvekili"],
  },
  ...CANONICAL_DISTRICTS.map((d) => ({
    entityKind: "title" as const,
    entityKey: `title:${slugifyTr(d)}-belediye-baskani`,
    displayName: `${d} Belediye Başkanı`,
    titleOrCategory: "Ünvan",
    district: d,
    aliases: [`${d} Belediye Başkanı`],
  })),
  ...CANONICAL_DISTRICTS.map((d) => ({
    entityKind: "title" as const,
    entityKey: `title:${slugifyTr(d)}-kaymakami`,
    displayName: `${d} Kaymakamı`,
    titleOrCategory: "Ünvan",
    district: d,
    aliases: [`${d} Kaymakamı`],
  })),
];

/** protocol_members satırlarından + Muğla kurum/ünvan sözlüğünden birleşik varlık listesi üretir. */
export function buildProtocolEntityDictionary(
  members: ProtocolMemberInput[]
): ProtocolEntityDef[] {
  const personMap = new Map<string, ProtocolEntityDef>();

  for (const m of members) {
    const cleanName = stripTitlePrefix(m.isim || "");
    if (cleanName.length < 5 || !cleanName.includes(" ")) continue;
    const key = `person:${slugifyTr(cleanName)}`;
    if (personMap.has(key)) continue;

    const inferredDistrict =
      m.district ||
      CANONICAL_DISTRICTS.find((d) =>
        turkishLower(m.unvan || "").includes(turkishLower(d))
      ) ||
      "Muğla Geneli";

    personMap.set(key, {
      entityKind: "person",
      entityKey: key,
      displayName: m.isim.trim(),
      titleOrCategory: m.unvan?.trim() || m.kategori?.trim() || null,
      district: inferredDistrict,
      aliases: [cleanName],
    });
  }

  return [
    ...CURATED_MUGLA_INSTITUTIONS,
    ...CURATED_MUGLA_TITLES,
    ...Array.from(personMap.values()),
  ];
}

function normalizeSentiment(raw?: string | null): "positive" | "neutral" | "negative" {
  const s = String(raw ?? "").toLowerCase();
  if (s === "positive") return "positive";
  if (s === "negative") return "negative";
  return "neutral";
}

function toIstanbulDay(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return new Date().toISOString().slice(0, 10);
  // en-CA produces YYYY-MM-DD in Europe/Istanbul timezone
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(d);
}

/** Tek bir social_posts kaydının eşleştiği protokol kişi/kurum/ünvanlarını döndürür. */
export function matchPostToProtocolEntities(
  post: RollupSocialPostInput,
  entities: ProtocolEntityDef[]
): ProtocolEntityDef[] {
  const rawContent = post.content || "";
  if (!rawContent || isHashtagSpamText(rawContent)) return [];

  const cleaned = cleanSnippet(rawContent);
  if (cleaned.length < 12) return [];
  if (hasNonMuğlaCity(cleaned) && !isMuğlaRelevant(cleaned)) return [];

  const lower = turkishLower(cleaned);
  const matched: ProtocolEntityDef[] = [];

  for (const entity of entities) {
    if (entity.entityKind === "person") {
      if (matchesStrictPerson(cleaned, entity.aliases[0], entity.titleOrCategory)) {
        matched.push(entity);
      }
    } else {
      const hit = entity.aliases.some((alias) =>
        containsExactPhrase(lower, turkishLower(alias))
      );
      if (hit) matched.push(entity);
    }
  }

  return matched;
}

/**
 * Verilen social_posts dizisinden günlük özet (protocol_mention_daily_rollup)
 * ve kaynak kanıt (protocol_mention_evidence) satırlarını üretir.
 */
export function aggregateProtocolRollups(
  posts: RollupSocialPostInput[],
  entities: ProtocolEntityDef[]
): {
  rollups: ProtocolRollupRow[];
  evidence: ProtocolEvidenceRow[];
} {
  const rollupAcc = new Map<
    string,
    ProtocolRollupRow & { seenHeadlines: Set<string> }
  >();
  const evidenceMap = new Map<string, ProtocolEvidenceRow>();

  for (const post of posts) {
    const publishedAt = post.published_at || post.collected_at;
    if (!publishedAt) continue;
    const matched = matchPostToProtocolEntities(post, entities);
    if (matched.length === 0) continue;

    const day = toIstanbulDay(publishedAt);
    const platform = (post.platform || "unknown").toLowerCase();
    const sentiment = normalizeSentiment(post.sentiment);
    const snippet = cleanSnippet(post.content);
    const hKey = computeHeadlineKey(snippet) || post.id;

    for (const entity of matched) {
      const rKey = `${day}|${entity.entityKind}|${entity.entityKey}|${platform}`;
      let acc = rollupAcc.get(rKey);
      if (!acc) {
        acc = {
          day,
          entity_kind: entity.entityKind,
          entity_key: entity.entityKey,
          display_name: entity.displayName,
          title_or_category: entity.titleOrCategory,
          district: entity.district,
          platform,
          mention_count: 0,
          unique_story_count: 0,
          positive_count: 0,
          neutral_count: 0,
          negative_count: 0,
          seenHeadlines: new Set<string>(),
        };
        rollupAcc.set(rKey, acc);
      }

      acc.mention_count += 1;
      if (!acc.seenHeadlines.has(hKey)) {
        acc.seenHeadlines.add(hKey);
        acc.unique_story_count += 1;
      }
      if (sentiment === "positive") acc.positive_count += 1;
      else if (sentiment === "negative") acc.negative_count += 1;
      else acc.neutral_count += 1;

      const evKey = `${entity.entityKey}|${post.id}`;
      if (!evidenceMap.has(evKey)) {
        evidenceMap.set(evKey, {
          entity_kind: entity.entityKind,
          entity_key: entity.entityKey,
          post_id: post.id,
          day,
          platform,
          title_snippet: snippet,
          headline_key: hKey,
          source_url: post.url || null,
          source_name: post.author || null,
          sentiment,
          district: post.district || entity.district || null,
          published_at: publishedAt,
        });
      }
    }
  }

  const rollups: ProtocolRollupRow[] = Array.from(rollupAcc.values()).map(
    ({ seenHeadlines: _ignored, ...row }) => row
  );
  const evidence: ProtocolEvidenceRow[] = Array.from(evidenceMap.values());

  return { rollups, evidence };
}
