import { useState, useEffect, useMemo } from "react";
import { DashboardPanel } from "../DashboardPanel";
import { MiniChart } from "../MiniChart";
import { TrendingUp, Flame, Loader2, AlertTriangle, RefreshCw } from "lucide-react";
import { useLiveData } from "@/hooks/useLiveData";
import { useTranslation } from "@/hooks/useTranslation";
import { formatNumber } from "@/lib/format";
import {
  computeSocialTrendsFromPosts,
} from "@/services/social-intel-service";
import { useMonitorStore, selectActiveDistrict, selectSocialFeed } from "@/store/useMonitorStore";
import { resolveSocialPostDistrict } from "./SocialPostFeed";
import { toIstanbul } from "@/lib/istanbulTime";

type TrendItem = {
  keyword: string;
  mentions: number;
  change: number | null;
  sentiment: "positive" | "negative" | "neutral";
};

const formatCount = (n: number, lang: "tr" | "en") => {
  if (n >= 1000) return `${formatNumber(n / 1000, lang, { maximumFractionDigits: 1 })}K`;
  return formatNumber(n, lang);
};

export const TrendTopicsSection = ({ maxTopics, title = "Trend Konular" }: { maxTopics?: number; title?: string } = {}) => {
  const { lang, t } = useTranslation();
  const isEn = lang === "en";
  const dateLocale = isEn ? "en-US" : lang === "de" ? "de-DE" : "tr-TR";
  const { data: liveTrends, isLoading, isError, dataUpdatedAt } = useLiveData<any>("trends", {
    refetchInterval: 15 * 60 * 1000,
  });
  const socialFeed = useMonitorStore(selectSocialFeed);
  const activeDistrict = useMonitorStore(selectActiveDistrict);
  const districtPosts = useMemo(
    () => activeDistrict
      ? socialFeed.items.filter((item) => resolveSocialPostDistrict(item)?.slug === activeDistrict)
      : socialFeed.items,
    [activeDistrict, socialFeed.items],
  );

  const [dbTrends, setDbTrends] = useState<{
    trends: TrendItem[];
    chartData: Array<{ name: string; value: number }>;
    totalMentions: number;
    isLiveDb: boolean;
  }>({ trends: [], chartData: [], totalMentions: 0, isLiveDb: false });

  const storeComputed = useMemo(
    () => computeSocialTrendsFromPosts(districtPosts),
    [districtPosts]
  );

  const effectiveDb = activeDistrict
    ? {
        trends: storeComputed.trends,
        chartData: storeComputed.chartData,
        totalMentions: storeComputed.totalMentions,
        isLiveDb: storeComputed.trends.length > 0,
      }
    : dbTrends.trends.length > 0
      ? dbTrends
      : storeComputed.trends.length > 0
      ? {
          trends: storeComputed.trends,
          chartData: storeComputed.chartData,
          totalMentions: storeComputed.totalMentions,
          isLiveDb: true,
        }
      : dbTrends;

  const rawLive = Array.isArray(liveTrends)
    ? liveTrends
    : Array.isArray(liveTrends?.trending_topics)
    ? liveTrends.trending_topics
    : [];

  const liveItems: TrendItem[] = rawLive.flatMap((item: any) => {
    const keyword = typeof item?.keyword === "string" ? item.keyword.trim() : "";
    const mentions = Number(item?.mentions ?? item?.count);
    if (!keyword || !Number.isFinite(mentions) || mentions <= 0) return [];
    const change = item?.change == null ? Number.NaN : Number(item.change);
    const sentiment = ["positive", "negative", "neutral"].includes(item?.sentiment)
      ? item.sentiment as TrendItem["sentiment"]
      : "neutral";
    return [{
      keyword: keyword.startsWith("#") ? keyword : `#${keyword}`,
      mentions,
      change: Number.isFinite(change) ? change : null,
      sentiment,
    }];
  });
  const hasLive = !activeDistrict && liveItems.length > 0;

  const trends: TrendItem[] =
    Array.isArray(effectiveDb.trends) &&
    effectiveDb.trends.length > 0 &&
    effectiveDb.trends.some((item) => item.mentions > 0)
      ? effectiveDb.trends
      : hasLive
      ? liveItems
      : [];
  const visibleTrends = typeof maxTopics === "number" ? trends.slice(0, Math.max(0, maxTopics)) : trends;

  const isLive = hasLive || effectiveDb.isLiveDb;

  const chartData = maxTopics !== undefined
    ? visibleTrends.map((item) => ({ name: item.keyword.replace("#", "").slice(0, 6), value: item.mentions }))
    : Array.isArray(effectiveDb.chartData) &&
      effectiveDb.chartData.length > 0 &&
      effectiveDb.chartData.some((d) => d.value > 0)
        ? effectiveDb.chartData
        : trends
            .slice(0, 7)
            .map((item) => ({ name: item.keyword.replace("#", "").slice(0, 6), value: item.mentions }));

  const lastUpdate = dataUpdatedAt
    ? toIstanbul(dataUpdatedAt).toLocaleTimeString(dateLocale, { hour: "2-digit", minute: "2-digit" })
    : null;

  return (
    <div
      className="space-y-3"
      data-testid={maxTopics === undefined ? undefined : "social-agenda-topics"}
      data-topic-count={maxTopics === undefined ? undefined : visibleTrends.length}
    >
      <DashboardPanel
        title={title}
        icon={<TrendingUp size={14} />}
        badge={hasLive ? "CANLI / RSS" : effectiveDb.isLiveDb ? "CANLI / DB" : "VERİ YOK"}
        badgeVariant={isLive ? "live" : "info"}
        count={visibleTrends.length}
        className={maxTopics === undefined ? "" : "social-agenda"}
      >
        <div className="tech-meta-only text-[9px] font-mono text-muted-foreground mb-2 flex items-center gap-2 flex-wrap">
          <span>
            {hasLive
              ? isEn
                ? "Source: Google News & Press Scan"
                : "Kaynak: Google News & Basın Taraması"
              : isEn
              ? "Source: Local Press & Social Stream"
              : "Kaynak: Canlı Yerel Basın & Sosyal Akış"}
          </span>
          <span className="w-1 h-1 rounded-full bg-muted-foreground" />
          <span>
            {isEn
              ? `Live Signal: ${effectiveDb.totalMentions} posts`
              : `Canlı Sinyal: ${effectiveDb.totalMentions} gönderi`}
          </span>
          {lastUpdate && (
            <>
              <span className="w-1 h-1 rounded-full bg-muted-foreground" />
              <span>
                {isEn ? "Last" : "Son"}: {lastUpdate}
              </span>
            </>
          )}
          {isLoading && <Loader2 size={10} className="animate-spin" />}
          {isError && <AlertTriangle size={10} className="text-destructive" />}
          {isLive && <RefreshCw size={9} className="text-success" />}
        </div>

        {/* Trend list */}
        {visibleTrends.length > 0 ? (
          <div className="space-y-1.5" data-testid={maxTopics === undefined ? undefined : "social-agenda-topic-list"}>
            {visibleTrends.map((item, i) => (
              <div
                key={i}
                data-testid={maxTopics === undefined ? undefined : "social-agenda-topic-row"}
                className="flex items-center justify-between py-1.5 px-2 rounded bg-muted/20 hover:bg-muted/40 transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[10px] font-mono text-muted-foreground w-4 text-right shrink-0 tabular-nums-stat">
                    {i + 1}
                  </span>
                  {i < 3 && <Flame size={10} className="text-destructive shrink-0" aria-hidden="true" />}
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      item.sentiment === "positive"
                        ? "bg-success"
                        : item.sentiment === "negative"
                        ? "bg-destructive"
                        : "bg-accent"
                    }`}
                  />
                  <span className="text-xs font-mono text-foreground truncate">{item.keyword}</span>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-[10px] font-mono text-muted-foreground tabular-nums-stat">
                    {formatCount(item.mentions, isEn ? "en" : "tr")}
                  </span>
                  {item.change !== null && (
                    <span
                      className={`text-[10px] font-mono font-bold min-w-[40px] text-right tabular-nums-stat ${
                        item.change > 0 ? "text-success" : item.change < 0 ? "text-destructive" : "text-muted-foreground"
                      }`}
                    >
                      {item.change > 0 ? "▲" : item.change < 0 ? "▼" : "—"} {Math.abs(item.change)}%
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rounded-md border border-border/50 bg-muted/20 px-2.5 py-2 text-[10px] font-mono text-muted-foreground">
            {activeDistrict
              ? isEn ? "No verified social topics for this district." : "Bu ilçede gösterilecek doğrulanmış gündem verisi yok."
              : isEn
                ? "Analyzing live Muğla headlines and social topics…"
                : "Muğla canlı haber ve sosyal başlıkları analiz ediliyor…"}
          </div>
        )}

        <div className="mt-3">
          <div className="text-[9px] font-mono text-muted-foreground uppercase tracking-wider mb-1.5">
            {t("Bahsetme Dağılımı")}
          </div>
          <MiniChart data={chartData} color="hsl(160, 60%, 45%)" height={50} showAxis />
        </div>

        <div className="tech-meta-only text-[8px] font-mono text-muted-foreground mt-2 text-right">
          {visibleTrends.length} {isEn ? "trends" : "trend"} •{" "}
          {isLive ? (isEn ? "Live stream" : "Canlı akış") : isEn ? "Syncing" : "Senkronize ediliyor"}
        </div>
      </DashboardPanel>
    </div>
  );
};
