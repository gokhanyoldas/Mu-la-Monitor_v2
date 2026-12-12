import { useEffect } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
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
      <Route path="/ilce/:ilceId" element={<DistrictPage />} />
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
    isLoading,
    enterAsGuest,
    applySession,
    showAuthPage,
    closeLogin,
  } = useAuth();
  useSupabaseRealtimeSync(hasDashboardAccess);

  useEffect(() => {
    if (!hasDashboardAccess) return;
    intelligenceHub.start();
    return () => { intelligenceHub.stop(); };
  }, [hasDashboardAccess]);

  const handleAuthenticated = (nextSession: Session | null) => {
    applySession(nextSession);
    closeLogin();
  };

  const handleEnterAsGuest = () => {
    enterAsGuest();
    closeLogin();
  };

  if (isLoading) {
    return <PageLoader />;
  }

  if (showAuthPage) {
    return (
      <AuthPage onAuth={handleEnterAsGuest} onAuthenticated={handleAuthenticated} />
    );
  }

  if (!hasDashboardAccess) {
    return <AuthPage onAuth={handleEnterAsGuest} onAuthenticated={handleAuthenticated} />;
  }

  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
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
    </BrowserRouter>
  );
}

const App = () => (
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
);

export default App;