import { cn } from "@/lib/utils";
import { formatRelativeTime } from "@/lib/time-utils";
import { useTranslation } from "@/hooks/useTranslation";
import { Clock, Database, Zap } from "lucide-react";

type DataFreshnessMode = "Canlı" | "Önbellek" | "Tahmini" | "PartlyLive";

interface DataFreshnessBadgeProps {
  /** Citizen-facing source label (e.g. "AFAD", "Meteoroloji", "TomTom", "ADM / MUSKİ", "Muğla Monitör") */
  source: string;
  /** Last update timestamp. Missing/invalid values render a safe fallback — never "Invalid Date" or "NaN". */
  lastUpdated: Date | string | number | null | undefined;
  /** Data mode: "Canlı" | "Önbellek" | "Tahmini" | "PartlyLive" */
  mode: DataFreshnessMode;
  className?: string;
}

// A valid timestamp older than 2 hours means the data is stale:
// never present it with the green "CANLI" mode.
const STALE_AFTER_MS = 2 * 60 * 60 * 1000;

function isTimestampStale(lastUpdated: Date | string | number | null | undefined): boolean {
  // Timestamp yok/bulunamayacak/geçersiz ⇒ veri "Canlı" sayılamaz:
  // freshness iddiası yapılamaz, Böylece null/invalid "CANLI" olarak
  // gösterilmez (güvenilir veri yok demektir).
  if (lastUpdated === null || lastUpdated === undefined || lastUpdated === "") return true;
  const ts = new Date(lastUpdated as string | number | Date).getTime();
  if (Number.isNaN(ts)) return true;
  return Date.now() - ts > STALE_AFTER_MS;
}

const modeStyles: Record<DataFreshnessMode, { label: string; className: string; Icon: React.ElementType }> = {
  Canlı: {
    label: "CANLI",
    className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    Icon: Zap,
  },
  Önbellek: {
    label: "ÖNBELLEK",
    className: "border-sky-500/40 bg-sky-500/10 text-sky-300",
    Icon: Clock,
  },
  Tahmini: {
    label: "TAHMİNİ",
    className: "border-amber-500/40 bg-amber-500/10 text-amber-300",
    Icon: Database,
  },
  PartlyLive: {
    label: "KISMEN CANLI",
    className: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
    Icon: Zap,
  },
};

export function DataFreshnessBadge({
  source,
  lastUpdated,
  mode,
  className,
}: DataFreshnessBadgeProps) {
  const { lang, t } = useTranslation();
  const trLang = lang === "en" ? "en" : "tr";

  // Stale timestamps (older than 2h) never render as green "CANLI".
  const effectiveMode: DataFreshnessMode =
    mode === "Canlı" && isTimestampStale(lastUpdated) ? "Önbellek" : mode;
  const style = modeStyles[effectiveMode];

  // formatRelativeTime safely handles null/undefined/invalid dates via its fallback ("—")
  const relative = formatRelativeTime(lastUpdated, trLang as "tr" | "en", {
    fallback: "—",
  });

  const Icon = style.Icon as React.ElementType;

  return (
    <span
      className={cn(
        "tech-meta-only inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase",
        style.className,
        className,
      )}
    >
      <Icon size={9} aria-hidden="true" />
      <span>{t(style.label)}</span>
      {mode !== "PartlyLive" && (
        <>
          <span className="mx-1 opacity-40">·</span>
          <span className="opacity-90 font-normal not-italic">{source}</span>
          <span className="mx-1 opacity-40">·</span>
        </>
      )}
      <span className="opacity-90 font-normal not-italic">{relative}</span>
    </span>
  );
}
