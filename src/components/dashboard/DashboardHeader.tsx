import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { DISTRICTS, getDistrictBySlug } from "@/data/districts";
import { MapPin, ChevronDown, Send, Settings, Shield } from "lucide-react";
import { AlertPanel } from "./AlertPanel";
import { AccessibilityToolbar } from "./AccessibilityToolbar";
import { AccountMenu } from "./AccountMenu";
import { LanguageSwitcher } from "@/components/LanguageSwitcher";
import { NotificationBell } from "@/components/NotificationBell";
import { useTranslation } from "@/hooks/useTranslation";
import { useAuth } from "@/hooks/useAuth";
import { useMonitorStore, selectLastSyncedAt, selectActiveDistrict } from "@/store/useMonitorStore";
import { formatRelativeTime } from "@/lib/time-utils";
import { toIstanbul } from "@/lib/istanbulTime";

export type DashboardTab = "genel" | "diyagram" | "ekonomi" | "cevre" | "turizm" | "ulasim" | "sosyal" | "guvenlik" | "enerji" | "protokol";

const DEFAULT_TELEGRAM_CHANNEL_URL = "https://t.me/muglamonitor";

export function resolveTelegramChannelUrl(raw?: string): string {
  const candidate = (raw ?? import.meta.env.VITE_TELEGRAM_CHANNEL_URL ?? "").trim();
  if (!candidate) return DEFAULT_TELEGRAM_CHANNEL_URL;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
  } catch {
    // geçersiz URL yedeğe düşer
  }
  return DEFAULT_TELEGRAM_CHANNEL_URL;
}

interface DashboardHeaderProps {
  activeTab?: DashboardTab;
  onTabChange?: (tab: DashboardTab) => void;
  activeDistrict?: string | null;
  onDistrictChange?: (districtSlug: string | null) => void;
}

const allTabs: { label: string; value: DashboardTab }[] = [
  { label: "Sosyal", value: "sosyal" },
  { label: "Diyagram", value: "diyagram" },
  { label: "Ekonomi", value: "ekonomi" },
  { label: "Çevre", value: "cevre" },
  { label: "Turizm", value: "turizm" },
  { label: "Ulaşım", value: "ulasim" },
  { label: "Güvenlik", value: "guvenlik" },
  { label: "Enerji", value: "enerji" },
  { label: "Muğla Protokol", value: "protokol" },
];

// "Diyagram" (InvestigationHub) and "Muğla Protokol" (ProtocolSection) are
// internal, staff-only panels. They are hidden from guests and regular
// citizens on the public view (/ and /vatandas).
const INTERNAL_TABS: DashboardTab[] = ["diyagram", "protokol"];

export const DashboardHeader = ({
  activeTab = "genel",
  onTabChange,
  activeDistrict: activeDistrictProp,
  onDistrictChange,
}: DashboardHeaderProps) => {
  const { lang, t } = useTranslation();
  const { canManageData, canRunAdminActions } = useAuth();
  const storeDistrict = useMonitorStore(selectActiveDistrict);
  const lastSyncedAt = useMonitorStore(selectLastSyncedAt);
  const activeDistrict = activeDistrictProp !== undefined ? activeDistrictProp : storeDistrict;
  const activeDistrictObj = activeDistrict ? getDistrictBySlug(activeDistrict) : undefined;
  const [time, setTime] = useState(new Date());
  const [districtOpen, setDistrictOpen] = useState(false);
  // Dropdown, overflow-x-auto tab barının kırpmasından kaçınmak için fixed konumlanır
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const districtBtnRef = useRef<HTMLButtonElement>(null);
  const navigate = useNavigate();

  const showManagementLink = canManageData || canRunAdminActions;

  // Public citizens see only citizen-facing tabs; internal panels are staff-only.
  const tabs = showManagementLink
    ? allTabs
    : allTabs.filter((tab) => !INTERNAL_TABS.includes(tab.value));

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDistrictOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDistrictOpen(false);
    };
    const closeOnScroll = (e: Event) => {
      const target = e.target;
      if (target instanceof Node && dropdownRef.current?.contains(target)) {
        return;
      }
      if (
        target !== window &&
        target !== document &&
        target !== document.documentElement &&
        target !== document.body
      ) {
        return;
      }
      setDistrictOpen(false);
    };
    const closeOnResize = () => setDistrictOpen(false);
    document.addEventListener("mousedown", handleClick);
    document.addEventListener("keydown", handleKey);
    window.addEventListener("scroll", closeOnScroll, true);
    window.addEventListener("resize", closeOnResize);
    return () => {
      document.removeEventListener("mousedown", handleClick);
      document.removeEventListener("keydown", handleKey);
      window.removeEventListener("scroll", closeOnScroll, true);
      window.removeEventListener("resize", closeOnResize);
    };
  }, []);

  const toggleDistrictMenu = () => {
    if (!districtOpen && districtBtnRef.current) {
      const r = districtBtnRef.current.getBoundingClientRect();
      setMenuPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 172)) });
    }
    setDistrictOpen((v) => !v);
  };

  useEffect(() => {
    const timer = setInterval(() => setTime(toIstanbul(new Date())), 1000);
    return () => clearInterval(timer);
  }, []);

  const formatDate = (d: Date) => {
    const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "tr-TR";
    return d.toLocaleDateString(locale, {
      weekday: "short",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  };

  const formatTime = (d: Date) => {
    return d.toLocaleTimeString(lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "tr-TR", {
      hour12: false,
      timeZone: "Europe/Istanbul",
    });
  };

  return (
    <header className="border-b border-border bg-secondary/20 backdrop-blur-sm sticky top-0 z-50">
      <div className="flex items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-4 py-2">
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-md bg-primary/20 border border-primary/30 flex items-center justify-center shrink-0">
              <span className="text-primary font-mono font-bold text-xs sm:text-sm">M</span>
            </div>
            <div className="min-w-0">
              <h1 className="font-mono text-xs sm:text-sm font-bold tracking-wider whitespace-nowrap">
                <span className="text-primary">MUĞLA</span>
                <span className="text-muted-foreground ml-1 hidden sm:ml-1.5 sm:inline">
                  {lang === "en" ? "MONITOR" : "MONİTÖR"}
                </span>
              </h1>
              <p className="text-[8px] sm:text-[9px] font-mono text-muted-foreground tracking-widest uppercase hidden lg:block truncate">
                {t("Bölgesel İstihbarat Paneli")}
              </p>
            </div>
          </div>
          <div className="hidden xl:flex items-center gap-2 ml-3 shrink-0">
            {lastSyncedAt && (
              <span
                data-testid="header-last-update"
                className="text-[9px] font-mono text-muted-foreground whitespace-nowrap"
              >
                {t("SON GÜNCELLEME")}: {formatRelativeTime(lastSyncedAt, lang)}
              </span>
            )}
          </div>
        </div>

        <div className="flex flex-nowrap shrink-0 items-center justify-end gap-1 sm:gap-2">
          {/* Görünüm menüsü (Sade/Uzman, A-/A+, Yüksek Kontrast) */}
          <AccessibilityToolbar />

          {/* Hızlı TR / EN Dil Seçici */}
          <LanguageSwitcher />

          {/* Sade Telegram Bülteni bağlantısı */}
          <a
            href={resolveTelegramChannelUrl()}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="header-telegram-link"
            aria-label={lang === "en" ? "Telegram Briefing" : "Telegram Bülteni"}
            title={lang === "en" ? "Follow daily Muğla updates on Telegram" : "Günlük Muğla özetini Telegram kanalından takip et"}
            className="hidden sm:inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md border border-border/50 bg-muted/15 hover:bg-primary/15 hover:border-primary/40 hover:text-primary text-[10px] font-mono text-muted-foreground transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <Send size={11} className="text-primary shrink-0" aria-hidden="true" />
            <span className="hidden lg:inline">
              {lang === "en" ? "Telegram Briefing" : "Telegram Bülteni"}
            </span>
          </a>

          {/* Hesap durumu, günlük bülten tercihi ve tek tıkla çıkış */}
          <AccountMenu />

          {/* Tarayıcı bildirimleri — mobilde yalnızca uygulama içi bildirim merkezi (AlertPanel) gösterilir;
            ikisi de çan simgesi taşıdığı için mobilde tek işlevsel çan bırakılır. */}
          <div className="hidden sm:block">
            <NotificationBell />
          </div>

          {/* Şehir bildirim merkezi */}
          <AlertPanel />

          {/* Yönetim Paneli bağlantısı — yalnızca yönetici/analist */}
          {showManagementLink && (
            <a
              href="/yonetim"
              data-testid="header-management-link"
              aria-label={t("Yönetim Paneli")}
              title={t("Kurumsal yönetim paneline git")}
              className="hidden sm:inline-flex items-center gap-1.5 px-2 py-1.5 rounded-md border border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/20 hover:border-destructive/50 text-[10px] font-mono transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-destructive"
            >
              <Shield className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="hidden lg:inline">{t("Yönetim Paneli")}</span>
            </a>
          )}

          <div className="hidden lg:block text-right pl-1 border-l border-border/40">
            <div className="text-[11px] sm:text-xs font-mono tabular-nums-stat text-foreground font-medium whitespace-nowrap">
              {formatTime(time)}
            </div>
            <div className="text-[8px] sm:text-[9px] font-mono text-muted-foreground whitespace-nowrap">
              {formatDate(time)}
            </div>
          </div>
        </div>
      </div>

      {/* Category tabs — mobile scrollable with right-edge scroll cue */}
      <div className="relative border-t border-border/50">
        <nav
          aria-label={lang === "en" ? "Dashboard sections" : "Panel sekmeleri"}
          className="flex items-center gap-1 px-2 pr-8 sm:px-4 py-1.5 overflow-x-auto scrollbar-hide"
        >
          {tabs.map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => onTabChange?.(tab.value)}
              aria-current={activeTab === tab.value ? "page" : undefined}
              className={`text-[10px] font-mono px-2.5 sm:px-3 py-1 rounded whitespace-nowrap transition-colors flex-shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                activeTab === tab.value
                  ? "bg-primary/20 text-primary border border-primary/30"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
              }`}
            >
              {t(tab.label)}
            </button>
          ))}

          {/* İlçeler dropdown — fixed konum: tab barı overflow kırpmasını aşar */}
          <div className="ml-1 flex-shrink-0" ref={dropdownRef}>
            <button
              ref={districtBtnRef}
              type="button"
              data-testid="district-selector-trigger"
              onClick={toggleDistrictMenu}
              aria-expanded={districtOpen}
              aria-haspopup="menu"
              aria-label={lang === "en" ? "Select district" : "İlçe seç"}
              className={`flex items-center gap-1 px-2.5 py-1 rounded text-[10px] font-mono whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                districtOpen || activeDistrictObj
                  ? "text-primary bg-primary/15 border border-primary/30"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
              }`}
            >
              <MapPin size={10} aria-hidden="true" />
              {activeDistrictObj ? activeDistrictObj.name : t("İlçeler")}
              <ChevronDown size={9} aria-hidden="true" className={`transition-transform ${districtOpen ? "rotate-180" : ""}`} />
            </button>
            {districtOpen && menuPos && (
              <div
                role="menu"
                aria-label={lang === "en" ? "Muğla districts" : "Muğla ilçeleri"}
                className="fixed w-48 bg-background border border-border rounded-md shadow-xl z-[999] overflow-hidden"
                style={{ top: menuPos.top, left: menuPos.left }}
              >
                <div className="py-0.5 max-h-64 overflow-y-auto scrollbar-thin">
                  {onDistrictChange && activeDistrictObj && (
                    <button
                      type="button"
                      role="menuitem"
                      data-testid="district-option-all"
                      onClick={() => {
                        onDistrictChange(null);
                        setDistrictOpen(false);
                      }}
                      className="w-full flex items-center gap-1.5 px-3 py-1.5 text-[10px] font-mono text-primary hover:bg-muted/40 border-b border-border/40 transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                    >
                      {lang === "en" ? "All Muğla (13 Districts)" : "Tüm Muğla (13 İlçe)"}
                    </button>
                  )}
                  {DISTRICTS.map((d) => {
                    const isSelected = activeDistrictObj?.slug === d.slug;
                    return (
                      <button
                        key={d.slug}
                        type="button"
                        role="menuitem"
                        data-testid={`district-option-${d.slug}`}
                        onClick={() => {
                          navigate(`/ilce/${d.slug}`);
                          setDistrictOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-1.5 text-[10px] font-mono text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary ${
                          isSelected ? "bg-primary/15 text-primary" : "hover:bg-muted/40"
                        }`}
                      >
                        <span className="flex items-center gap-1.5">
                          <span aria-hidden="true">{d.emoji}</span>
                          <span className={isSelected ? "font-bold text-primary" : ""}>{d.name}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </nav>
        <div
          aria-hidden="true"
          data-testid="tab-bar-scroll-cue"
          className="pointer-events-none absolute inset-y-0 right-0 w-8 bg-gradient-to-l from-background/95 to-transparent sm:hidden"
        />
      </div>
    </header>
  );
};
