import { Navigate, useLocation, Outlet } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";

/**
 * ProtectedRoute - Requires authentication (citizen, analyst, or admin)
 * Redirects to login if not authenticated
 */
export const ProtectedRoute = () => {
  const { isAuthenticated, isLoading, openLogin } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return null; // Loading state handled by parent
  }

  if (!isAuthenticated) {
    openLogin();
    // Store the intended destination for post-login redirect
    return <Navigate to="/" state={{ from: location }} replace />;
  }

  return <Outlet />;
};

/**
 * CitizenRoute - Requires citizen role or higher (citizen, analyst, admin)
 * Guest users cannot access these routes
 */
export const CitizenRoute = () => {
  const { isAuthenticated, isLoading, isCitizen, isAnalyst, isAdmin, openLogin } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return null;
  }

  const hasAccess = isAuthenticated && (isCitizen || isAnalyst || isAdmin);

  if (!hasAccess) {
    openLogin();
    return <Navigate to="/" state={{ from: location }} replace />;
  }

  return <Outlet />;
};

/**
 * InstitutionalRoute - Requires analyst or admin role
 * Citizen and guest users cannot access these routes
 */
export const InstitutionalRoute = () => {
  const { isAuthenticated, isLoading, isAnalyst, isAdmin, openLogin } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return null;
  }

  const hasAccess = isAuthenticated && (isAnalyst || isAdmin);

  if (!hasAccess) {
    openLogin();
    return <Navigate to="/" state={{ from: location }} replace />;
  }

  return <Outlet />;
};

/**
 * AdminRoute - Requires admin role only
 */
export const AdminRoute = () => {
  const { isAuthenticated, isLoading, isAdmin, openLogin } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return null;
  }

  if (!isAuthenticated || !isAdmin) {
    openLogin();
    return <Navigate to="/" state={{ from: location }} replace />;
  }

  return <Outlet />;
};

/**
 * PublicRoute - Accessible to everyone (guest, citizen, analyst, admin)
 * Critical public alerts should use this route
 */
export const PublicRoute = () => {
  return <Outlet />;
};

/**
 * RoleGuard - Component wrapper for conditional rendering based on role
 * Usage: <RoleGuard allowedRoles={["citizen", "analyst", "admin"]}><Component /></RoleGuard>
 */
interface RoleGuardProps {
  children: React.ReactNode;
  allowedRoles: UserRole[];
  fallback?: React.ReactNode;
}

export const RoleGuard = ({ children, allowedRoles, fallback = null }: RoleGuardProps) => {
  const { role, isAuthenticated } = useAuth();

  if (!isAuthenticated) {
    return <>{fallback}</>;
  }

  if (allowedRoles.includes(role)) {
    return <>{children}</>;
  }

  return <>{fallback}</>;
};

export type UserRole = "admin" | "analyst" | "citizen" | "guest";