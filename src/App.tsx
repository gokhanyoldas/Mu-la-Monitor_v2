import { useEffect, useState } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BrowserRouter, Routes, Route, Navigate, useLocation, useNavigate } from "react-router-dom";
import { lazy, Suspense } from "react";
import type { Session } from "@supabase/supabase-js";

const Index          = lazy(() => import("./pages/Index"));
const SocialIntel    = lazy(() => import("./pages/SocialIntel"));
const OSINTDashboard = lazy(() => import("./pages/OSINTDashboard"));
const DistrictPage   = lazy(() => import("./pages/DistrictPage"));
const NotFound       = lazy(() => import("./pages/NotFound"));
const ManagementDashboard = lazy(() => import("./pages/admin/ManagementDashboard"));

const PageLoader = () => (
  <div className="min-h-screen bg-background flex items-center justify-center">
    <div className="text-center">
      <div className="w-10 h-10 rounded-lg bg-primary/20 border border-primary/30 flex items-center justify-center mx-auto mb-3 animate-pulse">
        <span className="text-primary font-mono font-bold">M</span>
      </div>
      <p className="text-[10px] font-mono text-muted-foreground">Sayfa yükleniyor...</p>
    </div>
  </div>
);
import { intelligenceHub } from "@/lib/intelligence-hub";
import { DataQualityDashboard } from "@/components/DataQualityDashboard";
import { RealtimeAlertBanner } from "@/components/RealtimeAlertBanner";
import { AuthProvider, useAuth } from "@/hooks/useAuth";
import { AuthPage } from "@/components/auth/AuthPage";
import { ResetPasswordPage } from "@/components/auth/ResetPasswordPage";
import { I18nProvider } from "@/hooks/useTranslation";
import { AccessibilityProvider } from "@/contexts/AccessibilityContext";
import { UnifiedIntelligenceProvider } from "@/contexts/UnifiedIntelligenceContext";
import { LivingLexiconDrawer } from "@/components/social/LivingLexiconDrawer";
import { NewsletterActionBanner } from "@/components/dashboard/NewsletterActionBanner";
import { useSupabaseRealtimeSync } from "@/hooks/useSupabaseRealtimeSync";
import { AnalystOrAdminRoute } from "@/components/auth/RouteGuards";

export function PublicRoutes() {
  return (
    <Routes>
      <Route path="/" element={<Index />} />
      <Route path="/vatandas" element={<Index />} />
      <Route path="/sosyal-istihbarat" element={<SocialIntel />} />
      <Route path="/social-intel" element={<SocialIntel />} />
      <Route path="/osint" element={<OSINTDashboard />} />
      <Route path="/ilce/:slug" element={<DistrictPage />} />
      <Route path="*" element={<NotFound />} />
    </Routes>
  );
}

function ProtectedAdminRoutes() {
  return (
    <AnalystOrAdminRoute>
      <Routes>
        <Route path="/yonetim" element={<ManagementDashboard />} />
        <Route path="/yonetim/*" element={<ManagementDashboard />} />
      </Routes>
    </AnalystOrAdminRoute>
  );
}

function AppContent() {
  const {
    hasDashboardAccess,
    isAuthenticated,
    isLoading,
    enterAsGuest,
    applySession,
    showAuthPage,
    closeLogin,
  } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  useSupabaseRealtimeSync(hasDashboardAccess);

  useEffect(() => {
    if (!hasDashboardAccess) return;
    intelligenceHub.start();
    return () => { intelligenceHub.stop(); };
  }, [hasDashboardAccess]);

  // Güvenlik ağı: oturum varsa giriş ekranı kalıcı olarak açık kalmamalı
  // (ör. onAuthStateChange'in sonradan oturumu tuttuğu durumlar).
  useEffect(() => {
    if (isAuthenticated && showAuthPage) closeLogin();
  }, [isAuthenticated, showAuthPage, closeLogin]);

  const resolveRedirect = (): string => {
    // window.location.search üzerinden form gönderimi anında kesin parametreyi oku.
    const raw = new URLSearchParams(window.location.search).get("redirect");
    // Yalnızca uygulama içi yolları kabul et (açık redirect enjeksiyonunu engelle).
    if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.includes("\\")) return "/";
    if (raw === "/auth") return "/";
    return raw;
  };

  const [authRedirectTo, setAuthRedirectTo] = useState<string | null>(null);

  const handleAuthenticated = (nextSession: Session | null) => {
    const target = resolveRedirect();
    setAuthRedirectTo(target);
    applySession(nextSession);
    closeLogin();
    navigate(target, { replace: true });
  };

  // Oturum /auth'a gelmişse giriş ekranında takılı kalmasın; ama form gönderimiyle
  // gelen hedef varsa ona gidiyoruz (guard ile yarışmaması için hedefi state'te tutuyoruz).
  useEffect(() => {
    if (!isAuthenticated) return;
    if (location.pathname !== "/auth") {
      setAuthRedirectTo(null);
      return;
    }
    navigate(authRedirectTo ?? "/", { replace: true });
  }, [isAuthenticated, location.pathname, authRedirectTo, navigate]);

  const handleEnterAsGuest = () => {
    enterAsGuest();
    closeLogin();
    if (location.pathname === "/auth") navigate("/", { replace: true });
  };

  if (isLoading) {
    return <PageLoader />;
  }

  // /reset-password, /auth redirect guard'ının önünde tek başına değerlendirilir:
  // PASSWORD_RECOVERY oturumu bir oturumdur ama kullanıcı uygulama ana ekranına
  // yönlendirilmemeli; sayfa kendi session kontrolünü yapar.
  if (location.pathname === "/reset-password") {
    return <ResetPasswordPage />;
  }

  const showAuth = showAuthPage || !hasDashboardAccess || location.pathname === "/auth";

  if (showAuth) {
    // Oturumlu kullanıcı /auth'a doğrudan gelenysa giriş ekranında takılı kalmasın.
    if (isAuthenticated && location.pathname === "/auth") {
      return <Navigate to={authRedirectTo ?? "/"} replace />;
    }
    if (isAuthenticated && showAuthPage) {
      return <Navigate to={authRedirectTo ?? "/"} replace />;
    }
    return <AuthPage onAuth={handleEnterAsGuest} onAuthenticated={handleAuthenticated} />;
  }

  return (
    <>
      <NewsletterActionBanner />
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<PublicRoutes />} />
          <Route element={<ProtectedAdminRoutes />}>
            <Route path="/yonetim" element={<ManagementDashboard />} />
            <Route path="/yonetim/*" element={<ManagementDashboard />} />
          </Route>
          <Route path="*" element={<PublicRoutes />} />
        </Routes>
      </Suspense>
      <RealtimeAlertBanner />
      <DataQualityDashboard />
      <LivingLexiconDrawer />
    </>
  );
}

const App = () => (
  <BrowserRouter basename={import.meta.env.BASE_URL}>
    <TooltipProvider>
      <AccessibilityProvider>
        <I18nProvider>
          <UnifiedIntelligenceProvider>
            <AuthProvider>
              <AppContent />
            </AuthProvider>
          </UnifiedIntelligenceProvider>
        </I18nProvider>
      </AccessibilityProvider>
    </TooltipProvider>
  </BrowserRouter>
);

export default App;