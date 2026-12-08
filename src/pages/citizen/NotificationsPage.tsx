import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/hooks/useTranslation";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { Bell, Check, X, Filter, Loader2 } from "lucide-react";
import { useState, useEffect } from "react";
import { useToast } from "@/hooks/use-toast";

export const NotificationsPage = () => {
  const { user, isAuthenticated } = useAuth();
  const { lang, t } = useTranslation();
  const { toast } = useToast();
  const isEn = lang === "en";

  const [notifications, setNotifications] = useState<Array<{
    id: string;
    type: string;
    title: string;
    message: string;
    read: boolean;
    created_at: string;
    district?: string;
  }>>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<"all" | "unread">("all");

  // Mock data for demonstration - replace with real Supabase query when table exists
  useEffect(() => {
    const mockNotifications = [
      {
        id: "1",
        type: "earthquake",
        title: isEn ? "Earthquake Alert" : "Deprem Uyarısı",
        message: isEn ? "M3.2 earthquake detected near Muğla center" : "Muğla merkezde M3.2 deprem tespit edildi",
        read: false,
        created_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        district: "Menteşe",
      },
      {
        id: "2",
        type: "traffic",
        title: isEn ? "Traffic Congestion" : "Trafik Yoğunluğu",
        message: isEn ? "High traffic on D400 near Bodrum" : "Bodrum yakınında D400'de yoğun trafik",
        read: false,
        created_at: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
        district: "Bodrum",
      },
      {
        id: "3",
        type: "weather",
        title: isEn ? "Weather Alert" : "Hava Uyarısı",
        message: isEn ? "Strong winds expected in Datça peninsula" : "Datça yarımadasında şiddetli rüzgâr bekleniyor",
        read: true,
        created_at: new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString(),
        district: "Datça",
      },
    ];
    setNotifications(mockNotifications);
    setLoading(false);
  }, [user?.id, lang, isEn]);

  const handleMarkRead = async (id: string) => {
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, read: true } : n)));
    toast({ title: isEn ? "Marked as read" : "Okundu olarak işaretlendi" });
  };

  const handleDelete = async (id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    toast({ title: isEn ? "Deleted" : "Silindi" });
  };

  const handleMarkAllRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    toast({ title: isEn ? "All marked as read" : "Tümü okundu olarak işaretlendi" });
  };

  const filteredNotifications = filter === "unread" ? notifications.filter((n) => !n.read) : notifications;

  if (!isAuthenticated || !user) {
    return null;
  }

  return (
    <div className="min-h-screen bg-background scanline">
      <DashboardHeader activeTab="genel" />
      <main className="p-4 sm:p-5 max-w-[720px] mx-auto">
        <div className="space-y-5">
          <div className="flex items-center justify-between gap-2">
            <h1 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
              {isEn ? "Notifications" : "Bildirimler"}
            </h1>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setFilter((f) => (f === "all" ? "unread" : "all"))}
                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono transition-colors ${
                  filter === "unread"
                    ? "bg-primary/20 text-primary border border-primary/30"
                    : "text-muted-foreground hover:text-foreground hover:bg-muted/40"
                }`}
              >
                <Filter size={10} />
                {filter === "all" ? (isEn ? "All" : "Tümü") : (isEn ? "Unread" : "Okunmamış")}
              </button>
              {notifications.some((n) => !n.read) && (
                <button
                  onClick={handleMarkAllRead}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono text-muted-foreground hover:text-primary hover:bg-primary/10 transition-colors"
                >
                  <Check size={10} />
                  {isEn ? "Mark all read" : "Tümünü okundu yap"}
                </button>
              )}
            </div>
          </div>

          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={24} className="animate-spin text-primary" />
            </div>
          ) : filteredNotifications.length === 0 ? (
            <div className="bg-card border border-border rounded-xl p-12 text-center">
              <Bell size={48} className="mx-auto text-muted-foreground/30 mb-3" />
              <h3 className="font-mono text-sm font-semibold text-foreground mb-1">
                {isEn ? "No notifications" : "Bildirim yok"}
              </h3>
              <p className="text-[11px] text-muted-foreground">
                {filter === "unread"
                  ? (isEn ? "All caught up!" : "Her şey takip ediliyor!")
                  : (isEn ? "You'll see alerts here when they arrive" : "Uyarılar geldikçe burada görünecek")}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredNotifications.map((n) => (
                <div
                  key={n.id}
                  className={`bg-card border rounded-xl p-4 transition-colors ${
                    !n.read ? "border-primary/30 bg-primary/5" : "border-border bg-muted/30"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-mono text-[11px] font-semibold text-foreground">{n.title}</span>
                        {n.district && (
                          <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/30">
                            {n.district}
                          </span>
                        )}
                        {!n.read && (
                          <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground leading-relaxed">{n.message}</p>
                      <p className="text-[9px] font-mono text-muted-foreground/60 mt-1">
                        {new Date(n.created_at).toLocaleString(isEn ? "en-US" : "tr-TR", {
                          day: "2-digit",
                          month: "2-digit",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!n.read && (
                        <button
                          onClick={() => handleMarkRead(n.id)}
                          className="p-1.5 rounded hover:bg-primary/10 text-muted-foreground hover:text-primary transition-colors"
                          aria-label={isEn ? "Mark as read" : "Okundu olarak işaretle"}
                        >
                          <Check size={12} />
                        </button>
                      )}
                      <button
                        onClick={() => handleDelete(n.id)}
                        className="p-1.5 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors"
                        aria-label={isEn ? "Delete" : "Sil"}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

export default NotificationsPage;