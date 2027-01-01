// Madde 7: İlçe bazlı mini dashboard sayfası
import { useParams, useNavigate } from "react-router-dom";
import { useEffect, useState, useMemo } from "react";
import { DISTRICTS, getDistrictBySlug } from "@/data/districts";
import { useSocialPostsQuery } from "@/queries/dashboardQueries";
import { PROTOCOL_DATA } from "@/data/protocol-data";
import { DashboardPanel } from "@/components/dashboard/DashboardPanel";
import { StatCard } from "@/components/dashboard/StatCard";
import { StatusList } from "@/components/dashboard/StatusList";
import { MapPin, ArrowLeft, TrendingUp, Newspaper, Phone, Landmark, Globe, Loader2, Sparkles, Radio } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { useUnifiedIntelligence } from "@/contexts/UnifiedIntelligenceContext";
import {
  getDistrictBaselineFeed,
  fetchDistrictSearchGroundedFeed,
  type DistrictFeedItem,
} from "@/data/districtSocialBaselines";
import { extractLexiconMatches } from "@/services/livingLexiconService";
import { formatRelativeTime } from "@/lib/time-utils";
import { formatNumber } from "@/lib/format";
import { decodeHtmlEntities, stripRepeatedTitleHalf } from "@/lib/muglaRelevance";
import {
  cleanFeedText,
  headlineKey,
  isHashtagSpam,
} from "@/components/dashboard/sections/SocialPostFeed";
import {
  useMonitorStore,
  selectProtocolOverride,
  selectDistrictOverrides,
  resolveProtocolMembers,
} from "@/store/useMonitorStore";
import { toast } from "sonner";

interface PostItem {
  id: string;
  content: string;
  platform: string;
  sentiment: string;
  published_at: string;
  url?: string;
  author?: string;
  sourceKind?: DistrictFeedItem["sourceKind"];
  matchedTerms?: string[];
}

// RSS/URL teknik adreslerini okunabilir kaynak adına çevirir
const cleanSourceName = (url?: string): string => {
  if (!url) return "—";
  try {
    const host = new URL(url).hostname;
    if (host.includes("x.com")) return "X";
    if (host.includes("instagram")) return "Instagram";
    if (host.includes("facebook")) return "Facebook";
    if (host.includes("eksisozluk")) return "Ekşi Sözlük";
    if (host.includes("youtube")) return "YouTube";
    return host.replace(/^www\./, "");
  } catch {
    return url;
  }
};

const SENTIMENT_COLORS: Record<string, string> = {
  positive: "text-green-500",
  negative: "text-red-500",
  neutral:  "text-gray-400",
};

const DistrictPage = () => {
  const { lang, t, translate } = useTranslation();
  const { slug, ilceId } = useParams<{ slug?: string; ilceId?: string }>();
  const param = slug ?? ilceId ?? "";
  const navigate = useNavigate();
  const district = getDistrictBySlug(param);

  const {
    lexicon,
    ingestedDistrictPosts,
    getProtocolLinksForActor,
  } = useUnifiedIntelligence();

  const protocolOverride = useMonitorStore(selectProtocolOverride);
  const districtOverrides = useMonitorStore(selectDistrictOverrides);
  const [groundedPosts, setGroundedPosts] = useState<DistrictFeedItem[]>([]);
  const [groundingSources, setGroundingSources] = useState<Array<{ uri: string; title: string }>>([]);
  const [isGrounding, setIsGrounding] = useState(false);

  const { data: rawSocialPosts = [], isLoading } = useSocialPostsQuery({
    limit: 300,
    enabled: Boolean(district),
  });

  const sentimentLabels: Record<string, string> = {
    positive: `✅ ${t("Pozitif", "Pozitif")}`,
    negative: `❌ ${t("Negatif", "Negatif")}`,
    neutral:  `⚪ ${t("Nötr", "Nötr")}`,
  };

  useEffect(() => {
    if (!district) return;
    useMonitorStore.getState().setActiveDistrict(district.slug);
    setGroundedPosts([]);
    setGroundingSources([]);
  }, [district]);

// Türkçe kelime sınırı eşleşmesi: "ula" alt dizesi "ulaşım"/"pusula" içinde
// false positive üretmez. Kelime karakteri = [a-zçğıöşü0-9], sınır = dışında bir karakter veya dizin başı/sonu.
function wholeWordMatch(text: string, word: string): boolean {
  const lower = text.toLocaleLowerCase("tr-TR");
  const target = word.toLocaleLowerCase("tr-TR");
  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(^|[^a-zçğıöşü0-9])${escaped}([^a-zçğıöşü0-9]|$)`);
  return regex.test(lower);
}

  // Menteşe için il geneli "muğla"/"mugla"/"merkez" terimleri diğer ilçelerin haberlerini
  // taşırdığı için yalnızca Menteşe'ye özgü terimler kullanılır.
  const effectiveSearchTerms = useMemo<string[]>(() => {
    if (!district) return [];
    const districtLexiconTerms = lexicon
      .filter(
        (l) =>
          l.district &&
          l.district.toLocaleLowerCase("tr-TR") === district.name.toLocaleLowerCase("tr-TR")
      )
      .map((l) => l.term.toLocaleLowerCase("tr-TR"));

    const rawAliases =
      district.slug === "merkez"
        ? [
            "menteşe",
            "mentese",
            "kötekli",
            "yeniköy",
            "bayır",
            "yayla",
            "akçaova",
            "düğerek",
            "karabağlar",
            "yeşilyurt",
            "mskü",
          ]
        : [
            ...district.aliases.map((a) => a.toLocaleLowerCase("tr-TR")),
            district.name.toLocaleLowerCase("tr-TR"),
          ];

    return Array.from(new Set([...rawAliases, ...districtLexiconTerms]));
  }, [district, lexicon]);

  const dbPosts = useMemo<PostItem[]>(() => {
    if (!district || !Array.isArray(rawSocialPosts) || rawSocialPosts.length === 0) return [];
    const aliases = effectiveSearchTerms;

    // "bodrum katı" ('Analogue bir bodrum katında doğdu') gibi ortak-isim
    // kullanımları, Bodrum ilçesi akışında false positive üretmemesi için
    // negatif bağlam filtresi (kelime sınırlı, "bodrum" + "kat" ailesi).
    const bodrumCommonNoun = /\bbodrum\s+kat(ı|i|ında|ta|da|ların|lık|ları)?\b/;

    return rawSocialPosts
      .filter(
        (p) =>
          typeof p.content === "string" &&
          p.content.length > 0 &&
          !isHashtagSpam(p.content) &&
          aliases.some((a) => wholeWordMatch(p.content!, a)) &&
          !(district.slug === "bodrum" && bodrumCommonNoun.test(p.content!.toLocaleLowerCase("tr-TR")))
      )
      .slice(0, 50)
      .map((m, idx) => ({
        id: String(m.id ?? `db-${idx}`),
        content: String(m.content ?? ""),
        platform: String(m.platform ?? "news"),
        sentiment: String(m.sentiment || "neutral"),
        published_at: String(m.published_at ?? new Date().toISOString()),
        url: m.url || undefined,
        author: m.author || undefined,
        sourceKind: "db" as const,
      }));
  }, [district, effectiveSearchTerms, rawSocialPosts]);

  const handleRunSearchGrounding = async () => {
    if (!district || isGrounding) return;
    setIsGrounding(true);
    try {
      const districtLexicon = lexicon
        .filter((l) => !l.district || l.district.toLocaleLowerCase("tr-TR") === district.name.toLocaleLowerCase("tr-TR"))
        .slice(0, 12)
        .map((l) => l.term);

      const res = await fetchDistrictSearchGroundedFeed({
        districtSlug: district.slug,
        districtName: district.name,
        aliases: effectiveSearchTerms,
        lexiconTerms: districtLexicon,
      });

      if (res.usedLiveSearch && res.posts.length > 0) {
        setGroundedPosts(res.posts);
        setGroundingSources(res.groundingSources);
        useMonitorStore.getState().upsertDistrictSignals(
          district.slug,
          res.posts.map((p) => ({
            id: p.id,
            content: p.content,
            platform: p.platform,
            sentiment: p.sentiment,
            author: p.author,
            url: p.url,
            publishedAt: p.published_at,
          }))
        );
        toast.success(`${district.name} için ${res.posts.length} güncel haber eklendi.`);
      } else {
        toast.info(`${district.name} için güncel yerel kayıtlar gösteriliyor.`);
      }
    } finally {
      setIsGrounding(false);
    }
  };

  // Merge: Store Live District Signals -> Ingested field posts -> Search Grounding -> Supabase DB -> Curated 13-District Baseline
  const posts = useMemo<PostItem[]>(() => {
    if (!district) return [];
    const storeDistrictSignals: PostItem[] = (
      districtOverrides[district.slug]?.signals ?? []
    ).map((s) => ({
      id: s.id,
      content: s.content,
      platform: s.platform,
      sentiment: s.sentiment,
      published_at: s.publishedAt,
      url: s.url,
      author: s.author,
      sourceKind: "search-grounding" as const,
    }));
    const matchingIngested = ingestedDistrictPosts
      .filter((p) => p.districtSlug === district.slug)
      .map((p) => ({
        ...p,
        sourceKind: "field-ingested" as const,
      }));
    const liveCombined = [
      ...storeDistrictSignals,
      ...matchingIngested,
      ...groundedPosts,
      ...dbPosts,
    ].filter((item) => !isHashtagSpam(item.content));

    // Canlı gönderi varsa sentetik "ÖRNEK" kayıtlar akışa karıştırılmaz;
    // yalnızca canlı veri hiç yoksa örnek içerik yedeği gösterilir.
    const combined =
      liveCombined.length > 0 ? liveCombined : getDistrictBaselineFeed(district.slug);

    const seen = new Set<string>();
    const seenHeadlines = new Set<string>();
    const deduped: PostItem[] = [];
    for (const item of combined) {
      // Tekrar eden başlıklar (first line) deduplike edilir.
      // stripRepeatedTitleHalf ile kaynak etiketiyle birleşmiş tekil başlıklar
      // (örn. "X - Gazetesi X") tekilleştirilmeden önce normalize edilir.
      const rawTitle = (item.content.split("\n")[0] ?? "").trim();
      const title = stripRepeatedTitleHalf(rawTitle);
      const key = title.length > 0 ? title.toLocaleLowerCase("tr-TR") : item.content.slice(0, 80).toLocaleLowerCase("tr-TR");
      const normHeadline = headlineKey(cleanFeedText(title));
      if (seen.has(key) || (normHeadline.length >= 16 && seenHeadlines.has(normHeadline))) continue;
      seen.add(key);
      if (normHeadline.length >= 16) seenHeadlines.add(normHeadline);
      const lexMatches =
        item.matchedTerms && item.matchedTerms.length > 0
          ? item.matchedTerms
          : extractLexiconMatches(item.content, lexicon).map((m) => m.term);
      deduped.push({
        ...item,
        matchedTerms: lexMatches.slice(0, 4),
      });
    }
    return deduped;
  }, [district, districtOverrides, ingestedDistrictPosts, groundedPosts, dbPosts, lexicon]);

  // Örnek (curated) baseline gönderiler duygu sayımına ve canlı sayaçlara dahil edilmez.
  const baselinePosts = posts.filter((p) => p.sourceKind === "baseline");
  const livePosts = posts.filter((p) => p.sourceKind !== "baseline");
  const hasLivePosts = livePosts.length > 0;

  const stats = useMemo(() => {
    const positive = livePosts.filter((p) => p.sentiment === "positive").length;
    const negative = livePosts.filter((p) => p.sentiment === "negative").length;
    const neutral = livePosts.filter((p) => p.sentiment === "neutral").length;
    return { positive, negative, neutral, total: livePosts.length };
  }, [livePosts]);

  if (!district) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center gap-4">
        <p className="font-mono text-sm text-muted-foreground">İlçe bulunamadı: <code>{param}</code></p>
        <button onClick={() => navigate("/")} className="text-primary text-xs font-mono hover:underline flex items-center gap-1">
          <ArrowLeft size={12} /> {t("Ana sayfaya dön", "Ana sayfaya dön")}
        </button>
      </div>
    );
  }

  const sentimentRatio = stats.total > 0
    ? Math.round((stats.positive / stats.total) * 100)
    : 0;

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Üst breadcrumb: Ana / İlçe */}
      <div className="px-4 py-1.5 text-[8px] font-mono text-muted-foreground flex items-center gap-1.5">
        <button
          onClick={() => navigate("/")}
          className="text-primary hover:underline"
        >
          Ana
        </button>
        <span>/</span>
        <span>{district.name}</span>
      </div>
      {/* Header */}
      <header className="border-b border-border bg-secondary/20 sticky top-0 z-50 px-4 py-2 flex items-center gap-3">
        <button
          onClick={() => navigate("/")}
          className="p-1 rounded hover:bg-muted/50 transition-colors flex items-center gap-1"
          title="← Ana Panele Dön"
        >
          <ArrowLeft size={14} className="text-muted-foreground" />
          <span className="text-[8px] font-mono text-muted-foreground">Ana Panele Dön</span>
        </button>
        <div className="flex items-center gap-2">
          <span className="text-lg">{district.emoji}</span>
          <div>
            <h1 className="font-mono text-sm font-bold">
              <span className="text-primary">{district.name.toUpperCase()}</span>
              <span className="text-muted-foreground text-xs ml-2">/ MUĞLA</span>
            </h1>
            <p className="text-[9px] font-mono text-muted-foreground">{translate(district.description)}</p>
          </div>
        </div>
        <div className="ml-auto flex gap-1">
          {district.tags.slice(0, 3).map(tTag => (
            <span key={tTag} className="text-[8px] font-mono px-1.5 py-0.5 bg-primary/10 text-primary rounded">
              {t(tTag, tTag)}
            </span>
          ))}
        </div>
      </header>

      {/* District selector strip */}
      <div className="flex gap-1 px-3 py-2 overflow-x-auto scrollbar-thin border-b border-border/30 bg-secondary/10">
        {DISTRICTS.map(d => (
          <button
            key={d.slug}
            onClick={() => navigate(`/ilce/${d.slug}`)}
            className={`flex items-center gap-1 px-2 py-1 rounded text-[9px] font-mono whitespace-nowrap transition-colors ${
              d.slug === district.slug
                ? "bg-primary/20 text-primary border border-primary/30"
                : "text-muted-foreground hover:text-foreground hover:bg-muted/30"
            }`}
          >
            <span>{d.emoji}</span> {d.name}
          </button>
        ))}
      </div>

      {/* Main grid */}
      <div className="p-3 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">

        {/* Col 1 — Demographics + Protokol */}
        <div className="space-y-3">
          <DashboardPanel title="İlçe Bilgileri" icon={<MapPin size={14} />}>
            <div className="grid grid-cols-2 gap-2 mb-3">
              <StatCard label="Nüfus" value={formatNumber(district.population, lang)} variant="primary" />
              <StatCard label="Yüzölçümü" value={formatNumber(district.area_km2, lang)} unit="km²" />
              <StatCard label="Tür" value={district.type === "coastal" ? t("Kıyı", "Kıyı") : t("İç Kesim", "İç Kesim")} />
              <StatCard label="Koordinat" value={`${district.lat.toFixed(2)}, ${district.lng.toFixed(2)}`} />
            </div>
            <StatusList items={[
              { label: "Toplam Gönderi", value: hasLivePosts ? String(stats.total) : "veri yok", status: !hasLivePosts ? "info" : stats.total > 2 ? "ok" : "warning" },
              { label: "Pozitif Oran", value: hasLivePosts ? (lang === "tr" ? `%${sentimentRatio}` : `${sentimentRatio}%`) : "veri yok", status: !hasLivePosts ? "info" : sentimentRatio >= 40 ? "ok" : "warning" },
              ...(baselinePosts.length > 0
                ? [{ label: "Örnek İçerik", value: String(baselinePosts.length), status: "info" as const }]
                : []),
              ...(district.tags.map(tTag => ({ label: "Etiket", value: t(tTag, tTag), status: "info" as const }))).slice(0, 3),
            ]} />
          </DashboardPanel>

          <DashboardPanel
            title="Sosyal Duygu Özeti"
            icon={<TrendingUp size={14} />}
            badge={hasLivePosts ? "CANLI" : baselinePosts.length > 0 ? "ÖRNEK İÇERİK" : "VERİ YOK"}
            badgeVariant={hasLivePosts ? "live" : "info"}
          >
            {!hasLivePosts && (
              <p
                className="mb-2 rounded border border-amber-500/30 bg-amber-950/15 px-2 py-1.5 text-[9px] font-mono text-amber-200/90"
                data-testid="district-no-live-sentiment"
              >
                {baselinePosts.length > 0
                  ? "Güncel sosyal veri yok — yalnızca örnek içerik listeleniyor ve duygu sayımına dahil edilmemiştir."
                  : "Güncel sosyal veri yok — duygu sayımı henüz üretilemiyor."}
              </p>
            )}
            <div className="grid grid-cols-3 gap-2 mb-2">
              <div className="text-center">
                <div className="text-base font-mono font-bold text-green-500" data-testid="district-sentiment-positive">{stats.positive}</div>
                <div className="text-[8px] font-mono text-muted-foreground">{t("Pozitif", "Pozitif")}</div>
              </div>
              <div className="text-center">
                <div className="text-base font-mono font-bold text-gray-400" data-testid="district-sentiment-neutral">{stats.neutral}</div>
                <div className="text-[8px] font-mono text-muted-foreground">{t("Nötr", "Nötr")}</div>
              </div>
              <div className="text-center">
                <div className="text-base font-mono font-bold text-red-500" data-testid="district-sentiment-negative">{stats.negative}</div>
                <div className="text-[8px] font-mono text-muted-foreground">{t("Negatif", "Negatif")}</div>
              </div>
            </div>
            {/* Sentiment bar — yalnızca doğrulanmış canlı gönderiler hesaplanır */}
            {hasLivePosts && (
              <div className="w-full h-2 rounded-full bg-muted/30 overflow-hidden flex mt-1">
                <div className="bg-green-500 h-full" style={{ width: `${stats.total > 0 ? (stats.positive / stats.total) * 100 : 0}%` }} />
                <div className="bg-gray-400 h-full" style={{ width: `${stats.total > 0 ? (stats.neutral / stats.total) * 100 : 0}%` }} />
                <div className="bg-red-500 h-full" style={{ width: `${stats.total > 0 ? (stats.negative / stats.total) * 100 : 0}%` }} />
              </div>
            )}
          </DashboardPanel>

          {/* Protokol — Kaymakam & Belediye Başkanı (valilik listesi + Aktif Saha Gündemi bağlantısı) */}
          {(() => {
            const lookupName = district.name === "Muğla Merkez" ? "Menteşe" : district.name;
            const liveProtocolList = resolveProtocolMembers(
              PROTOCOL_DATA,
              protocolOverride.roleOverrides
            );
            const officials = liveProtocolList.filter(m =>
              m.unvan.toLocaleLowerCase("tr-TR") === `${lookupName} kaymakamı`.toLocaleLowerCase("tr-TR") ||
              m.unvan.toLocaleLowerCase("tr-TR") === `${lookupName} belediye başkanı`.toLocaleLowerCase("tr-TR") ||
              m.unvan.toLocaleLowerCase("tr-TR").includes(`${lookupName} kaymakamı`.toLocaleLowerCase("tr-TR"))
            );
            if (officials.length === 0) return null;
            return (
              <DashboardPanel title="İlçe Protokolü" icon={<Landmark size={14} />} badge="RESMİ" badgeVariant="info">
                <div className="space-y-2">
                  {officials.map(o => {
                    const agendaLinks = getProtocolLinksForActor(o.isim, o.unvan, district.name);
                    return (
                      <div key={o.unvan} className="p-2 rounded-lg bg-secondary/30 border border-border/30">
                        <div className="flex items-center justify-between gap-2">
                          <div className="text-[9px] font-mono text-muted-foreground uppercase">{o.unvan}</div>
                          {agendaLinks.length > 0 && (
                            <button
                              type="button"
                              onClick={() => navigate("/?tab=diyagram")}
                              className="text-[8px] font-mono font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 hover:bg-amber-500/30 transition-colors"
                              title={agendaLinks[0].summary}
                            >
                              Güncel Konu
                            </button>
                          )}
                        </div>
                        <div className="text-xs font-bold text-foreground mt-0.5">{o.isim}</div>
                        {o.telefon && (
                          <div className="flex items-center gap-1 text-[10px] font-mono text-primary mt-1">
                            <Phone size={10} /> (0252) {o.telefon.split("-")[0].trim()}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  <a
                    href="https://www.mugla.gov.tr/il-protokol-listesi"
                    target="_blank" rel="noopener noreferrer"
                    className="block text-[9px] font-mono text-muted-foreground hover:text-primary text-center pt-1 transition-colors"
                  >
                    Kaynak: mugla.gov.tr il protokol listesi ↗
                  </a>
                </div>
              </DashboardPanel>
            );
          })()}
        </div>

        {/* Col 2 & 3 — Social posts + Google Search Grounding */}
        <div className="xl:col-span-2 space-y-3">
          <DashboardPanel
            title={`${district.name} Sosyal Medya Akışı`}
            subtitle="Yerel Basın ve Sosyal Medya Akışı"
            icon={<Newspaper size={14} />}
            badge={isLoading ? "YÜKLENİYOR" : hasLivePosts ? `${livePosts.length} POST` : "ÖRNEK İÇERİK"}
            badgeVariant={isLoading ? "warning" : hasLivePosts ? "live" : "info"}
          >
            {baselinePosts.length > 0 && (
              <div
                className="mb-2 rounded border border-amber-500/30 bg-amber-950/15 px-2 py-1.5 text-[9px] font-mono text-amber-200/90"
                data-testid="district-baseline-note"
              >
                {baselinePosts.length} örnek içerik duygu sayımına dahil edilmemiştir.
              </div>
            )}
            {/* Canlı Tarama Araç Çubuğu */}
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5 pb-2 border-b border-border/40">
              <div className="text-[10px] font-mono text-muted-foreground flex items-center gap-1.5">
                <Radio size={11} className="text-emerald-400" />
                <span>Aranan terimler: {effectiveSearchTerms.slice(0, 5).join(", ")}</span>
              </div>
              <button
                type="button"
                onClick={handleRunSearchGrounding}
                disabled={isGrounding}
                className="px-2.5 py-1 rounded border border-primary/40 bg-primary/15 hover:bg-primary/25 text-primary text-[10px] font-mono font-bold flex items-center gap-1.5 transition-colors disabled:opacity-50"
              >
                {isGrounding ? <Loader2 size={11} className="animate-spin" /> : <Globe size={11} />}
                <span>{isGrounding ? "Güncel Haberler Aranıyor..." : "Güncel Haberleri Tara"}</span>
              </button>
            </div>

            {isLoading ? (
              <div className="space-y-1.5">
                {[1, 2, 3].map(i => (
                  <div key={i} className="h-12 rounded bg-muted/20 animate-pulse" />
                ))}
              </div>
            ) : (
              <div
                className="space-y-2 max-h-[540px] overflow-y-auto scrollbar-thin"
                tabIndex={0}
                role="region"
                aria-label={t("Sosyal gönderiler listesi")}
              >
                {posts.map(p => {
                  const isBaseline = p.sourceKind === "baseline";
                  return (
                  <div key={p.id} className={`px-3 py-2 rounded border transition-colors ${
                    isBaseline
                      ? "bg-amber-950/15 border-amber-500/30 border-dashed"
                      : p.sourceKind === "field-ingested"
                      ? "bg-rose-950/20 border-rose-500/40"
                      : p.sourceKind === "search-grounding"
                      ? "bg-emerald-950/20 border-emerald-500/40"
                      : "bg-muted/20 border-border/30 hover:bg-muted/30"
                  }`}>
                    <div className="flex items-center flex-wrap gap-1.5 mb-1">
                      <span className="text-[8px] font-mono px-1.5 py-0.5 rounded bg-primary/10 text-primary uppercase">
                        {p.platform}
                      </span>
                      {isBaseline && (
                        <span className="text-[8px] font-mono px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                          ÖRNEK
                        </span>
                      )}
                      {p.author && (
                        <span className="text-[9px] font-mono text-muted-foreground">
                          {p.author}
                        </span>
                      )}
                      {p.sourceKind === "search-grounding" && (
                        <span className="text-[8px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 flex items-center gap-0.5">
                          <Sparkles size={8} /> Web Kaynağı
                        </span>
                      )}
                      {p.sourceKind === "field-ingested" && (
                        <span className="text-[8px] font-mono px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300">
                          Yerel Bildirim
                        </span>
                      )}
                      <span className={`text-[8px] font-mono ${SENTIMENT_COLORS[p.sentiment] ?? "text-gray-400"}`}>
                        {sentimentLabels[p.sentiment] ?? `⚪ ${t("Nötr", "Nötr")}`}
                      </span>
                      <span className="text-[8px] font-mono text-muted-foreground ml-auto">
                        {formatRelativeTime(p.published_at, lang)}
                      </span>
                    </div>
                    <p className="text-[11px] font-sans text-foreground/90 leading-relaxed">
                      {stripRepeatedTitleHalf(decodeHtmlEntities(p.content))}
                    </p>
                    {p.matchedTerms && p.matchedTerms.length > 0 && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {p.matchedTerms.map((term) => (
                          <span key={term} className="text-[8px] font-mono px-1.5 py-0.2 rounded bg-secondary text-muted-foreground border border-border/50">
                            #{term}
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="mt-1 flex items-center justify-between gap-1 text-[8px] font-mono">
                      <span className="text-muted-foreground truncate">
                        Kaynak: {cleanSourceName(p.url)}
                      </span>
                    </div>
                    <p className="text-[8px] font-mono text-muted-foreground mt-0.5">
                      Resmî duyuru değildir
                    </p>
                  </div>
                  );
                })}

                {groundingSources.length > 0 && (
                  <div className="p-2 rounded border border-emerald-500/30 bg-emerald-950/15 mt-2">
                    <div className="text-[9px] font-mono font-bold text-emerald-300 mb-1">
                      Kaynak Bağlantıları:
                    </div>
                    <div className="space-y-0.5">
                      {groundingSources.slice(0, 4).map((src, idx) => (
                        <a
                          key={idx}
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block text-[9px] font-mono text-emerald-200/80 hover:underline truncate"
                        >
                          ↗ {stripRepeatedTitleHalf(decodeHtmlEntities(src.title || cleanSourceName(src.uri)))}
                        </a>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </DashboardPanel>
        </div>
      </div>

      {/* Footer */}
      <div className="border-t border-border/30 px-4 py-2 flex items-center justify-between">
        <p className="text-[8px] font-mono text-muted-foreground">
          Muğla Monitör — {district.name} İlçe Sayfası
        </p>
        <button
          onClick={() => navigate("/")}
          className="text-[8px] font-mono text-primary hover:underline flex items-center gap-1"
        >
          <ArrowLeft size={10} /> Ana Panele Dön
        </button>
      </div>
    </div>
  );
};

export default DistrictPage;
