// src/components/dashboard/sections/MetricFreshnessPanel.tsx
// Site-wide Metric Freshness & Update Proposal Panel.
//
// Citizen (misafir/user) view: read-only freshness summary — which KPIs are
// fresh/stale per tab, how many proposals are pending. No mutation affordances.
// Expert (admin/analyst) view: full proposal queue with status badges.
// Admin-only mutations: approve / dismiss / rollback (set back to pending).
//
// Reads `metric_update_proposals` (RLS: SELECT admin/analyst, INSERT/UPDATE/
// DELETE admin only) and cross-references `src/data/metricRegistry` for the
// canonical metric catalogue and staleness thresholds.
import { useState, useEffect, useCallback } from "react";
import {
  CheckCircle2,
  Loader2,
  RefreshCw,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { supabase, isSupabaseClientConfigured } from "@/integrations/supabase/client";
import {
  isSupabaseRuntimeAvailable,
  markSupabaseUnavailableIfFatal,
} from "@/lib/supabase-runtime-guard";
import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { DashboardPanel } from "../DashboardPanel";
import { StatCard } from "../StatCard";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { findMetricById } from "@/data/metricRegistry";
import type { Database } from "@/integrations/supabase/types";

type Proposal = Database["public"]["Tables"]["metric_update_proposals"]["Row"];

type StatusVariant = "pending" | "auto_approved" | "approved" | "dismissed";

const STATUS_LABEL: Record<StatusVariant, string> = {
  pending: "Beklemede",
  auto_approved: "Otomatik Onaylandı",
  approved: "Onaylandı",
  dismissed: "Reddedildi",
};

const STATUS_VARIANT: Record<StatusVariant, "default" | "secondary" | "outline" | "destructive"> = {
  pending: "outline",
  auto_approved: "secondary",
  approved: "default",
  dismissed: "destructive",
};

function statusBadge(status: string) {
  const key = (status as StatusVariant) ?? "pending";
  return (
    <Badge variant={STATUS_VARIANT[key]}>
      {STATUS_LABEL[key]}
    </Badge>
  );
}

interface MetricFreshnessPanelProps {
  /** When true the panel is collapsible and starts closed (used inside admin dashboards). */
  collapsible?: boolean;
  defaultOpen?: boolean;
}

export function MetricFreshnessPanel({
  collapsible = false,
  defaultOpen = true,
}: MetricFreshnessPanelProps = {}) {
  const { t } = useTranslation();
  const { isAdmin, canManageData } = useAuth();
  const { toast } = useToast();

  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [loading, setLoading] = useState(true);
  const [mutating, setMutating] = useState<Set<string>>(new Set());

  const refreshIntervalMs = 60 * 1000;

  const fetchProposals = useCallback(async () => {
    setLoading(true);
    if (!isSupabaseRuntimeAvailable(isSupabaseClientConfigured)) {
      setLoading(false);
      return;
    }
    try {
      const { data, error } = await supabase
        .from("metric_update_proposals")
        .select("*")
        .order("detected_at", { ascending: false })
        .limit(100);

      if (error) {
        markSupabaseUnavailableIfFatal(error, "metric_update_proposals");
        console.warn("[MetricFreshnessPanel] proposals read failed:", error.message);
        setProposals([]);
      } else {
        setProposals(data || []);
      }
    } catch (err) {
      markSupabaseUnavailableIfFatal(err, "metric_update_proposals");
      console.warn("[MetricFreshnessPanel] proposals read failed:", err);
      setProposals([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchProposals();
    const interval = setInterval(fetchProposals, refreshIntervalMs);
    return () => clearInterval(interval);
  }, [fetchProposals, refreshIntervalMs]);

  const totalPending = proposals.filter((p) => p.status === "pending").length;

  // ─────────────────────────────────────────────────────────────
  // Admin mutations
  // ─────────────────────────────────────────────────────────────
  const updateStatus = async (
    id: string,
    status: StatusVariant,
    reason?: string,
  ) => {
    if (!isAdmin) return;
    setMutating((prev) => new Set([...prev, id]));
    try {
      const { error } = await supabase
        .from("metric_update_proposals")
        .update({
          status,
          reviewed_at: new Date().toISOString(),
          auto_approval_reason: reason ?? null,
        })
        .eq("id", id);

      if (error) {
        toast({
          title: t("İşlem başarısız"),
          description: error.message,
          variant: "destructive",
        });
        return;
      }

      setProposals((prev) =>
        prev.map((p) => (p.id === id ? { ...p, status, reviewed_at: new Date().toISOString() } : p)),
      );
      toast({ title: t("Öneri güncellendi") });
    } catch (err) {
      toast({
        title: t("İşlem başarısız"),
        description: err instanceof Error ? err.message : String(err),
        variant: "destructive",
      });
    } finally {
      setMutating((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const handleApprove = (id: string) => updateStatus(id, "approved");
  const handleDismiss = (id: string) => updateStatus(id, "dismissed");
  const handleRollback = (id: string) => updateStatus(id, "pending", "Geri alındı");

  // ─────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────

  // Citizen (guest/plain user) views render nothing: keep Genel Bakış clean.
  // MetricFreshnessPanel is only shown for admin/analyst.
  if (!canManageData) return null;

  // Expert (admin/analyst) presentation: full proposal queue.
  return (
    <DashboardPanel
      title="Metrik Güncelleme Önerileri"
      subtitle="Otomatik tazelik denetimi kuyruğu — yönetici onayı gerektirir"
      badge={isAdmin ? "YÖNETİCİ" : "ANALİST"}
      badgeVariant={isAdmin ? "alert" : "active"}
      collapsible={collapsible}
      defaultOpen={defaultOpen}
    >
      <div className="space-y-3">
        {/* Summary strip */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
          <StatCard
            label="Toplam Öneri"
            value={proposals.length}
            variant="default"
          />
          <StatCard
            label="Bekleyen"
            value={totalPending}
            variant={totalPending > 0 ? "warning" : "default"}
          />
          <StatCard
            label="Otomatik Onaylandı"
            value={proposals.filter((p) => p.status === "auto_approved").length}
            variant="accent"
          />
          <StatCard
            label="Reddedilen"
            value={proposals.filter((p) => p.status === "dismissed").length}
            variant="destructive"
          />
        </div>

        {/* Empty state */}
        {!loading && proposals.length === 0 && (
          <div className="flex flex-col items-center justify-center py-6 text-muted-foreground">
            <ShieldAlert className="w-8 h-8 text-muted-foreground/40 mb-2" />
            <p className="text-[10px] font-mono">Henüz öneri yok</p>
          </div>
        )}

        {/* Proposal table */}
        {!loading && proposals.length > 0 && (
          <div className="overflow-x-auto border border-border/50 rounded-lg">
            <table className="w-full text-left text-[10px] font-mono">
              <thead>
                <tr className="bg-muted/30 border-b border-border/50">
                  <th className="px-2 py-1.5 text-muted-foreground">Metrik</th>
                  <th className="px-2 py-1.5 text-muted-foreground">Sekme</th>
                  <th className="px-2 py-1.5 text-muted-foreground">Önerilen Değer</th>
                  <th className="px-2 py-1.5 text-muted-foreground">Önceki</th>
                  <th className="px-2 py-1.5 text-muted-foreground">Periyot</th>
                  <th className="px-2 py-1.5 text-muted-foreground">Kaynak</th>
                  <th className="px-2 py-1.5 text-muted-foreground">Durum</th>
                  {isAdmin && (
                    <th className="px-2 py-1.5 text-muted-foreground">İşlem</th>
                  )}
                </tr>
              </thead>
              <tbody>
                {proposals.map((p) => {
                  const metric = findMetricById(p.metric_id);
                  const isPending = p.status === "pending";
                  const rowMutating = mutating.has(String(p.id));
                  return (
                    <tr
                      key={p.id}
                      className="border-b border-border/50 hover:bg-muted/50 transition-colors"
                    >
                      <td className="px-2 py-1.5 truncate max-w-[120px]">
                        {metric?.label ?? p.metric_id}
                      </td>
                      <td className="px-2 py-1.5">{p.tab_key}</td>
                      <td className="px-2 py-1.5">{p.proposed_value}</td>
                      <td className="px-2 py-1.5">{p.previous_value ?? "—"}</td>
                      <td className="px-2 py-1.5">{p.period}</td>
                      <td className="px-2 py-1.5 truncate max-w-[120px]">
                        {p.source_name}
                      </td>
                      <td className="px-2 py-1.5">{statusBadge(p.status)}</td>
                      {isAdmin && (
                        <td className="px-2 py-1.5">
                          <div className="flex gap-1">
                            {rowMutating ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <>
                                {isPending && (
                                  <>
                                    <Button
                                      size="icon"
                                      variant="default"
                                      onClick={() => handleApprove(String(p.id))}
                                      disabled={rowMutating}
                                      aria-label={String(t("Onayla"))}
                                    >
                                      <CheckCircle2 className="w-3 h-3" />
                                    </Button>
                                    <Button
                                      size="icon"
                                      variant="destructive"
                                      onClick={() => handleDismiss(String(p.id))}
                                      disabled={rowMutating}
                                      aria-label={String(t("Reddet"))}
                                    >
                                      <X className="w-3 h-3" />
                                    </Button>
                                  </>
                                )}
                                {!isPending && (
                                  <Button
                                    size="icon"
                                    variant="outline"
                                    onClick={() => handleRollback(String(p.id))}
                                    disabled={rowMutating}
                                    aria-label={String(t("Geri Al"))}
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                  </Button>
                                )}
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  onClick={() => handleDismiss(String(p.id))}
                                  disabled={rowMutating}
                                  aria-label={String(t("Kaldır"))}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </Button>
                              </>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Admin-only hint */}
        {isAdmin && totalPending > 0 && (
          <p className="mt-2 text-[10px] font-mono text-muted-foreground">
            {t("Yalnızca yönetici onaylayabilir/yoksayabilir/gere alabilir.")}
          </p>
        )}
      </div>
    </DashboardPanel>
  );
}
