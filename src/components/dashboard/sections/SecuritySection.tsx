import { DashboardPanel } from "../DashboardPanel";
import { StatCard } from "../StatCard";
import { StatusList } from "../StatusList";
import { Shield, AlertTriangle, Landmark, Newspaper, MapPin, Loader2, Map } from "lucide-react";
import { useLiveData } from "@/hooks/useLiveData";
import { useState, useEffect, useRef } from "react";
import { useOptionalUnifiedIntelligence } from "@/contexts/UnifiedIntelligenceContext";
import { useTranslation } from "@/hooks/useTranslation";
import {
  useSecurityIntelligence,
  useEconomyIntelligence,
  canonicalizeBudgetInstitution,
  formatShortTurkishDate,
  VERIFIED_BUDGET_SEED,
  type SecurityTopicEvent,
} from "@/services/topicGroundingService";
import { formatQuakeLocation } from "@/hooks/useAISummary";
import { formatRelativeTime } from "@/lib/time-utils";
import { formatNumber } from "@/lib/format";
import { formatMagnitude } from "@/lib/format";
import {
  useMonitorStore,
  selectEarthquakes,
  selectSecurityOverride,
  selectEconomyOverride,
} from "@/store/useMonitorStore";
import { DataOriginBadge } from "../DataOriginBadge";
import { DataFreshnessBadge } from "@/components/common/DataFreshnessBadge";
import { MapLibreMap, type MapMarker, type MapLibreMapRef } from "@/components/map/MapLibreMap";
import MapErrorBoundary from "@/components/map/MapErrorBoundary";
import { MUGLA_DISTRICTS_GEOJSON } from "@/data/muglaDistrictsGeoJSON";
import { cn } from "@/lib/utils";

// Deprem verisi 2 saat önce ise "GÜNCEL / CANLI VERİ" olarak gösterilmez.
const STALE_AFTER_MS = 2 * 60 * 60 * 1000;
// Acil durum paneli günlük besleme ile çalışır; 24 saatten eski kayıtlar
// "veri yok" olarak nitelendirilir, risk düzeyi uydurulmaz.
const EMERGENCY_FRESH_MS = 24 * 60 * 60 * 1000;
function isOlderThan(ts: string | null | undefined, maxAgeMs: number): boolean {
  if (!ts) return true;
  const t = new Date(ts).getTime();
  return Number.isNaN(t) || Date.now() - t > maxAgeMs;
}
function isTimestampStale(ts: string | null | undefined): boolean {
  // Timestamp yok/bulunamayacak/geçersiz ⇒ stale sayılır (Canlı iddiası yapılamaz).
  if (!ts) return true;
  const t = new Date(ts).getTime();
  if (Number.isNaN(t)) return true;
  return Date.now() - t > STALE_AFTER_MS;
}

const radarPoints = [
  { name: "Bodrum - Milas Arası", lat: 37.28, lng: 27.67, type: "radar" },
  { name: "Marmaris Giriş D400", lat: 36.85, lng: 28.27, type: "radar" },
  { name: "Fethiye - Göcek Arası", lat: 36.65, lng: 29.12, type: "radar" },
  { name: "Muğla - Yatağan Yolu", lat: 37.18, lng: 28.33, type: "radar" },
  { name: "Dalaman Havalimanı Çevresi", lat: 36.71, lng: 28.79, type: "denetim" },
  { name: "Ortaca - Dalyan Kavşağı", lat: 36.84, lng: 28.76, type: "denetim" },
  { name: "Datça Yarımada Girişi", lat: 36.73, lng: 27.69, type: "denetim" },
  { name: "Köyceğiz - Muğla Yolu", lat: 37.07, lng: 28.65, type: "radar" },
  { name: "Milas Şehir İçi", lat: 37.32, lng: 27.78, type: "denetim" },
  { name: "Ula - Muğla Bağlantısı", lat: 37.10, lng: 28.41, type: "radar" },
];

const TrafficMap = () => {
  const { lang } = useTranslation();
  const isEn = lang === "en";
  const mapRef = useRef<MapLibreMapRef | null>(null);

  const markers: MapMarker[] = radarPoints.map((p, i) => ({
    id: `radar-${i}`,
    lat: p.lat,
    lon: p.lng,
    label: p.name.length > 18 ? p.name.substring(0, 17) + "…" : p.name,
    severity: p.type === "radar" ? "rose" : "amber",
    kind: undefined,
    pinned: false,
  }));

  return (
    <div className="relative w-full">
      <MapErrorBoundary>
        <MapLibreMap
          ref={mapRef}
          className="w-full"
          height="260px"
          width="100%"
          initialCenter={[28.3636, 37.2153]}
          initialZoom={9}
          districts={MUGLA_DISTRICTS_GEOJSON.features}
          markers={markers}
          showControls={false}
        />
      </MapErrorBoundary>
      <div className="flex items-center justify-center gap-4 mt-2">
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-destructive" />
          <span className="text-[10px] font-mono text-muted-foreground">
            {isEn ? "Speed Radar" : "Radar Noktası"}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-warning" />
          <span className="text-[10px] font-mono text-muted-foreground">
            {isEn ? "Traffic Check" : "Trafik Denetim"}
          </span>
        </div>
      </div>
    </div>
  );
};

const defaultRoadWorks = [
  { road: "Muğla-Bodrum D330 (Km 42-48)", status: "KAPALI", detail: "Asfalt yenileme — Tahmini bitiş: 15 Mar", type: "closed" as const },
  { road: "Fethiye-Ölüdeniz Yolu", status: "TEK ŞERİT", detail: "Kanalizasyon çalışması — Kontrollü geçiş", type: "partial" as const },
  { road: "Marmaris-Datça D400 (Km 12-15)", status: "TEK ŞERİT", detail: "Heyelan önleme çalışması — Gece 22:00-06:00 kapalı", type: "partial" as const },
  { road: "Milas Çevreyolu Kavşak", status: "KAPALI", detail: "Kavşak düzenleme — Alternatif güzergah: D525", type: "closed" as const },
  { road: "Ortaca-Dalyan Köprü", status: "NORMAL", detail: "Bakım tamamlandı — Trafiğe açıldı", type: "open" as const },
  { road: "Yatağan-Muğla Arası (Km 8)", status: "TEK ŞERİT", detail: "Boru hattı döşeme — 08:00-18:00 arası kontrollü", type: "partial" as const },
];

const getSecurityCategoryLabel = (
  category: SecurityTopicEvent["category"],
  isEn: boolean
): { label: string; className: string } => {
  switch (category) {
    case "yangin":
      return {
        label: isEn ? "Fire" : "Yangın",
        className: "bg-destructive/20 text-destructive border-destructive/30",
      };
    case "trafik_kazasi":
      return {
        label: isEn ? "Traffic" : "Kaza",
        className: "bg-amber-500/20 text-amber-300 border-amber-500/30",
      };
    case "deniz_guvenligi":
      return {
        label: isEn ? "Coast Guard" : "Sahil Güv.",
        className: "bg-sky-500/20 text-sky-300 border-sky-500/30",
      };
    default:
      return {
        label: isEn ? "Public Order" : "Asayiş",
        className: "bg-primary/15 text-primary border-primary/30",
      };
  }
};

export const SecurityOverviewPanel = () => {
  const { lang, translate } = useTranslation();
  const isEn = lang === "en";
  const storeQuakes = useMonitorStore(selectEarthquakes);
  const storeSecurity = useMonitorStore(selectSecurityOverride);
  const querySecurity = useSecurityIntelligence();
  const activeSecurity =
    storeSecurity?.hasVerifiedLiveData && !querySecurity.hasVerifiedLiveData
      ? storeSecurity
      : querySecurity;
  const {
    quakes: queryQuakes,
    latestQuake: queryLatestQuake,
    publicOrderEvents,
    publicOrderCount,
    hasVerifiedLiveData: queryHasLive,
    latestSourceSummary,
  } = activeSecurity;
  const isLoading = querySecurity.isLoading;

  const qualifyingStoreQuakes = storeQuakes.items
    .filter((q) => Number.isFinite(q.magnitude) && q.magnitude >= 3.0)
    .map((q) => ({
      id: q.id,
      magnitude: q.magnitude,
      location: q.location,
      depthKm: q.depthKm,
      occurredAt: q.occurredAt,
      sourceName: q.sourceName || "AFAD/USGS",
      sourceUrl: q.url,
    }));
  const quakes =
    qualifyingStoreQuakes.length > 0
      ? qualifyingStoreQuakes
      : queryQuakes.filter((q) => Number.isFinite(q.magnitude) && q.magnitude >= 3.0);
  const latestQuake = quakes[0] ?? (queryLatestQuake && queryLatestQuake.magnitude >= 3.0 ? queryLatestQuake : undefined);
  const hasVerifiedLiveData = queryHasLive || quakes.length > 0;
  // Deprem verisi bayatsa (örn. 18 gün) "GÜNCEL / CANLI VERİ" demez, "ÖNBELLEK" gösterilir.
  const quakeStale = isTimestampStale(latestQuake?.occurredAt ?? null);
  const dataIsLive = hasVerifiedLiveData && !quakeStale;

  return (
    <DashboardPanel
      title="Güvenlik & Asayiş"
      icon={<Shield size={14} />}
      badge={hasVerifiedLiveData ? "AFAD / USGS" : "ÖLÇÜM BEKLENİYOR"}
      badgeVariant={hasVerifiedLiveData ? "info" : "warning"}
      count={publicOrderEvents.length > 0 ? publicOrderEvents.length : undefined}
    >
      <div className="flex items-center justify-end mb-2">
          <DataFreshnessBadge
            source="AFAD / USGS"
            lastUpdated={latestQuake?.occurredAt ?? null}
            mode={dataIsLive ? "Canlı" : "Önbellek"}
          />
        </div>
      {isLoading && !hasVerifiedLiveData && (
        <Loader2 size={10} className="animate-spin text-muted-foreground mb-1" />
      )}
      <div className="grid grid-cols-2 gap-2 mb-3">
        <StatCard
          label="Son Deprem"
          value={latestQuake ? formatMagnitude(latestQuake.magnitude, isEn ? "en" : "tr") : "—"}
          variant={latestQuake && latestQuake.magnitude >= 4 ? "destructive" : "primary"}
        />
        <StatCard
          label="Aktif Olay / Asayiş"
          value={publicOrderCount !== null ? String(publicOrderCount) : "—"}
          variant="warning"
        />
      </div>
      {quakes.length > 0 && (
        <div className="space-y-1 mb-2">
          {quakes.slice(0, 3).map((q) => (
            <div key={q.id} className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-muted/20 text-[10px] font-mono">
              <span className="font-bold text-primary shrink-0">{formatMagnitude(q.magnitude, isEn ? "en" : "tr")}</span>
              <span className="truncate flex-1 text-foreground/85">
                {formatQuakeLocation(q.location, isEn ? "en" : "tr")}
              </span>
              {q.occurredAt && (
                <span className="text-[9px] text-muted-foreground/80 shrink-0">
                  {formatRelativeTime(q.occurredAt, lang)}
                </span>
              )}
              {q.depthKm !== null && (
                <span className="text-[9px] text-muted-foreground shrink-0">{q.depthKm} km</span>
              )}
            </div>
          ))}
        </div>
      )}
      {publicOrderEvents.length > 0 && (
        <div className="space-y-1 mb-2" data-testid="security-incident-stream">
          {publicOrderEvents.slice(0, 5).map((ev) => {
            const catBadge = getSecurityCategoryLabel(ev.category, isEn);
            return (
              <a
                key={ev.id}
                href={ev.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between gap-2 px-2 py-1.5 rounded bg-muted/20 hover:bg-muted/40 transition-colors text-[10px] font-mono"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`shrink-0 text-[8px] font-bold uppercase px-1.5 py-0.5 rounded border ${catBadge.className}`}
                  >
                    {catBadge.label}
                  </span>
                  <span className="truncate text-foreground/90">
                    <b className="text-primary">{ev.district}:</b> {translate(ev.title)}
                  </span>
                </div>
                <span className="text-[8px] text-muted-foreground shrink-0">
                  {ev.sourceName}
                  {ev.publishedAt ? ` · ${formatShortTurkishDate(ev.publishedAt)}` : ""}
                </span>
              </a>
            );
          })}
        </div>
      )}
      <p className="text-[8px] font-mono text-muted-foreground/75 mt-2" data-testid="security-source-note">
        {translate(latestSourceSummary)}
      </p>
    </DashboardPanel>
  );
};

export const RadarTrafficMapPanel = () => {
  return (
    <DashboardPanel title="Radar & Trafik Denetim Haritası" icon={<MapPin size={14} />} badge="REFERANS · HARİTA" badgeVariant="info">
      <DataOriginBadge origin="reference" className="mb-2" />
      <TrafficMap />
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        <StatCard label="Aktif Radar" value={`${radarPoints.filter((p) => p.type === "radar").length}`} variant="destructive" />
        <StatCard label="Denetim Noktası" value={`${radarPoints.filter((p) => p.type === "denetim").length}`} variant="warning" />
      </div>
    </DashboardPanel>
  );
};

export const EmergencyPanel = () => {
  const { lang, translate } = useTranslation();
  const isEn = lang === "en";
  const hub = useOptionalUnifiedIntelligence();
  const {
    fireEvents,
    trafficAccidentEvents,
    fireRiskLevel,
    quakeRiskLevel,
    activeAlertCount,
    hasVerifiedLiveData,
    latestSourceSummary,
    latestMeasuredAt,
  } = useSecurityIntelligence();

  const floodAlerts = (hub?.arbitratedEvents ?? [])
    .map((e) => e.floodSecurityAlert)
    .filter((a): a is NonNullable<typeof a> => Boolean(a));
  const latestFlood = floodAlerts[0] ?? null;
  const latestFire = fireEvents[0] ?? null;
  const totalActiveAlerts = floodAlerts.length + activeAlertCount;

  // Veri yoksa risk düzeyleri DÜŞÜK/NORMAL olarak sunulmaz; nötr "veri yok" gösterilir.
  const securityFresh =
    hasVerifiedLiveData &&
    !!latestMeasuredAt &&
    !isOlderThan(latestMeasuredAt, EMERGENCY_FRESH_MS);
  const showData = securityFresh || Boolean(latestFlood);

  const panelBadge = !showData
    ? "VERİ YOK"
    : latestFlood
    ? "SEL UYARISI"
    : fireRiskLevel === "YÜKSEK"
    ? "YANGIN UYARISI"
    : totalActiveAlerts > 0
    ? "AKTİF OLAY"
    : "NORMAL";
  const panelVariant =
    !showData
      ? "info"
      : latestFlood?.riskLevel === "YÜKSEK" || fireRiskLevel === "YÜKSEK"
      ? "alert"
      : latestFlood || totalActiveAlerts > 0
      ? "warning"
      : "active";

  return (
    <div data-testid="emergency-panel">
      <DashboardPanel
        title="Acil Durum & Kriz"
        badge={panelBadge}
        badgeVariant={panelVariant}
      >
        <DataOriginBadge
          origin={showData ? "live" : hasVerifiedLiveData ? "cached" : "pending"}
          className="mb-2"
        />
        {hasVerifiedLiveData && (
          <div className="flex items-center justify-end mb-2">
            <DataFreshnessBadge
              source="Muğla Monitör"
              lastUpdated={latestMeasuredAt}
              mode={securityFresh ? "Canlı" : "Önbellek"}
            />
          </div>
        )}
        {!showData && (
          <p
            className="mb-2 rounded border border-slate-500/30 bg-slate-500/10 px-2 py-1.5 text-[9px] font-mono text-slate-300"
            data-testid="emergency-no-live-data"
          >
            {isEn
              ? "No verified live security data — risk levels are not estimated."
              : "Güncel doğrulanmış güvenlik verisi yok — risk düzeyleri tahmin edilmiyor."}
          </p>
        )}
        <StatusList
          items={[
            {
              label: "Deprem Riski",
              value: securityFresh ? quakeRiskLevel : "veri yok",
              status: !securityFresh
                ? "info"
                : quakeRiskLevel === "YÜKSEK"
                ? "critical"
                : quakeRiskLevel === "ORTA"
                ? "warning"
                : "ok",
            },
            {
              label: "Sel Riski",
              value: latestFlood
                ? latestFlood.riskLevel
                : securityFresh
                ? "DÜŞÜK"
                : "veri yok",
              status: !securityFresh && !latestFlood
                ? "info"
                : latestFlood
                ? latestFlood.riskLevel === "YÜKSEK"
                  ? "critical"
                  : "warning"
                : "ok",
            },
            {
              label: "Yangın Riski",
              value: securityFresh ? fireRiskLevel : "veri yok",
              status: !securityFresh
                ? "info"
                : fireRiskLevel === "YÜKSEK"
                ? "critical"
                : fireRiskLevel === "ORTA"
                ? "warning"
                : "ok",
            },
            {
              label: "Trafik Kazası",
              value:
                securityFresh && trafficAccidentEvents.length > 0
                  ? `${trafficAccidentEvents.length} ${isEn ? "reports" : "kayıt"}`
                  : securityFresh
                  ? "—"
                  : "veri yok",
              status: !securityFresh
                ? "info"
                : trafficAccidentEvents.length > 0
                ? "warning"
                : "info",
            },
            {
              label: "Aktif Uyarı",
              value:
                securityFresh
                  ? totalActiveAlerts > 0
                    ? `${totalActiveAlerts} ${isEn ? "Alerts" : "Bildirim"}`
                    : "YOK"
                  : "veri yok",
              status: !securityFresh ? "info" : totalActiveAlerts > 0 ? "warning" : "ok",
            },
          ]}
        />
      {latestFlood && (
        <div className="mt-2 rounded border border-destructive/40 bg-destructive/10 px-2 py-1.5 text-[9px] font-mono text-rose-200">
          🌊 <b>{latestFlood.districtName}:</b> {translate(latestFlood.detail)}
        </div>
      )}
      {latestFire && (
        <a
          href={latestFire.sourceUrl}
          target="_blank"
          rel="noreferrer"
          className="mt-2 block rounded border border-destructive/40 bg-destructive/10 hover:bg-destructive/20 transition-colors px-2 py-1.5 text-[9px] font-mono text-rose-200"
        >
          🔥 <b>{latestFire.district}:</b> {translate(latestFire.title)}
          <span className="block text-[8px] text-rose-200/75 mt-0.5">
            {latestFire.sourceName}
            {latestFire.publishedAt ? ` · ${formatShortTurkishDate(latestFire.publishedAt)}` : ""}
          </span>
        </a>
      )}
      {quakeRiskLevel === "YÜKSEK" && (
        <p className="text-[9px] font-mono text-muted-foreground mt-1" data-testid="quake-risk-scope-note">
          Deprem riski AFAD / bölgesel sismik kuşak referansıdır (bilgilendirme amaçlı).
        </p>
      )}
      <p className="text-[8px] font-mono text-muted-foreground/75 mt-2" data-testid="emergency-source-note">
        {translate(latestSourceSummary)}
      </p>
    </DashboardPanel>
    </div>
  );
};

export const LocalGovQuickPanel = () => {
  const { lang, translate } = useTranslation();
  const isEn = lang === "en";
  const storeEconomy = useMonitorStore(selectEconomyOverride);
  const queryEconomy = useEconomyIntelligence();
  const activeEconomy =
    storeEconomy?.hasVerifiedBudgetUpdate && !queryEconomy.hasVerifiedBudgetUpdate
      ? storeEconomy
      : queryEconomy;
  const {
    municipalBudgets,
    combinedTotalBillionTry: liveCombined,
    budgetYear: liveYear,
    budgetYoyChangePct: liveYoy,
    budgetSourceSummary: liveSummary,
    hasVerifiedBudgetUpdate,
    latestMeasuredAt,
  } = activeEconomy;
  const isLoading = queryEconomy.isLoading;

  const mbbBudget =
    municipalBudgets.find(
      (b) => canonicalizeBudgetInstitution(b.institution) === "Büyükşehir Belediyesi"
    ) ?? null;
  const muskiBudget =
    municipalBudgets.find((b) => canonicalizeBudgetInstitution(b.institution) === "MUSKİ") ?? null;

  const primaryBudgetBn =
    liveCombined ??
    mbbBudget?.amountBillionTry ??
    municipalBudgets[0]?.amountBillionTry ??
    VERIFIED_BUDGET_SEED.combinedBillionTry;
  const secondaryLabel = "MUSKİ Bütçesi";
  const secondaryValueBn =
    muskiBudget?.amountBillionTry ?? VERIFIED_BUDGET_SEED.muskiBillionTry;
  const effectiveYear = liveYear ?? VERIFIED_BUDGET_SEED.year;
  const effectiveYoy =
    hasVerifiedBudgetUpdate && liveYoy !== null
      ? liveYoy
      : VERIFIED_BUDGET_SEED.yoyChangePct;
  const effectiveSource = hasVerifiedBudgetUpdate
    ? liveSummary
    : VERIFIED_BUDGET_SEED.sourceLabel;

  const statusRows = hasVerifiedBudgetUpdate
    ? municipalBudgets.slice(0, 5).map((b) => ({
        label: translate(b.institution),
        value: `${formatNumber(b.amountBillionTry, isEn ? "en" : "tr", { maximumFractionDigits: 1 })} ${isEn ? "B ₺" : "Milyar ₺"}`,
        status: "ok" as const,
      }))
    : [
        {
          label: translate("Büyükşehir Belediyesi"),
          value: `${formatNumber(VERIFIED_BUDGET_SEED.mbbBillionTry, isEn ? "en" : "tr", { maximumFractionDigits: 1 })} ${isEn ? "B ₺" : "Milyar ₺"}`,
          status: "ok" as const,
        },
        {
          label: "MUSKİ",
          value: `${formatNumber(VERIFIED_BUDGET_SEED.muskiBillionTry, isEn ? "en" : "tr", { maximumFractionDigits: 1 })} ${isEn ? "B ₺" : "Milyar ₺"}`,
          status: "ok" as const,
        },
        {
          label: translate("MUTTAŞ Sermaye Artışı"),
          value: `${formatNumber(VERIFIED_BUDGET_SEED.muttasCapitalIncreaseBillionTry, isEn ? "en" : "tr", { maximumFractionDigits: 2 })} ${isEn ? "B ₺" : "Milyar ₺"}`,
          status: "info" as const,
        },
      ];

  return (
    <DashboardPanel
      title="Yerel Yönetim Bütçeleri"
      icon={<Landmark size={14} />}
      badge={hasVerifiedBudgetUpdate ? `${effectiveYear} GÜNCEL` : `${effectiveYear} RESMİ`}
      badgeVariant={hasVerifiedBudgetUpdate ? "live" : "info"}
    >
      <DataOriginBadge origin={hasVerifiedBudgetUpdate ? "live" : "reference"} className="mb-2" />
      {isLoading && !hasVerifiedBudgetUpdate && (
        <Loader2 size={10} className="animate-spin text-muted-foreground mb-1" />
      )}
      <div className="grid grid-cols-2 gap-2 mb-3">
        <StatCard
          label="Toplam Bütçe"
          value={formatNumber(primaryBudgetBn, isEn ? "en" : "tr", { maximumFractionDigits: 1 })}
          unit={isEn ? "B ₺" : "Milyar ₺"}
          change={effectiveYoy}
          variant="primary"
        />
        <StatCard
          label={secondaryLabel}
          value={formatNumber(secondaryValueBn, isEn ? "en" : "tr", { maximumFractionDigits: 1 })}
          unit={isEn ? "B ₺" : "Milyar ₺"}
          variant="accent"
        />
      </div>
      {statusRows.length > 0 && <StatusList items={statusRows} />}
      <p
        className="text-[8px] font-mono text-muted-foreground/75 mt-2"
        data-testid="localgov-quick-source-note"
      >
        {translate(effectiveSource)}
        {latestMeasuredAt ? ` · ${formatRelativeTime(latestMeasuredAt, lang)}` : ""}
      </p>
    </DashboardPanel>
  );
};

export const SecuritySection = () => {
  const { lang, t, translate } = useTranslation();
  const [keywords, setKeywords] = useState<string[]>(() => {
    const saved = localStorage.getItem("social-intel-keywords");
    return saved ? JSON.parse(saved) : ["Muğla", "Bodrum", "Fethiye", "Marmaris"];
  });

  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === "social-intel-keywords" && e.newValue) {
        setKeywords(JSON.parse(e.newValue));
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const { data: liveNews, isLoading: newsLoading } = useLiveData<any[]>("news", {
    refetchInterval: 5 * 60 * 1000,
    extraBody: { keywords },
  });
  const { data: liveRoadWorks, isLoading: rwLoading } = useLiveData<any[]>("road_works", {
    refetchInterval: 15 * 60 * 1000,
  });

  const newsItems =
    liveNews && liveNews.length > 0
      ? liveNews.map((n: any) => ({
          time: n.published_at
            ? formatRelativeTime(n.published_at, lang)
            : null,
          text: n.title || n.description || "",
          type: "info" as const,
          reads: "",
          shares: 0,
          trend: 0,
          source: n.source || "",
          url: n.url || "",
        }))
      : [];

  const roadWorkItems =
    liveRoadWorks && liveRoadWorks.length > 0
      ? liveRoadWorks.map((rw: any) => ({
          road: rw.title || "",
          status: "BİLGİ",
          detail: rw.description || "",
          type: "partial" as const,
        }))
      : defaultRoadWorks;

  return (
    <div className="space-y-3">
      <SecurityOverviewPanel />
      <RadarTrafficMapPanel />

      <DashboardPanel
        title="Yol Çalışmaları & Kapanmalar"
        icon={<AlertTriangle size={14} />}
        badge={liveRoadWorks?.length ? "CANLI" : "REFERANS · 2024"}
        badgeVariant={liveRoadWorks?.length ? "live" : "info"}
      >
        {!liveRoadWorks?.length && <DataOriginBadge origin="reference" className="mb-2" />}
        {rwLoading && <Loader2 size={12} className="animate-spin text-muted-foreground mb-2" />}
        <div className="space-y-2">
          {roadWorkItems.map((item, i) => (
            <div key={i} className="flex items-start gap-2 py-1.5 px-2 rounded bg-muted/20 hover:bg-muted/40 transition-colors">
              <span
                className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                  item.type === "closed" ? "bg-destructive" : item.type === "partial" ? "bg-warning" : "bg-success"
                }`}
              />
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-semibold text-foreground/90 truncate">{translate(item.road)}</span>
                  <span
                    className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded shrink-0 ${
                      item.type === "closed"
                        ? "bg-destructive/20 text-destructive"
                        : item.type === "partial"
                        ? "bg-warning/20 text-warning"
                        : "bg-success/20 text-success"
                    }`}
                  >
                    {t(item.status)}
                  </span>
                </div>
                <span className="text-[10px] text-muted-foreground">{translate(item.detail)}</span>
              </div>
            </div>
          ))}
        </div>
      </DashboardPanel>

      <EmergencyPanel />

      <DashboardPanel title="Haber Akışı" icon={<Newspaper size={14} />} badge={liveNews && liveNews.length > 0 ? "CANLI" : "VERİ YOK"} badgeVariant={liveNews && liveNews.length > 0 ? "live" : "info"}>
        {newsLoading && <Loader2 size={12} className="animate-spin text-muted-foreground mb-2" />}
        {!liveNews || liveNews.length === 0 ? (
          <div className="flex items-center justify-center py-4 text-[10px] font-mono text-muted-foreground/70">
            Güncel canlı haber akışı bekleniyor
          </div>
        ) : (
          <div className="space-y-2">
            {newsItems.map((news, i) => (
              <div key={i} className="flex items-start gap-2 py-1.5 px-2 rounded bg-muted/20 hover:bg-muted/40 transition-colors">
                {news.time && (
                  <span className="text-[10px] font-mono text-muted-foreground shrink-0 mt-0.5">{news.time}</span>
                )}
                <span className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0 bg-accent" />
                <div className="flex-1 min-w-0">
                  <span className="text-xs text-foreground/80 block">{translate(news.text)}</span>
                  <div className="flex items-center gap-3 mt-0.5">
                    {news.source && <span className="text-[9px] font-mono text-primary">{news.source}</span>}
                    {news.reads && <span className="text-[9px] font-mono text-muted-foreground">👁 {news.reads}</span>}
                    {news.shares > 0 && <span className="text-[9px] font-mono text-muted-foreground">↗ {news.shares}</span>}
                    {news.trend !== 0 && (
                      <span className={`text-[9px] font-mono font-bold ${news.trend > 0 ? "text-success" : "text-destructive"}`}>
                        {news.trend > 0 ? "▲" : "▼"} {Math.abs(news.trend)}%
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </DashboardPanel>
    </div>
  );
};
