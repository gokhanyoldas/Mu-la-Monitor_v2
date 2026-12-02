// RealtimeAlertBanner.tsx
// DISABLED: Floating critical alert banner removed to prevent overlap with header/clock.
// All verified citizen-facing alerts now route to Notification Center (AlertPanel).
// This component returns null to disable the floating toast stack entirely.
// Types and utilities are still exported for existing tests.

import { useEffect } from "react";
import { useTranslation } from "@/hooks/useTranslation";
import { useRealtimeAlerts } from "@/hooks/useRealtimeAlerts";
import {
  normalizeAlertType,
  normalizeAlertSeverity,
  type RealtimeAlert,
  type RealtimeAlertType,
} from "@/hooks/useRealtimeAlerts";
import { cn } from "@/lib/utils";
import {
  formatAlertSourceLabel,
  isTrafficVerificationAlertSource,
  sanitizeTrafficAlertBody,
} from "@/utils/trafficVerification";
import { AlertTriangle, Flame, Droplets, Radio, Zap, ShieldAlert, Car, Leaf, X } from "lucide-react";

interface AlertTypeMeta {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  color: string;
}

const DEFAULT_TYPE_CONFIG: AlertTypeMeta = {
  icon: AlertTriangle,
  label: "Uyarı",
  color: "border-slate-500 bg-slate-900/80 text-slate-100",
};

const TYPE_CONFIG: Record<RealtimeAlertType, AlertTypeMeta> = {
  earthquake:  { icon: AlertTriangle, label: "Deprem",    color: "border-orange-500 bg-orange-950/80 text-orange-100" },
  fire:        { icon: Flame,         label: "Yangın",    color: "border-red-500 bg-red-950/80 text-red-100" },
  flood:       { icon: Droplets,      label: "Sel",       color: "border-blue-500 bg-blue-950/80 text-blue-100" },
  crisis:      { icon: Radio,         label: "Kriz",      color: "border-yellow-500 bg-yellow-950/80 text-yellow-100" },
  social:      { icon: Zap,           label: "Sosyal",    color: "border-purple-500 bg-purple-950/80 text-purple-100" },
  energy:      { icon: Zap,           label: "Enerji",    color: "border-amber-500 bg-amber-950/80 text-amber-100" },
  security:    { icon: ShieldAlert,   label: "Güvenlik",  color: "border-rose-500 bg-rose-950/80 text-rose-100" },
  transport:   { icon: Car,           label: "Ulaşım",    color: "border-sky-500 bg-sky-950/80 text-sky-100" },
  environment: { icon: Leaf,          label: "Çevre",     color: "border-emerald-500 bg-emerald-950/80 text-emerald-100" },
  system:      { icon: Zap,           label: "Sistem",    color: "border-slate-500 bg-slate-900/80 text-slate-100" },
};

export function resolveAlertTypeConfig(rawType: unknown): AlertTypeMeta {
  const normalized = normalizeAlertType(rawType);
  return TYPE_CONFIG[normalized] ?? DEFAULT_TYPE_CONFIG;
}

function formatAlertClock(rawTimestamp: unknown): string {
  try {
    const parsed = new Date(String(rawTimestamp ?? ""));
    if (Number.isNaN(parsed.getTime())) return "—";
    return parsed.toLocaleTimeString("tr-TR", { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "—";
  }
}

export interface AlertCardProps {
  alert: RealtimeAlert;
  onDismiss: (id: string) => void;
}

export function AlertCard({ alert, onDismiss }: AlertCardProps) {
  const { lang } = useTranslation();
  const isEn = lang === "en";
  const config = resolveAlertTypeConfig(alert?.type);
  const Icon = config?.icon ?? AlertTriangle;
  const isCritical = normalizeAlertSeverity(alert?.severity) === "critical";
  const isTraffic = normalizeAlertType(alert?.type) === "transport" || isTrafficVerificationAlertSource(alert?.source);
  const displaySource = isTrafficVerificationAlertSource(alert?.source)
    ? formatAlertSourceLabel(alert?.source, lang)
    : (alert?.source || (isEn ? "System" : "Sistem"));
  const displayBody = alert?.body
    ? isTraffic
      ? sanitizeTrafficAlertBody(alert.body, Boolean(alert.hasCorroboration), lang)
      : alert.body
    : "";

  return (
    <div className={cn("relative flex items-start gap-3 rounded-lg border p-3 shadow-lg backdrop-blur-sm",
      "animate-in slide-in-from-top-2 duration-300", config?.color ?? DEFAULT_TYPE_CONFIG.color,
      isCritical && "ring-2 ring-red-400/50")} role="alert" aria-live="assertive">
      <Icon className={cn("mt-0.5 h-5 w-5 shrink-0", isCritical && "animate-pulse")} />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono font-bold uppercase tracking-wider opacity-70">
            {config?.label ?? DEFAULT_TYPE_CONFIG.label}
          </span>
          {isCritical && (
            <span className="text-[9px] font-mono bg-red-500 text-white px-1 rounded">
              {isEn ? "CRITICAL" : "KRİTİK"}
            </span>
          )}
          <span className="text-[10px] font-mono opacity-50 ml-auto">
            {formatAlertClock(alert?.timestamp)}
          </span>
        </div>
        <p className="text-sm font-semibold mt-0.5 leading-snug">{alert?.title || (isEn ? "Alert" : "Uyarı")}</p>
        {displayBody && <p className="text-xs opacity-80 mt-0.5 line-clamp-2">{displayBody}</p>}
        <p className="text-[10px] opacity-50 mt-1">
          {isEn ? "Source" : "Kaynak"}: {displaySource}
        </p>
      </div>
      <button onClick={() => onDismiss(alert.id)} className="shrink-0 opacity-60 hover:opacity-100 transition-opacity" aria-label={isEn ? "Dismiss alert" : "Uyarıyı kapat"}>
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}

export function RealtimeAlertBanner() {
  // Keep the subscription alive for real-time processing, but don't render floating UI
  useRealtimeAlerts({ minSeverity: "high" });
  return null;
}