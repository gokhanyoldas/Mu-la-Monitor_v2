import { useMemo, useState } from "react";
import { Store, MapPin, Calendar } from "lucide-react";
import { DashboardPanel } from "../DashboardPanel";
import { useTranslation } from "@/hooks/useTranslation";
import { useMonitorStore, selectActiveDistrict } from "@/store/useMonitorStore";
import {
  LOCAL_MARKETS,
  filterLocalMarkets,
  getIstanbulDayIndex,
} from "@/data/localMarkets";

export function LocalMarketsEventsPanel() {
  const { lang } = useTranslation();
  const isEn = lang === "en";
  const activeDistrict = useMonitorStore(selectActiveDistrict);
  const [onlyToday, setOnlyToday] = useState(false);

  const todayIdx = useMemo(() => getIstanbulDayIndex(), []);

  const markets = useMemo(
    () =>
      filterLocalMarkets({
        districtSlug: activeDistrict,
        onlyOpenToday: onlyToday,
        dayIndex: todayIdx,
      }),
    [activeDistrict, onlyToday, todayIdx]
  );

  const openTodayCount = useMemo(
    () =>
      filterLocalMarkets({
        districtSlug: activeDistrict,
        onlyOpenToday: true,
        dayIndex: todayIdx,
      }).length,
    [activeDistrict, todayIdx]
  );

  const activeDistrictName = useMemo(
    () =>
      activeDistrict
        ? LOCAL_MARKETS.find((m) => m.districtSlug === activeDistrict)?.district ?? activeDistrict
        : null,
    [activeDistrict]
  );

  const badgeLabel = activeDistrictName
    ? isEn
      ? `${activeDistrictName.toUpperCase()} · AD-FREE`
      : `${activeDistrictName.toLocaleUpperCase("tr-TR")} · REKLAMSIZ`
    : isEn
      ? "13 DISTRICTS · AD-FREE"
      : "13 İLÇE · REKLAMSIZ";

  return (
    <DashboardPanel
      title={
        isEn
          ? "Village Markets & Local Producers"
          : "Köy Pazarları & Yerel Üretici Vitrini"
      }
      icon={<Store size={14} />}
      badge={badgeLabel}
      badgeVariant="info"
    >
      <div data-testid="local-markets-panel" className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOnlyToday(false)}
              className={`px-2 py-1 rounded text-[9px] font-mono border transition-colors ${
                !onlyToday
                  ? "bg-primary/15 text-primary border-primary/40"
                  : "bg-muted/20 text-muted-foreground border-border/40 hover:text-foreground"
              }`}
            >
              {isEn
                ? `All (${activeDistrict ? 1 : LOCAL_MARKETS.length})`
                : `Tümü (${activeDistrict ? 1 : LOCAL_MARKETS.length})`}
            </button>
            <button
              type="button"
              onClick={() => setOnlyToday(true)}
              className={`px-2 py-1 rounded text-[9px] font-mono border transition-colors ${
                onlyToday
                  ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/40"
                  : "bg-muted/20 text-muted-foreground border-border/40 hover:text-foreground"
              }`}
            >
              {isEn
                ? `Open Today (${openTodayCount})`
                : `Bugün Açık (${openTodayCount})`}
            </button>
          </div>
          <span className="text-[8px] font-mono text-muted-foreground/75">
            {isEn
              ? "Public civic directory · No ads or paid placements"
              : "Kamusal sivil vitrin · Reklam ve sponsorluk içermez"}
          </span>
        </div>

        {markets.length === 0 ? (
          <p className="text-[10px] font-mono text-muted-foreground text-center py-4">
            {isEn
              ? "No scheduled district market is open today for this filter."
              : "Seçili filtrede bugün kurulan haftalık pazar bulunmuyor."}
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto scrollbar-thin pr-0.5">
            {markets.map((m) => {
              const isOpenToday = m.dayIndices.includes(todayIdx);
              return (
                <div
                  key={m.id}
                  className="rounded-md border border-border/50 bg-muted/15 p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-1.5 text-[9px] font-mono">
                    <span className="inline-flex items-center gap-0.5 text-cyan-400 font-semibold">
                      <MapPin size={9} aria-hidden="true" />
                      {m.district}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded ${
                        isOpenToday
                          ? "bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 font-semibold"
                          : "bg-muted/40 text-muted-foreground"
                      }`}
                    >
                      <Calendar size={8} aria-hidden="true" />
                      {isOpenToday
                        ? isEn
                          ? "OPEN TODAY"
                          : "BUGÜN AÇIK"
                        : isEn
                          ? m.daysLabelEn
                          : m.daysLabelTr}
                    </span>
                  </div>

                  <p className="text-[10px] font-mono font-semibold text-foreground leading-snug">
                    {isEn ? m.marketNameEn : m.marketNameTr}
                  </p>

                  <div className="flex flex-wrap gap-1">
                    {(isEn ? m.localProduceEn : m.localProduceTr).map((item) => (
                      <span
                        key={item}
                        className="text-[8px] font-mono px-1.5 py-0.5 rounded bg-background/70 border border-border/40 text-muted-foreground"
                      >
                        {item}
                      </span>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <p className="text-[8px] font-mono text-muted-foreground/75 pt-1 border-t border-border/20">
          {isEn
            ? "Share free village market updates or producer announcements in Town Square → Market / Producer."
            : "Ücretsiz köy pazarı veya yerel üretici duyurularınızı Şehir Meydanı → Pazar / Üretici kategorisinde paylaşabilirsiniz."}
        </p>
      </div>
    </DashboardPanel>
  );
}
