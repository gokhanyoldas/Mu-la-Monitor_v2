import React, { Suspense, useEffect, useState } from "react";
import { Send } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { DashboardHeader, resolveTelegramChannelUrl, type DashboardTab } from "@/components/dashboard/DashboardHeader";
import { DISTRICTS } from "@/data/districts";
import { useMonitorUrlState } from "@/hooks/useMonitorUrlState";
import { useAuth } from "@/hooks/useAuth";
import { inMuglaBBox } from "@/lib/muglaRelevance";
// Static string literals only: Vite/Rollup cannot bundle dynamic-import
// calls built from variables/template literals, so each lazy module below
// must be written as a plain literal (see tabContent.tsx).
const ProtocolSection = React.lazy(
  () => import("../components/dashboard/sections/ProtocolSection").then((m) => ({ default: m.ProtocolSection }))
);
import { useLiveData } from "@/hooks/useLiveData";
import { SmartCard } from "@/components/intelligence/SmartCard";
// M10: Deprem Erken Uyarı Banner
import { EarthquakeAlertBanner } from "@/components/EarthquakeAlertBanner";
// Şehir Özeti: güncel şehir durumunu tek kartta toplar
import { AISummaryCard } from "@/components/AISummaryCard";
import { NewsletterSignupWidget } from "@/components/dashboard/NewsletterSignupWidget";
import { PublicFooterLegal } from "@/components/PublicFooterLegal";
import { InvestigationHub } from "@/components/investigation/InvestigationHub";

import {
  useDamIntelligence,
  useTourismIntelligence,
  useEconomyIntelligence,
  useSecurityIntelligence,
} from "@/services/topicGroundingService";
import { useMonitorStore, selectMonitorTabs, selectEarthquakes } from "@/store/useMonitorStore";
import {
  formatCompact,
  formatMagnitude,
  formatNumber,
  formatPercent,
  formatTemperature,
  toFiniteNumber,
} from "@/lib/format";
// Sekme başına iki sütunlu içerik, tek merkezde tanımlı (Ulaşım sekmesi Çok Modlu Rota Planlayıcı içerir)
import { getTwoColumnTabContent } from "./dashboard/tabContent";
import {
  DEFAULT_AQI_SNAPSHOT,
  DEFAULT_WEATHER_SNAPSHOT,
  OFFICIAL_DAM_REFERENCE_AVG,
  OFFICIAL_ECONOMY_REFERENCE,
  OFFICIAL_TOURISM_REFERENCE,
  readMonitorTabMetricNumber,
  readMonitorTabMetricString,
} from "@/data/officialReferenceData";

const DEFAULT_METRIC_ORDER = [
  "Nüfus", "Turist/Yıl", "İşsizlik", "Hava", "AQI", "Otel Doluluk", "Baraj", "Güvenlik"
];

const Index = () => {
  const { lang, t, translate } = useTranslation();
  const {
    activeTab,
    activeDistrict,
    setActiveTab,
    setActiveDistrict,
  } = useMonitorUrlState();

  // Internal panels (diyagram / protokol) and admin-only footer actions are
  // staff-only on the public citizen view (/ and /vatandas).
  const { canManageData, canRunAdminActions } = useAuth();
  const isAuthorized = canManageData || canRunAdminActions;

  // Internal tabs fall back to the public Social landing page for users without staff access.
  const effectiveTab = !isAuthorized && (activeTab === "protokol" || activeTab === "diyagram")
    ? "sosyal"
    : activeTab;
  const isSosyal = effectiveTab === "sosyal" || effectiveTab === "genel";
  const metricOrder = DEFAULT_METRIC_ORDER;
  const [showCityData, setShowCityData] = useState(false);

  const { data: weatherData } = useLiveData<any>("weather", {
    refetchInterval: 15 * 60 * 1000,
    districtSlug: activeDistrict,
  });
  const { data: aqData } = useLiveData<any>("air_quality", {
    refetchInterval: 30 * 60 * 1000,
    districtSlug: activeDistrict,
  });
  const damIntel = useDamIntelligence();
  const tourismIntel = useTourismIntelligence();
  const ecoIntel = useEconomyIntelligence();
  const secIntel = useSecurityIntelligence();
  const { data: demoData } = useLiveData<any>("demographics", { refetchInterval: 24 * 60 * 60 * 1000 });
  const monitorTabs = useMonitorStore(selectMonitorTabs);
  const storeQuakes = useMonitorStore(selectEarthquakes);

  const tabTourists = readMonitorTabMetricString(monitorTabs, "turizm", ["annualTourists", "annual_tourists", "turist"]);
  const tabOccupancy = readMonitorTabMetricNumber(monitorTabs, "turizm", ["hotelOccupancyPct", "hotel_occupancy", "doluluk"]);

  // "3.74" gibi metrik tablosunda milyon cinsinden saklanan değer (3,74 milyon)
  // 3.740.000'e dönüştürülür; "3.74M" sonekli değerler zaten doğru parse edilir.
  // formatNumber ile 3.74 tek başına yuvarlanarak "4" yapılmamalıdır.
  function resolveAnnualTourists(raw: string | null): number | null {
    if (raw == null) return null;
    const parsed = toFiniteNumber(raw);
    if (parsed === null) return null;
    // Sonek yok ve 1000'den küçükse milyon cinsinden kabul edip 1e6 ile çarp.
    const plain = Number(String(raw).replace(/[^\d.,-]/g, "").replace(",", "."));
    if (parsed < 1000 && Number.isFinite(plain) && plain > 0 && plain < 1000) {
      return plain * 1_000_000;
    }
    return parsed;
  }
  const tabUnemployment = readMonitorTabMetricNumber(monitorTabs, "ekonomi", ["unemploymentRate", "unemployment_rate", "issizlik"]);
  const tabDamAvg = readMonitorTabMetricNumber(monitorTabs, "cevre", ["avgDamOccupancy", "dam_occupancy", "baraj_doluluk"]);

  const SECURITY_FRESH_MS = 24 * 60 * 60 * 1000;

  function isTimestampFresh(ts: string | number | null | undefined): boolean {
    if (ts === null || ts === undefined || ts === "") return false;
    const ms = new Date(ts).getTime();
    return Number.isFinite(ms) && Date.now() - ms <= SECURITY_FRESH_MS;
  }

  /** useLiveData bir REFERANS/önbellek/eskimiş payload döndürdüyse true. */
  function isReferencePayload(payload: any): boolean {
    if (!payload) return true;
    if (payload.isReference === true) return true;
    if (payload.is_real_time === false) return true;
    if (payload.stale === true) return true;
    return false;
  }

  const resolvedWeatherTemp =
    weatherData?.temperature !== undefined && weatherData?.temperature !== null
      ? weatherData.temperature
      : DEFAULT_WEATHER_SNAPSHOT.temperature;
  const resolvedAqi =
    aqData?.aqi !== undefined && aqData?.aqi !== null
      ? Number(aqData.aqi)
      : DEFAULT_AQI_SNAPSHOT.aqi;

  const weatherIsReference = isReferencePayload(weatherData);
  const aqiIsReference = isReferencePayload(aqData);

  const population     = demoData?.population != null ? formatNumber(demoData.population, lang) : formatCompact(1_070_000, lang);
  const annualTouristsRaw = tourismIntel.annualTourists ?? tabTourists ?? OFFICIAL_TOURISM_REFERENCE.annualTourists;
  const annualTourists = resolveAnnualTourists(annualTouristsRaw);
  const unemploymentVal = ecoIntel.unemploymentRate ?? tabUnemployment ?? OFFICIAL_ECONOMY_REFERENCE.unemploymentRate;
  const unemployment   = formatPercent(unemploymentVal, lang);
  const temperature    = formatTemperature(resolvedWeatherTemp, lang);
  const aqi            = String(resolvedAqi);
  const hotelOccVal    = tourismIntel.hotelOccupancyPct ?? tabOccupancy ?? OFFICIAL_TOURISM_REFERENCE.hotelOccupancyPct;
  const hotelOccupancy = formatPercent(hotelOccVal, lang);
  const avgDamVal      = damIntel.avgOccupancy ?? tabDamAvg ?? OFFICIAL_DAM_REFERENCE_AVG;
  const avgDam         = formatPercent(avgDamVal, lang);

  // Tek tekil kaynak: store'daki deprem kayıtları. Sadece M4+ ve Muğla harıcı
  // bölge dışındaki kayıtlar filtrelenir; "veri yok" yerine en son qualifying
  // deprem gösterilir.
  const muglaQuakes = storeQuakes.items.filter(
    (q) => Number.isFinite(q.magnitude) && q.magnitude >= 4.0 && inMuglaBBox(q.lat, q.lng)
  );
  const topQuake = muglaQuakes[0];
  const topStoreMag = Number(topQuake?.magnitude);

  // Güncel doğrulanmış güvenlik verisi yoksa "Normal" değil nötr "veri yok" gösterilir.
  const newestSecurityAt = topQuake?.occurredAt ?? secIntel.latestMeasuredAt ?? null;
  const securityFresh =
    Boolean(secIntel.hasVerifiedLiveData) && isTimestampFresh(newestSecurityAt);
  const securityOverviewVal = securityFresh
    ? Number.isFinite(topStoreMag) && topStoreMag > 0
      ? formatMagnitude(topStoreMag, lang)
      : secIntel.overviewValue !== "—"
      ? secIntel.overviewValue
      : "—"
    : "veri yok";
  const securityKpiColor = securityFresh ? "text-primary" : "text-muted-foreground";

  // KPI ile Güvenlik sekmesi tarafından gösterilen en son deprem, Bildirim Merkezi'ne
  // de yansıtılmalı: M4 ve üzeri bir deprem store'da varsa (ve zaten eklenmediyse)
  // citizen alert olarak yazılır; böylece "Aktif Uyarı: 1" ile "0 okunmamış" çelişmesi
  // ortadan kalkar (USGS doğrudan sorgusu boş dönse bile store'daki son kayıt sayılır).
  useEffect(() => {
    if (!topQuake || !Number.isFinite(topQuake.magnitude) || topQuake.magnitude < 4.0) return;
    const refId = `quake:${topQuake.id}`;
    const already = useMonitorStore
      .getState()
      .citizenAlerts.items.some((a) => a.refId === refId);
    if (!already) {
      useMonitorStore.getState().addCitizenAlert({
        message: `Deprem: ${formatMagnitude(topQuake.magnitude, lang)} - ${topQuake.location}`,
        severity: topQuake.magnitude >= 5 ? "critical" : "warning",
        timestamp: topQuake.occurredAt ? new Date(topQuake.occurredAt).getTime() : Date.now(),
        sourceUrl: topQuake.url,
        sourceLabel: "USGS",
        refId,
      });
    }
  }, [topQuake, lang]);

  const aqiColor =
    resolvedAqi <= 40 ? "text-success" : resolvedAqi <= 60 ? "text-warning" : "text-destructive";

  const allMetricsMap: Record<
    string,
    {
      label: string;
      value: string;
      color: string;
      category: string;
      targetTab: DashboardTab;
      sourceNote?: string;
      isReference?: boolean;
      isNoData?: boolean;
    }
  > = {
    "Nüfus": { label: "Nüfus", value: population, color: "text-primary", category: "demographics", targetTab: "sosyal", sourceNote: demoData?.population != null ? undefined : "REFERANS VERİ · TÜİK ADNKS 2024", isReference: demoData?.population == null },
    "Turist/Yıl": {
      label: "Turist/Yıl",
      value: annualTourists !== null ? formatCompact(annualTourists, lang) : "—",
      color: "text-accent",
      category: "tourism",
      targetTab: "turizm",
      sourceNote: tourismIntel.annualTourists
        ? tourismIntel.movementSourceSummary
        : OFFICIAL_TOURISM_REFERENCE.annualTouristsSource,
      isReference: tourismIntel.annualTourists == null && tabTourists == null,
    },
    "İşsizlik": {
      label: "İşsizlik",
      value: unemployment,
      color: "text-warning",
      category: "economy",
      targetTab: "ekonomi",
      sourceNote: ecoIntel.unemploymentRate !== null
        ? ecoIntel.latestSourceSummary
        : OFFICIAL_ECONOMY_REFERENCE.unemploymentPeriod,
      isReference: ecoIntel.unemploymentRate == null && tabUnemployment == null,
    },
    "Hava": {
      label: "Hava",
      value: temperature,
      color: "text-foreground",
      category: "weather",
      targetTab: "cevre",
      sourceNote: weatherData?.source || DEFAULT_WEATHER_SNAPSHOT.source,
      isReference: weatherIsReference,
    },
    "AQI": {
      label: "AQI",
      value: aqi,
      color: aqiColor,
      category: "air_quality",
      targetTab: "cevre",
      sourceNote: aqData?.source || DEFAULT_AQI_SNAPSHOT.source,
      isReference: aqiIsReference,
    },
    "Otel Doluluk": {
      label: "Otel Doluluk",
      value: hotelOccupancy,
      color: "text-accent",
      category: "tourism",
      targetTab: "turizm",
      sourceNote: tourismIntel.hasVerifiedOccupancy
        ? tourismIntel.occupancySourceSummary
        : OFFICIAL_TOURISM_REFERENCE.hotelOccupancySource,
      isReference: !tourismIntel.hasVerifiedOccupancy && tabOccupancy == null,
    },
    "Baraj": {
      label: "Baraj",
      value: avgDam,
      color: "text-warning",
      category: "dams",
      targetTab: "cevre",
      sourceNote: damIntel.avgOccupancy !== null
        ? damIntel.latestSourceSummary
        : "REFERANS VERİ · DSİ / MUSKİ (8 Baraj)",
      isReference: damIntel.avgOccupancy == null && tabDamAvg == null,
    },
    "Güvenlik": {
      label: "Güvenlik",
      value: securityOverviewVal,
      color: securityKpiColor,
      category: "security",
      targetTab: "guvenlik",
      sourceNote: secIntel.latestSourceSummary,
      isNoData: !securityFresh,
    },
  };

  const latestQuake = storeQuakes.items
    .filter((q) => Number.isFinite(q.magnitude) && inMuglaBBox(q.lat, q.lng))
    .sort((a, b) => new Date(b.occurredAt ?? 0).getTime() - new Date(a.occurredAt ?? 0).getTime())[0];
  const nowTiles = [
    {
      key: "quake",
      label: lang === "en" ? "Latest earthquake" : "Son deprem",
      value: latestQuake ? formatMagnitude(latestQuake.magnitude, lang) : "—",
      note: latestQuake?.location ?? (lang === "en" ? "No M2.5+ record (USGS)" : "M2,5+ kayıt yok (USGS)"),
      tab: "guvenlik" as DashboardTab,
    },
    ...(["Hava", "AQI", "Baraj", "Otel Doluluk"] as const).map((key) => {
      const item = allMetricsMap[key];
      return {
        key,
        label: t(item.label),
        value: translate(item.value),
        note: item.isReference ? (lang === "en" ? "Reference data" : "Referans veri") : translate(item.sourceNote ?? ""),
        tab: item.targetTab,
      };
    }),
  ];

  return (
    <div className="min-h-screen w-full max-w-full min-w-0 overflow-x-clip bg-background scanline">
      <DashboardHeader
        activeTab={effectiveTab}
        onTabChange={setActiveTab}
        activeDistrict={activeDistrict}
        onDistrictChange={setActiveDistrict}
      />

      {/* M10: Earthquake banner — always visible above main content */}
      <div data-testid="social-warning-strip">
        <EarthquakeAlertBanner />
      </div>

      <main className="p-4 sm:p-5 max-w-[1680px] mx-auto">
        {/* Uzmanlık sekmelerinde ilgili panellere giden kompakt metrik kısayolları. */}
        {!isSosyal && <div className="flex gap-2 overflow-x-auto overscroll-x-contain snap-x snap-mandatory mb-5 pb-1 -mx-4 px-4">
          {metricOrder.map((key) => {
            const item = allMetricsMap[key];
            if (!item) return null;
            return (
              <div
                key={item.label}
                className="min-w-[104px] shrink-0 snap-start"
              >
                <SmartCard category={item.category as any}>
                  <button
                    type="button"
                    data-testid={`overview-metric-${item.label}`}
                    data-source-summary={item.sourceNote ? translate(item.sourceNote) : undefined}
                    aria-label={`${t(item.label)}: ${translate(item.value)}`}
                    onClick={() => setActiveTab(item.targetTab)}
                    title={item.sourceNote ? `${t(item.label)} · ${translate(item.sourceNote)}` : `${t(item.label)}`}
                    className="w-full bg-secondary/25 border border-border/50 rounded-lg px-2.5 py-2 text-center transition-colors cursor-pointer hover:border-primary/60 hover:bg-secondary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <div className="text-[9px] sm:text-[10px] font-mono text-muted-foreground tracking-wide">
                      {t(item.label)}
                    </div>
                    <div className={`text-xs sm:text-sm font-mono font-bold tabular-nums-stat mt-0.5 ${item.color}`}>
                      {translate(item.value)}
                    </div>
                    {item.isReference && (
                      <div className="mt-0.5 text-[7px] font-mono uppercase tracking-wider text-amber-300/90">
                        REFERANS
                      </div>
                    )}
                    {item.label === "Otel Doluluk" && tourismIntel.hasVerifiedOccupancy && (
                      <div className="text-[8px] font-mono text-muted-foreground/80 truncate mt-0.5">
                        {translate(tourismIntel.occupancySourceSummary)}
                      </div>
                    )}
                  </button>
                </SmartCard>
              </div>
            );
          })}
        </div>}

        <div className="space-y-5">
          {/* Birleşik Sosyal ana sayfa: Şehir Nabzı'nın ardından gerçek sosyal içerik akışı. */}
          {isSosyal && (
            <div className="space-y-4">
              <h2 className="font-sans text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
                {lang === "en" ? "Muğla right now" : "Muğla'da şu an"}
              </h2>
              <section aria-label={t("İlçe filtreleri")} data-testid="social-district-filters" className="space-y-2">
                <div className="flex gap-2 overflow-x-auto overscroll-x-contain pb-1 -mx-1 px-1 sm:flex-wrap" role="group" aria-label={t("İlçe filtreleri")}>
                  <button
                    type="button"
                    data-testid="district-filter-all"
                    aria-pressed={!activeDistrict}
                    onClick={() => setActiveDistrict(null)}
                    className={`shrink-0 min-h-[40px] rounded-full border px-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${!activeDistrict ? "border-primary bg-primary/15 text-primary" : "border-border/60 bg-muted/20 text-muted-foreground"}`}
                  >
                    {t("Tüm Muğla")}
                  </button>
                  {DISTRICTS.map((district) => (
                    <button
                      key={district.slug}
                      type="button"
                      data-testid={`district-filter-${district.slug}`}
                      aria-pressed={activeDistrict === district.slug}
                      onClick={() => setActiveDistrict(district.slug)}
                      className={`shrink-0 min-h-[40px] rounded-full border px-4 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${activeDistrict === district.slug ? "border-primary bg-primary/15 text-primary" : "border-border/60 bg-muted/20 text-muted-foreground"}`}
                    >
                      {district.name}
                    </button>
                  ))}
                </div>
              </section>
              <div data-testid="social-now-tiles" className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                {nowTiles.map((tile) => (
                  <button
                    key={tile.key}
                    type="button"
                    onClick={() => setActiveTab(tile.tab)}
                    className="min-w-0 last:col-span-2 md:last:col-span-1 rounded-xl border border-border/50 bg-card p-4 text-left transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <span className="block text-sm text-muted-foreground">{tile.label}</span>
                    <span className="block text-3xl font-semibold tabular-nums text-foreground">{tile.value}</span>
                    <span className="block truncate text-xs text-muted-foreground" title={tile.note}>{tile.note}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {(() => {
            if (effectiveTab === "diyagram" && isAuthorized) {
              return (
                <div className="space-y-5">
                  <Suspense fallback={<div className="h-64 animate-pulse bg-muted/40 rounded-lg" />}>
                    <InvestigationHub />
                  </Suspense>
                </div>
              );
            }
            if (effectiveTab === "protokol" && isAuthorized) {
              return (
                <div className="space-y-5">
                  <Suspense fallback={<div className="h-64 animate-pulse bg-muted/40 rounded-lg" />}>
                    <SmartCard category="protocol">
                      <ProtocolSection />
                    </SmartCard>
                  </Suspense>
                </div>
              );
            }
            const contentTab = effectiveTab === "genel" ? "sosyal" : effectiveTab;
            const content = getTwoColumnTabContent(contentTab as Exclude<DashboardTab, "genel" | "protokol" | "diyagram">);
            const allNodes = [...content.col1, ...content.col2];
            if (contentTab === "sosyal") {
              return (
                <div data-testid="social-main-content" className="flex flex-col gap-5">
                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
                    <div className="min-w-0 space-y-4 lg:col-span-2">
                      {content.col1.map((node, i) => <div key={i}>{node}</div>)}
                    </div>
                    <aside className="min-w-0 space-y-4">
                      {content.col2.map((node, i) => <div key={i}>{node}</div>)}
                    </aside>
                  </div>
                  <button
                    type="button"
                    aria-expanded={showCityData}
                    onClick={() => setShowCityData((v) => !v)}
                    className="min-h-[44px] w-full rounded-xl border border-border/60 text-sm text-foreground hover:border-primary/60"
                  >
                    {showCityData
                      ? (lang === "en" ? "Hide city data" : "Şehir verilerini gizle")
                      : (lang === "en" ? "City summary, population, education, health and events" : "Şehir özeti, nüfus, eğitim, sağlık ve etkinlikler")}
                  </button>
                  {showCityData && (
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
                      <AISummaryCard type="pulse" />
                      {content.more?.map((node, i) => <div key={i}>{node}</div>)}
                    </div>
                  )}
                </div>
              );
            }
            return (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
                <div className="flex flex-col space-y-5">
                  {content.col1.map((node, i) => <div key={i}>{node}</div>)}
                </div>
                <div className="flex flex-col space-y-5">
                  {content.col2.map((node, i) => <div key={i}>{node}</div>)}
                </div>
              </div>
            );
          })()}
        </div>

        {/* Bülten bantı — footer üstünde yatay */}
        <div className="mt-8 mb-4 border border-border/40 rounded-lg p-4 bg-secondary/20">
          <NewsletterSignupWidget />
        </div>

        {/* Sade Footer + Telegram Bülteni + Sistem Durumu */}
        <footer className="mt-8 pt-4 pb-3 border-t border-border/40 flex flex-wrap items-center justify-between gap-2 text-[11px] font-sans text-muted-foreground">
          <span>{t("Muğla Monitör · Şehir Bilgi Platformu")}</span>
          <div className="flex items-center gap-4">
            <PublicFooterLegal />
            <a
              href={resolveTelegramChannelUrl()}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="footer-telegram-link"
              className="inline-flex items-center gap-1.5 text-[11px] text-primary/90 hover:text-primary underline-offset-4 hover:underline transition-colors"
            >
              <Send size={11} aria-hidden="true" />
              <span>{lang === "en" ? "Telegram Briefing" : "Telegram Bülteni"}</span>
            </a>
            {isAuthorized && (
              <button
                type="button"
                data-testid="footer-system-status-btn"
                onClick={() => {
                  if (typeof window !== "undefined") {
                    window.dispatchEvent(new CustomEvent("open-data-quality-agent", { detail: { tab: "quality" } }));
                  }
                }}
                className="text-[11px] text-muted-foreground/70 hover:text-foreground underline-offset-4 hover:underline transition-colors"
              >
                {t("Sistem Durumu")}
              </button>
            )}
          </div>
        </footer>
      </main>
    </div>
  );
};

export default Index;
