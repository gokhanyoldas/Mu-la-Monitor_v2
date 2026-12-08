import { useEffect } from "react";
import { TooltipProvider } from "@/components/ui/tooltip";
import { BrowserRouter, Routes, Route } from "react-router-dom";
import { lazy, Suspense } from "react";
import type { Session } from "@supabase/supabase-js";

const Index          = lazy(() => import("./pages/Index"));
const SocialIntel    = lazy(() => import("./pages/SocialIntel"));
const OSINTDashboard = lazy(() => import("./pages/OSINTDashboard"));
const DistrictPage   = lazy(() => import("./pages/DistrictPage"));
const NotFound       = lazy(() => import("./pages/NotFound"));

// Institutional (analyst/admin) pages - lazy loaded
const AdminDashboard = lazy(() => import("./pages/admin/AdminDashboard"));
const DataQualityPage = lazy(() => import("./pages/admin/DataQualityPage"));
const InstitutionalMap = lazy(() => import("./pages/admin/InstitutionalMap"));

// Citizen protected pages
const ProfilePage = lazy(() => import("./pages/citizen/ProfilePage"));
const NotificationsPage = lazy(() => import("./pages/citizen/NotificationsPage"));
const SavedPlacesPage = lazy(() => import("./pages/citizen/SavedPlacesPage"));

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
import { ProtectedRoute, CitizenRoute, InstitutionalRoute, PublicRoute } from "@/components/auth/RouteGuards";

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
        {/* Public routes - accessible to everyone (guest, citizen, analyst, admin) */}
        <Route element={<PublicRoute />}>
          <Route path="/" element={<Index />} />
          <Route path="/ilce/:ilceId" element={<DistrictPage />} />
          {/* Critical public alerts - accessible without login */}
          <Route path="/uyari/*" element={<Index />} />
        </Route>

        {/* Protected routes - requires citizen, analyst, or admin (authenticated) */}
        <Route element={<CitizenRoute />}>
          <Route path="/profil" element={<ProfilePage />} />
          <Route path="/bildirimler" element={<NotificationsPage />} />
          <Route path="/kayitli-yerler" element={<SavedPlacesPage />} />
        </Route>

        {/* Institutional routes - requires analyst or admin */}
        <Route element={<InstitutionalRoute />}>
          <Route path="/yonetim" element={<AdminDashboard />} />
          <Route path="/yonetim/harita" element={<InstitutionalMap />} />
          <Route path="/yonetim/veri-kalitesi" element={<DataQualityPage />} />
        </Route>

        {/* Legacy social/OSINT routes - keep accessible but under citizen route for personalization */}
        <Route element={<CitizenRoute />}>
          <Route path="/sosyal-istihbarat" element={<SocialIntel />} />
          <Route path="/social-intel" element={<SocialIntel />} />
          <Route path="/osint" element={<OSINTDashboard />} />
        </Route>

        <Route path="*" element={<NotFound />} />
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