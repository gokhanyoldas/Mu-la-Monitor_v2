import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/hooks/useTranslation";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { MapPin, Plus, Trash2, Heart, Loader2, Eye } from "lucide-react";
import { useState, useEffect } from "react";
import { useToast } from "@/hooks/use-toast";
import { DISTRICTS } from "@/data/districts";

export const SavedPlacesPage = () => {
  const { user, isAuthenticated } = useAuth();
  const { lang, t } = useTranslation();
  const { toast } = useToast();
  const isEn = lang === "en";

  const [savedPlaces, setSavedPlaces] = useState<Array<{
    id: string;
    district_slug: string;
    label: string;
    created_at: string;
  }>>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [newDistrict, setNewDistrict] = useState("");
  const [newLabel, setNewLabel] = useState("");

  // Mock data for demonstration - replace with real Supabase query when table exists
  useEffect(() => {
    const mockPlaces = [
      {
        id: "1",
        district_slug: "bodrum",
        label: "Bodrum Center",
        created_at: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000).toISOString(),
      },
      {
        id: "2",
        district_slug: "marigoz",
        label: "Marmaris Marina",
        created_at: new Date(Date.now() - 5 * 24 * 60 * 60 * 1000).toISOString(),
      },
    ];
    setSavedPlaces(mockPlaces);
    setLoading(false);
  }, [user?.id]);

  const handleAdd = async () => {
    if (!newDistrict) return;
    setAdding(true);
    const districtObj = DISTRICTS.find((d) => d.slug === newDistrict);
    const newPlace = {
      id: Date.now().toString(),
      district_slug: newDistrict,
      label: newLabel || districtObj?.name || newDistrict,
      created_at: new Date().toISOString(),
    };
    setSavedPlaces((prev) => [newPlace, ...prev]);
    setNewDistrict("");
    setNewLabel("");
    setAdding(false);
    toast({ title: isEn ? "Saved" : "Kaydedildi", description: isEn ? "Place added to your list" : "Yer listenize eklendi" });
  };

  const handleDelete = async (id: string) => {
    setSavedPlaces((prev) => prev.filter((p) => p.id !== id));
    toast({ title: isEn ? "Removed" : "Kaldırıldı" });
  };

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
              {isEn ? "Saved Places" : "Kayıtlı Yerler"}
            </h1>
          </div>

          {/* Add new place */}
          <div className="bg-card border border-border rounded-xl p-5 space-y-4">
            <h3 className="font-mono text-sm font-semibold text-foreground">
              {isEn ? "Add a District" : "İlçe Ekle"}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <select
                value={newDistrict}
                onChange={(e) => setNewDistrict(e.target.value)}
                className="sm:col-span-2 bg-muted/50 border border-border/50 rounded-lg px-3 py-2 text-[11px] font-mono focus:outline-none focus:border-primary/50"
              >
                <option value="">{isEn ? "Select a district" : "İlçe seçin"}</option>
                {DISTRICTS.map((d) => (
                  <option key={d.slug} value={d.slug}>
                    {d.emoji} {d.name}
                  </option>
                ))}
              </select>
              <button
                onClick={handleAdd}
                disabled={!newDistrict || adding}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 text-[11px] font-mono font-bold disabled:opacity-50 transition-colors"
              >
                {adding ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                <span>{isEn ? "Add" : "Ekle"}</span>
              </button>
            </div>
            <div>
              <input
                type="text"
                value={newLabel}
                onChange={(e) => setNewLabel(e.target.value)}
                placeholder={isEn ? "Custom label (optional)" : "Özel etiket (isteğe bağlı)"}
                className="w-full bg-muted/50 border border-border/50 rounded-lg px-3 py-2 text-[11px] font-mono focus:outline-none focus:border-primary/50 placeholder:text-muted-foreground/40"
              />
            </div>
          </div>

          {/* Saved places list */}
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 size={24} className="animate-spin text-primary" />
            </div>
          ) : savedPlaces.length === 0 ? (
            <div className="bg-card border border-border rounded-xl p-12 text-center">
              <MapPin size={48} className="mx-auto text-muted-foreground/30 mb-3" />
              <h3 className="font-mono text-sm font-semibold text-foreground mb-1">
                {isEn ? "No saved places yet" : "Henüz kayıtlı yer yok"}
              </h3>
              <p className="text-[11px] text-muted-foreground">
                {isEn ? "Add districts to track them personally" : "İlçeleri ekleyerek kişisel takip listenizi oluşturun"}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {savedPlaces.map((p) => {
                const districtObj = DISTRICTS.find((d) => d.slug === p.district_slug);
                return (
                  <div key={p.id} className="bg-card border border-border rounded-xl p-4 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-lg bg-primary/15 border border-primary/30 flex items-center justify-center shrink-0 text-primary">
                        <span aria-hidden="true">{districtObj?.emoji || "📍"}</span>
                      </div>
                      <div className="min-w-0">
                        <p className="font-mono text-sm font-semibold truncate">{p.label || districtObj?.name || p.district_slug}</p>
                        <p className="text-[10px] font-mono text-muted-foreground">
                          {isEn ? "Added" : "Eklendi"} {new Date(p.created_at).toLocaleDateString(isEn ? "en-US" : "tr-TR")}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        className="p-1.5 rounded hover:bg-primary/10 text-muted-foreground hover:text-primary transition-colors"
                        aria-label={isEn ? "View district" : "İlçeyi gör"}
                      >
                        <Eye size={12} />
                      </button>
                      <button
                        onClick={() => handleDelete(p.id)}
                        className="p-1.5 rounded hover:bg-destructive/10 text-muted-foreground hover:text-destructive transition-colors"
                        aria-label={isEn ? "Remove" : "Kaldır"}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

export default SavedPlacesPage;