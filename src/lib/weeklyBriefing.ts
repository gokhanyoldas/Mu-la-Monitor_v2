// src/lib/weeklyBriefing.ts
// Kurumsal, yerel basın ve akademik araştırmacılar için indirilebilir
// Haftalık Açık Sivil Brifing (Markdown) üreticisi (Faz C — $0/ay, ödeme UI'sız).

import { ACTIVE_CITY_CONFIG, resolveCityDistrict, type CityConfig } from "@/config/city.config";
import type { MonitorSocialItem } from "@/store/useMonitorStore";
import {
  matchSectorSocialPosts,
  type SectorSignalKey,
} from "@/components/dashboard/sections/SectorSocialPulseCard";
import { resolveSocialPostDistrict } from "@/components/dashboard/sections/SocialPostFeed";
import {
  CURATED_MUGLA_INSTITUTIONS,
  CURATED_MUGLA_TITLES,
  aggregateProtocolRollups,
} from "@/lib/protocolStatsMatcher";

export interface WeeklyBriefingInput {
  items: MonitorSocialItem[];
  activeDistrictSlug?: string | null;
  positiveRatio?: number;
  negativeRatio?: number;
  lastUpdatedAt?: string | null;
  executiveSummary?: string | null;
  generatedAt?: Date;
  cityConfig?: CityConfig;
}

const SECTOR_ORDER: Array<{ key: SectorSignalKey; label: string }> = [
  { key: "ekonomi", label: "Ekonomi & Tarım" },
  { key: "cevre", label: "Çevre & Su Kaynakları" },
  { key: "turizm", label: "Turizm & Kültür" },
  { key: "ulasim", label: "Ulaşım & Altyapı" },
  { key: "guvenlik", label: "Güvenlik & Afet" },
  { key: "enerji", label: "Enerji & Kesintiler" },
];

function formatIstanbulDateTime(date: Date): string {
  return new Intl.DateTimeFormat("tr-TR", {
    timeZone: "Europe/Istanbul",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

/**
 * Bellekteki canlı sivil akıştan (ek API/DB maliyeti olmadan) kurumlar,
 * yerel basın ve araştırmacılar için yapılandırılmış Markdown brifingi üretir.
 */
export function buildWeeklyCivicBriefingMarkdown(input: WeeklyBriefingInput): string {
  const city = input.cityConfig ?? ACTIVE_CITY_CONFIG;
  const now = input.generatedAt ?? new Date();
  const activeDistrict = input.activeDistrictSlug
    ? resolveCityDistrict(input.activeDistrictSlug, city)
    : undefined;
  const scopeLabel = activeDistrict
    ? `${activeDistrict.name} İlçesi`
    : `${city.name} Geneli (${city.districts.length} İlçe)`;

  const scopedItems = activeDistrict
    ? input.items.filter(
        (item) => resolveSocialPostDistrict(item)?.slug === activeDistrict.slug
      )
    : input.items;

  // 13 kanonik ilçe bazında dağılım
  const districtCounts = new Map<string, number>();
  for (const d of city.districts) {
    districtCounts.set(d.name, 0);
  }
  for (const item of scopedItems) {
    const resolved = resolveSocialPostDistrict(item);
    if (resolved && districtCounts.has(resolved.name)) {
      districtCounts.set(resolved.name, (districtCounts.get(resolved.name) ?? 0) + 1);
    }
  }

  // Kurum & Ünvan geçiş özeti (ek DB sorgusu olmadan)
  const { rollups: entityRollups } = aggregateProtocolRollups(
    scopedItems.map((it) => ({
      id: it.id,
      platform: it.platform,
      content: it.content,
      author: it.author ?? null,
      url: it.url ?? null,
      sentiment: it.sentiment,
      district: it.districtName ?? null,
      published_at: it.publishedAt,
    })),
    [...CURATED_MUGLA_INSTITUTIONS, ...CURATED_MUGLA_TITLES]
  );

  const entitySummaryMap = new Map<
    string,
    { displayName: string; kind: string; unique: number; total: number }
  >();
  for (const r of entityRollups) {
    const cur = entitySummaryMap.get(r.entity_key) ?? {
      displayName: r.display_name,
      kind: r.entity_kind === "institution" ? "Kurum" : "Ünvan",
      unique: 0,
      total: 0,
    };
    cur.unique += r.unique_story_count;
    cur.total += r.mention_count;
    entitySummaryMap.set(r.entity_key, cur);
  }
  const topEntities = Array.from(entitySummaryMap.values())
    .sort((a, b) => b.unique - a.unique || b.total - a.total)
    .slice(0, 8);

  const lines: string[] = [
    `# ${city.brandTitle} — Haftalık Açık Sivil Brifing`,
    "",
    `- **Kapsam:** ${scopeLabel}`,
    `- **Oluşturulma Zamanı (TRT):** ${formatIstanbulDateTime(now)}`,
    `- **Son Veri Çekimi:** ${
      input.lastUpdatedAt
        ? formatIstanbulDateTime(new Date(input.lastUpdatedAt))
        : "Doğrulanmış zaman damgası yok"
    }`,
    `- **İncelenen Akış Kaydı:** ${scopedItems.length}`,
    ...(typeof input.positiveRatio === "number" && typeof input.negativeRatio === "number"
      ? [
          `- **Duygu Özeti:** Olumlu %${Math.round(input.positiveRatio)} · Olumsuz %${Math.round(
            input.negativeRatio
          )}`,
        ]
      : []),
    "",
    "## 1. Sektör Bazlı Canlı Yerel Sinyaller",
    "",
    "| Sektör | Eşleşen Kayıt | Öne Çıkan Başlık |",
    "|---|---:|---|",
  ];

  for (const sector of SECTOR_ORDER) {
    const matched = matchSectorSocialPosts(
      input.items,
      sector.key,
      activeDistrict?.slug ?? null
    );
    const topHeadline =
      matched[0]?.content.replace(/\|/g, "/").replace(/\n+/g, " ") ??
      "Güncel eşleşen kayıt yok";
    lines.push(`| ${sector.label} | ${matched.length} | ${topHeadline} |`);
  }

  lines.push("", "## 2. İlçe Bazlı Akış Yoğunluğu (13 Kanonik İlçe)", "");
  lines.push("| İlçe | Kayıt Sayısı |");
  lines.push("|---|---:|");
  for (const [name, count] of Array.from(districtCounts.entries()).sort(
    (a, b) => b[1] - a[1]
  )) {
    lines.push(`| ${name} | ${count} |`);
  }

  lines.push("", "## 3. En Çok Konuşulan Kurum & Protokol Başlıkları", "");
  if (topEntities.length === 0) {
    lines.push("_Bu akış penceresinde eşleşen kurum/ünvan kaydı yok._");
  } else {
    lines.push("| Varlık | Tür | Tekil Haber | Toplam Geçiş |");
    lines.push("|---|---|---:|---:|");
    for (const e of topEntities) {
      lines.push(`| ${e.displayName} | ${e.kind} | ${e.unique} | ${e.total} |`);
    }
  }

  if (input.executiveSummary?.trim()) {
    lines.push("", "## 4. Yönetici Özeti", "", input.executiveSummary.trim());
  }

  lines.push(
    "",
    "## 5. Veri Dürüstlüğü, KVKK & Kullanım Notu",
    "",
    `- **Ulaşım Kaynağı:** ${city.transit.operatorName} (günlük ${city.transit.dailySyncCronTrt} TRT senkronu) · ${city.transit.officialPortalUrl}`,
    `- **Resmî Kurum Kaynakları:** ${city.officialSources.governorshipUrl} · ${city.officialSources.municipalityUrl}`,
    "- **Filtreleme İlkeleri:** Hashtag spam'ı, Muğla dışı haberler ve M 3.0 altı tek kaynaklı mikro-depremler hariç tutulur; kişisel veriler (KVKK) maskelenir.",
    "- **Lisans & Maliyet:** Vatandaş odaklı açık sivil çekirdek ücretsiz ve reklamsızdır."
  );

  return lines.join("\n") + "\n";
}

/** Markdown brifingi tarayıcıda dosya olarak indirir (0 sunucu maliyeti). */
export function downloadWeeklyBriefingMarkdown(
  markdown: string,
  slug: string = ACTIVE_CITY_CONFIG.id
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const dateStamp = new Date().toISOString().slice(0, 10);
  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${slug}-haftalik-brifing-${dateStamp}.md`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
