import { useState, useEffect, useCallback, useMemo } from "react";
import {
  MessageSquare,
  CheckCircle2,
  Flag,
  Send,
  RefreshCw,
  MapPin,
  ShieldCheck,
  Loader2,
} from "lucide-react";
import { DashboardPanel } from "@/components/dashboard/DashboardPanel";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/hooks/useTranslation";
import { useMonitorStore, selectActiveDistrict } from "@/store/useMonitorStore";
import { DISTRICTS } from "@/data/districts";
import { formatRelativeTime } from "@/lib/time-utils";
import {
  CIVIC_SQUARE_DISTRICTS,
  CIVIC_SQUARE_CATEGORIES,
  CIVIC_SQUARE_REPORT_REASONS,
  sanitizeCivicSquareText,
  validateCivicSquareSubmission,
  type CivicSquareCategory,
  type CivicSquareDistrict,
  type CivicSquareReportReason,
} from "@/lib/civicSquareGuard";

export interface CivicSquarePost {
  id: string;
  parent_id: string | null;
  display_handle: string;
  district: string;
  category: CivicSquareCategory;
  content: string;
  confirmations_count: number;
  replies_count: number;
  created_at: string;
}

const HANDLE_STORAGE_KEY = "mugla_civic_square_handle_v1";

function loadSavedHandle(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(HANDLE_STORAGE_KEY) || "";
  } catch {
    return "";
  }
}

export function CivicSquarePanel() {
  const { isAuthenticated, user } = useAuth();
  const { lang } = useTranslation();
  const isEn = lang === "en";
  const activeDistrictSlug = useMonitorStore(selectActiveDistrict);

  const activeDistrictName = useMemo(() => {
    if (!activeDistrictSlug) return null;
    return DISTRICTS.find((d) => d.slug === activeDistrictSlug)?.name ?? null;
  }, [activeDistrictSlug]);

  const [posts, setPosts] = useState<CivicSquarePost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [districtFilter, setDistrictFilter] = useState<string>("Tümü");
  const [categoryFilter, setCategoryFilter] = useState<CivicSquareCategory | "all">("all");

  // Composer state
  const [handle, setHandle] = useState<string>(() => loadSavedHandle());
  const [district, setDistrict] = useState<CivicSquareDistrict>("Menteşe");
  const [category, setCategory] = useState<CivicSquareCategory>("oneri");
  const [content, setContent] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Confirmations, replies & reporting state
  const [confirmedIds, setConfirmedIds] = useState<Set<string>>(new Set());
  const [openThreadId, setOpenThreadId] = useState<string | null>(null);
  const [repliesByPost, setRepliesByPost] = useState<Record<string, CivicSquarePost[]>>({});
  const [replyDraft, setReplyDraft] = useState("");
  const [replyError, setReplyError] = useState<string | null>(null);
  const [replySubmitting, setReplySubmitting] = useState(false);

  const [reportingPostId, setReportingPostId] = useState<string | null>(null);
  const [reportedIds, setReportedIds] = useState<Set<string>>(new Set());
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  // Sync default filter & composer district when global district selector changes
  useEffect(() => {
    if (activeDistrictName && CIVIC_SQUARE_DISTRICTS.includes(activeDistrictName as CivicSquareDistrict)) {
      setDistrictFilter(activeDistrictName);
      setDistrict(activeDistrictName as CivicSquareDistrict);
    }
  }, [activeDistrictName]);

  const loadFeed = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      let query = (supabase as any)
        .from("civic_square_posts")
        .select(
          "id,parent_id,display_handle,district,category,content,confirmations_count,replies_count,created_at"
        )
        .is("parent_id", null)
        .eq("status", "published")
        .order("created_at", { ascending: false })
        .limit(30);

      if (districtFilter !== "Tümü") {
        query = query.eq("district", districtFilter);
      }
      if (categoryFilter !== "all") {
        query = query.eq("category", categoryFilter);
      }

      const { data, error } = await query;
      if (error) throw error;
      setPosts(Array.isArray(data) ? (data as CivicSquarePost[]) : []);

      if (isAuthenticated && user?.id) {
        const { data: myConf } = await (supabase as any)
          .from("civic_square_confirmations")
          .select("post_id")
          .eq("user_id", user.id);
        if (Array.isArray(myConf)) {
          setConfirmedIds(new Set(myConf.map((r: { post_id: string }) => r.post_id)));
        }
      }
    } catch {
      setLoadError(
        isEn
          ? "Could not load Town Square posts right now."
          : "Şehir Meydanı paylaşımları şu an yüklenemedi."
      );
      setPosts([]);
    } finally {
      setLoading(false);
    }
  }, [districtFilter, categoryFilter, isAuthenticated, user?.id, isEn]);

  useEffect(() => {
    void loadFeed();
  }, [loadFeed]);

  const loadReplies = useCallback(async (postId: string) => {
    try {
      const { data, error } = await (supabase as any)
        .from("civic_square_posts")
        .select(
          "id,parent_id,display_handle,district,category,content,confirmations_count,replies_count,created_at"
        )
        .eq("parent_id", postId)
        .eq("status", "published")
        .order("created_at", { ascending: true })
        .limit(30);
      if (!error && Array.isArray(data)) {
        setRepliesByPost((prev) => ({ ...prev, [postId]: data as CivicSquarePost[] }));
      }
    } catch {
      // ignore transient error
    }
  }, []);

  const handleToggleThread = (postId: string) => {
    if (openThreadId === postId) {
      setOpenThreadId(null);
      setReplyDraft("");
      setReplyError(null);
      return;
    }
    setOpenThreadId(postId);
    setReplyDraft("");
    setReplyError(null);
    void loadReplies(postId);
  };

  const handleSubmitPost = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthenticated || !user?.id || submitting) return;
    setFormError(null);
    setStatusNotice(null);

    const check = validateCivicSquareSubmission({
      handle,
      content,
      district,
      category,
      isReply: false,
    });
    if (!check.ok) {
      setFormError(isEn ? check.errorEn ?? "Invalid input" : check.errorTr ?? "Geçersiz giriş");
      return;
    }

    setSubmitting(true);
    try {
      try {
        window.localStorage.setItem(HANDLE_STORAGE_KEY, check.sanitizedHandle);
      } catch {
        // ignore storage error
      }
      const { error } = await (supabase as any).from("civic_square_posts").insert({
        author_id: user.id,
        display_handle: check.sanitizedHandle,
        district,
        category,
        content: check.sanitizedContent,
        status: "published",
      });
      if (error) throw error;
      setContent("");
      setStatusNotice(
        isEn ? "Your note is live in the Town Square." : "Paylaşımınız Şehir Meydanı'nda yayımlandı."
      );
      await loadFeed();
    } catch {
      setFormError(
        isEn
          ? "Could not publish right now. Please try again."
          : "Paylaşım şu an gönderilemedi. Lütfen tekrar deneyin."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleConfirm = async (post: CivicSquarePost) => {
    if (!isAuthenticated || !user?.id) return;
    const already = confirmedIds.has(post.id);

    // Optimistic update
    setConfirmedIds((prev) => {
      const next = new Set(prev);
      if (already) next.delete(post.id);
      else next.add(post.id);
      return next;
    });
    setPosts((prev) =>
      prev.map((p) =>
        p.id === post.id
          ? { ...p, confirmations_count: Math.max(0, p.confirmations_count + (already ? -1 : 1)) }
          : p
      )
    );

    try {
      if (already) {
        await (supabase as any)
          .from("civic_square_confirmations")
          .delete()
          .eq("post_id", post.id)
          .eq("user_id", user.id);
      } else {
        await (supabase as any)
          .from("civic_square_confirmations")
          .insert({ post_id: post.id, user_id: user.id });
      }
    } catch {
      void loadFeed();
    }
  };

  const handleSubmitReply = async (post: CivicSquarePost) => {
    if (!isAuthenticated || !user?.id || replySubmitting) return;
    setReplyError(null);
    const effectiveHandle = handle.trim() || "MuğlaSakini";
    const check = validateCivicSquareSubmission({
      handle: effectiveHandle,
      content: replyDraft,
      district: post.district,
      category: post.category,
      isReply: true,
    });
    if (!check.ok) {
      setReplyError(isEn ? check.errorEn ?? "Invalid reply" : check.errorTr ?? "Geçersiz yanıt");
      return;
    }

    setReplySubmitting(true);
    try {
      const { error } = await (supabase as any).from("civic_square_posts").insert({
        parent_id: post.id,
        author_id: user.id,
        display_handle: check.sanitizedHandle,
        district: post.district,
        category: post.category,
        content: check.sanitizedContent,
        status: "published",
      });
      if (error) throw error;
      setReplyDraft("");
      await loadReplies(post.id);
      setPosts((prev) =>
        prev.map((p) => (p.id === post.id ? { ...p, replies_count: p.replies_count + 1 } : p))
      );
    } catch {
      setReplyError(isEn ? "Could not send reply." : "Yanıt gönderilemedi.");
    } finally {
      setReplySubmitting(false);
    }
  };

  const handleReport = async (postId: string, reason: CivicSquareReportReason) => {
    if (!isAuthenticated || !user?.id) return;
    try {
      await (supabase as any).from("civic_square_reports").insert({
        post_id: postId,
        reporter_id: user.id,
        reason,
      });
      setReportedIds((prev) => new Set(prev).add(postId));
      setReportingPostId(null);
      setStatusNotice(
        isEn
          ? "Report recorded. Posts flagged by 3 citizens move to review automatically."
          : "Bildiriminiz alındı. 3 farklı bildirim alan paylaşımlar otomatik incelemeye alınır."
      );
    } catch {
      setReportingPostId(null);
    }
  };

  const categoryMeta = (id: CivicSquareCategory) =>
    CIVIC_SQUARE_CATEGORIES.find((c) => c.id === id) ?? CIVIC_SQUARE_CATEGORIES[5];

  return (
    <DashboardPanel
      title={isEn ? "Civic Town Square — Muğla Pazar" : "Şehir Meydanı — Muğla Pazar"}
      icon={<MessageSquare size={14} />}
      badge={isEn ? `${posts.length} NOTES` : `${posts.length} PAYLAŞIM`}
      badgeVariant="info"
    >
      <div data-testid="civic-square-panel" className="space-y-3">
        {/* KVKK & Civic Rule Banner */}
        <div className="flex items-center justify-between gap-2 rounded-md border border-primary/20 bg-primary/5 px-2.5 py-1.5 text-[9px] font-mono text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <ShieldCheck size={12} className="text-primary shrink-0" aria-hidden="true" />
            {isEn
              ? "Free & respectful civic square · Phone, ID, plate & personal data auto-masked (KVKK)."
              : "Özgür ve saygılı sivil meydan · Küfür/hakaret kapalı, telefon/plaka/TC otomatik gizlenir (KVKK)."}
          </span>
          <button
            type="button"
            onClick={() => void loadFeed()}
            aria-label={isEn ? "Refresh Town Square" : "Şehir Meydanı'nı yenile"}
            className="text-primary hover:text-primary/80 shrink-0"
          >
            <RefreshCw size={11} className={loading ? "animate-spin" : ""} />
          </button>
        </div>

        {/* Composer (authenticated) or Guest Notice */}
        {isAuthenticated ? (
          <form onSubmit={handleSubmitPost} className="space-y-2 rounded-lg border border-border/50 bg-muted/10 p-2.5">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              <input
                type="text"
                value={handle}
                onChange={(e) => setHandle(e.target.value)}
                maxLength={32}
                placeholder={isEn ? "Display handle (e.g. DatcaNeighbor)" : "Takma ad (ör. DatçalıKomşu)"}
                aria-label={isEn ? "Display handle" : "Takma ad"}
                className="px-2 py-1 text-[10px] font-mono bg-background border border-border rounded"
              />
              <select
                value={district}
                onChange={(e) => setDistrict(e.target.value as CivicSquareDistrict)}
                aria-label={isEn ? "District" : "İlçe"}
                className="px-2 py-1 text-[10px] font-mono bg-background border border-border rounded"
              >
                {CIVIC_SQUARE_DISTRICTS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as CivicSquareCategory)}
                aria-label={isEn ? "Category" : "Kategori"}
                className="px-2 py-1 text-[10px] font-mono bg-background border border-border rounded"
              >
                {CIVIC_SQUARE_CATEGORIES.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.emoji} {isEn ? c.labelEn : c.labelTr}
                  </option>
                ))}
              </select>
            </div>

            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={2}
              maxLength={400}
              placeholder={
                isEn
                  ? "Share a local update, transit note, outage, market/producer highlight, or civic idea..."
                  : "İlçenizden ulaşım, kesinti, çevre, köy pazarı/üretici, etkinlik veya öneri paylaşın..."
              }
              aria-label={isEn ? "Civic note" : "Şehir Meydanı paylaşımı"}
              className="w-full px-2.5 py-1.5 text-[11px] font-sans bg-background border border-border rounded resize-none focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary"
            />

            {formError && (
              <p role="alert" className="text-[10px] font-mono text-destructive">
                {formError}
              </p>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] font-mono text-muted-foreground">
                {content.trim().length}/400
              </span>
              <button
                type="submit"
                disabled={submitting || content.trim().length < 10}
                className="inline-flex items-center gap-1.5 px-3 py-1 rounded text-[10px] font-mono font-semibold bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-40"
              >
                {submitting ? <Loader2 size={10} className="animate-spin" /> : <Send size={10} />}
                {isEn ? "Post" : "Paylaş"}
              </button>
            </div>
          </form>
        ) : (
          <div
            data-testid="civic-square-guest-banner"
            className="rounded-md border border-border/50 bg-muted/15 px-3 py-2 text-[10px] font-mono text-muted-foreground"
          >
            {isEn
              ? "Guest view — Sign in from the top bar to post with a handle, confirm updates, or reply."
              : "Misafir görünümü — Takma adla paylaşmak, \"Ben de gördüm\" teyidi vermek veya yanıt yazmak için üst menüden giriş yapın."}
          </div>
        )}

        {statusNotice && (
          <p className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 rounded px-2.5 py-1.5">
            {statusNotice}
          </p>
        )}

        {/* Filter bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          <select
            value={districtFilter}
            onChange={(e) => setDistrictFilter(e.target.value)}
            aria-label={isEn ? "Filter by district" : "İlçeye göre filtrele"}
            className="px-2 py-1 text-[9px] font-mono bg-background border border-border/60 rounded"
          >
            <option value="Tümü">{isEn ? "All districts" : "Tüm ilçeler"}</option>
            {CIVIC_SQUARE_DISTRICTS.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => setCategoryFilter("all")}
            className={`px-2 py-1 rounded text-[9px] font-mono border transition-colors ${
              categoryFilter === "all"
                ? "bg-primary/15 text-primary border-primary/40"
                : "bg-muted/20 text-muted-foreground border-border/40 hover:text-foreground"
            }`}
          >
            {isEn ? "All" : "Tümü"}
          </button>
          {CIVIC_SQUARE_CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setCategoryFilter(c.id)}
              className={`px-2 py-1 rounded text-[9px] font-mono border transition-colors ${
                categoryFilter === c.id
                  ? "bg-primary/15 text-primary border-primary/40"
                  : "bg-muted/20 text-muted-foreground border-border/40 hover:text-foreground"
              }`}
            >
              {c.emoji} {isEn ? c.labelEn : c.labelTr}
            </button>
          ))}
        </div>

        {/* Feed list */}
        {loadError ? (
          <p className="text-[10px] font-mono text-destructive py-4 text-center">{loadError}</p>
        ) : loading ? (
          <div className="flex items-center justify-center py-6 text-[10px] font-mono text-muted-foreground gap-1.5">
            <Loader2 size={12} className="animate-spin" />
            {isEn ? "Loading Town Square…" : "Şehir Meydanı yükleniyor…"}
          </div>
        ) : posts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border/60 py-6 px-3 text-center text-[10px] font-mono text-muted-foreground">
            {isEn
              ? "No civic posts yet for this filter. Be the first neighbor to share a note!"
              : "Bu filtrede henüz paylaşım yok. İlçenizden ilk notu siz paylaşabilirsiniz!"}
          </div>
        ) : (
          <div className="space-y-2 max-h-[460px] overflow-y-auto scrollbar-thin pr-0.5">
            {posts.map((post) => {
              const cat = categoryMeta(post.category);
              const isConfirmed = confirmedIds.has(post.id);
              const isThreadOpen = openThreadId === post.id;
              const replies = repliesByPost[post.id] ?? [];

              return (
                <article
                  key={post.id}
                  className="rounded-lg border border-border/50 bg-card/50 p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-[9px] font-mono">
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <span className="font-bold text-foreground truncate">
                        @{post.display_handle}
                      </span>
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-400 border border-cyan-500/20">
                        <MapPin size={8} aria-hidden="true" />
                        {post.district}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-muted/40 text-muted-foreground">
                        {cat.emoji} {isEn ? cat.labelEn : cat.labelTr}
                      </span>
                    </div>
                    <span className="text-muted-foreground/70 shrink-0">
                      {formatRelativeTime(post.created_at, lang)}
                    </span>
                  </div>

                  <p className="text-[11px] font-sans text-foreground/95 leading-relaxed break-words">
                    {sanitizeCivicSquareText(post.content)}
                  </p>

                  {/* Actions row */}
                  <div className="flex items-center gap-2 pt-1 border-t border-border/20 text-[9px] font-mono">
                    <button
                      type="button"
                      disabled={!isAuthenticated}
                      onClick={() => void handleToggleConfirm(post)}
                      title={
                        isAuthenticated
                          ? isEn
                            ? "Confirm this local report"
                            : "Ben de gördüm / Doğruluyorum"
                          : isEn
                            ? "Sign in to confirm"
                            : "Teyit için giriş yapın"
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border transition-colors disabled:opacity-60 ${
                        isConfirmed
                          ? "bg-emerald-500/15 text-emerald-400 border-emerald-500/40"
                          : "bg-muted/20 text-muted-foreground border-border/40 hover:text-foreground"
                      }`}
                    >
                      <CheckCircle2 size={10} />
                      <span>
                        {isEn ? "Confirmed" : "Ben de gördüm"} ({post.confirmations_count})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleThread(post.id)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded border bg-muted/20 text-muted-foreground border-border/40 hover:text-foreground transition-colors"
                    >
                      <MessageSquare size={10} />
                      <span>
                        {isEn ? "Replies" : "Yanıtlar"} ({post.replies_count})
                      </span>
                    </button>

                    {isAuthenticated && !reportedIds.has(post.id) && (
                      <button
                        type="button"
                        onClick={() =>
                          setReportingPostId((cur) => (cur === post.id ? null : post.id))
                        }
                        className="ml-auto inline-flex items-center gap-1 text-muted-foreground/70 hover:text-destructive transition-colors"
                      >
                        <Flag size={10} />
                        <span>{isEn ? "Report" : "Bildir"}</span>
                      </button>
                    )}
                    {reportedIds.has(post.id) && (
                      <span className="ml-auto text-amber-400">
                        {isEn ? "Reported" : "Bildirildi"}
                      </span>
                    )}
                  </div>

                  {/* Report reason selector */}
                  {reportingPostId === post.id && (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {CIVIC_SQUARE_REPORT_REASONS.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => void handleReport(post.id, r.id)}
                          className="px-2 py-0.5 rounded text-[9px] font-mono bg-destructive/10 text-destructive border border-destructive/30 hover:bg-destructive/20"
                        >
                          {isEn ? r.labelEn : r.labelTr}
                        </button>
                      ))}
                    </div>
                  )}

                  {/* Inline thread replies */}
                  {isThreadOpen && (
                    <div className="pl-3 border-l-2 border-primary/25 space-y-1.5 pt-1">
                      {replies.length === 0 ? (
                        <p className="text-[9px] font-mono text-muted-foreground/70">
                          {isEn ? "No replies yet." : "Henüz yanıt yok."}
                        </p>
                      ) : (
                        replies.map((reply) => (
                          <div
                            key={reply.id}
                            className="rounded bg-muted/20 px-2 py-1.5 text-[10px] space-y-0.5"
                          >
                            <div className="flex items-center justify-between text-[9px] font-mono text-muted-foreground">
                              <span className="font-semibold text-foreground/90">
                                @{reply.display_handle}
                              </span>
                              <span>{formatRelativeTime(reply.created_at, lang)}</span>
                            </div>
                            <p className="font-sans text-foreground/90">
                              {sanitizeCivicSquareText(reply.content)}
                            </p>
                          </div>
                        ))
                      )}

                      {isAuthenticated && (
                        <div className="space-y-1 pt-1">
                          <div className="flex gap-1.5">
                            <input
                              type="text"
                              value={replyDraft}
                              onChange={(e) => setReplyDraft(e.target.value)}
                              maxLength={280}
                              placeholder={isEn ? "Write a short reply…" : "Kısa bir yanıt yazın…"}
                              className="flex-1 px-2 py-1 text-[10px] font-sans bg-background border border-border rounded"
                            />
                            <button
                              type="button"
                              disabled={replySubmitting || replyDraft.trim().length < 2}
                              onClick={() => void handleSubmitReply(post)}
                              className="px-2.5 py-1 rounded text-[9px] font-mono bg-primary text-primary-foreground disabled:opacity-40"
                            >
                              {isEn ? "Send" : "Gönder"}
                            </button>
                          </div>
                          {replyError && (
                            <p className="text-[9px] font-mono text-destructive">{replyError}</p>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </div>
    </DashboardPanel>
  );
}
