import React, { useState, Suspense } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Home, Settings, Users, BarChart3, Shield, Database, Bell, RefreshCw } from "lucide-react";
import { DashboardHeader, type DashboardTab } from "@/components/dashboard/DashboardHeader";
import { DashboardPanel } from "@/components/dashboard/DashboardPanel";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/hooks/useTranslation";
import { SmartCard } from "@/components/intelligence/SmartCard";
import { formatCompact, formatNumber } from "@/lib/format";
import { Button } from "@/components/ui/button";
import { AISummaryCard } from "@/components/AISummaryCard";
import { RealtimeAlertBanner } from "@/components/RealtimeAlertBanner";
import { useLiveData } from "@/hooks/useLiveData";
import { supabase } from "@/integrations/supabase/client";
import { CityMap } from "@/components/map/CityMap";

// Lazy-loaded admin-specific panels
const AdminMetricsPanel = React.lazy(
  () => import("@/components/admin/AdminMetricsPanel").then((m) => ({ default: m.AdminMetricsPanel }))
);
const MetricFreshnessPanel = React.lazy(
  () => import("@/components/dashboard/sections/MetricFreshnessPanel").then((m) => ({ default: m.MetricFreshnessPanel }))
);
const SystemHealthPanel = React.lazy(
  () => import("@/components/admin/SystemHealthPanel").then((m) => ({ default: m.SystemHealthPanel }))
);
const UserManagementPanel = React.lazy(
  () => import("@/components/admin/UserManagementPanel").then((m) => ({ default: m.UserManagementPanel }))
);
const DataQualityAdminPanel = React.lazy(
  () => import("@/components/admin/DataQualityAdminPanel").then((m) => ({ default: m.DataQualityAdminPanel }))
);
const AlertRulesPanel = React.lazy(
  () => import("@/components/admin/AlertRulesPanel").then((m) => ({ default: m.AlertRulesPanel }))
);

// Static string literals only: Vite/Rollup cannot bundle dynamic-import
// calls built from variables/template literals, so each lazy module below
// must be written as a plain literal (see tabContent.tsx).
const TrafficDensityMap = React.lazy(
  () => import("../../components/dashboard/sections/TrafficDensityMap").then((m) => ({ default: m.TrafficDensityMap }))
);
const InfrastructureProjectsPanel = React.lazy(
  () => import("../../components/dashboard/sections/TransportSection").then((m) => ({ default: m.InfrastructureProjectsPanel }))
);
const FlightTrackerSection = React.lazy(
  () => import("../../components/dashboard/sections/FlightTrackerSection").then((m) => ({ default: m.FlightTrackerSection }))
);
const SocialIntelSection = React.lazy(
  () => import("../../components/dashboard/sections/SocialIntelSection").then((m) => ({ default: m.SocialIntelSection }))
);
const TrendTopicsSection = React.lazy(
  () => import("../../components/dashboard/sections/TrendTopicsSection").then((m) => ({ default: m.TrendTopicsSection }))
);
const EconomyOverviewPanel = React.lazy(
  () => import("../../components/dashboard/sections/EconomySection").then((m) => ({ default: m.EconomyOverviewPanel }))
);
const WaterDamsPanel = React.lazy(
  () => import("../../components/dashboard/sections/EnvironmentSection").then((m) => ({ default: m.WaterDamsPanel }))
);

export default function ManagementDashboard() {
  const { lang, t } = useTranslation();
  const { signOut, role, isAdmin } = useAuth();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<"genel" | "sistem" | "veri" | "kullanicilar" | "uyarilar" | "analiz">("genel");

  const { data: weatherData } = useLiveData<any>("weather", { refetchInterval: 15 * 60 * 1000 });
  const { data: aqData } = useLiveData<any>("air_quality", { refetchInterval: 30 * 60 * 1000 });
  const { data: demoData } = useLiveData<any>("demographics", { refetchInterval: 24 * 60 * 60 * 1000 });

  const handleSignOut = async () => {
    await signOut();
    navigate("/");
  };

  const adminTabs = [
    { value: "genel", label: "Genel Bakış", icon: Home },
    { value: "sistem", label: "Sistem Sağlığı", icon: Database },
    { value: "veri", label: "Veri Kalitesi", icon: BarChart3 },
    { value: "uyarilar", label: "Uyarı Kuralları", icon: Bell },
    { value: "analiz", label: "Derin Analiz", icon: Shield },
    ...(isAdmin ? [{ value: "kullanicilar", label: "Kullanıcı Yönetimi", icon: Users }] : []),
  ];

  return (
    <div className="min-h-screen bg-background scanline">
      {/* Admin Header with role badge and citizen view link */}
      <header className="border-b border-border bg-secondary/20 backdrop-blur-sm sticky top-0 z-50">
        <div className="flex items-center justify-between gap-2 px-3 sm:px-4 py-2">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-destructive/20 border border-destructive/30 flex items-center justify-center shrink-0">
                <span className="text-destructive font-mono font-bold text-xs sm:text-sm">Y</span>
              </div>
              <div className="min-w-0">
                <h1 className="font-mono text-xs sm:text-sm font-bold tracking-wider whitespace-nowrap">
                  <span className="text-destructive">YÖNETİM</span>
                  <span className="text-muted-foreground ml-1 sm:ml-1.5">PANELİ</span>
                </h1>
                <p className="text-[8px] sm:text-[9px] font-mono text-muted-foreground tracking-widest uppercase hidden lg:block truncate">
                  {t("Kurumsal İstihbarat ve Yönetim")}
                </p>
              </div>
            </div>
            <span className="hidden xl:inline-flex items-center gap-1 px-2 py-0.5 rounded text-[9px] font-mono bg-destructive/10 text-destructive border border-destructive/20">
              {role === "admin" ? "YÖNETİCİ" : "ANALİST"}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate("/")}
              className="gap-1.5 text-[10px] font-mono px-2.5 py-1.5 border border-primary/30 bg-primary/10 text-primary hover:bg-primary/20"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t("Vatandaş Görünümü")}</span>
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={handleSignOut}
              className="gap-1.5 text-[10px] font-mono px-2.5 py-1.5"
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{t("Çıkış Yap")}</span>
            </Button>
          </div>
        </div>

        {/* Admin Tab Navigation */}
        <nav
          aria-label={t("Yönetim paneli sekmeleri")}
          className="flex items-center gap-1 px-2 sm:px-4 py-1.5 overflow-x-auto scrollbar-hide border-t border-border/50"
        >
          {adminTabs.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.value}
                type="button"
                onClick={() => setActiveTab(tab.value as typeof activeTab)}
                aria-current={activeTab === tab.value ? "page" : undefined}
                className={`flex items-center gap-1.5 text-[10px] font-mono px-2.5 sm:px-3 py-1 rounded whitespace-nowrap transition-colors flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  activeTab === tab.value
                    ? "bg-destructive/20 text-destructive border border-destructive/30"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
                }`}
              >
                <Icon size={9} />
                {t(tab.label)}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="p-4 sm:p-5 max-w-[1680px] mx-auto">
        {/* Real-time alerts for admin */}
        <RealtimeAlertBanner />

        {/* Genel Bakış - Admin Enhanced Version */}
        {activeTab === "genel" && (
          <div className="space-y-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
                {t("Genel Bakış")}
              </h2>
              <div className="flex items-center gap-2">
                <span className="text-[9px] font-mono text-muted-foreground hidden sm:inline-flex items-center gap-1">
                  <RefreshCw className="w-3 h-3 animate-spin text-primary" />
                  {t("Canlı Veri")}
                </span>
              </div>
            </div>

            {/* AI Executive Summary for admins */}
            <AISummaryCard type="daily" />

            {/* Key Metrics Row - Admin Enhanced */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
              <SmartCard category="demographics">
                <div className="p-3">
                  <div className="text-[9px] font-mono text-muted-foreground">{t("NÜFUS")}</div>
                  <div className="text-2xl font-mono font-bold tabular-nums-stat text-foreground mt-1">
                    {demoData?.population != null
                      ? formatNumber(demoData.population, lang)
                      : formatCompact(1_070_000, lang)}
                  </div>
                  <div className="text-[8px] font-mono text-muted-foreground/60 mt-1">{t("TÜİK 2024 ADNKS")}</div>
                </div>
              </SmartCard>
              <SmartCard category="weather">
                <div className="p-3">
                  <div className="text-[9px] font-mono text-muted-foreground">{t("HAVA")}</div>
                  <div className="text-2xl font-mono font-bold tabular-nums-stat text-foreground mt-1">
                    {weatherData?.temperature !== undefined && weatherData?.temperature !== null
                      ? `${weatherData.temperature}°C`
                      : "—"}
                  </div>
                  <div className="text-[8px] font-mono text-muted-foreground/60 mt-1">{t("Open-Meteo Canlı")}</div>
                </div>
              </SmartCard>
              <SmartCard category="air_quality">
                <div className="p-3">
                  <div className="text-[9px] font-mono text-muted-foreground">{t("AQI")}</div>
                  <div className="text-2xl font-mono font-bold tabular-nums-stat text-warning mt-1">
                    {aqData?.aqi ?? "—"}
                  </div>
                  <div className="text-[8px] font-mono text-muted-foreground/60 mt-1">{t("Open-Meteo Canlı")}</div>
                </div>
              </SmartCard>
              <SmartCard category="tourism">
                <div className="p-3">
                  <div className="text-[9px] font-mono text-muted-foreground">{t("TURİST/YIL")}</div>
                  <div className="text-2xl font-mono font-bold tabular-nums-stat text-accent mt-1">4.2M</div>
                  <div className="text-[8px] font-mono text-muted-foreground/60 mt-1">{t("2025/Ç2 Ön Veri")}</div>
                </div>
              </SmartCard>
              <SmartCard category="economy">
                <div className="p-3">
                  <div className="text-[9px] font-mono text-muted-foreground">{t("İŞSİZLİK")}</div>
                  <div className="text-2xl font-mono font-bold tabular-nums-stat text-warning mt-1">%9.8</div>
                  <div className="text-[8px] font-mono text-muted-foreground/60 mt-1">{t("TÜİK 2024/Ç4")}</div>
                </div>
              </SmartCard>
              <SmartCard category="dams">
                <div className="p-3">
                  <div className="text-[9px] font-mono text-muted-foreground">{t("BARAJ ORT.")}</div>
                  <div className="text-2xl font-mono font-bold tabular-nums-stat text-warning mt-1">%42</div>
                  <div className="text-[8px] font-mono text-muted-foreground/60 mt-1">{t("8 Baraj · DSİ/MUSKİ")}</div>
                </div>
              </SmartCard>
            </div>

            {/* Admin-specific operational panels */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              <div className="flex flex-col space-y-5">
                <Suspense fallback={<div className="h-64 animate-pulse bg-muted/40 rounded-lg" />}>
                  <MetricFreshnessPanel collapsible defaultOpen={false} />
                </Suspense>
                <Suspense fallback={<div className="h-64 animate-pulse bg-muted/40 rounded-lg" />}>
                  <AdminMetricsPanel />
                </Suspense>
                <Suspense fallback={<div className="h-64 animate-pulse bg-muted/40 rounded-lg" />}>
                  <DashboardPanel title={t("Trafik Yoğunluk Haritası")} subtitle={t("TomTom Canlı · 13 İlçe")}>
                    <TrafficDensityMap />
                  </DashboardPanel>
                </Suspense>
                <Suspense fallback={<div className="h-80 animate-pulse bg-muted/40 rounded-lg" />}>
                  <DashboardPanel
                    title={t("Şehir Haritası (Kurumsal)")}
                    subtitle={t("13 İlçe · Dark Tactical · Leaflet")}
                  >
                    <CityMap variant="institutional" height="520px" syncStore={true} />
                  </DashboardPanel>
                </Suspense>
              </div>
              <div className="flex flex-col space-y-5">
                <Suspense fallback={<div className="h-64 animate-pulse bg-muted/40 rounded-lg" />}>
                  <DashboardPanel title={t("Altyapı Projeleri")} subtitle={t("14 Proje · Haber Takibi")}>
                    <InfrastructureProjectsPanel />
                  </DashboardPanel>
                </Suspense>
                <Suspense fallback={<div className="h-64 animate-pulse bg-muted/40 rounded-lg" />}>
                  <DashboardPanel title={t("Uçuş Takibi")} subtitle={t("ADS-B · DLM/BJV")}>
                    <FlightTrackerSection />
                  </DashboardPanel>
                </Suspense>
              </div>
            </div>
          </div>
        )}

        {/* Sistem Sağlığı */}
        {activeTab === "sistem" && (
          <div className="space-y-5">
            <h2 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
              {t("Sistem Sağlığı ve Performans")}
            </h2>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              <Suspense fallback={<div className="h-80 animate-pulse bg-muted/40 rounded-lg" />}>
                <SystemHealthPanel />
              </Suspense>
              <Suspense fallback={<div className="h-80 animate-pulse bg-muted/40 rounded-lg" />}>
                <DashboardPanel title={t("Sosyal İstihbarat Akışı")} subtitle={t("Gerçek Zamanlı")}>
                  <SocialIntelSection />
                </DashboardPanel>
              </Suspense>
            </div>
          </div>
        )}

        {/* Veri Kalitesi */}
        {activeTab === "veri" && (
          <div className="space-y-5">
            <h2 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
              {t("Veri Kalitesi ve Doğrulama")}
            </h2>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              <Suspense fallback={<div className="h-80 animate-pulse bg-muted/40 rounded-lg" />}>
                <DataQualityAdminPanel />
              </Suspense>
              <Suspense fallback={<div className="h-80 animate-pulse bg-muted/40 rounded-lg" />}>
                <DashboardPanel title={t("Ekonomi Verileri")} subtitle={t("Resmi Referanslar")}>
                  <EconomyOverviewPanel />
                </DashboardPanel>
              </Suspense>
            </div>
          </div>
        )}

        {/* Uyarı Kuralları */}
        {activeTab === "uyarilar" && (
          <div className="space-y-5">
            <h2 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
              {t("Uyarı Kuralları ve Eşikler")}
            </h2>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              <Suspense fallback={<div className="h-80 animate-pulse bg-muted/40 rounded-lg" />}>
                <AlertRulesPanel />
              </Suspense>
              <Suspense fallback={<div className="h-80 animate-pulse bg-muted/40 rounded-lg" />}>
                <DashboardPanel title={t("Baraj ve Su Verileri")} subtitle={t("Kritik Eşik İzleme")}>
                  <WaterDamsPanel />
                </DashboardPanel>
              </Suspense>
            </div>
          </div>
        )}

        {/* Derin Analiz */}
        {activeTab === "analiz" && (
          <div className="space-y-5">
            <h2 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
              {t("Derin Analiz ve Trendler")}
            </h2>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
              <Suspense fallback={<div className="h-80 animate-pulse bg-muted/40 rounded-lg" />}>
                <DashboardPanel title={t("Sosyal Trend Analizi")} subtitle={t("AI Destekli")}>
                  <TrendTopicsSection />
                </DashboardPanel>
              </Suspense>
              <Suspense fallback={<div className="h-80 animate-pulse bg-muted/40 rounded-lg" />}>
                <DashboardPanel title={t("Ekonomik Göstergeler")} subtitle={t("Detaylı Kırılım")}>
                  <EconomyOverviewPanel />
                </DashboardPanel>
              </Suspense>
            </div>
          </div>
        )}

        {/* Kullanıcı Yönetimi - Admin Only */}
        {activeTab === "kullanicilar" && isAdmin && (
          <div className="space-y-5">
            <h2 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
              {t("Kullanıcı Yönetimi")}
            </h2>
            <Suspense fallback={<div className="h-80 animate-pulse bg-muted/40 rounded-lg" />}>
              <UserManagementPanel />
            </Suspense>
          </div>
        )}

        {/* Footer */}
        <footer className="mt-8 pt-4 pb-3 border-t border-border/40 flex flex-wrap items-center justify-between gap-2 text-[11px] font-sans text-muted-foreground">
          <span>{t("Muğla Monitör · Yönetim Paneli · ")}<span className="text-destructive">{role === "admin" ? "YÖNETİCİ" : "ANALİST"}</span></span>
          <div className="flex items-center gap-4">
            <a
              href="https://t.me/muglamonitor"
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] text-primary/90 hover:text-primary underline-offset-4 hover:underline transition-colors"
            >
              Telegram Bülteni
            </a>
          </div>
        </footer>
      </main>
    </div>
  );
}
