import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/hooks/useTranslation";
import { DashboardHeader } from "@/components/dashboard/DashboardHeader";
import { MapContainer, TileLayer, Marker, Popup } from "react-leaflet";
import { MapPin, Layers, Maximize2, Minimize2, RefreshCw } from "lucide-react";
import { useState, useEffect, useRef } from "react";
import "leaflet/dist/leaflet.css";

export const InstitutionalMap = () => {
  const { isAuthenticated, isAnalyst, isAdmin } = useAuth();
  const { lang, t } = useTranslation();
  const isEn = lang === "en";

  const [layers, setLayers] = useState<Record<string, boolean>>({
    traffic: true,
    earthquakes: true,
    dams: true,
    airQuality: false,
    protocol: false,
  });
  const [fullscreen, setFullscreen] = useState(false);
  const [mapInstance, setMapInstance] = useState<any>(null);

  // Default center: Muğla
  const [center, setCenter] = useState([37.2154, 28.3636] as [number, number]);
  const [zoom, setZoom] = useState(9);

  if (!isAuthenticated || (!isAnalyst && !isAdmin)) {
    return null;
  }

  const handleMapReady = () => {
    // Map is ready, we can access it via mapInstance ref if needed
  };

  const toggleFullscreen = () => {
    setFullscreen((prev) => !prev);
  };

  const resetView = () => {
    if (mapInstance) {
      mapInstance.setView([37.2154, 28.3636], 9);
    }
  };

  const refreshLayers = () => {
    // Trigger layer refresh
    setLayers((prev) => ({ ...prev }));
  };

  return (
    <div className={`min-h-screen bg-background scanline ${fullscreen ? "fixed inset-0 z-50" : ""}`}>
      {!fullscreen && <DashboardHeader activeTab="genel" />}
      {fullscreen && (
        <div className="fixed top-4 right-4 z-60 flex items-center gap-2">
          <button
            onClick={toggleFullscreen}
            className="p-2 rounded bg-background border border-border hover:bg-muted/50"
            aria-label={isEn ? "Exit fullscreen" : "Tam ekrandan çık"}
          >
            <Minimize2 size={20} />
          </button>
        </div>
      )}
      <main className={`p-4 sm:p-5 ${fullscreen ? "h-full w-full pt-16" : "max-w-[1440px] mx-auto"}`}>
        <div className="flex items-center justify-between gap-2 mb-4">
          <h1 className="text-xs font-mono font-semibold text-muted-foreground uppercase tracking-wider">
            {isEn ? "Institutional Map" : "Kurumsal Harita"}
          </h1>
          <div className="flex items-center gap-2">
            <button
              onClick={refreshLayers}
              className="p-2 rounded bg-card border border-border hover:bg-muted/50 transition-colors"
              aria-label={isEn ? "Refresh layers" : "Katmanları yenile"}
            >
              <RefreshCw size={16} />
            </button>
            <button
              onClick={toggleFullscreen}
              className="p-2 rounded bg-card border border-border hover:bg-muted/50 transition-colors"
              aria-label={fullscreen ? (isEn ? "Exit fullscreen" : "Tam ekrandan çık") : (isEn ? "Fullscreen" : "Tam ekran")}
            >
              {fullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
          </div>
        </div>

        {/* Layer Controls */}
        <div className="mb-4 flex flex-wrap gap-2">
          {Object.entries(layers).map(([key, active]) => {
            const labels: Record<string, string> = {
              traffic: isEn ? "Traffic" : "Trafik",
              earthquakes: isEn ? "Earthquakes" : "Depremler",
              dams: isEn ? "Dams" : "Barajlar",
              airQuality: isEn ? "Air Quality" : "Hava Kalitesi",
              protocol: isEn ? "Protocol" : "Protokol",
            };
            return (
              <button
                key={key}
                onClick={() => setLayers((prev) => ({ ...prev, [key]: !prev[key] }))}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-mono transition-colors border ${
                  active
                    ? "bg-primary/20 text-primary border-primary/40"
                    : "bg-muted/30 text-muted-foreground border-border/50 hover:bg-muted/50"
                }`}
              >
                <Layers size={12} />
                {labels[key]}
                {active && <span className="w-1.5 h-1.5 rounded-full bg-primary animate-pulse" />}
              </button>
            );
          })}
        </div>

        {/* Map Container */}
        <div
          className={`rounded-xl border border-border overflow-hidden ${
            fullscreen ? "h-[calc(100vh-100px)] w-full" : "h-[600px]"
          }`}
        >
          <MapContainer
            center={center}
            zoom={zoom}
            zoomControl={false}
            className="h-full w-full"
            whenReady={handleMapReady}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            {/* Traffic Layer - placeholder markers for district centers */}
            {layers.traffic && (
              <>
                <Marker position={[37.0344, 27.4305]}>
                  <Popup>
                    <div className="p-2 font-mono text-[11px]">
                      <strong>Bodrum</strong><br />
                      {isEn ? "Traffic: Moderate" : "Trafik: Orta"}
                    </div>
                  </Popup>
                </Marker>
                <Marker position={[36.8958, 30.6972]}>
                  <Popup>
                    <div className="p-2 font-mono text-[11px]">
                      <strong>Marmaris</strong><br />
                      {isEn ? "Traffic: High" : "Trafik: Yoğun"}
                    </div>
                  </Popup>
                </Marker>
                <Marker position={[36.6209, 29.1165]}>
                  <Popup>
                    <div className="p-2 font-mono text-[11px]">
                      <strong>Fethiye</strong><br />
                      {isEn ? "Traffic: Low" : "Trafik: Düşük"}
                    </div>
                  </Popup>
                </Marker>
              </>
            )}

            {/* Earthquakes Layer */}
            {layers.earthquakes && (
              <>
                <Marker position={[37.2154, 28.3636]}>
                  <Popup>
                    <div className="p-2 font-mono text-[11px]">
                      <strong>Muğla Merkez</strong><br />
                      {isEn ? "Last quake: M3.2 (2 days ago)" : "Son deprem: M3.2 (2 gün önce)"}
                    </div>
                  </Popup>
                </Marker>
              </>
            )}

            {/* Dams Layer */}
            {layers.dams && (
              <>
                <Marker position={[37.0344, 27.4305]}>
                  <Popup>
                    <div className="p-2 font-mono text-[11px]">
                      <strong>Mumcular Barajı</strong><br />
                      {isEn ? "Occupancy: 67%" : "Doluluk: %67"}
                    </div>
                  </Popup>
                </Marker>
                <Marker position={[37.3167, 27.7833]}>
                  <Popup>
                    <div className="p-2 font-mono text-[11px]">
                      <strong>Geyik Barajı</strong><br />
                      {isEn ? "Occupancy: 82%" : "Doluluk: %82"}
                    </div>
                  </Popup>
                </Marker>
              </>
            )}

            {/* Air Quality Layer */}
            {layers.airQuality && (
              <>
                <Marker position={[37.2154, 28.3636]}>
                  <Popup>
                    <div className="p-2 font-mono text-[11px]">
                      <strong>Muğla Merkez</strong><br />
                      {isEn ? "AQI: 42 (Good)" : "AQI: 42 (İyi)"}
                    </div>
                  </Popup>
                </Marker>
              </>
            )}

            {/* Protocol Layer */}
            {layers.protocol && (
              <>
                <Marker position={[37.2154, 28.3636]}>
                  <Popup>
                    <div className="p-2 font-mono text-[11px]">
                      <strong>Valilik</strong><br />
                      {isEn ? "Governor's Office" : "Valilik"}
                    </div>
                  </Popup>
                </Marker>
              </>
            )}
          </MapContainer>
        </div>

        {/* Legend */}
        <div className="mt-4 bg-card border border-border rounded-xl p-4">
          <h3 className="font-mono text-sm font-semibold mb-3">{isEn ? "Map Legend" : "Harita Lejandı"}</h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[10px] font-mono">
            <div className="flex items-center gap-2 text-primary">
              <MapPin size={12} className="text-destructive" />
              <span>{isEn ? "Traffic incidents" : "Trafik olayları"}</span>
            </div>
            <div className="flex items-center gap-2 text-warning">
              <MapPin size={12} className="text-orange-500" />
              <span>{isEn ? "Earthquakes" : "Depremler"}</span>
            </div>
            <div className="flex items-center gap-2 text-blue-500">
              <MapPin size={12} />
              <span>{isEn ? "Dams" : "Barajlar"}</span>
            </div>
            <div className="flex items-center gap-2 text-green-500">
              <MapPin size={12} />
              <span>{isEn ? "Air quality" : "Hava kalitesi"}</span>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};

export default InstitutionalMap;