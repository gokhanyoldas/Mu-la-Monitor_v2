import { useState, useEffect, createContext, useContext } from "react";
import { supabase } from "@/integrations/supabase/client";
import { User, Session } from "@supabase/supabase-js";

export type UserRole = "admin" | "analyst" | "citizen" | "guest";

interface AuthContextType {
  user: User | null;
  session: Session | null;
  isLoading: boolean;
  isGuest: boolean;
  isAuthenticated: boolean;
  hasDashboardAccess: boolean;
  role: UserRole;
  isAdmin: boolean;
  isAnalyst: boolean;
  isCitizen: boolean;
  canManageData: boolean;
  canGenerateAI: boolean;
  canGenerateExecutiveReport: boolean;
  canRunAdminActions: boolean;
  signOut: () => Promise<void>;
  enterAsGuest: () => void;
  applySession: (nextSession: Session | null) => void;
  showAuthPage: boolean;
  openLogin: () => void;
  closeLogin: () => void;
}

const AuthContext = createContext<AuthContextType>({
  user: null,
  session: null,
  isLoading: true,
  isGuest: false,
  isAuthenticated: false,
  hasDashboardAccess: false,
  role: "guest",
  isAdmin: false,
  isAnalyst: false,
  isCitizen: false,
  canManageData: false,
  canGenerateAI: false,
  canGenerateExecutiveReport: false,
  canRunAdminActions: false,
  signOut: async () => {},
  enterAsGuest: () => {},
  applySession: () => {},
  showAuthPage: false,
  openLogin: () => {},
  closeLogin: () => {},
});

import { safeStorage } from "@/lib/safe-storage";

export const useAuth = () => useContext(AuthContext);

function resolveUserRole(session: Session | null, user: User | null): UserRole {
  if (!session || !user) return "guest";
  const rawRole = (session.user?.app_metadata?.role ?? user.app_metadata?.role ?? "citizen")
    .toString()
    .toLowerCase();
  if (rawRole === "admin") return "admin";
  if (rawRole === "analyst") return "analyst";
  // Legacy "user" role maps to "citizen" for backward compatibility
  if (rawRole === "user") return "citizen";
  return "citizen";
}

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isGuest, setIsGuest] = useState(() => {
    // Varsayılan açılış misafir (salt-okunur). "mugla-guest" açıkça "false"
    // olarak işaretlenmedikçe misafir modunda açılır (ilk ziyaret, çıkış sonrası vb.).
    const stored = safeStorage.getItem("mugla-guest");
    return stored !== "false";
  });

  const [showAuthPage, setShowAuthPage] = useState(false);

  useEffect(() => {
    let active = true;
    const finishLoading = () => {
      if (active) setIsLoading(false);
    };

    // Mobil ağ veya Supabase oturum kilidi takılmalarında yükleme ekranında sonsuz beklemeyi önle
    const fallbackTimer = setTimeout(finishLoading, 4000);

    // Get initial session safely
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!active) return;
      clearTimeout(fallbackTimer);
      setSession(session);
      setUser(session?.user ?? null);
      if (session?.user) {
        setIsGuest(false);
        safeStorage.removeItem("mugla-guest");
      }
      setIsLoading(false);
    }).catch(() => {
      clearTimeout(fallbackTimer);
      finishLoading();
    });

    // Listen for changes
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      setSession(session);
      setUser(session?.user ?? null);
      if (session) {
        setIsGuest(false);
        safeStorage.removeItem("mugla-guest");
      }
      setIsLoading(false);
    });

    return () => {
      active = false;
      clearTimeout(fallbackTimer);
      subscription.unsubscribe();
    };
  }, []);

  const applySession = (nextSession: Session | null) => {
    setSession(nextSession);
    setUser(nextSession?.user ?? null);
    if (nextSession?.user) {
      setIsGuest(false);
      safeStorage.removeItem("mugla-guest");
    }
    setIsLoading(false);
  };

  const signOut = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      // ignore sign-out network errors and always clear local session state
    }
    setUser(null);
    setSession(null);
    // Çıkış sonrası varsayılan misafir görünümüne dön (login wall gösterme)
    setIsGuest(true);
    setIsLoading(false);
    safeStorage.setItem("mugla-guest", "true");
  };

  const enterAsGuest = () => {
    setIsGuest(true);
    safeStorage.setItem("mugla-guest", "true");
  };

  const openLogin = () => setShowAuthPage(true);
  const closeLogin = () => setShowAuthPage(false);

  // Misafir modu (mugla-guest) ASLA isAuthenticated = true vermez; yalnızca salt-okunur erişim sağlar.
  const isAuthenticated = Boolean(user && session);
  const hasDashboardAccess = isAuthenticated || isGuest;
  const role = resolveUserRole(session, user);
  const isAdmin = isAuthenticated && role === "admin";
  const isAnalyst = isAuthenticated && role === "analyst";
  const isCitizen = isAuthenticated && role === "citizen";
  const canManageData = isAuthenticated && (role === "admin" || role === "analyst");
  const canGenerateAI = isAuthenticated;
  const canGenerateExecutiveReport = canManageData;
  const canRunAdminActions = isAdmin;

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        isLoading,
        isGuest: !isAuthenticated && isGuest,
        isAuthenticated,
        hasDashboardAccess,
        role,
        isAdmin,
        isAnalyst,
        isCitizen,
        canManageData,
        canGenerateAI,
        canGenerateExecutiveReport,
        canRunAdminActions,
        signOut,
        enterAsGuest,
        applySession,
        showAuthPage,
        openLogin,
        closeLogin,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
