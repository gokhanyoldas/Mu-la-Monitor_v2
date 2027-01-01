import { useState, useEffect, useCallback } from "react";
import { Database, Server, Zap, Activity, TrendingUp, AlertTriangle, CheckCircle2, Loader2, Users } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { supabase } from "@/integrations/supabase/client";

export interface SystemMetric {
  label: string;
  value: string | number;
  status: "healthy" | "warning" | "critical" | "unknown";
  icon: React.ReactNode;
  description: string;
}

export function AdminMetricsPanel() {
  const { lang, t } = useTranslation();
  const [metrics, setMetrics] = useState<SystemMetric[]>([]);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const fetchMetrics = useCallback(async () => {
    setLoading(true);
    try {
      const now = new Date();
      const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
      const oneDayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);

      // Fetch various metrics in parallel
      const [
        socialPostsCount,
        socialPostsLastHour,
        alertEventsCount,
        alertEventsCritical,
        aiSummariesCount,
        liveDataCacheCount,
        protocolMembersCount,
        edgeFunctionHealth,
      ] = await Promise.allSettled([
        supabase.from("social_posts").select("id", { count: "exact", head: true }),
        supabase.from("social_posts").select("id", { count: "exact", head: true }).gte("collected_at", oneHourAgo.toISOString()),
        supabase.from("alert_events").select("id", { count: "exact", head: true }),
        supabase.from("alert_events").select("id", { count: "exact", head: true }).eq("severity", "critical"),
        supabase.from("ai_summaries").select("id", { count: "exact", head: true }),
        supabase.from("live_data_cache").select("id", { count: "exact", head: true }),
        supabase.from("protocol_members").select("id", { count: "exact", head: true }),
        checkEdgeFunctionsHealth(),
      ]);

      const getCount = (result: PromiseSettledResult<any>) => 
        result.status === "fulfilled" && result.value.count !== null ? result.value.count : 0;

      const newMetrics: SystemMetric[] = [
        {
          label: t("Sosyal İçerik (Toplam)"),
          value: getCount(socialPostsCount),
          status: getCount(socialPostsCount) > 0 ? "healthy" : "warning",
          icon: <Database className="w-5 h-5" />,
          description: t("social_posts tablosundaki toplam kayıt"),
        },
        {
          label: t("Sosyal İçerik (1 Saat)"),
          value: getCount(socialPostsLastHour),
          status: getCount(socialPostsLastHour) > 0 ? "healthy" : "warning",
          icon: <Activity className="w-5 h-5" />,
          description: t("Son 1 saatte toplanan yeni içerik"),
        },
        {
          label: t("Uyarı Olayları"),
          value: getCount(alertEventsCount),
          status: getCount(alertEventsCritical) > 0 ? "critical" : "healthy",
          icon: <AlertTriangle className="w-5 h-5" />,
          description: `${getCount(alertEventsCritical)} ${t("kritik")}`,
        },
        {
          label: t("AI Özetleri"),
          value: getCount(aiSummariesCount),
          status: getCount(aiSummariesCount) > 0 ? "healthy" : "unknown",
          icon: <Zap className="w-5 h-5" />,
          description: t("Gemini 3.5-flash-lite üretimleri"),
        },
        {
          label: t("Canlı Veri Önbelleği"),
          value: getCount(liveDataCacheCount),
          status: getCount(liveDataCacheCount) > 10 ? "healthy" : "warning",
          icon: <Server className="w-5 h-5" />,
          description: t("Aktif veri snapshot sayısı"),
        },
        {
          label: t("Protokol Üyeleri"),
          value: getCount(protocolMembersCount),
          status: getCount(protocolMembersCount) > 400 ? "healthy" : "warning",
          icon: <Users className="w-5 h-5" />,
          description: t("Valilik protokol listesi"),
        },
        {
          label: t("Edge Function Sağlığı"),
          value: `${edgeFunctionHealth.status === "fulfilled" ? edgeFunctionHealth.value.healthy : 0}/${edgeFunctionHealth.status === "fulfilled" ? edgeFunctionHealth.value.total : 0}`,
          status: edgeFunctionHealth.status === "fulfilled" && edgeFunctionHealth.value.healthy === edgeFunctionHealth.value.total ? "healthy" : "warning",
          icon: <CheckCircle2 className="w-5 h-5" />,
          description: `${edgeFunctionHealth.status === "fulfilled" ? edgeFunctionHealth.value.unhealthy : 0} ${t("arızalı")}`,
        },
      ];

      setMetrics(newMetrics);
      setLastUpdated(now);
    } catch (error) {
      console.error("Admin metrics fetch error:", error);
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    fetchMetrics();
    const interval = setInterval(fetchMetrics, 5 * 60 * 1000); // Refresh every 5 minutes
    return () => clearInterval(interval);
  }, [fetchMetrics]);

  const getStatusColor = (status: SystemMetric["status"]) => {
    switch (status) {
      case "healthy": return "text-success border-success/30 bg-success/10";
      case "warning": return "text-warning border-warning/30 bg-warning/10";
      case "critical": return "text-destructive border-destructive/30 bg-destructive/10";
      default: return "text-muted-foreground border-border/30 bg-muted/10";
    }
  };

  const getStatusLabel = (status: SystemMetric["status"]) => {
    switch (status) {
      case "healthy": return t("Sağlıklı");
      case "warning": return t("Uyarı");
      case "critical": return t("Kritik");
      default: return t("Bilinmiyor");
    }
  };

  if (loading && metrics.length === 0) {
    return (
      <div className="h-64 animate-pulse bg-muted/40 rounded-lg" />
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
          {t("Sistem Metrikleri")}
        </h3>
        {lastUpdated && (
          <span className="text-[8px] font-mono text-muted-foreground/60 flex items-center gap-1">
            <Loader2 className="w-3 h-3 animate-spin text-primary" />
            {t("Son güncelleme")}: {lastUpdated.toLocaleTimeString(lang === "en" ? "en-US" : "tr-TR")}
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {metrics.map((metric, index) => (
          <div
            key={index}
            className={`p-3 rounded-lg border ${getStatusColor(metric.status)} transition-all hover:shadow-md`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className={`p-1.5 rounded ${getStatusColor(metric.status).replace("text-", "bg-").replace("border-", "").replace("bg-", "")}`.replace("bg-muted/10", "bg-muted/20")}>
                  {metric.icon}
                </div>
                <div>
                  <p className="text-[9px] font-mono text-muted-foreground">{metric.label}</p>
                  <p className="text-lg font-mono font-bold tabular-nums-stat text-foreground">{metric.value}</p>
                </div>
              </div>
              <span className={`text-[8px] font-mono px-1.5 py-0.5 rounded ${getStatusColor(metric.status)}`}>
                {getStatusLabel(metric.status)}
              </span>
            </div>
            <p className="text-[8px] font-mono text-muted-foreground/70 mt-2">{metric.description}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

async function checkEdgeFunctionsHealth(): Promise<{ healthy: number; unhealthy: number; total: number }> {
  const functions = [
    "news-scrape",
    "spike-scan",
    "executive-report",
    "protocol-scrape",
    "data-scrape",
    "reference-data",
    "city-briefing",
    "tourism-data-checker",
    "transport-scrape",
    "traffic-teyit",
    "job-worker",
    "social-analyze",
  ];

  let healthy = 0;
  for (const fn of functions) {
    try {
      const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${fn}`, {
        method: "HEAD",
        headers: { "apikey": import.meta.env.VITE_SUPABASE_ANON_KEY },
      });
      if (response.ok || response.status === 401 || response.status === 403) {
        healthy++;
      }
    } catch {
      // Function unreachable
    }
  }
  return { healthy, unhealthy: functions.length - healthy, total: functions.length };
}