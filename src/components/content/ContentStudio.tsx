// src/components/content/ContentStudio.tsx
// İçerik Stüdyosu — Octi-inspired 3 adım (Kaynaklar → Özet & Ayar → Hazır Çıktılar).
//
// Erişim: yalnızca `canRunAdminActions` (role === "admin"). Component kendi içinde
// ikinci kapıyı da çeker; böylece doğrudan URL/render yolları da reddedilir.
//
// Üretim tamamen istemci tarafında, ücretsizdir: canvas PNG, metin kesme
// kopyalama. Hiçbir ücretli API veya dış image generation yok. Hiçbir sahte
// haber/istatistik üretilmez; kaynak yoksa dürüst boş durum gösterilir.

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ImageDown,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Twitter,
} from "lucide-react";

import { useAuth } from "@/hooks/useAuth";
import { useToast } from "@/hooks/use-toast";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  buildCarouselCaption,
  buildCarouselCards,
  buildDigest,
  buildXFlood,
  formatStudioDate,
  generateStudioHeadline,
  buildStudioSummary,
  type CarouselCard,
  type StudioSource,
  type StudioTone,
} from "@/lib/contentStudio";
import { downloadCarouselCard } from "@/lib/carouselCanvas";
import { fetchContentStudioSources } from "@/services/contentStudioData";

type OutputTab = "carousel" | "x" | "digest";

const STEP_LABELS = [
  { step: 1, label: "1. Kaynaklar" },
  { step: 2, label: "2. Özet" },
  { step: 3, label: "3. Çıktılar" },
] as const;

const KIND_LABEL: Record<StudioSource["kind"], string> = {
  alert: "Uyarı",
  social: "Sosyal",
  metric: "Metrik",
};

const VERIFICATION_LABEL: Record<StudioSource["verification"], string> = {
  verified: "Doğrulandı",
  auto_approved: "Otomatik onay",
  approved: "Yönetici onayı",
};

const TONE_LABEL: Record<StudioTone, string> = {
  calm: "Sade Haber",
  urgent: "Acil Uyarı",
};

function fallbackCopy(text: string): void {
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    document.execCommand("copy");
    textarea.remove();
  } catch {
    // Kopyalama desteklenmiyorsa kullanıcı metni elle kopyalayabilir.
  }
}

export function ContentStudio() {
  const { canRunAdminActions } = useAuth();
  const { toast } = useToast();

  const [sources, setSources] = useState<StudioSource[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [lastLoadedAt, setLastLoadedAt] = useState<string | null>(null);

  const [tone, setTone] = useState<StudioTone>("calm");
  const [headline, setHeadline] = useState("Doğrulanmış Muğla kaydı yok");
  const [summary, setSummary] = useState("");
  const [userEditedHeadline, setUserEditedHeadline] = useState(false);
  const [userEditedSummary, setUserEditedSummary] = useState(false);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [outputTab, setOutputTab] = useState<OutputTab>("carousel");
  const [previewIndex, setPreviewIndex] = useState(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const previewRef = useRef<HTMLDivElement | null>(null);
  const copyTimeoutRef = useRef<number | null>(null);
  const sourcesRef = useRef<StudioSource[]>([]);

  const loadSources = useCallback(async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setLoading(true);
    setError(null);
    try {
      const result = await fetchContentStudioSources();
      const hadSources = sourcesRef.current.length > 0;

      if (result.sources.length === 0 && hadSources) {
        // Yenileme geçici olarak başarısız olsa bile son bilinen kaynakları koru.
        setError("Yenileme başarısız; son bilinen kaynaklar gösteriliyor.");
        if (!opts?.silent) setLoading(false);
        return;
      }

      sourcesRef.current = result.sources;
      setSources(result.sources);
      setSelectedIds(result.sources.map((source) => source.id));
      setLastLoadedAt(new Date().toISOString());
      if (result.error && result.sources.length === 0) setError(result.error);
      if (!opts?.silent) setLoading(false);
    } catch (err) {
      sourcesRef.current = [];
      setSources([]);
      setSelectedIds([]);
      setError(err instanceof Error ? err.message : "Kaynaklar yüklenemedi.");
      if (!opts?.silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!canRunAdminActions) return;
    void loadSources();
    return () => {
      if (copyTimeoutRef.current) window.clearTimeout(copyTimeoutRef.current);
    };
  }, [loadSources, canRunAdminActions]);

  const selectedSources = useMemo(
    () => sources.filter((source) => selectedIds.includes(source.id)),
    [sources, selectedIds]
  );

  const xCards = useMemo(
    () => buildXFlood(selectedSources, headline, tone),
    [selectedSources, headline, tone]
  );
  const carouselCards = useMemo(
    () => buildCarouselCards(selectedSources, headline, tone),
    [selectedSources, headline, tone]
  );
  const caption = useMemo(
    () => buildCarouselCaption(selectedSources, headline, tone),
    [selectedSources, headline, tone]
  );
  const digest = useMemo(() => buildDigest(selectedSources, headline, tone), [selectedSources, headline, tone]);

  // Kaynak/tone değişince, kullanıcı düzenlemediyse başlığı ve özeti
  // seçili kaynaklardan yeniden üret.
  useEffect(() => {
    const headlineSources = selectedSources.length > 0 ? selectedSources : sources;
    if (!userEditedHeadline) setHeadline(generateStudioHeadline(headlineSources, tone));
  }, [selectedSources, sources, tone, userEditedHeadline]);

  useEffect(() => {
    if (!userEditedSummary) setSummary(buildStudioSummary(selectedSources, tone));
  }, [selectedSources, tone, userEditedSummary]);

  useEffect(() => {
    setPreviewIndex((current) => Math.min(current, Math.max(0, carouselCards.length - 1)));
  }, [carouselCards.length]);

  const toggleSource = useCallback((id: string, checked: boolean) => {
    setSelectedIds((current) =>
      checked ? (current.includes(id) ? current : [...current, id]) : current.filter((item) => item !== id)
    );
  }, []);

  const selectAll = useCallback(() => setSelectedIds(sources.map((source) => source.id)), [sources]);
  const clearSelection = useCallback(() => setSelectedIds([]), []);

  const copyText = useCallback(async (text: string, key: string) => {
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        fallbackCopy(text);
      }
    } catch {
      fallbackCopy(text);
    }
    setCopiedKey(key);
    if (copyTimeoutRef.current) window.clearTimeout(copyTimeoutRef.current);
    copyTimeoutRef.current = window.setTimeout(() => setCopiedKey(null), 2400);
  }, []);

  const handleRefresh = useCallback(() => {
    void loadSources();
    toast({ title: "Kaynaklar yenilendi" });
  }, [loadSources, toast]);

  const handleDownloadPng = useCallback(
    async (card: CarouselCard, index: number) => {
      const ok = await downloadCarouselCard(card, index, carouselCards.length);
      if (ok) {
        setCopiedKey(`png-${card.id}`);
        toast({ title: "PNG indirildi", description: "1080×1350 kart tarayıcıda oluşturuldu." });
      } else {
        toast({
          title: "PNG oluşturulamadı",
          description: "Tarayıcınız canvas/indirme işlemini desteklemiyor.",
          variant: "destructive",
        });
      }
    },
    [carouselCards.length, toast]
  );

  const scrollPreview = (direction: -1 | 1) => {
    const node = previewRef.current;
    if (!node || typeof node.scrollBy !== "function") return;
    node.scrollBy({ left: direction * 240, behavior: "smooth" });
  };

  const hasSources = sources.length > 0;
  const hasSelection = selectedSources.length > 0;

  // ── Strict admin gate (defense in depth) ───────────────────────────────
  if (!canRunAdminActions) return null;

  return (
    <div data-testid="content-studio-root" className="space-y-3">
      {/* Üst bilgi */}
      <div className="bg-[#0b0c14] border border-slate-800 rounded-xl p-3 shadow-xl flex flex-col md:flex-row md:items-center md:justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <Sparkles className="w-4 h-4 text-emerald-400" aria-hidden="true" />
            <h2 className="text-base sm:text-lg font-bold font-mono tracking-wide text-white">
              İçerik Stüdyosu
            </h2>
            <span className="inline-flex items-center rounded border border-emerald-500/40 bg-emerald-500/10 px-1.5 py-0.5 text-[9px] font-mono font-bold text-emerald-300">
              YÖNETİCİ · 0 USD
            </span>
            <Badge variant="outline" className="text-[9px]">
              Manuel yayın
            </Badge>
          </div>
          <p className="text-[10px] text-slate-400 mt-1 font-sans">
            Doğrulanmış Muğla kaynakları → sentez → hazır çıktılar. Üretim tarayıcıda, ücretli API yok.
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {lastLoadedAt && (
            <span className="text-[9px] font-mono text-muted-foreground hidden sm:inline">
              Son güncelleme: {formatStudioDate(lastLoadedAt)}
            </span>
          )}
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={handleRefresh}
            disabled={loading}
            data-testid="studio-refresh"
            className="font-mono text-[10px]"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            Kartları Yenile
          </Button>
        </div>
      </div>

      {error && hasSources && (
        <div
          data-testid="studio-refresh-warning"
          role="status"
          className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5 text-[10px] text-amber-200"
        >
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{error}</span>
        </div>
      )}

      {/* Mobil: tek satır 3 adım switcher */}
      <div
        data-testid="studio-step-switcher"
        role="tablist"
        aria-label="İçerik Stüdyosu adımları"
        className="lg:hidden flex items-stretch gap-1 rounded-lg border border-slate-700 bg-[#0b0c14] p-1 overflow-x-hidden"
      >
        {STEP_LABELS.map((item) => (
          <button
            key={item.step}
            type="button"
            role="tab"
            aria-selected={step === item.step}
            onClick={() => setStep(item.step)}
            data-testid={`studio-step-${item.step}`}
            className={cn(
              "min-w-0 flex-1 px-1 py-1.5 rounded-md text-[10px] font-mono font-bold leading-tight transition-colors break-words",
              step === item.step
                ? "bg-emerald-600 text-white shadow-sm"
                : "text-slate-400 hover:text-white hover:bg-slate-800"
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:gap-4">
        {/* ── 1. SOL (~30%): Bugünün Kaynakları ─────────────────────────── */}
        <section
          aria-labelledby="studio-sources-title"
          data-testid="studio-panel-sources"
          className={cn(
            "min-w-0 rounded-xl border border-slate-800 bg-[#0b0c14] p-3 shadow-xl",
            step === 1 ? "block" : "hidden",
            "lg:block lg:w-[30%] lg:shrink-0"
          )}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <h3 id="studio-sources-title" className="text-xs font-mono font-bold uppercase tracking-wider text-white truncate">
                Bugünün Kaynakları
              </h3>
            </div>
            <span className="text-[9px] font-mono text-muted-foreground shrink-0">
              {sources.length} kayıt
            </span>
          </div>

          {loading ? (
            <div data-testid="studio-loading" className="space-y-2" aria-live="polite">
              {[0, 1, 2].map((idx) => (
                <div key={idx} className="h-16 animate-pulse rounded-lg bg-slate-800/60 border border-slate-800" />
              ))}
            </div>
          ) : !hasSources ? (
            <div data-testid={error ? "studio-error" : "studio-empty-sources"} className="flex flex-col items-start justify-center rounded-lg border border-dashed border-slate-700 bg-slate-900/30 p-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 mb-1.5" aria-hidden="true" />
              <p className="text-[11px] font-semibold text-white">
                {error ? "Kaynaklar yüklenemedi" : "Doğrulanmış Muğla kaydı yok"}
              </p>
              <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
                {error
                  ? "alert_events, social_posts veya metric_update_proposals okunamadı. Sahte haber üretilmez; bağlantıyı kontrol edip “Kartları Yenile” ile tekrar deneyin."
                  : "Muğla allowlist'ine uyan, doğrulanmış sosyal gönderi veya aktif metrik güncellemesi bulunmuyor. Bu durumda haber/istatistik uydurulmaz."}
              </p>
              {error && (
                <Button type="button" size="sm" variant="outline" onClick={handleRefresh} className="mt-2 font-mono text-[10px]">
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  Tekrar Dene
                </Button>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-1 mb-1.5">
                <span className="text-[9px] font-mono text-slate-500">
                  {selectedIds.length}/{sources.length} seçili
                </span>
                <div className="flex gap-1">
                  <Button type="button" size="sm" variant="ghost" className="h-6 px-2 font-mono text-[9px]" onClick={selectAll} disabled={selectedIds.length === sources.length}>
                    Tümü
                  </Button>
                  <Button type="button" size="sm" variant="ghost" className="h-6 px-2 font-mono text-[9px]" onClick={clearSelection} disabled={selectedIds.length === 0}>
                    Temizle
                  </Button>
                </div>
              </div>
              <div className="space-y-1.5 max-h-[520px] overflow-y-auto pr-0.5 scrollbar-thin">
                {sources.map((source) => {
                  const selected = selectedIds.includes(source.id);
                  return (
                    <div
                      key={source.id}
                      className={cn(
                        "flex items-start gap-2 rounded-lg border p-2 transition-colors",
                        selected ? "border-emerald-500/40 bg-emerald-500/5" : "border-slate-800 bg-slate-900/40 hover:border-slate-700"
                      )}
                    >
                      <Checkbox
                        checked={selected}
                        onCheckedChange={(checked) => toggleSource(source.id, checked === true)}
                        aria-label={`${source.title} kaynakını dahil et`}
                        className="mt-0.5"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1 flex-wrap">
                          <Badge variant={source.kind === "metric" ? "secondary" : source.kind === "alert" ? "destructive" : "outline"} className="text-[8px] h-4">
                            {KIND_LABEL[source.kind]}
                          </Badge>
                          <span className="text-[8px] font-mono text-slate-500">
                            {formatStudioDate(source.publishedAt)}
                          </span>
                          <span className="text-[8px] font-mono text-emerald-400/90">
                            {VERIFICATION_LABEL[source.verification]}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] font-semibold leading-snug text-slate-100 line-clamp-2">
                          {source.title}
                        </p>
                        <p className="mt-0.5 text-[9px] leading-snug text-slate-400 line-clamp-2">
                          {shortPreview(source.summary, 150)}
                        </p>
                        <p className="mt-0.5 truncate text-[8px] font-mono text-slate-500">{source.source}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </section>

        {/* ── 2. ORTA (~25%): Özet & Ayar ───────────────────────────────── */}
        <section
          aria-labelledby="studio-summary-title"
          data-testid="studio-panel-summary"
          className={cn(
            "min-w-0 rounded-xl border border-slate-800 bg-[#0b0c14] p-3 shadow-xl",
            step === 2 ? "block" : "hidden",
            "lg:block lg:w-[25%] lg:shrink-0"
          )}
        >
          <div className="flex items-center gap-1.5 mb-2">
            <Sparkles className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
            <h3 id="studio-summary-title" className="text-xs font-mono font-bold uppercase tracking-wider text-white truncate">
              Özet & Ayar
            </h3>
          </div>

          <div className="space-y-2.5">
            <div className="space-y-1">
              <label htmlFor="studio-headline" className="text-[9px] font-mono uppercase tracking-wider text-slate-400">
                Başlık (düzenlenebilir)
              </label>
              <input
                id="studio-headline"
                type="text"
                value={headline}
                onChange={(event) => {
                  setUserEditedHeadline(true);
                  setHeadline(event.target.value);
                }}
                className="w-full rounded-md border border-slate-700 bg-slate-900/70 px-2 py-1.5 text-[11px] font-semibold text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                data-testid="studio-headline-input"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="studio-summary" className="text-[9px] font-mono uppercase tracking-wider text-slate-400">
                Özet (düzenlenebilir)
              </label>
              <textarea
                id="studio-summary"
                rows={3}
                value={summary}
                onChange={(event) => {
                  setUserEditedSummary(true);
                  setSummary(event.target.value);
                }}
                className="w-full resize-y rounded-md border border-slate-700 bg-slate-900/70 px-2 py-1.5 text-[10px] leading-relaxed text-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
                data-testid="studio-summary-input"
              />
            </div>

            <div className="space-y-1">
              <span className="text-[9px] font-mono uppercase tracking-wider text-slate-400">Ton</span>
              <div className="grid grid-cols-2 gap-1" role="group" aria-label="Ton seçimi">
                <button
                  type="button"
                  aria-pressed={tone === "calm"}
                  onClick={() => setTone("calm")}
                  data-testid="studio-tone-calm"
                  className={cn(
                    "rounded-md border px-2 py-1.5 text-[10px] font-mono font-semibold transition-colors",
                    tone === "calm"
                      ? "border-emerald-500/60 bg-emerald-500/15 text-emerald-200"
                      : "border-slate-700 text-slate-400 hover:text-white"
                  )}
                >
                  Sade Haber
                </button>
                <button
                  type="button"
                  aria-pressed={tone === "urgent"}
                  onClick={() => setTone("urgent")}
                  data-testid="studio-tone-urgent"
                  className={cn(
                    "rounded-md border px-2 py-1.5 text-[10px] font-mono font-semibold transition-colors",
                    tone === "urgent"
                      ? "border-rose-500/60 bg-rose-500/15 text-rose-200"
                      : "border-slate-700 text-slate-400 hover:text-white"
                  )}
                >
                  Acil Uyarı
                </button>
              </div>
            </div>

            <Button
              type="button"
              size="sm"
              variant="default"
              onClick={handleRefresh}
              disabled={loading}
              data-testid="studio-kart-yenile"
              className="w-full font-mono text-[10px]"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
              Kartları Yenile
            </Button>

            <p className="text-[9px] leading-relaxed text-slate-500">
              Üretim yalnızca seçili doğrulanmış kaynaklardan oluşur. Boş seçimde çıktı üretilmez.
            </p>
          </div>
        </section>

        {/* ── 3. SAĞ (~45%): Hazır Çıktılar ─────────────────────────────── */}
        <section
          aria-labelledby="studio-outputs-title"
          data-testid="studio-panel-outputs"
          className={cn(
            "min-w-0 rounded-xl border border-slate-800 bg-[#0b0c14] p-3 shadow-xl",
            step === 3 ? "block" : "hidden",
            "lg:block lg:flex-1"
          )}
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <Send className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <h3 id="studio-outputs-title" className="text-xs font-mono font-bold uppercase tracking-wider text-white truncate">
                Hazır Çıktılar
              </h3>
            </div>
            <span className="text-[9px] font-mono text-muted-foreground shrink-0">
              {hasSelection ? `${selectedSources.length} kaynak` : "boş"}
            </span>
          </div>

          {!hasSources ? (
            <div data-testid="studio-empty-sources-outputs" className="rounded-lg border border-dashed border-slate-700 bg-slate-900/30 p-3 text-center">
              <p className="text-[11px] font-semibold text-white">Çıktı için kaynak yok</p>
              <p className="mt-1 text-[10px] text-slate-400">
                Doğrulanmış Muğla kaydı yüklendiğinde bu bölüm aktifleşir.
              </p>
            </div>
          ) : !hasSelection ? (
            <div data-testid="studio-empty-selection" className="flex flex-col items-center justify-center rounded-lg border border-dashed border-slate-700 bg-slate-900/30 p-4 text-center">
              <Copy className="w-5 h-5 text-slate-500 mb-1.5" aria-hidden="true" />
              <p className="text-[11px] font-semibold text-white">Hiçbir kaynak seçilmedi</p>
              <p className="mt-1 text-[10px] leading-relaxed text-slate-400">
                Çıktılar yalnızca seçili doğrulanmış kayıtlardan üretilir. Lütfen en az bir kaydı işaretleyin.
              </p>
              <div className="mt-2 flex gap-1">
                <Button type="button" size="sm" variant="outline" className="font-mono text-[9px]" onClick={selectAll}>
                  Tümünü Seç
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2.5">
              {/* Çıktı sekmeleri */}
              <div className="flex gap-1 rounded-lg border border-slate-800 bg-slate-900/40 p-1" role="group" aria-label="Çıktı türü">
                {(
                  [
                    { id: "carousel", label: "Carousel" },
                    { id: "x", label: "X Flood" },
                    { id: "digest", label: "Bülten" },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={outputTab === tab.id}
                    onClick={() => setOutputTab(tab.id)}
                    data-testid={`studio-output-tab-${tab.id}`}
                    className={cn(
                      "flex-1 rounded-md px-1 py-1.5 text-[9px] font-mono font-bold transition-colors",
                      outputTab === tab.id
                        ? "bg-emerald-600 text-white"
                        : "text-slate-400 hover:text-white"
                    )}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {outputTab === "carousel" && (
                <div className="space-y-2" data-testid="studio-output-carousel">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[9px] font-mono text-slate-500">1080×1350 · canvas · PNG</span>
                    <div className="flex gap-1">
                      <Button type="button" size="icon" variant="ghost" className="h-6 w-6" onClick={() => scrollPreview(-1)} aria-label="Önceki kart">
                        <span aria-hidden="true">‹</span>
                      </Button>
                      <Button type="button" size="icon" variant="ghost" className="h-6 w-6" onClick={() => scrollPreview(1)} aria-label="Sonraki kart">
                        <span aria-hidden="true">›</span>
                      </Button>
                    </div>
                  </div>

                  <div ref={previewRef} className="flex gap-2 overflow-x-auto pb-1 scrollbar-thin snap-x">
                    {carouselCards.map((card, idx) => (
                      <div
                        key={card.id}
                        data-testid={`carousel-preview-${card.index}`}
                        className="w-[220px] min-w-[220px] max-w-[220px] shrink-0 snap-start"
                      >
                        <div className="flex h-full flex-col rounded-lg border border-emerald-500/30 bg-slate-900 p-2">
                          <span className="text-[8px] font-mono font-bold text-emerald-400">{card.kicker}</span>
                          <p className="mt-1 line-clamp-3 text-[11px] font-bold leading-snug text-white">{card.title}</p>
                          <p className="mt-1 line-clamp-5 text-[9px] leading-snug text-slate-300">{card.body}</p>
                          <p className="mt-auto pt-1 text-[8px] font-mono text-slate-500">{card.footer}</p>
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="mt-1 h-6 w-full font-mono text-[9px]"
                          onClick={() => void handleDownloadPng(card, idx)}
                          data-testid={`studio-carousel-png-${card.index}`}
                        >
                          <ImageDown className="w-3 h-3" aria-hidden="true" />
                          PNG İndir
                        </Button>
                      </div>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      className="font-mono text-[9px]"
                      onClick={() => void copyText(caption, "carousel-caption")}
                      data-testid="studio-carousel-caption-copy"
                    >
                      {copiedKey === "carousel-caption" ? <Check className="w-3 h-3" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
                      Açıklamayı Kopyala
                    </Button>
                    <span className="text-[9px] font-mono text-slate-500">
                      {carouselCards.length} kart · {caption.length} karakter açıklama
                    </span>
                  </div>
                </div>
              )}

              {outputTab === "x" && (
                <div className="space-y-2" data-testid="studio-output-x">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[9px] font-mono text-slate-500">
                      {xCards.length} tweet · hedef ≤280 · {xCards.every((card) => card.chars <= card.limit) ? "tümü limitli" : "limit aşımı!"}
                    </span>
                    <Twitter className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  </div>
                  <div className="space-y-1.5">
                    {xCards.map((card) => (
                      <div key={card.id} className="rounded-lg border border-slate-800 bg-slate-900/40 p-2">
                        <div className="flex items-center justify-between gap-1 mb-1">
                          <span className="text-[8px] font-mono font-bold text-emerald-400">Tweet {card.index}/{xCards.length}</span>
                          <span
                            className={cn(
                              "text-[8px] font-mono",
                              card.chars <= card.limit ? "text-slate-500" : "text-rose-400"
                            )}
                            data-testid={`x-counter-${card.index}`}
                          >
                            {card.chars}/{card.limit}
                          </span>
                        </div>
                        <p className="whitespace-pre-wrap text-[10px] leading-relaxed text-slate-200">{card.text}</p>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="mt-1 h-6 font-mono text-[9px]"
                          onClick={() => void copyText(card.text, `x-${card.id}`)}
                          data-testid={`studio-x-copy-${card.index}`}
                        >
                          {copiedKey === `x-${card.id}` ? <Check className="w-3 h-3" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
                          Kopyala
                        </Button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {outputTab === "digest" && (
                <div className="space-y-2" data-testid="studio-output-digest">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[9px] font-mono text-slate-500">Telegram / WhatsApp sabunı</span>
                    <Send className="w-3.5 h-3.5 text-slate-500" aria-hidden="true" />
                  </div>
                  <pre className="max-h-64 overflow-auto rounded-lg border border-slate-800 bg-slate-950/60 p-2 font-mono text-[9px] leading-relaxed text-slate-300 whitespace-pre-wrap">
                    {digest}
                  </pre>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="w-full font-mono text-[9px]"
                    onClick={() => void copyText(digest, "digest")}
                    data-testid="studio-digest-copy"
                  >
                    {copiedKey === "digest" ? <Check className="w-3 h-3" aria-hidden="true" /> : <Copy className="w-3 h-3" aria-hidden="true" />}
                    Kopyala
                  </Button>
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function shortPreview(text: string, max: number): string {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  return `${value.slice(0, max - 1).replace(/\s+\S*$/, "")}…`;
}