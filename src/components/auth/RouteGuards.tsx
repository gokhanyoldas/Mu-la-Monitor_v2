import { Navigate, useLocation, useNavigate, Outlet } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { Loader2, Lock, ArrowLeft, Home } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { Button } from "@/components/ui/button";

interface RoleGuardProps {
  allowedRoles: ("admin" | "analyst" | "user" | "guest")[];
  fallbackPath?: string;
}

export function RoleGuard({ allowedRoles, fallbackPath = "/" }: RoleGuardProps) {
  const { role, isLoading, isAuthenticated, isGuest } = useAuth();
  const location = useLocation();
  const { t } = useTranslation();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-10 h-10 animate-spin text-primary mx-auto mb-3" />
          <p className="text-sm font-mono text-muted-foreground">{t("Yetki kontrol ediliyor...")}</p>
        </div>
      </div>
    );
  }

  // Guest users never have dashboard roles
  if (isGuest) {
    return <Navigate to={fallbackPath} state={{ from: location }} replace />;
  }

  if (!isAuthenticated) {
    return <Navigate to={fallbackPath} state={{ from: location }} replace />;
  }

  if (!allowedRoles.includes(role)) {
    return <Navigate to={fallbackPath} state={{ from: location }} replace />;
  }

  return <Outlet />;
}

interface ProtectedRouteProps {
  allowedRoles?: ("admin" | "analyst" | "user" | "guest")[];
  children: React.ReactNode;
}

export function ProtectedRoute({
  allowedRoles = ["admin", "analyst", "user"],
  children,
}: ProtectedRouteProps) {
  const { role, isLoading, isAuthenticated, isGuest } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const { t } = useTranslation();

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-10 h-10 animate-spin text-primary mx-auto mb-3" />
          <p className="text-sm font-mono text-muted-foreground">{t("Yetki kontrol ediliyor...")}</p>
        </div>
      </div>
    );
  }

  if (isGuest || !isAuthenticated) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="w-full max-w-md text-center">
          <div className="w-16 h-16 rounded-xl bg-primary/20 border border-primary/30 flex items-center justify-center mx-auto mb-4">
            <Lock className="w-8 h-8 text-primary" />
          </div>
          <h2 className="font-mono text-lg font-bold tracking-wider mb-2">
            {t("Bu Alan Yetkili Kullanıcılara Açık")}
          </h2>
          <p className="text-sm text-muted-foreground mb-6">
            {t("Bu sayfayı görüntülemek için giriş yapmanız veya yetkili bir rolle (yönetici/analist) oturum açmanız gerekir.")}
          </p>
          <div className="flex flex-col sm:flex-row gap-3 justify-center">
            <Button onClick={() => navigate(`/auth?redirect=${encodeURIComponent(location.pathname)}`, { replace: true })} className="gap-2">
              <Lock className="w-4 h-4" />
              {t("Giriş Yap")}
            </Button>
            <Button variant="outline" onClick={() => navigate("/")} className="gap-2">
              <ArrowLeft className="w-4 h-4" />
              {t("Ana Sayfaya Dön")}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!allowedRoles.includes(role)) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center p-4">
        <div className="w-full max-w-md text-center">
          <div className="w-16 h-16 rounded-xl bg-destructive/20 border border-destructive/30 flex items-center justify-center mx-auto mb-4">
            <Lock className="w-8 h-8 text-destructive" />
          </div>
          <h2 className="font-mono text-lg font-bold tracking-wider mb-2">
            {t("Yetkisiz Erişim")}
          </h2>
          <p className="text-sm text-muted-foreground mb-6">
            {t("Bu alana erişim yetkiniz bulunmuyor. Sadece yönetici ve analist rolleri bu alana girebilir.")}
          </p>
          <Button variant="outline" onClick={() => navigate("/")} className="gap-2">
            <Home className="w-4 h-4" />
            {t("Vatandaş Görünümüne Dön")}
          </Button>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}

export function AdminOnlyRoute({ children }: { children: React.ReactNode }) {
  return <ProtectedRoute allowedRoles={["admin"]}>{children}</ProtectedRoute>;
}

export function AnalystOrAdminRoute({ children }: { children: React.ReactNode }) {
  return <ProtectedRoute allowedRoles={["admin", "analyst"]}>{children}</ProtectedRoute>;
}