import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/hooks/useTranslation";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { LayoutDashboard, Database, Map, Users, Shield, AlertTriangle, Loader2, TrendingUp } from "lucide-react";
import { useState, useEffect } from "react";

export const AdminDashboard = () => {
  const { isAuthenticated, isAdmin, isAnalyst } = useAuth();
  const { lang, t } = useTranslation();
  const isEn = lang === "en";

  const [stats, setStats] = useState<{
    totalUsers: number;
    citizenUsers: number;
    analystUsers: number;
    adminUsers: number;
    activeAlerts: number;
    dataQualityScore: number;
  }>({
    totalUsers: 0,
    citizenUsers: 0,
    analystUsers: 0,
    adminUsers: 0,
    activeAlerts: 0,
    dataQualityScore: 0,
  });
  const [loading, setLoading] = useState(true);
  const [recentUsers, setRecentUsers] = useState<Array<{
    id: string;
    email: string;
    role: string;
    created_at: string;
    last_sign_in_at: string | null;
  }>>([]);

  useEffect(() => {
    // Mock data - replace with real Supabase admin API when available
    const mockStats = {
      totalUsers: 127,
      citizenUsers: 112,
      analystUsers: 12,
      adminUsers: 3,
      activeAlerts: 5,
      dataQualityScore: 87,
    };
    const mockUsers = [
      { id: "1", email: "admin@muğla.gov.tr", role: "admin", created_at: "2025-01-15T10:00:00Z", last_sign_in_at: "2026-12-08T08:30:00Z" },
      { id: "2", email: "analist@muğla.gov.tr", role: "analyst", created_at: "2025-02-20T14:00:00Z", last_sign_in_at: "2026-12-07T16:45:00Z" },
      { id: "3", email: "vatandas1@email.com", role: "citizen", created_at: "2025-03-10T09:00:00Z", last_sign_in_at: "2026-12-08T07:15:00Z" },
      { id: "4", email: "vatandas2@email.com", role: "citizen", created_at: "2025-03-15T11:00:00Z", last_sign_in_at: "2026-12-06T19:20:00Z" },
      { id: "5", email: "vatandas3@email.com", role: "citizen", created_at: "2025-04-01T10:00:00Z", last_sign_in_at: "2026-12-05T12:00:00Z" },
    ];

    setStats(mockStats);
    setRecentUsers(mockUsers);
    setLoading(false);
  }, []);

  if (!isAuthenticated || (!isAdmin && !isAnalyst)) {
    return null;
  }

  const statCards = [
    { label: isEn ? "Total Users" : "Toplam Kullanıcı", value: stats.totalUsers, icon: Users, color: "text-primary" },
    { label: isEn ? "Citizens" : "Vatandaşlar", value: stats.citizenUsers, icon: LayoutDashboard, color: "text-accent" },
    { label: isEn ? "Analysts" : "Analistler", value: stats.analystUsers, icon: Database, color: "text-warning" },
    { label: isEn ? "Admins" : "Yöneticiler", value: stats.adminUsers, icon: Shield, color: "text-destructive" },
    { label: isEn ? "Active Alerts" : "Aktif Uyarılar", value: stats.activeAlerts, icon: AlertTriangle, color: "text-destructive" },
    { label: isEn ? "Data Quality" : "Veri Kalitesi", value: `${stats.dataQualityScore}%`, icon: TrendingUp, color: "text-success" },
  ];

  return (
    <div className="min-h-screen bg-background scanline">
      <DashboardHeader activeTab="genel" />
      <main className="p-4 sm:p-5 max-w-[1200px] mx-auto">
        <div className="space-y-6">
          <h1 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
            {isEn ? "Administration Dashboard" : "Yönetim Paneli"}
          </h1>

          {/* Stats Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {statCards.map((stat, i) => (
              <div key={i} className="bg-card border border-border rounded-xl p-5">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">{stat.label}</p>
                    <p className={`font-mono text-2xl font-bold mt-1 ${stat.color}`}>{stat.value}</p>
                  </div>
                  <div className="w-10 h-10 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center text-primary">
                    <stat.icon size={20} />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Quick Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <a
              href="/yonetim/harita"
              className="bg-card border border-border rounded-xl p-5 hover:border-primary/40 hover:bg-primary/5 transition-colors group"
            >
              <div className="w-12 h-12 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center mb-3 group-hover:bg-primary/25 transition-colors">
                <Map size={24} className="text-primary" />
              </div>
              <h3 className="font-mono text-sm font-semibold mb-1">{isEn ? "Institutional Map" : "Kurumsal Harita"}</h3>
              <p className="text-[11px] text-muted-foreground">{isEn ? "Advanced GIS layers and analysis" : "Gelişmiş GIS katmanları ve analiz"}</p>
            </a>
            <a
              href="/yonetim/veri-kalitesi"
              className="bg-card border border-border rounded-xl p-5 hover:border-primary/40 hover:bg-primary/5 transition-colors group"
            >
              <div className="w-12 h-12 rounded-lg bg-warning/15 border border-warning/30 flex items-center justify-center mb-3 group-hover:bg-warning/25 transition-colors">
                <Database size={24} className="text-warning" />
              </div>
              <h3 className="font-mono text-sm font-semibold mb-1">{isEn ? "Data Quality" : "Veri Kalitesi"}</h3>
              <p className="text-[11px] text-muted-foreground">{isEn ? "Source monitoring and validation" : "Kaynak izleme ve doğrulama"}</p>
            </a>
            <div className="bg-card border border-border rounded-xl p-5">
              <div className="w-12 h-12 rounded-lg bg-accent/15 border border-accent/30 flex items-center justify-center mb-3">
                <Users size={24} className="text-accent" />
              </div>
              <h3 className="font-mono text-sm font-semibold mb-1">{isEn ? "User Management" : "Kullanıcı Yönetimi"}</h3>
              <p className="text-[11px] text-muted-foreground">{isEn ? "Roles, permissions, and access" : "Roller, izinler ve erişim"}</p>
            </div>
          </div>

          {/* Recent Users */}
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-border flex items-center justify-between">
              <h3 className="font-mono text-sm font-semibold">{isEn ? "Recent Users" : "Son Kullanıcılar"}</h3>
            </div>
            <div className="divide-y divide-border">
              {loading ? (
                <div className="p-8 text-center">
                  <Loader2 size={24} className="animate-spin text-primary mx-auto" />
                </div>
              ) : recentUsers.length === 0 ? (
                <div className="p-8 text-center text-muted-foreground text-[11px] font-mono">
                  {isEn ? "No users found" : "Kullanıcı bulunamadı"}
                </div>
              ) : (
                recentUsers.map((u) => (
                  <div key={u.id} className="px-5 py-4 flex items-center justify-between gap-3 hover:bg-muted/30">
                    <div className="min-w-0">
                      <p className="font-mono text-sm truncate">{u.email}</p>
                      <p className="text-[10px] font-mono text-muted-foreground">
                        {new Date(u.created_at).toLocaleDateString(isEn ? "en-US" : "tr-TR")}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className={`px-2 py-0.5 rounded text-[9px] font-mono ${
                        u.role === "admin" ? "bg-destructive/15 text-destructive border border-destructive/30" :
                        u.role === "analyst" ? "bg-warning/15 text-warning border border-warning/30" :
                        "bg-primary/15 text-primary border border-primary/30"
                      }`}>
                        {u.role}
                      </span>
                      {u.last_sign_in_at && (
                        <span className="text-[9px] font-mono text-muted-foreground/60">
                          {isEn ? "Last seen" : "Son giriş"} {new Date(u.last_sign_in_at).toLocaleDateString(isEn ? "en-US" : "tr-TR")}
                        </span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

export default AdminDashboard;