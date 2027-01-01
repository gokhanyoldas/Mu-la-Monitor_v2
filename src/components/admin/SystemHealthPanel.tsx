import { useState, useEffect, useCallback } from "react";
import { Server, Database, Zap, Wifi, CheckCircle2, AlertCircle, XCircle, Loader2, RefreshCw, Globe, Shield } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { supabase } from "@/integrations/supabase/client";
import type { Database as SupabaseDatabase } from "@/integrations/supabase/types";

type HealthStatus = "healthy" | "degraded" | "down" | "checking";

interface HealthCheck {
  name: string;
  category: "database" | "edge-functions" | "realtime" | "storage" | "auth" | "external";
  status: HealthStatus;
  latency?: number;
  lastCheck: Date;
  details?: string;
}

// ─────────────────────────────────────────────────────────────
// TomTom Trafik — checked through the app's own server proxy
// (/api/tomtom-proxy). The TOMTOM_API_KEY stays server-side and
// api.tomtom.com is never called directly from the browser.
// ─────────────────────────────────────────────────────────────
const TOMTOM_PROXY_URL = "/api/tomtom-proxy?layer=traffic-flow&z=10&x=592&y=397";

async function checkTomTomStatus(): Promise<{ status: HealthStatus; details: string; latency: number }> {
  const start = Date.now();
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const response = await fetch(TOMTOM_PROXY_URL, { signal: controller.signal });
    clearTimeout(timeout);
    const latency = Date.now() - start;
    if (response.status === 200) {
      return { status: "healthy", latency, details: "HTTP 200 · Sağlıklı" };
    }
    if (response.status === 500) {
      return { status: "degraded", latency, details: "HTTP 500 · Yapılandırılmamış" };
    }
    return { status: "degraded", latency, details: `HTTP ${response.status} · Bozulmuş` };
  } catch {
    return { status: "degraded", latency: Date.now() - start, details: "Bozulmuş / Erişilemiyor" };
  }
}

// ─────────────────────────────────────────────────────────────
// Edge Function freshness — read-only checks against existing,
// publicly readable Supabase tables. No browser HEAD requests to
// functions/v1 and no apikey header is ever sent.
// ─────────────────────────────────────────────────────────────
// Only tables that are publicly readable via the anon role and present in
// the generated Supabase types. job-worker is excluded (its job_queue table is
// service_role-only) and handled as null below.
type CheckedTable = "social_posts" | "alert_events" | "ai_summaries" | "protocol_scrape_status";

// Union of every column that appears on any of the checked tables. Kept as a
// narrow literal union (never `string`) so PostgrestQueryBuilder generics
// resolve without excessive instantiation (TS2589).
type CheckedColumn = {
  [T in CheckedTable]: keyof SupabaseDatabase["public"]["Tables"][T]["Row"];
}[CheckedTable];

interface FnFreshnessCfg {
  table: CheckedTable;
  column: CheckedColumn;
  windowMs: number;
  // filter keys must be real columns of the checked table (never `string`) so
  // PostgrestQueryBuilder generic instantiation stays bounded (no TS2589).
  filter?: Partial<Record<CheckedColumn, string>>;
  // null => no publicly readable timestamp table (server-internal only)
}

const EDGE_FUNCTION_FRESHNESS: Record<string, FnFreshnessCfg | null> = {
  "news-scrape": { table: "social_posts", column: "collected_at", windowMs: 45 * 60 * 1000 },
  "spike-scan": { table: "alert_events", column: "created_at", windowMs: 30 * 60 * 1000 },
  "executive-report": { table: "ai_summaries", column: "generated_at", windowMs: 30 * 60 * 60 * 1000 },
  "protocol-scrape": { table: "protocol_scrape_status", column: "scraped_at", windowMs: 30 * 60 * 60 * 1000 },
  "traffic-teyit": { table: "ai_summaries", column: "generated_at", filter: { type: "traffic_verification" }, windowMs: 45 * 60 * 1000 },
  // job-worker yazar public.job_queue'a; o tablo yalnızca service_role'dan
  // okunabilir (browser/anon erişim yok) → dolayısıyla doğrudan erişim kapalı.
  "job-worker": null,
};

function formatAge(ms: number): string {
  const sec = Math.floor(ms / 1000);
  if (sec < 60) return `${sec} sn`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min} dk`;
  return `${Math.floor(min / 60)} sa`;
}

async function checkFnFreshness(fnName: string): Promise<{ status: HealthStatus; details: string; latency: number }> {
  const start = Date.now();
  const cfg = EDGE_FUNCTION_FRESHNESS[fnName];
  if (!cfg) {
    return { status: "degraded", details: "Sunucu içi (doğrudan erişim kapalı)", latency: Date.now() - start };
  }
  try {
    let query = supabase.from(cfg.table).select(cfg.column).order(cfg.column, { ascending: false }).limit(1);
    if (cfg.filter) {
      for (const [key, value] of Object.entries(cfg.filter)) {
        // `key` is a narrow CheckedColumn literal. Pinning `eq` to return `this`
        // (`typeof query`) keeps PostgrestFilterBuilder generic instantiation
        // bounded on the union table type (avoids TS2589 recursion in
        // ResolveFilterValue) without resorting to `any`.
        query = (query as unknown as { eq: (k: string, v: string) => typeof query }).eq(key, value);
      }
    }
    const { data, error } = await query.maybeSingle();
    if (error) {
      return { status: "degraded", details: "Sunucu içi (doğrudan erişim kapalı)", latency: Date.now() - start };
    }
    if (!data) {
      return { status: "degraded", details: "Kayıt yok", latency: Date.now() - start };
    }
    const last = new Date(data[cfg.column]).getTime();
    if (!Number.isFinite(last)) {
      return { status: "degraded", details: "Geçersiz zaman damgası", latency: Date.now() - start };
    }
    const ageMs = Date.now() - last;
    const healthy = ageMs <= cfg.windowMs;
    return {
      status: healthy ? "healthy" : "degraded",
      details: healthy ? `Güncellenme: ${formatAge(ageMs)}` : `Eski veri (${formatAge(ageMs)} önce)`,
      latency: Date.now() - start,
    };
  } catch {
    return { status: "degraded", details: "Sunucu içi (doğrudan erişim kapalı)", latency: Date.now() - start };
  }
}

export function SystemHealthPanel() {
  const { lang, t } = useTranslation();
  const [checks, setChecks] = useState<HealthCheck[]>([]);
  const [loading, setLoading] = useState(true);
  // Oto yenileme varsayılan olarak KAPALI; 5 dk aralık (60 sn yerine).
  const [autoRefresh, setAutoRefresh] = useState(false);

  const runHealthChecks = useCallback(async () => {
    const newChecks: HealthCheck[] = [];
    const now = new Date();
    try {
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

      // Edge Functions — real freshness checks against Supabase tables.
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
        const { status, details } = await checkFnFreshness(fn.name);
        newChecks.push({
          name: fn.label,
          category: "edge-functions",
          status,
          latency: Date.now() - fnStart,
          lastCheck: now,
          details,
        });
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

      // External APIs — TomTom via proxy; Open-Meteo direct (key-free public API).
      const tomtom = await checkTomTomStatus();
      newChecks.push({
        name: t("TomTom Trafik"),
        category: "external",
        status: tomtom.status,
        latency: tomtom.latency,
        lastCheck: now,
        details: tomtom.details,
      });

      const omStart = Date.now();
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);
        const response = await fetch(
          "https://api.open-meteo.com/v1/forecast?latitude=37.2&longitude=28.3&current_weather=true",
          { signal: controller.signal },
        );
        clearTimeout(timeout);
        newChecks.push({
          name: t("Open-Meteo"),
          category: "external",
          status: response.ok ? "healthy" : "degraded",
          latency: Date.now() - omStart,
          lastCheck: now,
          details: `HTTP ${response.status}`,
        });
      } catch {
        newChecks.push({
          name: t("Open-Meteo"),
          category: "external",
          status: "down",
          latency: Date.now() - omStart,
          lastCheck: now,
          details: t("Erişilemiyor / Timeout"),
        });
      }
    } finally {
      setChecks(newChecks);
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    runHealthChecks();
    if (autoRefresh) {
      const interval = setInterval(runHealthChecks, 5 * 60 * 1000);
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
    <div className="space-y-4" data-testid="system-health-panel">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
          {t("Sistem Sağlığı Kontrolleri")}
        </h3>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[9px] font-mono text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              data-testid="health-autorefresh"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="w-3 h-3 rounded border-border text-primary focus:ring-primary"
            />
            {t("Oto Yenile (5dk)")}
          </label>
          <button
            data-testid="health-btn-refresh"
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
                {categoryChecks.map((check, index) => {
                  const testId = check.category === "edge-functions"
                    ? `health-fn-${["news-scrape","spike-scan","executive-report","protocol-scrape","traffic-teyit","job-worker"][index]}`
                    : check.category === "external" && check.name.includes("TomTom")
                      ? "health-tomtom"
                      : undefined;
                  return (
                    <div key={index} className="px-3 py-2.5 flex items-center justify-between gap-3 hover:bg-muted/30 transition-colors" data-testid={testId}>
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
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
