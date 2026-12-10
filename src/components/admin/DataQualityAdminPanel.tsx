import { useState, useEffect } from "react";
import { Database, AlertCircle, CheckCircle2, TrendingUp, RefreshCw, Loader2, Filter, Eye, Download, X } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";

interface QualityMetric {
  table: string;
  totalRows: number;
  nullCriticalColumns: number;
  // duplicateRows is intentionally left unmeasured (null) because a
  // cross-table duplicate scan requires table-specific SQL that is not
  // safe to genericize. Leaving it null keeps the quality score honest
  // instead of pretending duplicates were checked (hardcoded 0).
  duplicateRows: number | null;
  staleRows: number;
  lastUpdated: string | null;
  score: number; // 0-100
}

// Only tables that exist in the generated Supabase types
const CRITICAL_TABLES = [
  "social_posts",
  "alert_events",
  "ai_summaries",
  "live_data_cache",
  "protocol_members",
  "protocol_changes",
  "monitor_data",
] as const;

export function DataQualityAdminPanel() {
  const { lang, t } = useTranslation();
  const [metrics, setMetrics] = useState<QualityMetric[]>([]);
  const [loading, setLoading] = useState(true);
  const [autoRefresh, setAutoRefresh] = useState(false);
  const [selectedTable, setSelectedTable] = useState<string | null>(null);

  const runQualityCheck = async () => {
    setLoading(true);

    const results = await Promise.allSettled(
      CRITICAL_TABLES.map(async (table) => {
        // Total rows
        const { count: totalRows, error: countError } = await supabase
          .from(table)
          .select("id", { count: "exact", head: true });
        if (countError) throw countError;

        // Last updated
        let lastUpdated: string | null = null;
        try {
          const { data: latest } = await supabase
            .from(table)
            .select("updated_at, created_at, collected_at, fetched_at, scraped_at")
            .order("updated_at", { ascending: false })
            .limit(1);
          if (latest?.[0]) {
            const row = latest[0] as any;
            lastUpdated = (row.updated_at ?? row.created_at ?? row.collected_at ?? row.fetched_at ?? row.scraped_at) as string | null;
          }
        } catch {}

        // Table-specific quality checks
        let nullCritical = 0;
        // duplicateRows is left null (unmeasured) — see interface comment.
        const duplicateRows: number | null = null;
        let staleRows = 0;

        if (table === "social_posts") {
          // Check for null district, sentiment, content
          const { count } = await supabase
            .from("social_posts")
            .select("id", { count: "exact", head: true })
            .or("district.is.null,sentiment.is.null,content.is.null");
          nullCritical = count ?? 0;

          // Stale: older than 30 days
          const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
          const { count: staleCount } = await supabase
            .from("social_posts")
            .select("id", { count: "exact", head: true })
            .lt("collected_at", thirtyDaysAgo);
          staleRows = staleCount ?? 0;
        } else if (table === "alert_events") {
          const { count } = await supabase
            .from("alert_events")
            .select("id", { count: "exact", head: true })
            .or("title.is.null,severity.is.null,district.is.null");
          nullCritical = count ?? 0;

          const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
          const { count: staleCount } = await supabase
            .from("alert_events")
            .select("id", { count: "exact", head: true })
            .lt("created_at", sevenDaysAgo);
          staleRows = staleCount ?? 0;
        } else if (table === "live_data_cache") {
          const { count } = await supabase
            .from("live_data_cache")
            .select("id", { count: "exact", head: true })
            .or("data_key.is.null,value.is.null");
          nullCritical = count ?? 0;

          const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
          const { count: staleCount } = await supabase
            .from("live_data_cache")
            .select("id", { count: "exact", head: true })
            .lt("fetched_at", oneHourAgo);
          staleRows = staleCount ?? 0;
        } else if (table === "protocol_members") {
          const { count } = await supabase
            .from("protocol_members")
            .select("id", { count: "exact", head: true })
            .or("isim.is.null,unvan.is.null,district.is.null");
          nullCritical = count ?? 0;
        } else if (table === "ai_summaries") {
          const { count } = await supabase
            .from("ai_summaries")
            .select("id", { count: "exact", head: true })
            .or("summary.is.null,type.is.null");
          nullCritical = count ?? 0;

          const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
          const { count: staleCount } = await supabase
            .from("ai_summaries")
            .select("id", { count: "exact", head: true })
            .lt("generated_at", oneDayAgo);
          staleRows = staleCount ?? 0;
        } else if (table === "monitor_data") {
          const { count } = await supabase
            .from("monitor_data")
            .select("id", { count: "exact", head: true })
            .or("category.is.null,content.is.null");
          nullCritical = count ?? 0;

          const oneDayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
          const { count: staleCount } = await supabase
            .from("monitor_data")
            .select("id", { count: "exact", head: true })
            .lt("created_at", oneDayAgo);
          staleRows = staleCount ?? 0;
        }

        // Calculate quality score (0-100)
        const total = totalRows ?? 0;
        let score = 100;
        if (total > 0) {
          score -= Math.min(30, (nullCritical / total) * 100); // Up to 30 points for nulls
          // Duplicate penalty only applied when duplicates were actually measured.
          if (duplicateRows != null) {
            score -= Math.min(20, (duplicateRows / total) * 100); // Up to 20 for duplicates
          }
          score -= Math.min(30, (staleRows / total) * 100); // Up to 30 for stale data
        }
        score = Math.max(0, Math.round(score));

        return {
          table,
          totalRows: total,
          nullCriticalColumns: nullCritical,
          duplicateRows,
          staleRows,
          lastUpdated,
          score,
        } as QualityMetric;
      })
    );

    const newMetrics: QualityMetric[] = [];
    results.forEach((result, i) => {
      const table = CRITICAL_TABLES[i];
      if (result.status === "fulfilled") {
        newMetrics.push(result.value);
      } else {
        console.error(`Quality check failed for ${table}:`, result.reason);
        newMetrics.push({
          table,
          totalRows: 0,
          nullCriticalColumns: 0,
          duplicateRows: null,
          staleRows: 0,
          lastUpdated: null,
          score: 0,
        });
      }
    });

    setMetrics(newMetrics);
    setLoading(false);
  };

  useEffect(() => {
    runQualityCheck();
    if (autoRefresh) {
      const interval = setInterval(runQualityCheck, 5 * 60 * 1000);
      return () => clearInterval(interval);
    }
  }, [autoRefresh]);

  const getScoreColor = (score: number) => {
    if (score >= 90) return "text-success border-success/30 bg-success/10";
    if (score >= 70) return "text-warning border-warning/30 bg-warning/10";
    if (score >= 50) return "text-orange-500 border-orange-500/30 bg-orange-500/10";
    return "text-destructive border-destructive/30 bg-destructive/10";
  };

  const getScoreLabel = (score: number) => {
    if (score >= 90) return t("Mükemmel");
    if (score >= 70) return t("İyi");
    if (score >= 50) return t("Orta");
    return t("Kötü");
  };

  if (loading && metrics.length === 0) {
    return <div className="h-80 animate-pulse bg-muted/40 rounded-lg" />;
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
          {t("Veri Kalitesi Panosu")}
        </h3>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[9px] font-mono text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
              className="w-3 h-3 rounded border-border text-primary focus:ring-primary"
            />
            {t("Oto Yenile (5dk)")}
          </label>
          <Button variant="outline" size="sm" onClick={runQualityCheck} disabled={loading} className="gap-1 text-[9px] font-mono">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            {t("Yenile")}
          </Button>
        </div>
      </div>

      {/* Overall Quality Score */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
        <div className="p-3 rounded-lg border bg-card">
          <div className="text-[9px] font-mono text-muted-foreground">{t("Ortalama Kalite Skoru")}</div>
          <div className="text-3xl font-mono font-bold tabular-nums-stat text-foreground mt-1">
            {metrics.length > 0 ? Math.round(metrics.reduce((a, b) => a + b.score, 0) / metrics.length) : 0}
          </div>
          <div className="text-[8px] font-mono text-muted-foreground/60 mt-1">{t("Tüm kritik tablolar ortalaması")}</div>
        </div>
        <div className="p-3 rounded-lg border bg-card">
          <div className="text-[9px] font-mono text-muted-foreground">{t("Toplam Satır")}</div>
          <div className="text-3xl font-mono font-bold tabular-nums-stat text-foreground mt-1">
            {metrics.reduce((a, b) => a + b.totalRows, 0).toLocaleString(lang === "en" ? "en-US" : "tr-TR")}
          </div>
          <div className="text-[8px] font-mono text-muted-foreground/60 mt-1">{t("Kritik tablolardaki toplam kayıt")}</div>
        </div>
        <div className="p-3 rounded-lg border bg-card">
          <div className="text-[9px] font-mono text-muted-foreground">{t("Eksik Veri (Kritik)")}</div>
          <div className="text-3xl font-mono font-bold tabular-nums-stat text-warning mt-1">
            {metrics.reduce((a, b) => a + b.nullCriticalColumns, 0).toLocaleString(lang === "en" ? "en-US" : "tr-TR")}
          </div>
          <div className="text-[8px] font-mono text-muted-foreground/60 mt-1">{t("Kritik kolonlarda NULL değer")}</div>
        </div>
        <div className="p-3 rounded-lg border bg-card">
          <div className="text-[9px] font-mono text-muted-foreground">{t("Eski Veri (Stale)")}</div>
          <div className="text-3xl font-mono font-bold tabular-nums-stat text-destructive mt-1">
            {metrics.reduce((a, b) => a + b.staleRows, 0).toLocaleString(lang === "en" ? "en-US" : "tr-TR")}
          </div>
          <div className="text-[8px] font-mono text-muted-foreground/60 mt-1">{t("Tazelenmesi gereken kayıtlar")}</div>
        </div>
      </div>

      {/* Table Details */}
      <div className="rounded-lg border border-border/50 overflow-hidden">
        <div className="grid grid-cols-[1fr_80px_100px_100px_100px_140px_100px] gap-0 px-3 py-2 text-[8px] font-mono text-muted-foreground uppercase border-b border-border/30">
          <span>{t("Tablo")}</span>
          <span>{t("Satır")}</span>
          <span>{t("Eksik")}</span>
          <span>{t("Tekrar")}</span>
          <span>{t("Eski Veri")}</span>
          <span>{t("Son Güncelleme")}</span>
          <span>{t("Skor")}</span>
        </div>
        <div className="divide-y divide-border/30">
          {metrics.map((metric, index) => (
            <div
              key={index}
              className={`grid grid-cols-[1fr_80px_100px_100px_100px_140px_100px] gap-0 px-3 py-2.5 items-center hover:bg-muted/30 transition-colors cursor-pointer ${
                selectedTable === metric.table ? "bg-primary/5 ring-1 ring-primary/20" : ""
              }`}
              onClick={() => setSelectedTable(selectedTable === metric.table ? null : metric.table)}
            >
              <div className="font-mono text-[10px] text-foreground">{metric.table}</div>
              <div className="text-[9px] font-mono tabular-nums text-muted-foreground">
                {metric.totalRows.toLocaleString(lang === "en" ? "en-US" : "tr-TR")}
              </div>
              <div className={`text-[9px] font-mono tabular-nums ${metric.nullCriticalColumns > 0 ? "text-warning" : "text-success"}`}>
                {metric.nullCriticalColumns}
              </div>
              <div className={`text-[9px] font-mono tabular-nums ${metric.duplicateRows != null && metric.duplicateRows > 0 ? "text-warning" : "text-success"}`}>
                {metric.duplicateRows != null ? metric.duplicateRows : "—"}
              </div>
              <div className={`text-[9px] font-mono tabular-nums ${metric.staleRows > 0 ? "text-destructive" : "text-success"}`}>
                {metric.staleRows}
              </div>
              <div className="text-[8px] font-mono text-muted-foreground tabular-nums">
                {metric.lastUpdated
                  ? new Date(metric.lastUpdated).toLocaleString(lang === "en" ? "en-US" : "tr-TR", {
                      day: "2-digit",
                      month: "2-digit",
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  : t("—")}
              </div>
              <div className="flex items-center gap-2">
                <span className={`text-[9px] font-mono font-bold px-2 py-0.5 rounded ${getScoreColor(metric.score)}`}>
                  {metric.score}
                </span>
                <span className={`text-[8px] font-mono ${getScoreColor(metric.score).split(" ")[0]}`}>
                  {getScoreLabel(metric.score)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Selected Table Detail */}
      {selectedTable && (
        <div className="mt-4 p-4 rounded-lg border border-primary/30 bg-primary/5">
          <div className="flex items-center justify-between mb-3">
            <h4 className="text-xs font-mono font-semibold text-primary">{t("Detay:")} {selectedTable}</h4>
            <Button variant="ghost" size="sm" onClick={() => setSelectedTable(null)} className="gap-1 text-[9px] font-mono">
              <X className="w-3.5 h-3.5" />
              {t("Kapat")}
            </Button>
          </div>
          <p className="text-[9px] font-mono text-muted-foreground">
            {t("Bu tablo için detaylı veri kalitesi raporu ve düzeltme önerileri geliştirilme aşamasındadır.")}
          </p>
        </div>
      )}
    </div>
  );
}