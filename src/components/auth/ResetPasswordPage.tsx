import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { supabase, isSupabaseClientConfigured } from "@/integrations/supabase/client";
import { AUTH_CONFIG_FALLBACK_MESSAGE, formatAuthErrorMessage } from "@/lib/supabase-auth-utils";
import { Lock, Loader2, ArrowLeft } from "lucide-react";
import type { Session } from "@supabase/supabase-js";

type Feedback = { type: "error" | "success"; message: string } | null;

const RECOVERY_GRACE_MS = 3000;

/**
 * Recovery link'lerin hash/query değerlerini tanıyarak, ilk getSession turu
 * oturumu kurmadan önce geçersiz bağlantı ekranını göstermeyi engeller.
 */
const hasRecoveryLink = (): boolean => {
  if (typeof window === "undefined") return false;
  const hash = window.location.hash;
  if (hash.includes("access_token=") || hash.includes("type=recovery") || hash.includes("code=")) {
    return true;
  }
  try {
    return new URLSearchParams(window.location.search).has("code");
  } catch {
    return false;
  }
};

export const ResetPasswordPage = () => {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>(null);
  const navigate = useNavigate();
  const redirectTimer = useRef<number | null>(null);
  const sessionFromEventRef = useRef(false);
  const graceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    const hasRecoveryLinkAtMount = hasRecoveryLink();

    const clearGrace = () => {
      if (graceTimerRef.current !== null) {
        window.clearTimeout(graceTimerRef.current);
        graceTimerRef.current = null;
      }
    };

    const startRecoveryGrace = () => {
      if (graceTimerRef.current !== null) return;
      graceTimerRef.current = window.setTimeout(() => {
        graceTimerRef.current = null;
        if (active && !sessionFromEventRef.current) setSession(null);
      }, RECOVERY_GRACE_MS);
    };

    const applySession = (next: Session | null) => {
      if (active) setSession(next);
    };

    supabase.auth
      .getSession()
      .then(({ data: { session: initialSession } }) => {
        if (!active) return;
        // PASSWORD_RECOVERY olayı bir oturum kurduysa, sonra gelen boş
        // getSession yanıtı onu ezmez.
        if (sessionFromEventRef.current) return;
        if (initialSession) {
          clearGrace();
          applySession(initialSession);
          return;
        }
        if (hasRecoveryLinkAtMount) {
          // Kod/hash değişimi henüz tamamlanmamış olabilir; formu kaydırmaz,
          // PASSWORD_RECOVERY olayı geleneğinde oturumu uygular.
          startRecoveryGrace();
        } else {
          applySession(null);
        }
      })
      .catch(() => {
        if (!active || sessionFromEventRef.current) return;
        if (hasRecoveryLinkAtMount) startRecoveryGrace();
        else applySession(null);
      });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!active) return;
      if (nextSession) {
        sessionFromEventRef.current = true;
        clearGrace();
        applySession(nextSession);
        return;
      }
      if (event === "SIGNED_OUT") {
        sessionFromEventRef.current = false;
        clearGrace();
        applySession(null);
      }
    });

    return () => {
      active = false;
      clearGrace();
      subscription.unsubscribe();
      if (redirectTimer.current !== null) window.clearTimeout(redirectTimer.current);
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;

    if (!isSupabaseClientConfigured) {
      setFeedback({ type: "error", message: AUTH_CONFIG_FALLBACK_MESSAGE });
      return;
    }
    if (password.length < 6) {
      setFeedback({ type: "error", message: "Şifre en az 6 karakter olmalıdır." });
      return;
    }
    if (password !== confirm) {
      setFeedback({ type: "error", message: "Şifreler eşleşmiyor." });
      return;
    }
    if (!session) {
      setFeedback({
        type: "error",
        message:
          "Bağlantı geçersiz veya süresi dolmuş. Lütfen giriş sayfasından şifre sıfırlama bağlantısını tekrar isteyin.",
      });
      return;
    }

    setLoading(true);
    setFeedback(null);

    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) throw error;

      setFeedback({
        type: "success",
        message: "Şifren güncellendi. Artık yeni şifrenle giriş yapabilirsin.",
      });
      redirectTimer.current = window.setTimeout(() => {
        navigate("/auth", { replace: true });
      }, 1500);
    } catch (err: unknown) {
      setFeedback({ type: "error", message: formatAuthErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  if (session === undefined) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="text-center">
          <Loader2 className="w-8 h-8 animate-spin text-primary mx-auto mb-3" />
          <p className="text-[11px] font-mono text-muted-foreground">Bağlantı doğrulanıyor...</p>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="w-full max-w-sm">
          <div className="bg-secondary/30 border border-border rounded-xl p-6 text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-primary/20 border border-primary/30 flex items-center justify-center mx-auto">
              <Lock size={20} className="text-primary" />
            </div>
            <h2 className="font-mono text-base font-bold tracking-wider">Bağlantı Geçersiz</h2>
            <div
              role="alert"
              className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[11px] font-mono leading-relaxed text-destructive"
            >
              Bağlantı geçersiz veya süresi dolmuş.
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Şifre sıfırlama bağlantısı geçersiz veya süre dolu. Lütfen giriş sayfasından yeni bir
              sıfırlama bağlantısı isteyin.
            </p>
            <Link
              to="/auth"
              className="inline-flex items-center gap-2 text-[11px] font-mono font-bold text-primary hover:underline"
            >
              <ArrowLeft size={14} /> Giriş Yap
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background flex items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="text-center mb-6">
          <div className="w-14 h-14 rounded-xl bg-primary/20 border border-primary/30 flex items-center justify-center mx-auto mb-4">
            <span className="text-primary font-mono font-bold text-2xl">M</span>
          </div>
          <h1 className="font-mono text-lg font-bold tracking-wider">
            <span className="text-primary">MUĞLA</span>
            <span className="text-muted-foreground ml-1.5">MONİTÖR</span>
          </h1>
        </div>

        <div className="bg-secondary/30 border border-border rounded-xl p-6">
          <h2 className="font-mono text-sm font-bold tracking-wider mb-1">Yeni Şifre</h2>
          <p className="text-[10px] font-mono text-muted-foreground mb-4">
            Hesabınız için yeni bir şifre belirleyin.
          </p>

          <form onSubmit={handleSubmit} className="space-y-4" aria-label="Yeni şifre formu">
            {feedback && (
              <div
                role={feedback.type === "error" ? "alert" : "status"}
                aria-live={feedback.type === "error" ? "assertive" : "polite"}
                aria-atomic="true"
                className={`rounded-lg border px-3 py-2 text-[11px] font-mono leading-relaxed ${
                  feedback.type === "error"
                    ? "border-destructive/40 bg-destructive/10 text-destructive"
                    : "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                }`}
              >
                {feedback.message}
              </div>
            )}

            <div>
              <label
                htmlFor="reset-password"
                className="text-[10px] font-mono text-muted-foreground block mb-1.5"
              >
                YENİ ŞİFRE
              </label>
              <div className="relative">
                <Lock
                  size={14}
                  className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                />
                <input
                  id="reset-password"
                  type="password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (feedback?.type === "error") setFeedback(null);
                  }}
                  required
                  minLength={6}
                  autoComplete="new-password"
                  placeholder="••••••••"
                  className="w-full text-[12px] font-mono pl-9 pr-3 py-2.5 rounded-lg bg-muted/30 border border-border/50 focus:outline-none focus:border-primary/50 placeholder:text-muted-foreground/40"
                />
              </div>
              <span className="text-[9px] font-mono text-muted-foreground/60 mt-1 block">
                Minimum 6 karakter
              </span>
            </div>

            <div>
              <label
                htmlFor="reset-password-confirm"
                className="text-[10px] font-mono text-muted-foreground block mb-1.5"
              >
                YENİ ŞİFRE TEKRAR
              </label>
              <input
                id="reset-password-confirm"
                type="password"
                value={confirm}
                onChange={(e) => {
                  setConfirm(e.target.value);
                  if (feedback?.type === "error") setFeedback(null);
                }}
                required
                minLength={6}
                autoComplete="new-password"
                placeholder="••••••••"
                className="w-full text-[12px] font-mono pl-3 pr-3 py-2.5 rounded-lg bg-muted/30 border border-border/50 focus:outline-none focus:border-primary/50 placeholder:text-muted-foreground/40"
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              aria-busy={loading}
              className="w-full text-[11px] font-mono font-bold py-2.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 transition-colors disabled:opacity-50 flex items-center justify-center gap-2"
            >
              {loading && <Loader2 size={12} className="animate-spin" />}
              {loading ? "Şifre güncelleniyor..." : "ŞİFREYİ GÜNCELLE"}
            </button>
          </form>

          <div className="mt-4 pt-4 border-t border-border/30 text-center">
            <Link
              to="/auth"
              className="text-[10px] font-mono text-muted-foreground hover:text-primary transition-colors"
            >
              Giriş Yap
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
};