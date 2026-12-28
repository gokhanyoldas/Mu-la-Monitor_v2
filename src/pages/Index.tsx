import React, { useState, Suspense, useEffect } from "react";
import { Send } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { DashboardHeader, resolveTelegramChannelUrl, type DashboardTab } from "@/components/dashboard/DashboardHeader";
import { useMonitorUrlState } from "@/hooks/useMonitorUrlState";
import { useAuth } from "@/hooks/useAuth";
import { inMuglaBBox } from "@/lib/muglaRelevance";
// Static string literals only: Vite/Rollup cannot bundle dynamic-import
// calls built from variables/template literals, so each lazy module below
// must be written as a plain literal (see tabContent.tsx).
const TourismMovementPanel = React.lazy(
  () => import("../components/dashboard/sections/TourismSection").then((m) => ({ default: m.TourismMovementPanel }))
);
const TrafficSummaryPanel = React.lazy(
  () => import("../components/dashboard/sections/TransportSection").then((m) => ({ default: m.TrafficSummaryPanel }))
);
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

const EconomyOverviewPanel = React.lazy(
  () => import("../components/dashboard/sections/EconomySection").then((m) => ({ default: m.EconomyOverviewPanel }))
);
const MetricFreshnessPanel = React.lazy(
  () =>
    import("../components/dashboard/sections/MetricFreshnessPanel").then(
      (m) => ({ default: m.MetricFreshnessPanel }),
    ),
);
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

// Genel Bakış Yönetici Özeti: yalnızca ilk satırdaki 3 ana özet kartı (kopya alt paneller yok)
export type ColumnLayout = {
  col1: string[];
  col2: string[];
  col3: string[];
};

export const DEFAULT_COLUMNS: ColumnLayout = {
  col1: ["traffic_summary", "metric_freshness"],
  col2: ["economy"],
  col3: ["tourism_general"],
};

const PANEL_REGISTRY: Record<string, { title: string; category: string; component: React.ReactNode }> = {
  traffic_summary: {
    title: "Trafik Özeti",
    category: "transport",
    component: (
      <Suspense fallback={<div className="h-32 animate-pulse bg-muted/40 rounded-lg" />}>
        <TrafficSummaryPanel />
      </Suspense>
    ),
  },
  economy: {
    title: "Ekonomi Özeti",
    category: "economy",
    component: (
      <Suspense fallback={<div className="h-32 animate-pulse bg-muted/40 rounded-lg" />}>
        <EconomyOverviewPanel />
      </Suspense>
    ),
  },
  tourism_general: {
    title: "Turizm Özeti",
    category: "tourism",
    component: (
      <Suspense fallback={<div className="h-32 animate-pulse bg-muted/40 rounded-lg" />}>
        <TourismMovementPanel />
      </Suspense>
    ),
  },
  metric_freshness: {
    title: "Metrik Tazeliği",
    category: "system",
    component: (
      <Suspense fallback={<div className="h-32 animate-pulse bg-muted/40 rounded-lg" />}>
        <MetricFreshnessPanel collapsible defaultOpen />
      </Suspense>
    ),
  },
};

const COLUMNS_STORAGE_KEY = "mugla_dashboard_columns_v8";

const sanitizeColumns = (raw: unknown): ColumnLayout => {
  if (!raw || typeof raw !== "object") return DEFAULT_COLUMNS;
  const candidate = raw as Partial<ColumnLayout>;
  const filterValid = (list: unknown): string[] =>
    Array.isArray(list) ? list.filter((id): id is string => typeof id === "string" && id in PANEL_REGISTRY) : [];
  const next: ColumnLayout = {
    col1: filterValid(candidate.col1),
    col2: filterValid(candidate.col2),
    col3: filterValid(candidate.col3),
  };
  const total = next.col1.length + next.col2.length + next.col3.length;
  return total === Object.keys(PANEL_REGISTRY).length ? next : DEFAULT_COLUMNS;
};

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

  // Non-authorized users requesting ?tab=protokol see the overview instead of a blank page.
  const effectiveTab = activeTab === "protokol" && !isAuthorized ? "genel" : activeTab;

  // Apple Stili Düzenleme Modu (Genel Bakış)
  const [isEditMode, setIsEditMode] = useState<boolean>(false);

  // Genel Bakış için 3 ana yönetici özeti kartı yerleşimi
  const [columns, setColumns] = useState<ColumnLayout>(() => {
    try {
      localStorage.removeItem("mugla_dashboard_columns_v7");
      const savedV8 = localStorage.getItem(COLUMNS_STORAGE_KEY);
      if (savedV8) return sanitizeColumns(JSON.parse(savedV8));
    } catch {}
    return DEFAULT_COLUMNS;
  });

  // Üst Sayaç Göstergeleri Sıralaması
  const [metricOrder, setMetricOrder] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem("mugla_metric_order_v3");
      if (saved) {
        const parsed: unknown = JSON.parse(saved);
        if (
          Array.isArray(parsed) &&
          parsed.length > 0 &&
          parsed.every((item): item is string => typeof item === "string")
        ) {
          return parsed;
        }
      }
    } catch {}
    return DEFAULT_METRIC_ORDER;
  });

  const [draggedWidget, setDraggedWidget] = useState<{
    fromCol: "col1" | "col2" | "col3";
    fromIdx: number;
    widgetId: string;
  } | null>(null);

  const [dragOverTarget, setDragOverTarget] = useState<{
    colKey: "col1" | "col2" | "col3";
    targetIdx: number;
  } | null>(null);

  const [draggedMetricIndex, setDraggedMetricIndex] = useState<number | null>(null);

  const saveColumns = (newCols: ColumnLayout) => {
    setColumns(newCols);
    try {
      localStorage.setItem(COLUMNS_STORAGE_KEY, JSON.stringify(newCols));
    } catch {}
  };

  const saveMetricOrder = (newOrder: string[]) => {
    setMetricOrder(newOrder);
    try {
      localStorage.setItem("mugla_metric_order_v3", JSON.stringify(newOrder));
    } catch {}
  };

  // Sütun içinde yukarı / aşağı taşıma
  const moveWithinCol = (colKey: "col1" | "col2" | "col3", index: number, delta: number) => {
    const list = [...columns[colKey]];
    const target = index + delta;
    if (target < 0 || target >= list.length) return;
    const [item] = list.splice(index, 1);
    list.splice(target, 0, item);
    saveColumns({ ...columns, [colKey]: list });
  };

  // Farklı bir sütuna taşıma
  const moveToCol = (fromCol: "col1" | "col2" | "col3", toCol: "col1" | "col2" | "col3", widgetId: string) => {
    if (fromCol === toCol) return;
    const fromList = columns[fromCol].filter(id => id !== widgetId);
    const toList = [...columns[toCol], widgetId];
    saveColumns({
      ...columns,
      [fromCol]: fromList,
      [toCol]: toList,
    });
  };

  // Sütunlar arası tek tıkla kaydırma (Mobil / Dokunmatik dostu)
  const shiftCol = (fromCol: "col1" | "col2" | "col3", direction: -1 | 1, widgetId: string) => {
    const colOrder: Array<"col1" | "col2" | "col3"> = ["col1", "col2", "col3"];
    const curIdx = colOrder.indexOf(fromCol);
    const targetIdx = curIdx + direction;
    if (targetIdx >= 0 && targetIdx < colOrder.length) {
      moveToCol(fromCol, colOrder[targetIdx], widgetId);
    }
  };

  // Genel Bakış düzenini varsayılana sıfırlama
  const resetToDefaultColumns = () => {
    saveColumns(DEFAULT_COLUMNS);
    saveMetricOrder(DEFAULT_METRIC_ORDER);
    setDragOverTarget(null);
    setDraggedWidget(null);
  };

  // Sürükle ve Bırak Olayları (Apple Stili Görsel Geri Bildirim)
  const handleWidgetDragStart = (
    e: React.DragEvent,
    fromCol: "col1" | "col2" | "col3",
    fromIdx: number,
    widgetId: string
  ) => {
    e.dataTransfer.setData("text/plain", JSON.stringify({ type: "widget", fromCol, fromIdx, widgetId }));
    e.dataTransfer.effectAllowed = "move";
    setDraggedWidget({ fromCol, fromIdx, widgetId });
  };

  const handleWidgetDragOver = (
    e: React.DragEvent,
    colKey: "col1" | "col2" | "col3",
    targetIdx: number
  ) => {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "move";
    if (dragOverTarget?.colKey !== colKey || dragOverTarget?.targetIdx !== targetIdx) {
      setDragOverTarget({ colKey, targetIdx });
    }
  };

  const handleWidgetDrop = (
    e: React.DragEvent,
    targetCol: "col1" | "col2" | "col3",
    targetIdx?: number
  ) => {
    e.preventDefault();
    e.stopPropagation();

    let dragData = draggedWidget;
    if (!dragData) {
      try {
        const raw = e.dataTransfer.getData("text/plain");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.type === "widget") dragData = parsed;
        }
      } catch {}
    }

    setDragOverTarget(null);
    if (!dragData) return;
    const { fromCol, fromIdx, widgetId } = dragData;

    if (fromCol === targetCol) {
      if (targetIdx === undefined || targetIdx === fromIdx) {
        setDraggedWidget(null);
        return;
      }
      const list = [...columns[fromCol]];
      const [item] = list.splice(fromIdx, 1);
      list.splice(targetIdx, 0, item);
      saveColumns({ ...columns, [fromCol]: list });
    } else {
      const fromList = columns[fromCol].filter((_, i) => i !== fromIdx);
      const toList = [...columns[targetCol]];
      const insertAt = targetIdx !== undefined ? targetIdx : toList.length;
      toList.splice(insertAt, 0, widgetId);
      saveColumns({
        ...columns,
        [fromCol]: fromList,
        [targetCol]: toList,
      });
    }

    setDraggedWidget(null);
  };

  // Üst gösterge sürükleme fonksiyonları
  const handleMetricDragStart = (e: React.DragEvent, index: number) => {
    e.dataTransfer.setData("text/plain", JSON.stringify({ type: "metric", index }));
    e.dataTransfer.effectAllowed = "move";
    setDraggedMetricIndex(index);
  };

  const handleMetricDrop = (e: React.DragEvent, targetIndex: number) => {
    e.preventDefault();
    e.stopPropagation();

    let fromIndex = draggedMetricIndex;
    if (fromIndex === null) {
      try {
        const raw = e.dataTransfer.getData("text/plain");
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed.type === "metric") fromIndex = parsed.index;
        }
      } catch {}
    }

    if (fromIndex === null || fromIndex === targetIndex) return;

    const newOrder = [...metricOrder];
    const [moved] = newOrder.splice(fromIndex!, 1);
    newOrder.splice(targetIndex, 0, moved);
    saveMetricOrder(newOrder);
    setDraggedMetricIndex(null);
  };

  const { data: weatherData } = useLiveData<any>("weather", { refetchInterval: 15 * 60 * 1000 });
  const { data: aqData } = useLiveData<any>("air_quality", { refetchInterval: 30 * 60 * 1000 });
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

  const isGenel = activeTab === "genel" || (activeTab === "diyagram" && !isAuthorized);

  // Bağımsız Gösterge Kutucuğu Render Fonksiyonu
  const renderWidget = (
    colKey: "col1" | "col2" | "col3",
    widgetId: string,
    idx: number,
    totalCount: number
  ) => {
    const panelDef = PANEL_REGISTRY[widgetId];
    if (!panelDef) return null;

    const isBeingDragged = draggedWidget?.widgetId === widgetId;
    const isTargetSlot = dragOverTarget?.colKey === colKey && dragOverTarget?.targetIdx === idx;

    return (
      <div key={widgetId} className="flex flex-col">
        {/* Apple Stili Sürükleme Hedefi Çizgisi / Yeri */}
        {isTargetSlot && !isBeingDragged && (
          <div className="h-10 border-2 border-dashed border-cyan-400/90 bg-cyan-500/15 rounded-lg flex items-center justify-center text-[10px] font-mono text-cyan-300 font-bold animate-pulse mb-2 shadow-sm">
            + {t("Buraya Yerleştir")} (#{idx + 1})
          </div>
        )}

        <div
          onDragOver={(e) => handleWidgetDragOver(e, colKey, idx)}
          onDrop={(e) => handleWidgetDrop(e, colKey, idx)}
          className={`group relative rounded-lg flex flex-col justify-between transition-all duration-200 ${
            isBeingDragged
              ? "opacity-35 scale-95 border border-dashed border-primary"
              : isEditMode
              ? "border border-primary/50 shadow-md ring-1 ring-primary/30 bg-card/85"
              : ""
          }`}
        >
          {/* Sürükle-bırak kontrol çubuğu yalnızca düzenleme modunda görünür (çift başlık gürültüsünü önler) */}
          {isEditMode && (
            <div
              draggable={true}
              onDragStart={(e) => handleWidgetDragStart(e, colKey, idx, widgetId)}
              className="flex items-center justify-between px-2.5 py-1.5 bg-secondary/60 hover:bg-secondary/90 border-b border-border/40 rounded-t-lg text-[10px] font-mono text-muted-foreground select-none cursor-grab active:cursor-grabbing transition-colors"
              title={t("Sürüklemek için bu başlıktan tutun", "Sürüklemek için bu başlıktan tutun")}
            >
              <span className="flex items-center gap-1.5 font-medium text-foreground/90">
                <span className="cursor-grab active:cursor-grabbing text-xs text-primary/80 hover:text-primary">⋮⋮</span>
                <span className="font-semibold">{t(panelDef.title)}</span>
              </span>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => shiftCol(colKey, -1, widgetId)}
                  disabled={colKey === "col1"}
                  aria-label={t("Sola / Önceki sütuna taşı")}
                  className="px-1 py-0.5 rounded hover:bg-background text-muted-foreground hover:text-foreground disabled:opacity-20 text-[9px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  title={t("Sola / Önceki sütuna taşı")}
                >
                  ◀
                </button>
                <button
                  type="button"
                  onClick={() => moveWithinCol(colKey, idx, -1)}
                  disabled={idx === 0}
                  aria-label={t("Yukarı taşı")}
                  className="px-1 py-0.5 rounded hover:bg-background text-muted-foreground hover:text-foreground disabled:opacity-20 text-[9px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  title={t("Yukarı taşı")}
                >
                  ▲
                </button>
                <button
                  type="button"
                  onClick={() => moveWithinCol(colKey, idx, 1)}
                  disabled={idx === totalCount - 1}
                  aria-label={t("Aşağı taşı")}
                  className="px-1 py-0.5 rounded hover:bg-background text-muted-foreground hover:text-foreground disabled:opacity-20 text-[9px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  title={t("Aşağı taşı")}
                >
                  ▼
                </button>
                <button
                  type="button"
                  onClick={() => shiftCol(colKey, 1, widgetId)}
                  disabled={colKey === "col3"}
                  aria-label={t("Sağa / Sonraki sütuna taşı")}
                  className="px-1 py-0.5 rounded hover:bg-background text-muted-foreground hover:text-foreground disabled:opacity-20 text-[9px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  title={t("Sağa / Sonraki sütuna taşı")}
                >
                  ▶
                </button>
                <select
                  value={colKey}
                  aria-label={t("Doğrudan sütun seç")}
                  onChange={(e) => moveToCol(colKey, e.target.value as "col1" | "col2" | "col3", widgetId)}
                  className="bg-background/90 border border-border/70 rounded px-1 py-0.5 text-[9px] text-foreground/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary cursor-pointer"
                  title={t("Doğrudan sütun seç")}
                >
                  <option value="col1">S.1</option>
                  <option value="col2">S.2</option>
                  <option value="col3">S.3</option>
                </select>
              </div>
            </div>
          )}

          <div className="flex-1">
            <SmartCard category={panelDef.category as any}>
              {panelDef.component}
            </SmartCard>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen w-full max-w-full min-w-0 overflow-x-clip bg-background scanline">
      <DashboardHeader
        activeTab={activeTab}
        onTabChange={setActiveTab}
        activeDistrict={activeDistrict}
        onDistrictChange={setActiveDistrict}
      />

      {/* M10: Earthquake banner — always visible above main content */}
      <EarthquakeAlertBanner />

      <main className="p-4 sm:p-5 max-w-[1680px] mx-auto">
        {/* Sade Üst Özet Çubuğu — her kutu doğrudan ilgili uzmanlık sekmesine yönlendirir.
          Genel Bakış'ta tam 8 kolonlu şerit; diğer sekmelerde mobil/horizontal kompakt. */}
        <div
          className={
            isGenel
              ? "grid grid-cols-4 sm:grid-cols-4 lg:grid-cols-8 gap-2.5 mb-5"
              : "flex gap-2 overflow-x-auto overscroll-x-contain snap-x snap-mandatory mb-5 pb-1 -mx-4 px-4"
          }
        >
          {metricOrder.map((key, index) => {
            const item = allMetricsMap[key];
            if (!item) return null;
            return (
              <div
                key={item.label}
                draggable={isEditMode}
                onDragStart={(e) => handleMetricDragStart(e, index)}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                }}
                onDrop={(e) => handleMetricDrop(e, index)}
                className={[
                  isEditMode ? "cursor-grab active:cursor-grabbing transition-transform hover:-translate-y-0.5" : "",
                  isGenel ? "" : "min-w-[104px] shrink-0 snap-start",
                ].filter(Boolean).join(" ")}
              >
                <SmartCard category={item.category as any}>
                  <button
                    type="button"
                    data-testid={`overview-metric-${item.label}`}
                    data-source-summary={item.sourceNote ? translate(item.sourceNote) : undefined}
                    aria-label={`${t(item.label)}: ${translate(item.value)}`}
                    onClick={() => {
                      if (!isEditMode) {
                        setActiveTab(item.targetTab);
                      }
                    }}
                    title={item.sourceNote ? `${t(item.label)} · ${translate(item.sourceNote)}` : `${t(item.label)}`}
                    className={`w-full bg-secondary/25 border border-border/50 rounded-lg px-2.5 py-2 text-center transition-colors ${
                      isEditMode
                        ? "cursor-grab"
                        : "cursor-pointer hover:border-primary/60 hover:bg-secondary/45 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    }`}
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
        </div>

        <div className="space-y-5">
          {/* Genel Bakış: Sade Şehir Özeti + 3 Sütunlu Ferah Özet Kartları */}
          {isGenel && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
                  {t("Genel Bakış")}
                </h2>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setIsEditMode(v => !v)}
                    className={`px-2.5 py-1 rounded text-[10px] font-mono transition-colors ${
                      isEditMode
                        ? "bg-primary text-primary-foreground font-semibold"
                        : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
                    }`}
                  >
                    {isEditMode ? t("Bitti (Koru)") : t("Düzeni Özelleştir")}
                  </button>
                  {isEditMode && (
                    <button
                      type="button"
                      onClick={resetToDefaultColumns}
                      className="px-2.5 py-1 rounded text-[10px] font-mono text-muted-foreground hover:text-foreground border border-border/60"
                    >
                      {t("Düzeni Sıfırla")}
                    </button>
                  )}
                </div>
              </div>
              <AISummaryCard type="pulse" />
              <div className="max-w-2xl">
                <NewsletterSignupWidget />
              </div>
            </div>
          )}

          {isGenel ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5 items-start">
              {/* SÜTUN 1 */}
              <div
                className="flex flex-col space-y-5 min-h-[240px]"
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                }}
                onDrop={(e) => handleWidgetDrop(e, "col1", columns.col1.length)}
              >
                {columns.col1.map((widgetId, idx) =>
                  renderWidget("col1", widgetId, idx, columns.col1.length)
                )}

                {columns.col1.length === 0 && (
                  <div className="flex-1 flex items-center justify-center p-6 border border-dashed border-border/40 rounded-lg text-xs text-muted-foreground">
                    {t("Göstergeyi buraya sürükleyin")}
                  </div>
                )}
              </div>

              {/* SÜTUN 2 */}
              <div
                className="flex flex-col space-y-5 min-h-[240px]"
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                }}
                onDrop={(e) => handleWidgetDrop(e, "col2", columns.col2.length)}
              >
                {columns.col2.map((widgetId, idx) =>
                  renderWidget("col2", widgetId, idx, columns.col2.length)
                )}

                {columns.col2.length === 0 && (
                  <div className="flex-1 flex items-center justify-center p-6 border border-dashed border-border/40 rounded-lg text-xs text-muted-foreground">
                    {t("Göstergeyi buraya sürükleyin")}
                  </div>
                )}
              </div>

              {/* SÜTUN 3 */}
              <div
                className="flex flex-col space-y-5 min-h-[240px]"
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = "move";
                }}
                onDrop={(e) => handleWidgetDrop(e, "col3", columns.col3.length)}
              >
                {columns.col3.map((widgetId, idx) =>
                  renderWidget("col3", widgetId, idx, columns.col3.length)
                )}

                {columns.col3.length === 0 && (
                  <div className="flex-1 flex items-center justify-center p-6 border border-dashed border-border/40 rounded-lg text-xs text-muted-foreground">
                    {t("Göstergeyi buraya sürükleyin")}
                  </div>
                )}
              </div>
            </div>
          ) : (activeTab === "diyagram" && isAuthorized) ? (
            <div className="space-y-5">
              <Suspense fallback={<div className="h-64 animate-pulse bg-muted/40 rounded-lg" />}>
                <InvestigationHub />
              </Suspense>
            </div>
          ) : (effectiveTab === "protokol" && isAuthorized) ? (
            <div className="space-y-5">
              <Suspense fallback={<div className="h-64 animate-pulse bg-muted/40 rounded-lg" />}>
                <SmartCard category="protocol">
                  <ProtocolSection />
                </SmartCard>
              </Suspense>
            </div>
          ) : (
            (() => {
              const content = getTwoColumnTabContent(activeTab as Exclude<DashboardTab, "genel" | "protokol" | "diyagram">);
              return (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
                  <div className="flex flex-col space-y-5">
                    {content.col1.map((node, i) => (
                      <div key={i}>{node}</div>
                    ))}
                  </div>
                  <div className="flex flex-col space-y-5">
                    {content.col2.map((node, i) => (
                      <div key={i}>{node}</div>
                    ))}
                  </div>
                </div>
              );
            })()
          )}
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
