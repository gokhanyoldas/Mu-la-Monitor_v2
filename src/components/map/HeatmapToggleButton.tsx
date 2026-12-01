import { Flame } from "lucide-react";
import { cn } from "@/lib/utils";

export interface HeatmapToggleButtonProps {
  enabled: boolean;
  onToggle: () => void;
  pointCount?: number;
  className?: string;
}

/**
 * Accessible Turkish toggle button (`aria-pressed`) for the optional
 * Leaflet heatmap overlay ("Yoğunluk Isı Haritası").
 */
export function HeatmapToggleButton({
  enabled,
  onToggle,
  pointCount,
  className,
}: HeatmapToggleButtonProps) {
  return (
    <button
      type="button"
      aria-pressed={enabled}
      data-testid="heatmap-toggle-btn"
      onClick={onToggle}
      title={
        enabled
          ? "Yoğunluk Isı Haritası katmanını gizle"
          : "Yoğunluk Isı Haritası katmanını göster"
      }
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[10px] font-mono font-medium transition-colors shadow-sm backdrop-blur focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary",
        enabled
          ? "border-amber-500/60 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
          : "border-border/70 bg-background/90 text-muted-foreground hover:text-foreground hover:bg-background",
        className
      )}
    >
      <Flame
        className={cn("h-3 w-3 shrink-0", enabled ? "text-amber-400" : "text-muted-foreground")}
        aria-hidden="true"
      />
      <span>Yoğunluk Isı Haritası</span>
      {enabled && typeof pointCount === "number" && pointCount > 0 && (
        <span className="rounded bg-amber-500/25 px-1 py-0.2 text-[9px] text-amber-200">
          {pointCount}
        </span>
      )}
    </button>
  );
}
