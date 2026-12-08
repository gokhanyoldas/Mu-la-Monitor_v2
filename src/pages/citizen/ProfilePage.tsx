import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/hooks/useTranslation";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { useNavigate } from "react-router-dom";
import { User, Mail, Shield, LogOut } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

export const ProfilePage = () => {
  const { user, signOut, isAuthenticated } = useAuth();
  const { lang, t } = useTranslation();
  const navigate = useNavigate();
  const { toast } = useToast();

  const isEn = lang === "en";

  const handleSignOut = async () => {
    await signOut();
    toast({
      title: isEn ? "Signed out" : "Çıkış yapıldı",
      description: isEn ? "Your session has been safely closed." : "Oturumunuz güvenli şekilde kapatıldı.",
    });
    navigate("/");
  };

  if (!isAuthenticated || !user) {
    return null;
  }

  const fullName = user.user_metadata?.full_name || user.user_metadata?.name || "";
  const email = user.email || "";
  const avatarUrl = user.user_metadata?.avatar_url || "";
  const role = user.app_metadata?.role || "citizen";

  const roleLabels: Record<string, string> = {
    citizen: isEn ? "Citizen" : "Vatandaş",
    analyst: isEn ? "Analyst" : "Analist",
    admin: isEn ? "Administrator" : "Yönetici",
  };

  return (
    <div className="min-h-screen bg-background scanline">
      <DashboardHeader activeTab="genel" />
      <main className="p-4 sm:p-5 max-w-[720px] mx-auto">
        <div className="space-y-5">
          <h1 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
            {isEn ? "My Profile" : "Profilim"}
          </h1>

          <div className="bg-card border border-border rounded-xl p-6 space-y-6">
            {/* Avatar & Basic Info */}
            <div className="flex items-center gap-4">
              <div className="w-20 h-20 rounded-full bg-primary/20 border border-primary/30 flex items-center justify-center shrink-0 overflow-hidden">
                {avatarUrl ? (
                  <img src={avatarUrl} alt="" className="w-full h-full object-cover" />
                ) : (
                  <span className="text-primary font-mono font-bold text-2xl">M</span>
                )}
              </div>
              <div className="min-w-0">
                <h2 className="font-mono text-lg font-bold truncate">{fullName || (isEn ? "Citizen User" : "Vatandaş Kullanıcı")}</h2>
                <p className="text-[11px] font-mono text-muted-foreground truncate">{email}</p>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-mono bg-primary/15 text-primary border border-primary/30 mt-1">
                  <Shield size={10} />
                  {roleLabels[role] || role}
                </span>
              </div>
            </div>

            {/* Account Details */}
            <div className="border-t border-border pt-4 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-[11px] font-mono">
                <div>
                  <span className="text-muted-foreground block mb-0.5">{isEn ? "User ID" : "Kullanıcı ID"}</span>
                  <span className="font-mono bg-muted/50 px-2 py-1 rounded border border-border/50 break-all">{user.id}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">{isEn ? "Role" : "Rol"}</span>
                  <span className="font-mono bg-muted/50 px-2 py-1 rounded border border-border/50">{roleLabels[role] || role}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">{isEn ? "Email" : "E-posta"}</span>
                  <span className="font-mono bg-muted/50 px-2 py-1 rounded border border-border/50 truncate">{email}</span>
                </div>
                <div>
                  <span className="text-muted-foreground block mb-0.5">{isEn ? "Provider" : "Sağlayıcı"}</span>
                  <span className="font-mono bg-muted/50 px-2 py-1 rounded border border-border/50">{user.app_metadata?.provider || "email"}</span>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-muted-foreground block mb-0.5">{isEn ? "Created At" : "Oluşturulma"}</span>
                  <span className="font-mono bg-muted/50 px-2 py-1 rounded border border-border/50">
                    {user.created_at ? new Date(user.created_at).toLocaleDateString(isEn ? "en-US" : "tr-TR", { year: "numeric", month: "long", day: "numeric" }) : "—"}
                  </span>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="border-t border-border pt-4 flex flex-wrap gap-2">
              <button
                onClick={handleSignOut}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-border/60 bg-muted/20 hover:bg-destructive/15 hover:border-destructive/40 hover:text-destructive text-[11px] font-mono text-foreground/85 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <LogOut size={12} />
                <span>{isEn ? "Sign Out" : "Çıkış Yap"}</span>
              </button>
            </div>
          </div>

          {/* Features available to citizen */}
          <div className="bg-card border border-border rounded-xl p-6 space-y-4">
            <h3 className="font-mono text-sm font-semibold text-foreground">
              {isEn ? "Your Citizen Features" : "Vatandaş Özellikleriniz"}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-4 bg-muted/30 border border-border/50 rounded-lg">
                <h4 className="font-mono text-[11px] font-semibold mb-1">{isEn ? "Personalized Alerts" : "Kişiselleştirilmiş Uyarılar"}</h4>
                <p className="text-[10px] text-muted-foreground">{isEn ? "Receive notifications for your saved districts" : "Kaydedilen ilçeleriniz için bildirim alın"}</p>
              </div>
              <div className="p-4 bg-muted/30 border border-border/50 rounded-lg">
                <h4 className="font-mono text-[11px] font-semibold mb-1">{isEn ? "Saved Places" : "Kayıtlı Yerler"}</h4>
                <p className="text-[10px] text-muted-foreground">{isEn ? "Bookmark districts and locations" : "İlçe ve konumları kaydedin"}</p>
              </div>
              <div className="p-4 bg-muted/30 border border-border/50 rounded-lg">
                <h4 className="font-mono text-[11px] font-semibold mb-1">{isEn ? "Daily Briefing" : "Günlük Bülten"}</h4>
                <p className="text-[10px] text-muted-foreground">{isEn ? "Email summary every morning at 08:30" : "Her sabah 08:30'da e-posta özeti"}</p>
              </div>
              <div className="p-4 bg-muted/30 border border-border/50 rounded-lg">
                <h4 className="font-mono text-[11px] font-semibold mb-1">{isEn ? "Citizen Reports" : "Vatandaş Bildirimi"}</h4>
                <p className="text-[10px] text-muted-foreground">{isEn ? "Submit observations and reports" : "Gözlem ve bildirim gönderin"}</p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

export default ProfilePage;