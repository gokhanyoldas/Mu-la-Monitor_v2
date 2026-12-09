import { useState, useEffect } from "react";
import { Users, UserPlus, UserCheck, UserX, Search, Filter, MoreHorizontal, Shield, Eye, Mail, Loader2 } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

interface AdminUser {
  id: string;
  email: string;
  role: "admin" | "analyst" | "user" | "guest";
  created_at: string;
  last_sign_in_at: string | null;
  email_confirmed_at: string | null;
  banned_until: string | null;
}

// Mock data for development - replace with real admin API when available
const MOCK_USERS: AdminUser[] = [
  {
    id: "admin-001",
    email: "admin@mugla.gov.tr",
    role: "admin",
    created_at: "2024-01-15T10:00:00Z",
    last_sign_in_at: new Date().toISOString(),
    email_confirmed_at: "2024-01-15T10:05:00Z",
    banned_until: null,
  },
  {
    id: "analyst-001",
    email: "analist@mugla.gov.tr",
    role: "analyst",
    created_at: "2024-02-20T14:30:00Z",
    last_sign_in_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    email_confirmed_at: "2024-02-20T14:35:00Z",
    banned_until: null,
  },
  {
    id: "user-001",
    email: "vatandas@example.com",
    role: "user",
    created_at: "2024-03-10T09:15:00Z",
    last_sign_in_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
    email_confirmed_at: "2024-03-10T09:20:00Z",
    banned_until: null,
  },
];

export function UserManagementPanel() {
  const { lang, t } = useTranslation();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "admin" | "analyst" | "user">("all");
  const [updating, setUpdating] = useState<string | null>(null);

  const fetchUsers = async () => {
    setLoading(true);
    try {
      // In production, this would call an admin Edge Function with service_role
      // For now, use mock data
      await new Promise((resolve) => setTimeout(resolve, 300));
      setUsers(MOCK_USERS);
    } catch (error) {
      console.error("Failed to fetch users:", error);
      setUsers([]);
    } finally {
      setLoading(false);
    }
  };

  const updateUserRole = async (userId: string, newRole: AdminUser["role"]) => {
    setUpdating(userId);
    try {
      // In production, call admin-update-user-role Edge Function
      await new Promise((resolve) => setTimeout(resolve, 300));
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, role: newRole } : u))
      );
    } catch (error) {
      console.error("Failed to update user role:", error);
    } finally {
      setUpdating(null);
    }
  };

  const banUser = async (userId: string, durationDays: number = 7) => {
    setUpdating(userId);
    try {
      const until = new Date();
      until.setDate(until.getDate() + durationDays);
      await new Promise((resolve) => setTimeout(resolve, 300));
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, banned_until: until.toISOString() } : u))
      );
    } catch (error) {
      console.error("Failed to ban user:", error);
    } finally {
      setUpdating(null);
    }
  };

  const unbanUser = async (userId: string) => {
    setUpdating(userId);
    try {
      await new Promise((resolve) => setTimeout(resolve, 300));
      setUsers((prev) =>
        prev.map((u) => (u.id === userId ? { ...u, banned_until: null } : u))
      );
    } catch (error) {
      console.error("Failed to unban user:", error);
    } finally {
      setUpdating(null);
    }
  };

  useEffect(() => {
    fetchUsers();
  }, []);

  const filteredUsers = users
    .filter((u) => {
      if (roleFilter !== "all" && u.role !== roleFilter) return false;
      if (searchQuery) {
        const q = searchQuery.toLowerCase();
        return u.email.toLowerCase().includes(q) || u.id.includes(q);
      }
      return true;
    })
    .slice(0, 100);

  const roleOptions = [
    { value: "admin", label: t("Yönetici"), color: "bg-destructive/10 text-destructive border-destructive/20" },
    { value: "analyst", label: t("Analist"), color: "bg-primary/10 text-primary border-primary/20" },
    { value: "user", label: t("Kullanıcı"), color: "bg-green-500/10 text-green-500 border-green-500/20" },
    { value: "guest", label: t("Misafir"), color: "bg-muted/10 text-muted-foreground border-border/20" },
  ] as const;

  if (loading && users.length === 0) {
    return (
      <div className="h-80 animate-pulse bg-muted/40 rounded-lg" />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <h3 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
          {t("Kullanıcı Yönetimi")}
        </h3>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
            <Input
              type="text"
              placeholder={t("E-posta veya ID ara...")}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-8 pr-3 py-1.5 text-[10px] font-mono w-48 sm:w-64 bg-muted/30 border border-border/50 rounded"
            />
          </div>
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value as typeof roleFilter)}
            className="text-[9px] font-mono px-2 py-1.5 rounded border border-border/30 bg-muted/30"
          >
            <option value="all">{t("Tüm Roller")}</option>
            <option value="admin">{t("Yönetici")}</option>
            <option value="analyst">{t("Analist")}</option>
            <option value="user">{t("Kullanıcı")}</option>
          </select>
        </div>
      </div>

      {filteredUsers.length === 0 ? (
        <div className="text-center py-12 border border-dashed border-border/40 rounded-lg">
          <Users className="w-12 h-12 text-muted-foreground/30 mx-auto mb-3" />
          <p className="text-sm font-mono text-muted-foreground">
            {searchQuery || roleFilter !== "all"
              ? t("Filtreye uygun kullanıcı bulunamadı")
              : t("Henüz kullanıcı yok")}
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-border/50 overflow-hidden">
          <div className="grid grid-cols-[1fr_80px_100px_120px_100px_100px] gap-0 px-3 py-2 text-[8px] font-mono text-muted-foreground uppercase border-b border-border/30">
            <span>{t("Kullanıcı")}</span>
            <span>{t("Rol")}</span>
            <span>{t("Oluşturma")}</span>
            <span>{t("Son Giriş")}</span>
            <span>{t("Durum")}</span>
            <span>{t("İşlemler")}</span>
          </div>
          <div className="divide-y divide-border/30 max-h-[500px] overflow-y-auto">
            {filteredUsers.map((user) => (
              <div key={user.id} className="grid grid-cols-[1fr_80px_100px_120px_100px_100px] gap-0 px-3 py-2.5 items-center hover:bg-muted/30 transition-colors">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-full bg-primary/20 flex items-center justify-center shrink-0">
                    <Mail className="w-4 h-4 text-primary" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-[10px] font-mono text-foreground truncate">{user.email}</p>
                    <p className="text-[8px] font-mono text-muted-foreground/60">{user.id.slice(0, 8)}...</p>
                  </div>
                </div>
                <select
                  value={user.role}
                  onChange={(e) => !updating && updateUserRole(user.id, e.target.value as AdminUser["role"])}
                  disabled={updating === user.id}
                  className={`text-[9px] font-mono px-1.5 py-0.5 rounded border text-center appearance-none bg-background ${{
                    admin: "bg-destructive/10 text-destructive border-destructive/30",
                    analyst: "bg-primary/10 text-primary border-primary/30",
                    user: "bg-green-500/10 text-green-500 border-green-500/30",
                    guest: "bg-muted/10 text-muted-foreground border-border/30",
                  }[user.role]}`}
                >
                  {roleOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
                <span className="text-[9px] font-mono text-muted-foreground tabular-nums">
                  {new Date(user.created_at).toLocaleDateString(lang === "en" ? "en-US" : "tr-TR")}
                </span>
                <span className="text-[9px] font-mono text-muted-foreground tabular-nums">
                  {user.last_sign_in_at
                    ? new Date(user.last_sign_in_at).toLocaleDateString(lang === "en" ? "en-US" : "tr-TR")
                    : t("Hiç")}
                </span>
                <span className={`text-[8px] font-mono px-1.5 py-0.5 rounded ${
                  user.banned_until && new Date(user.banned_until) > new Date()
                    ? "bg-destructive/10 text-destructive border border-destructive/20"
                    : user.email_confirmed_at
                    ? "bg-success/10 text-success border border-success/20"
                    : "bg-warning/10 text-warning border border-warning/20"
                }`}>
                  {user.banned_until && new Date(user.banned_until) > new Date()
                    ? t("Yasaklı")
                    : user.email_confirmed_at
                    ? t("Aktif")
                    : t("E-posta Bekliyor")}
                </span>
                <div className="flex items-center justify-end gap-1">
                  {user.banned_until && new Date(user.banned_until) > new Date() ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => !updating && unbanUser(user.id)}
                      disabled={updating === user.id}
                      className="text-[9px] font-mono gap-1 p-1.5 text-green-500 hover:bg-green-500/10"
                      title={t("Yasağı Kaldır")}
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                    </Button>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => !updating && banUser(user.id, 7)}
                      disabled={updating === user.id}
                      className="text-[9px] font-mono gap-1 p-1.5 text-destructive hover:bg-destructive/10"
                      title={t("7 Gün Yasakla")}
                    >
                      <UserX className="w-3.5 h-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {users.length > 100 && (
        <p className="text-[9px] font-mono text-muted-foreground/60 text-center">
          {t("İlk 100 kullanıcı gösteriliyor. Toplam:")} {users.length}
        </p>
      )}
    </div>
  );
}