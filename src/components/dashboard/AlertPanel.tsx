import { useMonitorStore, selectCitizenAlertsItems, selectCitizenAlertsUnreadCount, selectCitizenAlerts } from "@/store/useMonitorStore";
import { useOptionalUnifiedIntelligence } from "@/contexts/UnifiedIntelligenceContext";
import { useTranslation } from "@/hooks/useTranslation";
import { formatRelativeTime } from "@/lib/time-utils";
import { toIstanbul } from "@/lib/istanbulTime";
import { Bell, BellRing, X, Settings, RefreshCw, Zap, ExternalLink } from "lucide-react";
import { useState, useRef, useEffect } from "react";
import { useAnchoredPopover } from "@/components/ui/useAnchoredPopover";

export const AlertPanel = () => {
  const { items: citizenAlerts, unreadCount, dismissCitizenAlert, markAllRead } = useMonitorStore(selectCitizenAlerts);
  const hub = useOptionalUnifiedIntelligence();
  const { lang, t, translate } = useTranslation();
  const isEn = lang === "en";
  const dateLocale = isEn ? "en-US" : lang === "de" ? "de-DE" : "tr-TR";

  const tabNotifications = hub?.tabNotifications ?? [];
  const [showSettings, setShowSettings] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverPos = useAnchoredPopover(expanded, triggerRef, { width: 320, smWidth: 384 });

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        setExpanded(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setExpanded(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, []);

  const totalCount = citizenAlerts.filter((a) => !a.dismissed).length + tabNotifications.length;
  const hasAlerts = totalCount > 0;

  const handleToggle = () => {
    const next = !expanded;
    setExpanded(next);
    if (next && hub) {
      hub.markNotificationsRead();
    }
  };

  const buttonAria = isEn
    ? hasAlerts
      ? `Alert center (${totalCount} active notifications)`
      : "Alert center"
    : hasAlerts
    ? `Bildirim merkezi (${totalCount} aktif bildirim)`
    : "Bildirim merkezi";

  const renderSourceLink = (sourceUrl?: string, sourceLabel?: string) => {
    if (!sourceUrl) return null;
    try {
      const url = new URL(sourceUrl);
      if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    } catch {
      return null;
    }
    return (
      <a
        href={sourceUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[9px] font-mono text-primary hover:underline ml-1.5 flex items-center gap-0.5"
        title={sourceLabel ? `Kaynak: ${sourceLabel}` : "Kaynağı gör"}
        aria-label={sourceLabel ? `Kaynak: ${sourceLabel}` : "Kaynağı gör"}
      >
        <ExternalLink size={8} aria-hidden="true" />
        Kaynağı Gör ↗
      </a>
    );
  };

  return (
    <div className="relative" ref={panelRef}>
      {/* Alert Button */}
      <button
        type="button"
        onClick={handleToggle}
        aria-expanded={expanded}
        aria-haspopup="dialog"
        aria-label={buttonAria}
        title={buttonAria}
        data-testid="alert-center-button"
        ref={triggerRef}
        className={`relative p-1.5 rounded-md border transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
          hasAlerts
            ? "border-destructive/50 bg-destructive/10 text-destructive animate-pulse"
            : "border-border/50 bg-muted/15 text-muted-foreground hover:text-primary hover:bg-muted/35"
        }`}
      >
        {hasAlerts ? <BellRing size={14} aria-hidden="true" /> : <Bell size={14} aria-hidden="true" />}
        {hasAlerts && (
          <span className="absolute -top-1 -right-1 w-4 h-4 bg-destructive rounded-full text-[9px] font-bold text-white flex items-center justify-center tabular-nums-stat">
            {totalCount}
          </span>
        )}
      </button>

      {/* Alert Dropdown */}
      {expanded && (
        <div
          role="dialog"
          aria-label={isEn ? "Alert Center" : "Bildirim Merkezi"}
          className={`${
            expanded ? "block" : "hidden"
          } ${popoverPos ? "fixed" : "absolute"} top-full right-0 mt-2 w-80 max-w-[calc(100vw-1rem)] sm:w-96 bg-background border border-border rounded-lg shadow-2xl z-50 overflow-hidden`}
          style={popoverPos ? { top: popoverPos.top, left: popoverPos.left, width: popoverPos.width } : undefined}
        >
          {/* Header */}
          <div className="flex items-center justify-between p-3 border-b border-border/50">
            <span className="text-xs font-mono font-bold text-primary">
              {isEn ? "ALERT CENTER" : "BİLDİRİM MERKEZİ"}
            </span>
            <div className="flex items-center gap-2">
              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={markAllRead}
                  className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  title={isEn ? "Mark all as read" : "Tümünü okundu olarak işaretle"}
                  aria-label={isEn ? "Mark all as read" : "Tümünü okundu olarak işaretle"}
                >
                  {isEn ? "Tümünü Okundu" : "Tümünü Okundu"}
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowSettings(!showSettings)}
                aria-pressed={showSettings}
                aria-label={isEn ? "Alert rules settings" : "Uyarı kuralları ayarları"}
                title={isEn ? "Alert rules" : "Uyarı kuralları"}
                className="p-0.5 rounded text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Settings size={12} aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setExpanded(false)}
                aria-label={isEn ? "Close alert center" : "Bildirim merkezini kapat"}
                className="p-0.5 rounded text-muted-foreground hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X size={12} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Settings */}
          {showSettings && (
            <div className="p-3 border-b border-border/50 max-h-40 overflow-y-auto">
              <span className="text-[10px] font-mono text-muted-foreground mb-2 block">
                {isEn ? "ALERT RULES" : "UYARI KURALLARI"}
              </span>
              {/* Alert rules are now managed in useAlertSystem; this panel focuses on Notification Center */}
              <span className="text-[10px] font-mono text-muted-foreground">
                {isEn ? "Alert rules are configured in the monitoring settings." : "Uyarı kuralları izleme ayarlarında yapılandırılır."}
              </span>
            </div>
          )}

          {/* Güncel Şehir Bildirimleri (from UnifiedIntelligenceContext) */}
          {tabNotifications.length > 0 && (
            <div className="border-b border-border/50 bg-amber-500/5 max-h-48 overflow-y-auto">
              <div className="px-3 py-1.5 text-[9px] font-mono font-bold uppercase tracking-wider text-amber-300 border-b border-border/30 flex items-center gap-1">
                <Zap size={10} aria-hidden="true" />
                {isEn
                  ? `Live City Updates (${tabNotifications.length})`
                  : `Güncel Şehir Bildirimleri (${tabNotifications.length})`}
              </div>
              {tabNotifications.map((tn) => (
                <div key={tn.id} className="p-2.5 border-b border-border/30 last:border-b-0 flex items-start gap-2">
                  <div className="flex-1 min-w-0">
                    <p className="text-[10px] font-mono font-bold text-foreground">
                      {translate(tn.title)}
                    </p>
                    <div className="flex flex-wrap gap-1 mt-1">
                      {tn.updatedTabs.map((tabName) => (
                        <span
                          key={tabName}
                          className="text-[8px] font-mono px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/30"
                        >
                          {t(tabName)}
                        </span>
                      ))}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => hub?.dismissHubNotification(tn.id)}
                    className="p-0.5 rounded text-muted-foreground hover:text-destructive shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    title={isEn ? "Dismiss notification" : "Bildirimi kapat"}
                    aria-label={isEn ? "Dismiss notification" : "Bildirimi kapat"}
                  >
                    <X size={10} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Citizen Alerts List (Notification Center) */}
          <div className="max-h-60 overflow-y-auto">
            {citizenAlerts.filter((a) => !a.dismissed).length === 0 && tabNotifications.length === 0 ? (
              <div className="p-4 text-center text-[11px] font-mono text-muted-foreground">
                <Bell size={20} className="mx-auto mb-2 opacity-30" aria-hidden="true" />
                {isEn ? "No active alerts" : "Aktif uyarı yok"}
              </div>
            ) : (
              citizenAlerts
                .filter((a) => !a.dismissed)
                .map((alert) => (
                  <div
                    key={alert.id}
                    className={`p-3 border-b border-border/30 flex items-start gap-2 ${
                      alert.severity === "critical" ? "bg-destructive/5" : "bg-yellow-500/5"
                    }`}
                  >
                    <div className="flex-1 min-w-0">
                      <p className="text-[11px] font-mono text-foreground/90">{translate(alert.message)}</p>
                      <div className="flex items-center gap-1.5 mt-1 flex-wrap">
                        <p
                          className="text-[9px] font-mono text-muted-foreground"
                          title={toIstanbul(alert.timestamp).toLocaleString(dateLocale)}
                        >
                          {formatRelativeTime(alert.timestamp, lang)}
                        </p>
                        {alert.sourceLabel && (
                          <span className="text-[9px] font-mono text-muted-foreground/70">
                            — {translate(alert.sourceLabel)}
                          </span>
                        )}
                        {renderSourceLink(alert.sourceUrl, alert.sourceLabel)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => dismissCitizenAlert(alert.id)}
                      aria-label={isEn ? "Dismiss alert" : "Uyarıyı kapat"}
                      className="p-0.5 rounded text-muted-foreground hover:text-destructive focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary shrink-0"
                    >
                      <X size={10} aria-hidden="true" />
                    </button>
                  </div>
                ))
            )}
          </div>

          {/* Footer */}
          <div className="p-2 border-t border-border/50 text-center">
            <span className="text-[9px] font-mono text-muted-foreground/70">
              {isEn ? "Notification Center" : "Bildirim Merkezi"} • {unreadCount} {isEn ? "unread" : "okunmamış"}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};