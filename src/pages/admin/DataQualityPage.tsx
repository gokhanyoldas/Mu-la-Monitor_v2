import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/hooks/useTranslation";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { Database, CheckCircle, AlertCircle, XCircle, Loader2, RefreshCw, Eye, Download } from "lucide-react";
import { useState, useEffect } from "react";

export const DataQualityPage = () => {
  const { isAuthenticated, isAnalyst, isAdmin } = useAuth();
  const { lang, t } = useTranslation();
  const isEn = lang === "en";

  const [sources, setSources] = useState<Array<{
    id: string;
    name: string;
    type: string;
    status: "live" | "cached" | "reference" | "unavailable";
    dataType: "measurement" | "forecast" | "event" | "analysis" | "reference";
    lastUpdate: string | null;
    license: string;
    health: "healthy" | "degraded" | "down";
    recordCount: number;
  }>>([]);
  const [loading, setLoading] = useState(true);
  const [selectedSource, setSelectedSource] = useState<string | null>(null);

  useEffect(() => {
    // Mock data - replace with real Supabase query when available
    const mockSources = [
      {
        id: "weather",
        name: isEn ? "Open-Meteo Weather" : "Open-Meteo Hava",
        type: "weather",
        status: "live" as const,
        dataType: "measurement" as const,
        lastUpdate: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
        license: "CC-BY 4.0",
        health: "healthy" as const,
        recordCount: 156,
      },
      {
        id: "air_quality",
        name: isEn ? "Open-Meteo Air Quality" : "Open-Meteo Hava Kalitesi",
        type: "air_quality",
        status: "live" as const,
        dataType: "measurement" as const,
        lastUpdate: new Date(Date.now() - 10 * 60 * 1000).toISOString(),
        license: "CC-BY 4.0",
        health: "healthy" as const,
        recordCount: 89,
      },
      {
        id: "earthquakes",
        name: isEn ? "USGS/AFAD/Kandilli Earthquakes" : "USGS/AFAD/Kandilli Depremler",
        type: "earthquakes",
        status: "live" as const,
        dataType: "event" as const,
        lastUpdate: new Date(Date.now() - 2 * 60 * 1000).toISOString(),
        license: "Public Domain",
        health: "healthy" as const,
        recordCount: 23,
      },
      {
        id: "dams",
        name: isEn ? "DSİ/MUSKİ Baraj Verileri" : "DSİ/MUSKİ Baraj Verileri",
        type: "dams",
        status: "cached" as const,
        dataType: "measurement" as const,
        lastUpdate: new Date(Date.now() - 45 * 60 * 1000).toISOString(),
        license: "Government Open Data",
        health: "degraded" as const,
        recordCount: 8,
      },
      {
        id: "traffic",
        name: isEn ? "TomTom Traffic API" : "TomTom Trafik API",
        type: "traffic",
        status: "live" as const,
        dataType: "measurement" as const,
        lastUpdate: new Date(Date.now() - 3 * 60 * 1000).toISOString(),
        license: "TomTom Developer Terms",
        health: "healthy" as const,
        recordCount: 13,
      },
      {
        id: "transport_bus",
        name: isEn ? "MUTTAŞ Bus Schedule" : "MUTTAŞ Otobüs Saatleri",
        type: "transport",
        status: "cached" as const,
        dataType: "reference" as const,
        lastUpdate: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
        license: "Municipal Open Data",
        health: "degraded" as const,
        recordCount: 7,
      },
      {
        id: "transport_flights",
        name: isEn ? "adsb.fi ADS-B Flights" : "adsb.fi ADS-B Uçuşlar",
        type: "transport",
        status: "live" as const,
        dataType: "measurement" as const,
        lastUpdate: new Date(Date.now() - 1 * 60 * 1000).toISOString(),
        license: "Open Data (adsb.fi)",
        health: "healthy" as const,
        recordCount: 42,
      },
      {
        id: "tourism",
        name: isEn ? "TÜRSAB/Kültür-Turizm Tourism" : "TÜRSAB/Kültür-Turizm Turizm",
        type: "tourism",
        status: "reference" as const,
        dataType: "forecast" as const,
        lastUpdate: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        license: "Government Statistics",
        health: "healthy" as const,
        recordCount: 1,
      },
      {
        id: "economy",
        name: isEn ? "TÜİK/TCMB Economy" : "TÜİK/TCMB Ekonomi",
        type: "economy",
        status: "reference" as const,
        dataType: "analysis" as const,
        lastUpdate: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString(),
        license: "Government Statistics",
        health: "healthy" as const,
        recordCount: 5,
      },
      {
        id: "social_posts",
        name: isEn ? "Social Media Posts" : "Sosyal Medya Gönderileri",
        type: "social",
        status: "live" as const,
        dataType: "event" as const,
        lastUpdate: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
        license: "Platform Terms",
        health: "healthy" as const,
        recordCount: 1247,
      },
      {
        id: "protocol",
        name: isEn ? "Muğla Governorship Protocol" : "Muğla Valiliği Protokol",
        type: "protocol",
        status: "cached" as const,
        dataType: "reference" as const,
        lastUpdate: new Date(Date.now() - 6 * 60 * 60 * 1000).toISOString(),
        license: "Government Open Data",
        health: "degraded" as const,
        recordCount: 412,
      },
    ];

    setSources(mockSources);
    setLoading(false);
  }, [isEn]);

  const getStatusColor = (status: string) => {
    switch (status) {
      case "live": return "text-success bg-success/15 border-success/30";
      case "cached": return "text-warning bg-warning/15 border-warning/30";
      case "reference": return "text-primary bg-primary/15 border-primary/30";
      case "unavailable": return "text-destructive bg-destructive/15 border-destructive/30";
      default: return "text-muted-foreground bg-muted/15 border-border/30";
    }
  };

  const getStatusLabel = (status: string) => {
    const labels: Record<string, string> = {
      live: isEn ? "Live" : "Canlı",
      cached: isEn ? "Cached" : "Önbellek",
      reference: isEn ? "Reference" : "Referans",
      unavailable: isEn ? "Unavailable" : "Erişilemiyor",
    };
    return labels[status] || status;
  };

  const getDataTypeLabel = (type: string) => {
    const labels: Record<string, string> = {
      measurement: isEn ? "Measurement" : "Ölçüm",
      forecast: isEn ? "Forecast" : "Tahmin",
      event: isEn ? "Event" : "Olay",
      analysis: isEn ? "Analysis" : "Analiz",
    };
    return labels[type] || type;
  };

  const getHealthColor = (health: string) => {
    switch (health) {
      case "healthy": return "text-success";
      case "degraded": return "text-warning";
      case "down": return "text-destructive";
      default: return "text-muted-foreground";
    }
  };

  if (!isAuthenticated || (!isAnalyst && !isAdmin)) {
    return null;
  }

  return (
    <div className="min-h-screen bg-background scanline">
      <DashboardHeader activeTab="genel" />
      <main className="p-4 sm:p-5 max-w-[1200px] mx-auto">
        <div className="space-y-6">
          <div className="flex items-center justify-between gap-4">
            <h1 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
              {isEn ? "Data Quality & Source Inventory" : "Veri Kalitesi ve Kaynak Envanteri"}
            </h1>
            <div className="flex items-center gap-2">
              <button
                onClick={() => { setLoading(true); setTimeout(() => setLoading(false), 500); }}
                disabled={loading}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-primary text-primary-foreground hover:bg-primary/90 text-[11px] font-mono font-bold disabled:opacity-50 transition-colors"
              >
                <RefreshCw size={12} className={loading ? "animate-spin" : ""} />
                <span>{isEn ? "Refresh" : "Yenile"}</span>
              </button>
              <button className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-border hover:bg-muted/50 text-[11px] font-mono transition-colors">
                <Download size={12} />
                <span>{isEn ? "Export CSV" : "CSV Dışa Aktar"}</span>
              </button>
            </div>
          </div>

          {/* Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div className="bg-card border border-border rounded-xl p-5">
              <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
                {isEn ? "Total Sources" : "Toplam Kaynak"}
              </p>
              <p className="font-mono text-3xl font-bold mt-1 text-foreground">{sources.length}</p>
            </div>
            <div className="bg-card border border-border rounded-xl p-5">
              <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
                {isEn ? "Live Sources" : "Canlı Kaynaklar"}
              </p>
              <p className="font-mono text-3xl font-bold mt-1 text-success">
                {sources.filter((s) => s.status === "live" && s.health === "healthy").length}
              </p>
            </div>
            <div className="bg-card border border-border rounded-xl p-5">
              <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
                {isEn ? "Degraded" : "Boşulmuş"}
              </p>
              <p className="font-mono text-3xl font-bold mt-1 text-warning">
                {sources.filter((s) => s.health === "degraded").length}
              </p>
            </div>
            <div className="bg-card border border-border rounded-xl p-5">
              <p className="text-[10px] font-mono text-muted-foreground uppercase tracking-wider">
                {isEn ? "Unavailable" : "Erişilemiyor"}
              </p>
              <p className="font-mono text-3xl font-bold mt-1 text-destructive">
                {sources.filter((s) => s.health === "down" || s.status === "unavailable").length}
              </p>
            </div>
          </div>

          {/* Sources Table */}
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            {loading ? (
              <div className="p-8 text-center">
                <Loader2 size={24} className="animate-spin text-primary mx-auto" />
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-[10px] font-mono">
                  <thead>
                    <tr className="border-b border-border bg-secondary/30">
                      <th className="px-4 py-3 text-left font-semibold text-muted-foreground">{isEn ? "Source" : "Kaynak"}</th>
                      <th className="px-4 py-3 text-left font-semibold text-muted-foreground">{isEn ? "Type" : "Tür"}</th>
                      <th className="px-4 py-3 text-left font-semibold text-muted-foreground">{isEn ? "Data Type" : "Veri Türü"}</th>
                      <th className="px-4 py-3 text-left font-semibold text-muted-foreground">{isEn ? "Status" : "Durum"}</th>
                      <th className="px-4 py-3 text-left font-semibold text-muted-foreground">{isEn ? "Health" : "Sağlık"}</th>
                      <th className="px-4 py-3 text-left font-semibold text-muted-foreground">{isEn ? "Last Update" : "Son Güncelleme"}</th>
                      <th className="px-4 py-3 text-left font-semibold text-muted-foreground">{isEn ? "Records" : "Kayıt"}</th>
                      <th className="px-4 py-3 text-left font-semibold text-muted-foreground">{isEn ? "License" : "Lisans"}</th>
                      <th className="px-4 py-3 text-left font-semibold text-muted-foreground"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {sources.map((src) => (
                      <tr key={src.id} className="hover:bg-muted/30 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-medium">{src.name}</div>
                          <div className="text-muted-foreground/60">{src.type}</div>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{src.type}</td>
                        <td className="px-4 py-3">
                          <span className="px-2 py-0.5 rounded text-[9px] bg-primary/15 text-primary border border-primary/30">
                            {getDataTypeLabel(src.dataType)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={`px-2 py-0.5 rounded text-[9px] border ${getStatusColor(src.status)}`}>
                            {getStatusLabel(src.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={getHealthColor(src.health)}>
                            {src.health === "healthy" ? (isEn ? "✓ Healthy" : "✓ Sağlıklı") : src.health === "degraded" ? (isEn ? "⚠ Degraded" : "⚠ Boşulmuş") : (isEn ? "✗ Down" : "✗ Çökmüş")}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">
                          {src.lastUpdate
                            ? new Date(src.lastUpdate).toLocaleString(isEn ? "en-US" : "tr-TR", {
                                day: "2-digit",
                                month: "2-digit",
                                year: "numeric",
                                hour: "2-digit",
                                minute: "2-digit",
                              })
                            : (isEn ? "Never" : "Hiç")}
                        </td>
                        <td className="px-4 py-3 text-muted-foreground">{src.recordCount.toLocaleString()}</td>
                        <td className="px-4 py-3 text-muted-foreground max-w-[120px] truncate">{src.license}</td>
                        <td className="px-4 py-3">
                          <button
                            onClick={() => setSelectedSource((prev) => (prev === src.id ? null : src.id))}
                            className="p-1.5 rounded hover:bg-muted/50 text-muted-foreground hover:text-foreground transition-colors"
                            aria-label={isEn ? "View details" : "Detayları gör"}
                          >
                            <Eye size={12} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Source Detail Modal */}
          {selectedSource && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setSelectedSource(null)}>
              <div className="bg-background border border-border rounded-xl max-w-2xl w-full max-h-[80vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
                <div className="p-5 border-b border-border flex items-center justify-between">
                  <h3 className="font-mono text-sm font-semibold">
                    {sources.find((s) => s.id === selectedSource)?.name}
                  </h3>
                  <button onClick={() => setSelectedSource(null)} className="p-1 rounded hover:bg-muted/50">
                    <XCircle size={20} />
                  </button>
                </div>
                <div className="p-5 space-y-4">
                  {(() => {
                    const src = sources.find((s) => s.id === selectedSource);
                    if (!src) return null;
                    return (
                      <div className="space-y-3 text-[11px] font-mono">
                        <div className="grid grid-cols-2 gap-3">
                          <div><span className="text-muted-foreground">{isEn ? "Type" : "Tür"}:</span> <span>{src.type}</span></div>
                          <div><span className="text-muted-foreground">{isEn ? "Data Type" : "Veri Türü"}:</span> <span>{getDataTypeLabel(src.dataType)}</span></div>
                          <div><span className="text-muted-foreground">{isEn ? "Status" : "Durum"}:</span> <span className={getStatusColor(src.status)}>{getStatusLabel(src.status)}</span></div>
                          <div><span className="text-muted-foreground">{isEn ? "Health" : "Sağlık"}:</span> <span className={getHealthColor(src.health)}>{src.health}</span></div>
                          <div className="sm:col-span-2"><span className="text-muted-foreground">{isEn ? "License" : "Lisans"}:</span> <span>{src.license}</span></div>
                          <div className="sm:col-span-2"><span className="text-muted-foreground">{isEn ? "Last Update" : "Son Güncelleme"}:</span> <span>{src.lastUpdate ? new Date(src.lastUpdate).toLocaleString(isEn ? "en-US" : "tr-TR") : (isEn ? "Never" : "Hiç")}</span></div>
                          <div className="sm:col-span-2"><span className="text-muted-foreground">{isEn ? "Record Count" : "Kayıt Sayısı"}:</span> <span>{src.recordCount.toLocaleString()}</span></div>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};

export default DataQualityPage;