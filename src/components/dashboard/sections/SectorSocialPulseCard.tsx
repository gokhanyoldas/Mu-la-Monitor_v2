import { useMemo } from "react";
import { Link } from "react-router-dom";
import { Radio, MapPin, ExternalLink } from "lucide-react";
import { DashboardPanel } from "../DashboardPanel";
import { useTranslation } from "@/hooks/useTranslation";
import {
  useMonitorStore,
  selectActiveDistrict,
  selectSocialFeed,
  type MonitorSocialItem,
} from "@/store/useMonitorStore";
import {
  cleanFeedText,
  headlineKey,
  isHashtagSpam,
  isOtherCityStory,
  redactPersonalIdentifiers,
  resolveSocialPostDistrict,
} from "./SocialPostFeed";
import { formatRelativeTime } from "@/lib/time-utils";
import { isMicroEarthquake } from "@/lib/muglaRelevance";
import { DISTRICTS } from "@/data/districts";

export type SectorSignalKey =
  | "ekonomi"
  | "cevre"
  | "turizm"
  | "ulasim"
  | "guvenlik"
  | "enerji";

const NEWS_PLATFORMS = ["news", "google_news", "local_rss", "emergency_feed"];

const SECTOR_CONFIG: Record<
  SectorSignalKey,
  { trLabel: string; enLabel: string; pattern: RegExp }
> = {
  ekonomi: {
    trLabel: "Ekonomi",
    enLabel: "Economy",
    pattern:
      /(?:^|[^a-z0-9çğıöşü])(ekonomi|bütçe|ihale|kira|konut|emlak|tarım|zeytin|bal|arıcılık|esnaf|ticaret|yatırım|enflasyon|sanayi|ihracat|üretici|pazar|fiyat)(?:[^a-z0-9çğıöşü]|$)/i,
  },
  cevre: {
    trLabel: "Çevre",
    enLabel: "Environment",
    pattern:
      /(?:^|[^a-z0-9çğıöşü])(baraj|su kesintisi|kuraklık|hava kirliliği|orman|çevre|deniz kirliliği|atık|muski|dsi|iklim|yağış|fırtına|sel|taşkın|ağaç|doğa|kıyı)(?:[^a-z0-9çğıöşü]|$)/i,
  },
  turizm: {
    trLabel: "Turizm",
    enLabel: "Tourism",
    pattern:
      /(?:^|[^a-z0-9çğıöşü])(turizm|turist|otel|doluluk|kruvaziyer|yat|marina|plaj|sezon|tatil|festival|konser|müze|antik kent|gastronomi|kültür)(?:[^a-z0-9çğıöşü]|$)/i,
  },
  ulasim: {
    trLabel: "Ulaşım",
    enLabel: "Transport",
    pattern:
      /(?:^|[^a-z0-9çğıöşü])(trafik|yol çalışması|muttaş|otobüs|sefer|havalimanı|uçuş|feribot|vapur|liman|köprü|kavşak|ulaşım|otopark|dolmuş|asfalt|karayolu)(?:[^a-z0-9çğıöşü]|$)/i,
  },
  guvenlik: {
    trLabel: "Güvenlik",
    enLabel: "Security",
    pattern:
      /(?:^|[^a-z0-9çğıöşü])(deprem|yangın|kaza|asayiş|jandarma|emniyet|polis|sahil güvenlik|afad|itfaiye|kurtarma|göçmen|operasyon|gözaltı|yaralı|acil)(?:[^a-z0-9çğıöşü]|$)/i,
  },
  enerji: {
    trLabel: "Enerji",
    enLabel: "Energy",
    pattern:
      /(?:^|[^a-z0-9çğıöşü])(elektrik|kesinti|adm|enerji|ges|res|güneş enerjisi|rüzgar|termik|santral|trafo|doğalgaz|yenilenebilir|akaryakıt)(?:[^a-z0-9çğıöşü]|$)/i,
  },
};

export interface MatchedSectorPost {
  item: MonitorSocialItem;
  districtName?: string;
  content: string;
}

/**
 * Zaten bellekte yüklü olan canlı socialFeed.items akışından (ek ağ çağrısı yapmadan)
 * ilgili sektör ve aktif ilçe için temiz, KVKK-redakte edilmiş yerel haber/paylaşımları süzer.
 */
export function matchSectorSocialPosts(
  items: MonitorSocialItem[],
  sector: SectorSignalKey,
  activeDistrict: string | null = null
): MatchedSectorPost[] {
  const { pattern } = SECTOR_CONFIG[sector];
  const seenKeys = new Set<string>();

  return [...items]
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .filter((item) => {
      if (Date.parse(item.publishedAt ?? "") > Date.now() + 5 * 60_000) return false;
      if (isHashtagSpam(item.content)) return false;

      const resolvedDistrict = resolveSocialPostDistrict(item);
      if (activeDistrict && resolvedDistrict?.slug !== activeDistrict) return false;

      const cleaned = cleanFeedText(item.content);
      if (cleaned.replace(/[^\p{L}]/gu, "").length < 12) return false;
      if (isOtherCityStory(cleaned)) return false;
      if (isMicroEarthquake(cleaned)) return false;

      if (
        item.platform.toLowerCase() === "emergency_feed" &&
        !resolvedDistrict &&
        !/muğla/i.test(cleaned)
      ) {
        return false;
      }

      if (!pattern.test(cleaned)) return false;

      const key = headlineKey(cleaned);
      if (seenKeys.has(key)) return false;
      seenKeys.add(key);
      return true;
    })
    .map((item) => {
      const resolvedDistrict = resolveSocialPostDistrict(item);
      const safe = redactPersonalIdentifiers(
        cleanFeedText(item.content),
        NEWS_PLATFORMS.includes(item.platform.toLowerCase()) ? undefined : item.author
      ).slice(0, 180);
      return {
        item,
        districtName: resolvedDistrict?.name,
        content: safe,
      };
    })
    .filter((entry) => entry.content.length > 0);
}

export function SectorSocialPulseCard({ sector }: { sector: SectorSignalKey }) {
  const { lang } = useTranslation();
  const isEn = lang === "en";
  const feed = useMonitorStore(selectSocialFeed);
  const activeDistrict = useMonitorStore(selectActiveDistrict);

  const activeDistrictName = useMemo(
    () => (activeDistrict ? DISTRICTS.find((d) => d.slug === activeDistrict)?.name ?? activeDistrict : null),
    [activeDistrict]
  );

  const matched = useMemo(
    () => matchSectorSocialPosts(feed.items, sector, activeDistrict),
    [feed.items, sector, activeDistrict]
  );

  const cfg = SECTOR_CONFIG[sector];
  const sectorLabel = isEn ? cfg.enLabel : cfg.trLabel;

  return (
    <DashboardPanel
      title={isEn ? `${sectorLabel} — Local Signals` : `${sectorLabel} — Yerel Akış Sinyalleri`}
      icon={<Radio size={14} />}
      badge={
        matched.length > 0
          ? isEn
            ? `${matched.length} SIGNALS`
            : `${matched.length} KAYIT`
          : isEn
            ? "NO RECENT"
            : "GÜNCEL KAYIT YOK"
      }
      badgeVariant={matched.length > 0 ? "info" : "warning"}
    >
      <div data-testid={`sector-social-pulse-${sector}`} className="space-y-2">
        {matched.length === 0 ? (
          <p className="text-[10px] font-mono text-muted-foreground/80 py-2">
            {isEn
              ? activeDistrictName
                ? `No recent local press or social posts matched ${sectorLabel.toLowerCase()} in ${activeDistrictName} yet.`
                : `No recent local press or social posts matched ${sectorLabel.toLowerCase()} yet.`
              : activeDistrictName
                ? `${activeDistrictName} için son yerel basın ve sosyal akışta ${sectorLabel.toLowerCase()} konusunda eşleşen güncel kayıt yok.`
                : `Son yerel basın ve sosyal akışta ${sectorLabel.toLowerCase()} konusunda eşleşen güncel kayıt yok.`}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {matched.slice(0, 3).map(({ item, districtName, content }) => (
              <li
                key={item.id}
                className="rounded-md border border-border/40 bg-muted/15 px-2.5 py-2 text-[10px] font-mono"
              >
                <div className="flex items-center justify-between gap-2 mb-1 text-[9px] text-muted-foreground">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {districtName && (
                      <span className="inline-flex items-center gap-0.5 text-cyan-400 font-semibold">
                        <MapPin size={9} aria-hidden="true" />
                        {districtName}
                      </span>
                    )}
                    <span className="truncate opacity-75">
                      {item.publishedAt ? formatRelativeTime(item.publishedAt, lang) : ""}
                    </span>
                  </div>
                  {item.url && item.url.startsWith("http") && (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={isEn ? "Open source" : "Kaynağa git"}
                      className="text-muted-foreground/60 hover:text-primary shrink-0"
                    >
                      <ExternalLink size={10} />
                    </a>
                  )}
                </div>
                <p className="text-foreground/90 leading-snug line-clamp-2">{content}</p>
              </li>
            ))}
          </ul>
        )}

        <div className="pt-1 border-t border-border/20 flex items-center justify-between text-[9px] font-mono text-muted-foreground/75">
          <span>
            {isEn
              ? `From live ${activeDistrictName ?? "Muğla"} social & press stream`
              : `Canlı ${activeDistrictName ?? "Muğla"} yerel basın & sosyal akışından`}
          </span>
          <Link
            to="/social-intel"
            className="text-primary hover:underline font-semibold whitespace-nowrap"
          >
            {isEn ? "Open Social Intel →" : "Sosyal Akışta Gör →"}
          </Link>
        </div>
      </div>
    </DashboardPanel>
  );
}
