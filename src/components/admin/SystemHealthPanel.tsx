import { useState, useEffect, useCallback } from "react";
import { Server, Database, Zap, Wifi, HardDrive, Cpu, CheckCircle2, AlertCircle, XCircle, Loader2, RefreshCw, Globe, Shield } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { supabase } from "@/integrations/supabase/client";

interface HealthCheck {
  name: string;
  category: "database" | "edge-functions" | "realtime" | "storage" | "auth" | "external";
  status: "healthy" | "degraded" | "down" | "checking";
  latency?: number;
  lastCheck: Date;
  details?: string;
}

export function SystemHealthPanel() {
  const { lang, t } = useTranslation();
  const [checks, setChecks] = useState<HealthCheck[]>([]);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(true);

  const runHealthChecks = useCallback(async () => {
    const newChecks: HealthCheck[] = [];
    const now = new Date();

    // Database connectivity
    const dbStart = Date.now();
    try {
      const { error } = await supabase.from("social_posts").select("id").limit(1);
      newChecks.push({
        name: t("PostgreSQL Bağlantısı"),
        category: "database",
        status: error ? "down" : "healthy",
        latency: Date.now() - dbStart,
        lastCheck: now,
        details: error ? error.message : t("Bağlantı başarılı"),
      });
    } catch {
      newChecks.push({
        name: t("PostgreSQL Bağlantısı"),
        category: "database",
        status: "down",
        latency: Date.now() - dbStart,
        lastCheck: now,
        details: t("Bağlantı hatası"),
      });
    }

    // Realtime subscription
    const rtStart = Date.now();
    try {
      const channel = supabase.channel("health-check");
      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Timeout")), 5000);
        channel.subscribe((status) => {
          if (status === "SUBSCRIBED") {
            clearTimeout(timeout);
            channel.unsubscribe();
            resolve();
          } else if (status === "CHANNEL_ERROR") {
            clearTimeout(timeout);
            reject(new Error("Realtime error"));
          }
        });
      });
      newChecks.push({
        name: t("Realtime Aboneliği"),
        category: "realtime",
        status: "healthy",
        latency: Date.now() - rtStart,
        lastCheck: now,
        details: t("WebSocket bağlantısı aktif"),
      });
    } catch {
      newChecks.push({
        name: t("Realtime Aboneliği"),
        category: "realtime",
        status: "degraded",
        latency: Date.now() - rtStart,
        lastCheck: now,
        details: t("WebSocket bağlantı sorunu"),
      });
    }

    // Edge Functions
    const edgeFunctions = [
      { name: "news-scrape", label: t("Haber Toplama") },
      { name: "spike-scan", label: t("Anomali Tarama") },
      { name: "executive-report", label: t("Yönetici Raporu") },
      { name: "protocol-scrape", label: t("Protokol İzleme") },
      { name: "traffic-teyit", label: t("Trafik Doğrulama") },
      { name: "job-worker", label: t("İş Kuyruğu") },
    ];

    for (const fn of edgeFunctions) {
      const fnStart = Date.now();
      try {
        const response = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/${fn.name}`, {
          method: "HEAD",
          headers: { "apikey": import.meta.env.VITE_SUPABASE_ANON_KEY },
        });
        newChecks.push({
          name: fn.label,
          category: "edge-functions",
          status: response.ok || response.status === 401 || response.status === 403 ? "healthy" : "degraded",
          latency: Date.now() - fnStart,
          lastCheck: now,
          details: `HTTP ${response.status}`,
        });
      } catch {
        newChecks.push({
          name: fn.label,
          category: "edge-functions",
          status: "down",
          latency: Date.now() - fnStart,
          lastCheck: now,
          details: t("Erişilemiyor"),
        });
      }
    }

    // Auth service
    const authStart = Date.now();
    try {
      const { data, error } = await supabase.auth.getSession();
      newChecks.push({
        name: t("Auth Servisi"),
        category: "auth",
        status: error ? "degraded" : "healthy",
        latency: Date.now() - authStart,
        lastCheck: now,
        details: data.session ? t("Oturum aktif") : t("Misafir modu"),
      });
    } catch {
      newChecks.push({
        name: t("Auth Servisi"),
        category: "auth",
        status: "down",
        latency: Date.now() - authStart,
        lastCheck: now,
        details: t("Auth servisine erişilemiyor"),
      });
    }

    // External APIs
    const externalApis = [
      { name: t("Open-Meteo"), url: "https://api.open-meteo.com/v1/forecast?latitude=37.2&longitude=28.3&current_weather=true" },
      { name: t("TomTom Trafik"), url: "https://api.tomtom.com/traffic/services/4/flowSegmentData/relative0/10/json?point=37.2,28.3" },
    ];

    for (const api of externalApis) {
      const apiStart = Date.now();
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        const response = await fetch(api.url, { signal: controller.signal });
        clearTimeout(timeout);
        newChecks.push({
          name: api.name,
          category: "external",
          status: response.ok ? "healthy" : "degraded",
          latency: Date.now() - apiStart,
          lastCheck: now,
          details: `HTTP ${response.status}`,
        });
      } catch {
        newChecks.push({
          name: api.name,
          category: "external",
          status: "down",
          latency: Date.now() - apiStart,
          lastCheck: now,
          details: t("Erişilemiyor / Timeout"),
        });
      }
    }

    setChecks(newChecks);
    setLoading(false);
  }, [t]);

  useEffect(() => {
    runHealthChecks();
    if (autoRefresh) {
      const interval = setInterval(runHealthChecks, 60 * 1000);
      return () => clearInterval(interval);
    }
  }, [autoRefresh, runHealthChecks]);

  const getStatusIcon = (status: HealthCheck["status"]) => {
    switch (status) {
      case "healthy": return <CheckCircle2 className="w-4 h-4 text-success" />;
      case "degraded": return <AlertCircle className="w-4 h-4 text-warning" />;
      case "down": return <XCircle className="w-4 h-4 text-destructive" />;
      default: return <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />;
    }
  };

  const getStatusLabel = (status: HealthCheck["status"]) => {
    switch (status) {
      case "healthy": return t("Sağlıklı");
      case "degraded": return t("Bozulmuş");
      case "down": return t("Çökmüş");
      default: return t("Kontrol Ediliyor");
    }
  };

  const getCategoryIcon = (category: HealthCheck["category"]) => {
    switch (category) {
      case "database": return <Database className="w-4 h-4" />;
      case "edge-functions": return <Zap className="w-4 h-4" />;
      case "realtime": return <Wifi className="w-4 h-4" />;
      case "auth": return <Shield className="w-4 h-4" />;
      case "external": return <Globe className="w-4 h-4" />;
      default: return <Server className="w-4 h-4" />;
    }
  };

  const categories = ["database", "edge-functions", "realtime", "auth", "external"] as const;

  if (loading && checks.length === 0) {
    return (
      <div className="h-80 animate-pulse bg-muted/40 rounded-lg" />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
          {t("Sistem Sağlığı Kontrolleri")}
        </h3>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[9px] font-mono text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="w-3 h-3 rounded border-border text-primary focus:ring-primary"
            />
            {t("Oto Yenile (60sn)")}
          </label>
          <button
            onClick={runHealthChecks}
            disabled={loading}
            className="text-[9px] font-mono px-2 py-1 rounded border border-border/30 hover:bg-muted/40 flex items-center gap-1"
          >
            <RefreshCw className={`w-3 h-3 ${loading ? "animate-spin" : ""}`} />
            {t("Yenile")}
          </button>
        </div>
      </div>

      <div className="space-y-3">
        {categories.map((category) => {
          const categoryChecks = checks.filter((c) => c.category === category);
          if (categoryChecks.length === 0) return null;

          return (
            <div key={category} className="rounded-lg border border-border/50 bg-card/50 overflow-hidden">
              <div className="px-3 py-2 bg-muted/30 border-b border-border/30 flex items-center gap-2">
                {getCategoryIcon(category)}
                <span className="text-[9px] font-mono font-semibold text-muted-foreground uppercase">
                  {t(category.charAt(0).toUpperCase() + category.slice(1))}
                </span>
                <span className="text-[8px] font-mono text-muted-foreground/60 ml-auto">
                  {categoryChecks.filter((c) => c.status === "healthy").length} / {categoryChecks.length} {t("sağlıklı")}
                </span>
              </div>
              <div className="divide-y divide-border/30">
                {categoryChecks.map((check, index) => (
                  <div key={index} className="px-3 py-2.5 flex items-center justify-between gap-3 hover:bg-muted/30 transition-colors">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      {getStatusIcon(check.status)}
                      <div className="min-w-0">
                        <p className="text-[10px] font-mono text-foreground truncate">{check.name}</p>
                        {check.details && (
                          <p className="text-[8px] font-mono text-muted-foreground/60 truncate">{check.details}</p>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-right">
                      <span className={`text-[8px] font-mono px-1.5 py-0.5 rounded ${
                        check.status === "healthy" ? "bg-success/10 text-success border border-success/20" :
                        check.status === "degraded" ? "bg-warning/10 text-warning border border-warning/20" :
                        check.status === "down" ? "bg-destructive/10 text-destructive border border-destructive/20" :
                        "bg-muted/10 text-muted-foreground border border-border/20"
                      }`}>
                        {getStatusLabel(check.status)}
                      </span>
                      {check.latency && (
                        <span className="text-[8px] font-mono text-muted-foreground/60 tabular-nums">
                          {check.latency}ms
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}