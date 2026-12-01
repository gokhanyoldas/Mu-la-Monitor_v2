import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import L from "leaflet";
import {
  buildNormalizedHeatmapPoints,
  normalizeIntensity,
  type HeatmapPoint,
} from "@/lib/heatmapUtils";
import { ensureLeafletHeatLayer } from "@/lib/leafletHeat";
import { useLeafletHeatmap } from "@/hooks/useLeafletHeatmap";
import { HeatmapToggleButton } from "@/components/map/HeatmapToggleButton";
import { useState } from "react";

function createMockMap() {
  return {
    removeLayer: vi.fn(),
    addLayer: vi.fn(),
    hasLayer: vi.fn(() => true),
  } as unknown as L.Map & {
    removeLayer: ReturnType<typeof vi.fn>;
  };
}

function HeatmapHarness({
  map,
  points,
  initialEnabled = false,
}: {
  map: L.Map | null;
  points: HeatmapPoint[];
  initialEnabled?: boolean;
}) {
  const [enabled, setEnabled] = useState(initialEnabled);
  useLeafletHeatmap(map, points, enabled);

  return (
    <HeatmapToggleButton
      enabled={enabled}
      onToggle={() => setEnabled((prev) => !prev)}
      pointCount={points.length}
    />
  );
}

describe("Leaflet Heatmap (leaflet.heat v1.0.1+) & Normalization", () => {
  beforeEach(() => {
    ensureLeafletHeatLayer();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("registers L.heatLayer factory backed by leaflet.heat v1.0.1", () => {
    expect(typeof L.heatLayer).toBe("function");
    const layer = L.heatLayer([[37.0344, 27.4305, 0.8]]);
    expect(layer).toBeTruthy();
    expect(typeof layer.setLatLngs).toBe("function");
  });

  it("normalizes intensities strictly into [0, 1]", () => {
    expect(normalizeIntensity(72, 100)).toBe(0.72);
    expect(normalizeIntensity(150, 100)).toBe(1);
    expect(normalizeIntensity(85)).toBe(0.85);
    expect(normalizeIntensity(0.45)).toBe(0.45);
    expect(normalizeIntensity(-10)).toBe(0);
    expect(normalizeIntensity(Number.NaN)).toBe(0);
  });

  it("builds normalized [lat, lng, intensity] points from verified monitor_data traffic and alert_events OSINT coordinates", () => {
    const points = buildNormalizedHeatmapPoints({
      monitorRows: [
        {
          source: "otonom-ajan",
          district_name: "Bodrum",
          category: "ulasim",
          sentiment: "negative",
          content: JSON.stringify({
            tabKey: "ulasim",
            summary: "Bodrum merkezde trafik yoğunluğu %78 seviyesinde.",
            metrics: { trafficDensity: 78 },
          }),
        },
        {
          source: "Demo Veri",
          district_name: "Datça",
          category: "ulasim",
          content: JSON.stringify({ metrics: { trafficDensity: 95 } }),
        },
      ],
      alerts: [
        {
          id: "evt_1",
          type: "fire",
          severity: "critical",
          title: "Marmaris Orman Yangını Uyarısı",
          body: "Ekipler müdahale ediyor.",
          source: "OGM",
          timestamp: new Date().toISOString(),
          district: "Marmaris",
          lat: 36.855,
          lon: 28.2742,
        },
        {
          id: "evt_2",
          type: "transport",
          severity: "medium",
          title: "Fethiye çevre yolu çalışması",
          body: "Şerit daralması var.",
          source: "KGM",
          timestamp: new Date().toISOString(),
          district: "Fethiye",
        },
        {
          id: "evt_demo",
          type: "crisis",
          severity: "critical",
          title: "Demo Uyarı",
          body: "Yok sayılmalı",
          source: "Demo Veri",
          timestamp: new Date().toISOString(),
          lat: 37.1,
          lon: 28.1,
        },
        {
          id: "evt_invalid",
          type: "crisis",
          severity: "high",
          title: "Bozuk koordinat",
          body: "Koordinat dışı",
          source: "AFAD",
          timestamp: new Date().toISOString(),
          lat: 999,
          lon: -999,
        },
      ],
    });

    // Bodrum traffic (0.78), Marmaris critical alert (1.0), Fethiye medium district-fallback alert (0.55)
    expect(points).toHaveLength(3);
    for (const [lat, lng, intensity] of points) {
      expect(Number.isFinite(lat)).toBe(true);
      expect(Number.isFinite(lng)).toBe(true);
      expect(intensity).toBeGreaterThan(0);
      expect(intensity).toBeLessThanOrEqual(1);
    }

    expect(points).toContainEqual([37.0344, 27.4305, 0.78]);
    expect(points).toContainEqual([36.855, 28.2742, 1]);
    expect(points).toContainEqual([36.622, 29.1164, 0.55]);
  });

  it("filters out invalid coordinates and respects districtFilter", () => {
    const points = buildNormalizedHeatmapPoints({
      districtFilter: "Marmaris",
      trafficHotspots: [
        { name: "Bodrum", lat: 37.0344, lon: 27.4305, density: 80 },
        { name: "Marmaris", lat: 36.855, lon: 28.2742, density: 64 },
      ],
      extraPoints: [
        [0, 0, 0.9],
        [Number.NaN, 28.2, 0.5],
      ],
    });

    expect(points).toEqual([[36.855, 28.2742, 0.64]]);
  });

  it("adds L.heatLayer on toggle on, updates points cleanly, and removes layer on toggle off and unmount", () => {
    const mockMap = createMockMap();
    const mockAddTo = vi.fn().mockReturnThis();
    const mockSetLatLngs = vi.fn().mockReturnThis();
    const mockSetOptions = vi.fn().mockReturnThis();
    const fakeLayer = {
      addTo: mockAddTo,
      setLatLngs: mockSetLatLngs,
      setOptions: mockSetOptions,
    };

    const heatLayerSpy = vi
      .spyOn(L, "heatLayer")
      .mockReturnValue(fakeLayer as unknown as ReturnType<typeof L.heatLayer>);

    const initialPoints: HeatmapPoint[] = [
      [37.0344, 27.4305, 0.75],
      [36.855, 28.2742, 1.0],
    ];

    const { rerender, unmount } = render(
      <HeatmapHarness map={mockMap} points={initialPoints} initialEnabled={false} />
    );

    const toggleBtn = screen.getByRole("button", { name: /Yoğunluk Isı Haritası/i });
    expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    expect(heatLayerSpy).not.toHaveBeenCalled();

    // Toggle ON -> creates L.heatLayer and adds to map
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
    expect(heatLayerSpy).toHaveBeenCalledTimes(1);
    expect(heatLayerSpy).toHaveBeenCalledWith(initialPoints, expect.any(Object));
    expect(mockAddTo).toHaveBeenCalledWith(mockMap);

    // Update points while ON -> calls setLatLngs smoothly without recreating layer
    const updatedPoints: HeatmapPoint[] = [[36.622, 29.1164, 0.9]];
    rerender(<HeatmapHarness map={mockMap} points={updatedPoints} initialEnabled={false} />);
    expect(mockSetLatLngs).toHaveBeenCalledWith(updatedPoints);
    expect(heatLayerSpy).toHaveBeenCalledTimes(1);

    // Toggle OFF -> removes layer cleanly from map
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-pressed", "false");
    expect(mockMap.removeLayer).toHaveBeenCalledWith(fakeLayer);

    // Toggle ON again and unmount -> removes layer cleanly on unmount
    fireEvent.click(toggleBtn);
    expect(toggleBtn).toHaveAttribute("aria-pressed", "true");
    expect(heatLayerSpy).toHaveBeenCalledTimes(2);

    unmount();
    expect(mockMap.removeLayer).toHaveBeenCalledTimes(2);
  });
});
