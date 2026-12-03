import { ReactNode, useState, type KeyboardEvent, useId } from "react";
import { ChevronDown } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { PanelHelpTooltip } from "./PanelHelpTooltip";

interface DashboardPanelProps {
  title: string;
  subtitle?: string;
  helpText?: string;
  icon?: ReactNode;
  badge?: string;
  badgeVariant?: "live" | "active" | "warning" | "info" | "alert";
  children: ReactNode;
  className?: string;
  count?: number;
  /** true ise başlık tıklanabilir olur ve içerik aç/kapa yapar */
  collapsible?: boolean;
  /** collapsible iken başlangıç durumu (varsayılan: true) */
  defaultOpen?: boolean;
}

const badgeStyles = {
  live: "bg-destructive/20 text-destructive border-destructive/30",
  active: "bg-success/20 text-success border-success/30",
  warning: "bg-warning/20 text-warning border-warning/30",
  info: "bg-accent/20 text-accent border-accent/30",
  alert: "bg-destructive/20 text-destructive border-destructive/30",
};

/** Teknik sensör/model/kaynak etiketleri Sade Mod'da gizlenir, vatandaş uyarıları görünür kalır */
function isTechnicalBadge(badge: string): boolean {
  return /REFERANS|TÜİK|TAHMİN|ÖNBELLEK|STATİK|2024 RESMİ|MEB|TİCARET|KÜLTÜR|TARIM|SAĞLIK|UNESCO|RSS|\/ DB|HABER TAKİBİ|MODEL|OPENAI|GEMINI|REIDIN|MUTTAŞ|ADS-B|USGS/i.test(
    badge
  );
}

export const DashboardPanel = ({
  title,
  subtitle,
  helpText,
  icon,
  badge,
  badgeVariant = "active",
  children,
  className = "",
  count,
  collapsible = false,
  defaultOpen = true,
}: DashboardPanelProps) => {
  const { t } = useTranslation();
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const open = collapsible ? isOpen : true;
  const panelId = useId();
  const headerId = useId();

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setIsOpen((v) => !v);
    }
  };

  const toggleOpen = () => setIsOpen((v) => !v);

  return (
    <div className={`panel-border rounded-lg overflow-visible ${className}`}>
      <div className="flex items-center justify-between px-3 py-2 border-b border-border bg-secondary/30 rounded-t-lg">
        <div className="flex items-center gap-2 min-w-0">
          {icon && <span className="text-primary text-sm shrink-0" aria-hidden="true">{icon}</span>}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              {collapsible ? (
                <button
                  id={headerId}
                  type="button"
                  onClick={toggleOpen}
                  onKeyDown={handleKeyDown}
                  aria-expanded={open}
                  aria-controls={panelId}
                  className="flex items-center gap-1.5 text-foreground/85 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary rounded px-1 py-0.5"
                >
                  <h3 className="font-mono text-xs font-semibold uppercase tracking-wider truncate">
                    {t(title)}
                  </h3>
                  <ChevronDown
                    size={14}
                    aria-hidden="true"
                    className={`text-muted-foreground transition-transform duration-300 flex-shrink-0 ${open ? "rotate-180" : ""}`}
                  />
                </button>
              ) : (
                <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-foreground/85 truncate">
                  {t(title)}
                </h3>
              )}
              <PanelHelpTooltip panelTitle={title} customHelpText={helpText} />
            </div>
            {subtitle && (
              <p className="text-[9px] font-mono text-muted-foreground normal-case tracking-normal">
                {t(subtitle)}
              </p>
            )}
          </div>
          {count !== undefined && (
            <span className="text-[10px] font-mono tabular-nums-stat text-foreground/90 bg-muted/50 px-1.5 py-0.5 rounded shrink-0 border border-border/30">
              {count}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {badge && (
            <span
              className={`text-[10px] font-mono font-semibold px-2 py-0.5 rounded border whitespace-nowrap ${
                badgeStyles[badgeVariant]
              } ${isTechnicalBadge(badge) ? "tech-meta-only" : ""}`}
            >
              {t(badge)}
            </span>
          )}
        </div>
      </div>
      <div
        id={panelId}
        className="grid transition-all duration-300 ease-in-out"
        style={{ gridTemplateRows: open ? "1fr" : "0fr" }}
        role={collapsible ? "region" : undefined}
        aria-labelledby={collapsible ? headerId : undefined}
      >
        <div className="overflow-hidden rounded-b-lg">
          <div className="p-3">{children}</div>
        </div>
      </div>
    </div>
  );
};
