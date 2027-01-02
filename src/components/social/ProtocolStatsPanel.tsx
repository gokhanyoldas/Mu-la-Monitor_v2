import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  BarChart3,
  Building2,
  User,
  Award,
  Search,
  ExternalLink,
  Calendar,
  MapPin,
  Loader2,
  ChevronDown,
  ChevronUp,
  Newspaper,
} from "lucide-react";
import { DashboardPanel } from "@/components/dashboard/DashboardPanel";
import { supabase } from "@/integrations/supabase/client";
import { useTranslation } from "@/hooks/useTranslation";
import { formatRelativeTime } from "@/lib/time-utils";
import type { ProtocolEntityKind } from "@/lib/protocolStatsMatcher";

export type StatsPeriod = "daily" | "weekly" | "monthly" | "yearly";

export interface RollupQueryRow {
  day: string;
  entity_kind: ProtocolEntityKind;
  entity_key: string;
  display_name: string;
  title_or_category: string | null;
  district: string | null;
  platform: string;
  mention_count: number;
  unique_story_count: number;
  positive_count: number;
  neutral_count: number;
  negative_count: number;
}

export interface EvidenceQueryRow {
  id: string;
  entity_kind: ProtocolEntityKind;
  entity_key: string;
  post_id: string;
  day: string;
  platform: string;
  title_snippet: string;
  source_url: string | null;
  source_name: string | null;
  sentiment: "positive" | "neutral" | "negative";
  district: string | null;
  published_at: string;
}

export interface AggregatedEntityStat {
  entityKey: string;
  entityKind: ProtocolEntityKind;
  displayName: string;
  titleOrCategory: string | null;
  district: string | null;
  mentionCount: number;
  uniqueStoryCount: number;
  positiveCount: number;
  neutralCount: number;
  negativeCount: number;
  platforms: Record<string, number>;
}

const PERIOD_DAYS: Record<StatsPeriod, number> = {
  daily: 1,
  weekly: 7,
  monthly: 30,
  yearly: 365,
};

const PERIOD_LABELS: Record<StatsPeriod, { tr: string; en: string }> = {
  daily: { tr: "Günlük (24s)", en: "Daily (24h)" },
  weekly: { tr: "Haftalık (7g)", en: "Weekly (7d)" },
  monthly: { tr: "Aylık (30g)", en: "Monthly (30d)" },
  yearly: { tr: "Yıllık (12 Ay)", en: "Yearly (12m)" },
};

const DISTRICTS_LIST = [
  "Muğla Geneli",
  "Bodrum",
  "Dalaman",
  "Datça",
  "Fethiye",
  "Kavaklıdere",
  "Köyceğiz",
  "Marmaris",
  "Menteşe",
  "Milas",
  "Ortaca",
  "Seydikemer",
  "Ula",
  "Yatağan",
];

function istanbulDateOffset(daysBack: number): string {
  const d = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Istanbul" }).format(d);
}

/** Günlük rollup satırlarını entity_key bazında toplar (dönem fark etmeksizin). */
export function aggregateRollupRows(rows: RollupQueryRow[]): AggregatedEntityStat[] {
  const map = new Map<string, AggregatedEntityStat>();
  for (const r of rows) {
    let cur = map.get(r.entity_key);
    if (!cur) {
      cur = {
        entityKey: r.entity_key,
        entityKind: r.entity_kind,
        displayName: r.display_name,
        titleOrCategory: r.title_or_category,
        district: r.district,
        mentionCount: 0,
        uniqueStoryCount: 0,
        positiveCount: 0,
        neutralCount: 0,
        negativeCount: 0,
        platforms: {},
      };
      map.set(r.entity_key, cur);
    }
    cur.mentionCount += r.mention_count;
    cur.uniqueStoryCount += r.unique_story_count;
    cur.positiveCount += r.positive_count;
    cur.neutralCount += r.neutral_count;
    cur.negativeCount += r.negative_count;
    cur.platforms[r.platform] = (cur.platforms[r.platform] ?? 0) + r.mention_count;
  }
  return Array.from(map.values()).sort(
    (a, b) => b.uniqueStoryCount - a.uniqueStoryCount || b.mentionCount - a.mentionCount
  );
}

export function ProtocolStatsPanel() {
  const { lang } = useTranslation();
  const isEn = lang === "en";

  const [period, setPeriod] = useState<StatsPeriod>("weekly");
  const [kindFilter, setKindFilter] = useState<ProtocolEntityKind | "all">("all");
  const [districtFilter, setDistrictFilter] = useState<string>("all");
  const [search, setSearch] = useState("");
  const [showAll, setShowAll] = useState(false);

  const [rows, setRows] = useState<RollupQueryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [earliestDay, setEarliestDay] = useState<string | null>(null);

  // Selected entity evidence drawer
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<EvidenceQueryRow[]>([]);
  const [evidenceLoading, setEvidenceLoading] = useState(false);

  const sinceDay = useMemo(() => istanbulDateOffset(PERIOD_DAYS[period] - 1), [period]);

  useEffect(() => {
    let cancelled = false;
    const loadEarliest = async () => {
      try {
        const { data } = await (supabase as any)
          .from("protocol_mention_daily_rollup")
          .select("day")
          .order("day", { ascending: true })
          .limit(1)
          .maybeSingle();
        if (!cancelled && data?.day) setEarliestDay(String(data.day));
      } catch {
        // ignore
      }
    };
    void loadEarliest();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const loadStats = async () => {
      setLoading(true);
      try {
        const { data, error } = await (supabase as any)
          .from("protocol_mention_daily_rollup")
          .select(
            "day,entity_kind,entity_key,display_name,title_or_category,district,platform,mention_count,unique_story_count,positive_count,neutral_count,negative_count"
          )
          .gte("day", sinceDay)
          .limit(5000);
        if (!cancelled && !error && Array.isArray(data)) {
          setRows(data as RollupQueryRow[]);
        } else if (!cancelled) {
          setRows([]);
        }
      } catch {
        if (!cancelled) setRows([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void loadStats();
    return () => {
      cancelled = true;
    };
  }, [sinceDay]);

  const loadEvidenceForEntity = useCallback(
    async (entityKey: string) => {
      setEvidenceLoading(true);
      try {
        const { data, error } = await (supabase as any)
          .from("protocol_mention_evidence")
          .select(
            "id,entity_kind,entity_key,post_id,day,platform,title_snippet,source_url,source_name,sentiment,district,published_at"
          )
          .eq("entity_key", entityKey)
          .gte("day", sinceDay)
          .order("published_at", { ascending: false })
          .limit(30);
        if (!error && Array.isArray(data)) {
          setEvidence(data as EvidenceQueryRow[]);
        } else {
          setEvidence([]);
        }
      } catch {
        setEvidence([]);
      } finally {
        setEvidenceLoading(false);
      }
    },
    [sinceDay]
  );

  const scrolledHashRef = useRef(false);

  // Re-fetch open evidence drawer when period changes
  useEffect(() => {
    if (selectedKey) {
      void loadEvidenceForEntity(selectedKey);
    }
  }, [selectedKey, loadEvidenceForEntity]);

  // /social-intel#protokol-istatistik ile gelindiğinde veriler yüklenince bölüme kaydır
  useEffect(() => {
    if (scrolledHashRef.current || loading) return;
    if (typeof window !== "undefined" && window.location.hash === "#protokol-istatistik") {
      scrolledHashRef.current = true;
      const el = document.getElementById("protokol-istatistik");
      if (el && typeof el.scrollIntoView === "function") {
        el.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
  }, [loading]);

  const aggregated = useMemo(() => aggregateRollupRows(rows), [rows]);

  const filtered = useMemo(() => {
    const q = search.trim().toLocaleLowerCase("tr-TR");
    return aggregated.filter((item) => {
      if (kindFilter !== "all" && item.entityKind !== kindFilter) return false;
      if (districtFilter !== "all" && item.district !== districtFilter) return false;
      if (q) {
        const hay = `${item.displayName} ${item.titleOrCategory ?? ""} ${item.district ?? ""}`.toLocaleLowerCase("tr-TR");
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [aggregated, kindFilter, districtFilter, search]);

  const visibleList = showAll ? filtered : filtered.slice(0, 12);

  const accumulatedDays = useMemo(() => {
    if (!earliestDay) return 0;
    const diff = Date.now() - Date.parse(earliestDay);
    return Math.max(1, Math.min(365, Math.floor(diff / (24 * 60 * 60 * 1000)) + 1));
  }, [earliestDay]);

  const kindBadge = (kind: ProtocolEntityKind) => {
    if (kind === "institution") {
      return {
        icon: <Building2 size={10} aria-hidden="true" />,
        label: isEn ? "Institution" : "Kurum",
        cls: "bg-cyan-500/15 text-cyan-400 border-cyan-500/30",
      };
    }
    if (kind === "person") {
      return {
        icon: <User size={10} aria-hidden="true" />,
        label: isEn ? "Person" : "Kişi",
        cls: "bg-violet-500/15 text-violet-300 border-violet-500/30",
      };
    }
    return {
      icon: <Award size={10} aria-hidden="true" />,
      label: isEn ? "Title" : "Ünvan",
      cls: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    };
  };

  return (
    <section id="protokol-istatistik" data-testid="protocol-stats-panel">
      <DashboardPanel
        title={
          isEn
            ? "Protocol, Institution & Title Press Statistics"
            : "Muğla Protokol · Kurum · Ünvan Basın & Sosyal Medya İstatistikleri"
        }
        icon={<BarChart3 size={14} />}
        badge={`${filtered.length} ${isEn ? "ENTITIES" : "VARLIK"}`}
        badgeVariant="info"
      >
        <div className="space-y-3">
          {/* Period selector + honest accumulation note */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1">
              {(["daily", "weekly", "monthly", "yearly"] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPeriod(p)}
                  className={`px-2.5 py-1 rounded text-[10px] font-mono border transition-colors ${
                    period === p
                      ? "bg-primary/20 text-primary border-primary/40 font-semibold"
                      : "bg-muted/20 text-muted-foreground border-border/40 hover:text-foreground"
                  }`}
                >
                  {isEn ? PERIOD_LABELS[p].en : PERIOD_LABELS[p].tr}
                </button>
              ))}
            </div>
            <span className="inline-flex items-center gap-1 text-[9px] font-mono text-muted-foreground">
              <Calendar size={10} aria-hidden="true" />
              {earliestDay
                ? isEn
                  ? `Data span: ${accumulatedDays}/365 days (since ${earliestDay})`
                  : `Veri birikimi: ${accumulatedDays}/365 gün (başlangıç: ${earliestDay})`
                : isEn
                  ? "Awaiting first rollup"
                  : "İlk istatistik taraması bekleniyor"}
            </span>
          </div>

          {/* Kind filter + Search + District */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1">
              {(
                [
                  { id: "all", tr: "Tümü", en: "All" },
                  { id: "institution", tr: "Kurum", en: "Institution" },
                  { id: "person", tr: "Kişi", en: "Person" },
                  { id: "title", tr: "Ünvan", en: "Title" },
                ] as const
              ).map((k) => (
                <button
                  key={k.id}
                  type="button"
                  onClick={() => setKindFilter(k.id)}
                  className={`px-2 py-1 rounded text-[9px] font-mono border transition-colors ${
                    kindFilter === k.id
                      ? "bg-primary/15 text-primary border-primary/35"
                      : "bg-muted/15 text-muted-foreground border-border/40 hover:text-foreground"
                  }`}
                >
                  {isEn ? k.en : k.tr}
                </button>
              ))}
            </div>

            <div className="relative flex-1 min-w-[180px]">
              <Search
                size={11}
                className="absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  isEn
                    ? "Search Muğla Büyükşehir, MUSKİ, mayor..."
                    : "Muğla Büyükşehir Belediyesi, MUSKİ, kişi ara..."
                }
                aria-label={isEn ? "Search protocol entities" : "Kurum, kişi veya ünvan ara"}
                className="w-full pl-7 pr-2.5 py-1 text-[10px] font-mono bg-background border border-border/60 rounded"
              />
            </div>

            <select
              value={districtFilter}
              onChange={(e) => setDistrictFilter(e.target.value)}
              aria-label={isEn ? "Filter by district" : "İlçeye göre filtrele"}
              className="px-2 py-1 text-[9px] font-mono bg-background border border-border/60 rounded"
            >
              <option value="all">{isEn ? "All districts" : "Tüm ilçeler"}</option>
              {DISTRICTS_LIST.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          {/* Info strip explaining unique vs total */}
          <p className="text-[9px] font-mono text-muted-foreground/80">
            {isEn
              ? "Click any row to inspect the verified source news/posts for the selected period. Unique stories deduplicate syndicated press releases."
              : "İlgili dönemdeki kaynak haberleri görmek için herhangi bir satıra tıklayın. Tekil haber sayısı kopya bültenleri ayırır; öznel puan verilmez."}
          </p>

          {/* List */}
          {loading ? (
            <div className="flex items-center justify-center py-6 text-[10px] font-mono text-muted-foreground gap-1.5">
              <Loader2 size={12} className="animate-spin" />
              {isEn ? "Loading statistics…" : "İstatistikler yükleniyor…"}
            </div>
          ) : visibleList.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/60 py-6 text-center text-[10px] font-mono text-muted-foreground">
              {isEn
                ? "No matched mentions found for this period and filter."
                : "Seçili dönem ve filtre için eşleşen haber/paylaşım bulunamadı."}
            </div>
          ) : (
            <div className="space-y-1.5">
              {visibleList.map((item) => {
                const kb = kindBadge(item.entityKind);
                const isSelected = selectedKey === item.entityKey;
                return (
                  <div
                    key={item.entityKey}
                    className={`rounded-lg border transition-colors ${
                      isSelected
                        ? "border-primary/50 bg-primary/5"
                        : "border-border/40 bg-card/40 hover:bg-muted/20"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedKey((cur) => (cur === item.entityKey ? null : item.entityKey))
                      }
                      aria-expanded={isSelected}
                      className="w-full text-left px-3 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`inline-flex items-center gap-1 text-[8px] font-mono px-1.5 py-0.5 rounded border ${kb.cls}`}
                          >
                            {kb.icon}
                            {kb.label}
                          </span>
                          <span className="text-[11px] font-mono font-semibold text-foreground truncate">
                            {item.displayName}
                          </span>
                          {item.district && (
                            <span className="inline-flex items-center gap-0.5 text-[8px] font-mono text-muted-foreground">
                              <MapPin size={8} aria-hidden="true" />
                              {item.district}
                            </span>
                          )}
                        </div>
                        {item.titleOrCategory && (
                          <p className="text-[9px] font-mono text-muted-foreground/75 truncate mt-0.5">
                            {item.titleOrCategory}
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-3 shrink-0 text-right font-mono">
                        <div>
                          <div className="text-[11px] font-bold text-primary tabular-nums-stat">
                            {item.uniqueStoryCount}
                          </div>
                          <div className="text-[8px] text-muted-foreground">
                            {isEn ? "unique" : "tekil haber"}
                          </div>
                        </div>
                        <div>
                          <div className="text-[10px] font-semibold text-foreground/85 tabular-nums-stat">
                            {item.mentionCount}
                          </div>
                          <div className="text-[8px] text-muted-foreground">
                            {isEn ? "mentions" : "toplam geçiş"}
                          </div>
                        </div>
                        {isSelected ? (
                          <ChevronUp size={13} className="text-primary" />
                        ) : (
                          <ChevronDown size={13} className="text-muted-foreground" />
                        )}
                      </div>
                    </button>

                    {/* Click-to-evidence source drawer */}
                    {isSelected && (
                      <div
                        data-testid={`protocol-evidence-${item.entityKey}`}
                        className="px-3 pb-3 pt-2 border-t border-border/30 space-y-1.5 bg-background/40"
                      >
                        <div className="flex items-center justify-between text-[9px] font-mono text-muted-foreground">
                          <span className="inline-flex items-center gap-1 font-semibold text-foreground/80">
                            <Newspaper size={10} aria-hidden="true" />
                            {isEn ? "Source News & Social Posts" : "Kaynak Haberler & Paylaşımlar"}
                          </span>
                          <span>
                            +{item.positiveCount} · ≈{item.neutralCount} · −{item.negativeCount}
                          </span>
                        </div>

                        {evidenceLoading ? (
                          <div className="flex items-center gap-1.5 py-2 text-[9px] font-mono text-muted-foreground">
                            <Loader2 size={10} className="animate-spin" />
                            {isEn ? "Loading sources…" : "Kaynak haberler yükleniyor…"}
                          </div>
                        ) : evidence.length === 0 ? (
                          <p className="text-[9px] font-mono text-muted-foreground py-2">
                            {isEn
                              ? "No source records found for this window."
                              : "Bu dönem için kaynak kayıt bulunamadı."}
                          </p>
                        ) : (
                          <ul className="space-y-1.5 max-h-60 overflow-y-auto scrollbar-thin pr-0.5">
                            {evidence.map((ev) => (
                              <li
                                key={ev.id}
                                className="rounded border border-border/40 bg-muted/15 px-2.5 py-1.5 text-[10px]"
                              >
                                <div className="flex items-center justify-between gap-2 text-[8px] font-mono text-muted-foreground mb-0.5">
                                  <span className="truncate">
                                    {ev.source_name || ev.platform} · {ev.platform}
                                    {ev.district ? ` · ${ev.district}` : ""}
                                  </span>
                                  <span className="shrink-0">
                                    {formatRelativeTime(ev.published_at, lang)}
                                  </span>
                                </div>
                                <div className="flex items-start justify-between gap-2">
                                  <p className="font-sans text-foreground/90 leading-snug line-clamp-2">
                                    {ev.title_snippet}
                                  </p>
                                  {ev.source_url && ev.source_url.startsWith("http") && (
                                    <a
                                      href={ev.source_url}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      aria-label={isEn ? "Open source article" : "Kaynak habere git"}
                                      className="inline-flex items-center gap-0.5 text-[9px] font-mono text-primary hover:underline shrink-0 mt-0.5"
                                    >
                                      <ExternalLink size={10} />
                                      <span>{isEn ? "Source" : "Kaynak"}</span>
                                    </a>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {filtered.length > 12 && (
            <button
              type="button"
              onClick={() => setShowAll((s) => !s)}
              className="w-full py-1.5 text-[9px] font-mono text-primary hover:underline border-t border-border/20"
            >
              {showAll
                ? isEn
                  ? "Show top 12"
                  : "İlk 12 kaydı göster"
                : isEn
                  ? `Show all (${filtered.length})`
                  : `Tümünü göster (${filtered.length})`}
            </button>
          )}
        </div>
      </DashboardPanel>
    </section>
  );
}
