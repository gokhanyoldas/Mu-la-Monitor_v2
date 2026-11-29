import { useState, useEffect, useCallback } from "react";
import { DashboardPanel } from "../DashboardPanel";
import { Bus, RefreshCw, Loader2, Clock } from "lucide-react";
import { DataOriginBadge, type DataOrigin } from "../DataOriginBadge";
import { supabase } from "@/integrations/supabase/client";
import { useTranslation } from "@/hooks/useTranslation";

type BusRoute = {
  carrier: string;
  from: string;
  to: string;
  departures: string[];
  duration: string;
  price: string;
  type: "şehirlerarası" | "ilçe";
  // MUTTAŞ resmi hat verisi (varsa)
  line?: string;
  weekday?: string[];
  saturday?: string[];
  sunday?: string[];
  // Gidiş (from kalkış) ve Dönüş (to kalkış) ayrı listeler
  outbound_weekday?: string[]; outbound_saturday?: string[]; outbound_sunday?: string[];
  return_weekday?: string[]; return_saturday?: string[]; return_sunday?: string[];
  return_price?: string;
  source?: string;
  dataMode?: DataOrigin | "partial";
};

const mockRoutes: BusRoute[] = [
  { carrier: "Muğla Koop.", from: "Muğla", to: "Bodrum", departures: ["06:00","07:30","09:00","10:30","12:00","13:30","15:00","16:30","18:00","19:30"], duration: "2s 45dk", price: "₺180", type: "ilçe", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Muğla Koop.", from: "Muğla", to: "Fethiye", departures: ["06:30","08:00","09:30","11:00","13:00","15:00","17:00","19:00"], duration: "2s 15dk", price: "₺150", type: "ilçe", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Muğla Koop.", from: "Muğla", to: "Marmaris", departures: ["07:00","08:30","10:00","12:00","14:00","16:00","18:00","20:00"], duration: "1s 30dk", price: "₺120", type: "ilçe", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Muğla Koop.", from: "Muğla", to: "Dalaman", departures: ["07:00","09:00","11:00","14:00","16:30","19:00"], duration: "1s 45dk", price: "₺130", type: "ilçe", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Muğla Koop.", from: "Muğla", to: "Milas", departures: ["06:30","07:30","08:30","09:30","10:30","11:30","13:00","14:30","16:00","17:30","19:00"], duration: "45dk", price: "₺70", type: "ilçe", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Pamukkale, Kamil Koç, Metro", from: "Muğla", to: "İstanbul", departures: ["09:30","10:45","12:29","16:30","18:45","21:29","22:45"], duration: "11s", price: "₺1599", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Kamil Koç, Pamukkale, Metro", from: "Muğla", to: "Ankara", departures: ["05:00","07:20","09:00","12:15","17:00","21:00"], duration: "9s 30dk", price: "₺1050", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Metro, Kamil Koç, Pamukkale", from: "Muğla", to: "İzmir", departures: ["06:00","08:00","10:00","12:00","14:00","16:00","18:00","20:00"], duration: "3s 30dk", price: "₺420", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Pamukkale, Kamil Koç, Metro", from: "Muğla", to: "Antalya", departures: ["05:30","07:30","10:00","13:00","16:00","19:00"], duration: "5s", price: "₺850", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Kamil Koç, Pamukkale, Metro", from: "Muğla", to: "Denizli", departures: ["07:00","09:00","10:00","12:00","15:00","18:00"], duration: "3s", price: "₺420", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
  { carrier: "Balıkesir Uludağ, Kamil Koç, Metro", from: "Muğla", to: "Bursa", departures: ["05:00","07:30","10:00","13:00","16:00","19:00"], duration: "7s", price: "₺1120", type: "şehirlerarası", source: "Referans sefer planı", dataMode: "reference" },
];

const getNextDeparture = (departures: string[]) => {
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (const d of departures) {
    const [h, m] = d.split(":").map(Number);
    if (h * 60 + m > nowMin) return d;
  }
  return departures[0]; // tomorrow's first
};

export const BusScheduleSection = () => {
  const { lang } = useTranslation();
  const isEn = lang === "en";
  const [routes, setRoutes] = useState<BusRoute[]>(mockRoutes);
  const [filter, setFilter] = useState<"all" | "ilçe" | "şehirlerarası">("all");
  const [direction, setDirection] = useState<"gidiş" | "dönüş">("gidiş");
  const [loading, setLoading] = useState(false);
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(null);
  const [dataMode, setDataMode] = useState<DataOrigin | "partial">("reference");

  const fetchLiveData = useCallback(async () => {
    setLoading(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const { data, error } = session?.access_token
        ? await supabase.functions.invoke("transport-scrape", {
            body: { type: "bus" },
          })
        : { data: null, error: null };
      if (!error && data?.routes?.length) {
        // MUTTAŞ hat verisini UI formatına normalize et
        const normalized = data.routes.map((r: Record<string, unknown>) => {
          const weekday = (r.weekday as string[]) ?? (r.departures as string[]) ?? [];
          return {
            carrier: String(r.carrier ?? "MUTTAŞ"),
            from: String(r.from ?? "Muğla"),
            to: String(r.to ?? ""),
            // Şehirlerarası rotalarda backend tüm günler için aynı kalkış/varış listesini kullanır
            departures: weekday.length > 0 ? weekday : ["—"],
            duration: String(r.duration ?? "—"),
            price: String(r.price ?? "—"),
            type: (String(r.type ?? "ilçe") === "şehirlerarası" ? "şehirlerarası" : "ilçe") as BusRoute["type"],
            line: r.line ? String(r.line) : undefined,
            weekday, saturday: (r.saturday as string[]) ?? [], sunday: (r.sunday as string[]) ?? [],
            outbound_weekday: (r.outbound_weekday as string[]) ?? weekday,
            outbound_saturday: (r.outbound_saturday as string[]) ?? weekday,
            outbound_sunday: (r.outbound_sunday as string[]) ?? weekday,
            return_weekday: (r.return_weekday as string[]) ?? [],
            return_saturday: (r.return_saturday as string[]) ?? [],
            return_sunday: (r.return_sunday as string[]) ?? [],
            return_price: r.return_price ? String(r.return_price) : undefined,
            source: r.source ? String(r.source) : "MUTTAŞ canlı veri",
            dataMode: data.partial || data.stale || data.status === "partial" ? "partial" : "live",
          };
        });
        // Backend şehirlerarası döndürmediyse (henüz deploy edilmemiş olabilir),
        // mockRoutes'taki şehirlerarası rotaları koru — panel boş görünmesin.
        const hasIntercity = normalized.some((r) => r.type === "şehirlerarası");
        const merged = hasIntercity
          ? normalized
          : [...normalized, ...mockRoutes.filter((r) => r.type === "şehirlerarası")];
        setRoutes(merged);
        setDataMode(data.partial || data.stale || data.status === "partial" ? "partial" : "live");
        setLastFetchedAt(
          typeof data.fetched_at === "string"
            ? data.fetched_at
            : typeof data.updated_at === "string" ? data.updated_at : null,
        );
      } else {
        // Edge çağrısı boş/başarısız — kalıcı cache'ten son-bilinen veriyi oku
        // (mockRoutes'a düşmek yerine en son canlı snapshot gösterilir).
        const { data: cache } = await supabase.from("live_data_cache")
          .select("data, fetched_at").eq("data_type", "bus_schedule").maybeSingle();
        const cached = cache?.data as { routes?: Record<string, unknown>[] } | null;
        if (cached?.routes?.length) {
          const normalized = cached.routes.map((r: Record<string, unknown>) => {
            const weekday = (r.weekday as string[]) ?? (r.departures as string[]) ?? [];
            return {
              carrier: String(r.carrier ?? "MUTTAŞ"),
              from: String(r.from ?? "Muğla"),
              to: String(r.to ?? ""),
              departures: weekday.length > 0 ? weekday : ["—"],
              duration: String(r.duration ?? "—"),
              price: String(r.price ?? "—"),
              type: (String(r.type ?? "ilçe") === "şehirlerarası" ? "şehirlerarası" : "ilçe") as BusRoute["type"],
              weekday, saturday: (r.saturday as string[]) ?? [], sunday: (r.sunday as string[]) ?? [],
              outbound_weekday: (r.outbound_weekday as string[]) ?? weekday,
              outbound_saturday: (r.outbound_saturday as string[]) ?? weekday,
              outbound_sunday: (r.outbound_sunday as string[]) ?? weekday,
              return_weekday: (r.return_weekday as string[]) ?? [],
              return_saturday: (r.return_saturday as string[]) ?? [],
              return_sunday: (r.return_sunday as string[]) ?? [],
              return_price: r.return_price ? String(r.return_price) : undefined,
              source: r.source ? String(r.source) : "Önbellekteki son MUTTAŞ verisi",
              dataMode: "cached" as const,
            };
          });
          if (normalized.length) {
            setRoutes(normalized);
            setDataMode("cached");
            setLastFetchedAt(cache?.fetched_at ?? null);
          }
        }
      }
    } catch {
      // keep mock
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchLiveData();
    const interval = setInterval(fetchLiveData, 15 * 60 * 1000);
    return () => clearInterval(interval);
  }, [fetchLiveData]);

  const filtered = filter === "all" ? routes : routes.filter((r) => r.type === filter);

  return (
    <DashboardPanel
      title="Otobüs Seferleri"
      icon={<Bus size={14} />}
      badge={dataMode === "partial" ? (isEn ? "PARTIAL DATA" : "KISMİ VERİ") : dataMode === "live" ? "CANLI" : dataMode === "cached" ? "ÖNBELLEK" : "REFERANS"}
      badgeVariant={dataMode === "live" ? "live" : dataMode === "cached" || dataMode === "partial" ? "info" : "warning"}
      count={filtered.length}
    >
      <DataOriginBadge origin={dataMode === "partial" ? "cached" : dataMode} className="mb-2" />
      <p className="text-[8px] font-mono text-muted-foreground mb-2">
        {isEn ? "Source" : "Kaynak"}: {routes.find((route) => route.source)?.source ?? (dataMode === "reference" ? (isEn ? "Reference schedule" : "Referans sefer planı") : "MUTTAŞ")}
      </p>
      {/* Filters + Direction toggle */}
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1">
          {/* Gidiş / Dönüş toggle */}
          <div className="flex gap-0.5 mr-2 p-0.5 bg-muted/30 rounded">
            {(["gidiş", "dönüş"] as const).map((dir) => (
              <button
                key={dir}
                onClick={() => setDirection(dir)}
                className={`text-[9px] font-mono px-2 py-0.5 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  direction === dir
                    ? "bg-primary/20 text-primary border border-primary/30 font-bold"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {dir === "gidiş" ? (isEn ? "→ Outbound" : "→ Gidiş") : (isEn ? "← Return" : "← Dönüş")}
              </button>
            ))}
          </div>
          {([
            ["all", isEn ? "All" : "Tümü"],
            ["ilçe", isEn ? "District" : "İlçe"],
            ["şehirlerarası", isEn ? "Intercity" : "Şehirlerarası"],
          ] as const).map(([val, label]) => (
            <button
              key={val}
              onClick={() => setFilter(val)}
              className={`text-[10px] font-mono px-2 py-1 rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                filter === val
                  ? "bg-primary/20 text-primary border border-primary/30"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          {lastFetchedAt && !Number.isNaN(new Date(lastFetchedAt).getTime()) && (
            <span className="text-[8px] font-mono text-muted-foreground">
              {isEn ? "Fetched" : "Alındı"}: {new Date(lastFetchedAt).toLocaleString(isEn ? "en-US" : "tr-TR")}
            </span>
          )}
          <button
            onClick={fetchLiveData}
            disabled={loading}
            aria-label={isEn ? "Refresh bus schedules" : "Otobüs seferlerini yenile"}
            className="text-muted-foreground hover:text-foreground p-1 rounded hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {loading ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
          </button>
        </div>
      </div>

      {/* Routes */}
      <div className="space-y-1.5 max-h-[400px] overflow-y-auto">
        {filtered.map((route, i) => {
          const isReturn = direction === "dönüş";
          const times = isReturn
            ? (route.return_weekday ?? route.departures)
            : (route.outbound_weekday ?? route.departures);
          const displayTimes = times.length > 0 ? times : route.departures;
          const next = getNextDeparture(displayTimes);
          const displayPrice = isReturn ? (route.return_price ?? route.price) : route.price;
          const displayDuration = isEn
            ? route.duration.replace(/(\d+)s\b/g, "$1h").replace(/(\d+)dk\b/g, "$1m")
            : route.duration;
          return (
            <div key={i} className="px-2.5 py-2 rounded bg-muted/10 hover:bg-muted/25 transition-colors">
              <div className="flex items-center justify-between mb-1">
                <div className="flex items-center gap-2">
                  <span className="text-[10px] font-mono font-bold text-foreground">
                    {isReturn ? `${route.to} → ${route.from}` : `${route.from} → ${route.to}`}
                  </span>
                  <span className={`text-[8px] font-mono px-1.5 py-0.5 rounded ${
                    route.type === "ilçe" ? "bg-accent/15 text-accent" : "bg-primary/15 text-primary"
                  }`}>
                    {route.type === "ilçe" ? (isEn ? "DISTRICT" : "İLÇE") : (isEn ? "INTERCITY" : "ŞEHİRLERARASI")}
                  </span>
                </div>
                <span className="text-[10px] font-mono font-bold text-accent">{displayPrice}</span>
              </div>
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <span className="text-[9px] text-muted-foreground">{route.carrier}</span>
                  <DataOriginBadge origin={route.dataMode === "partial" ? "cached" : route.dataMode ?? (dataMode === "partial" ? "cached" : dataMode)} />
                  <span className="text-[8px] text-muted-foreground">•</span>
                  <span className="text-[9px] text-muted-foreground flex items-center gap-0.5">
                    <Clock size={8} /> {displayDuration}
                  </span>
                </div>
                <div className="flex items-center gap-1">
                  <span className="text-[8px] text-muted-foreground">{isEn ? "Next:" : "Sonraki:"}</span>
                  <span className="text-[10px] font-mono font-bold text-success">{next}</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-1 mt-1.5">
                {displayTimes.map((d) => {
                  const isNext = d === next;
                  return (
                    <span
                      key={d}
                      className={`text-[8px] font-mono px-1 py-0.5 rounded ${
                        isNext ? "bg-success/20 text-success font-bold" : "bg-muted/30 text-muted-foreground"
                      }`}
                    >
                      {d}
                    </span>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {/* Summary */}
      <div className="flex items-center gap-3 mt-2 pt-2 border-t border-border/30 text-[9px] font-mono text-muted-foreground">
        <span>{isEn ? `Total: ${filtered.length} routes` : `Toplam: ${filtered.length} hat`}</span>
        <span>•</span>
        <span>
          {isEn
            ? `${direction === "dönüş" ? "Return" : "Outbound"} trips:`
            : `${direction === "dönüş" ? "Dönüş" : "Gidiş"} sefer:`}{" "}
          {filtered.reduce((s, r) => {
            const t = direction === "dönüş"
              ? (r.return_weekday ?? r.departures)
              : (r.outbound_weekday ?? r.departures);
            return s + (t.length > 0 ? t.length : r.departures.length);
          }, 0)}
        </span>
      </div>
    </DashboardPanel>
  );
};
