import { describe, it, expect, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { fetchOsrmRoute } from "../utils/osrmRouting";
import { MUGLA_TRANSIT_EDGES } from "../utils/muglaTransitData";

const ROOT = path.resolve(__dirname, "../..");

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

describe("Transit planner — guessed MUTTAŞ line codes removed", () => {
  it("no edge carries a lineCode (no guessed 48-11/2-48/48-28/1-48M or any other)", () => {
    expect(MUGLA_TRANSIT_EDGES.length).toBeGreaterThan(0);
    for (const e of MUGLA_TRANSIT_EDGES) {
      expect(e.lineCode).toBeUndefined();
    }
    const src = read("src/utils/muglaTransitData.ts");
    for (const code of ["48-11", "2-48", "48-28", "1-48M", "48-22", "48-24", "48-26", "8-11"]) {
      expect(src).not.toContain(`lineCode: "${code}"`);
    }
  });

  it("MultimodalRoutePlanner does not render lineCode badges or Resma Tarife/Canlı Uyarı provenance badges", () => {
    const src = read("src/components/dashboard/sections/MultimodalRoutePlanner.tsx");
    expect(src).not.toContain("{!isSade && leg.lineCode");
    expect(src).not.toContain("Resma Tarife");
    expect(src).not.toContain("Canlı Uyarı");
  });

  it("shows the no-verified-line notice with the ulasim link in Public Transit mode", () => {
    const src = read("src/components/dashboard/sections/MultimodalRoutePlanner.tsx");
    expect(src).toContain("Bu güzergâh için doğrulanmış anlık hat kodu bulunamadı");
    expect(src).toContain("https://ulasim.muttas.com.tr");
  });
});

describe("Transit planner — stale route state cleared on input change", () => {
  it("origin/destination onChange handlers clear the plan and OSRM result", () => {
    const src = read("src/components/dashboard/sections/MultimodalRoutePlanner.tsx");
    const onChangeBlocks = src.match(/onChange=\{\(p\) => \{[\s\S]*?setPlan\(null\);[\s\S]*?\}\}/g) ?? [];
    expect(onChangeBlocks.length).toBeGreaterThanOrEqual(2);
    for (const block of onChangeBlocks) {
      expect(block).toContain("setPlan(null)");
      expect(block).toContain("setOsrmRoute(null)");
    }
  });
});

describe("OSRM routing util", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("parses steps, totals and geometry from a mocked OSRM response", async () => {
    const fakeJson = {
      code: "Ok",
      message: "Route found",
      geometry: { coordinates: [[28.36, 37.21], [28.37, 37.22], [28.38, 37.23]] },
      legs: [
        {
          steps: [
            {
              maneuver: { type: "depart", instruction: "Start on İzmir Caddesi" },
              name: "İzmir Caddesi",
              distance: 250,
              duration: 300,
            },
            {
              maneuver: { type: "turn", modifier: "left", instruction: "Turn left onto Seyh Mualla Caddesi" },
              name: "Seyh Mualla Caddesi",
              distance: 300,
              duration: 240,
            },
          ],
        },
      ],
    };
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => fakeJson,
    }));
    vi.stubGlobal("fetch", fetchMock);

    const origin = { lat: 37.21, lon: 28.36 };
    const dest = { lat: 37.23, lon: 28.38 };
    const result = await fetchOsrmRoute(origin, dest, "driving");

    expect(result).not.toBeNull();
    expect(result!.steps).toHaveLength(2);
    expect(result!.steps[0].street).toBe("İzmir Caddesi");
    expect(result!.steps[1].maneuver).toContain("Turn left");
    // 0.25 km + 0.30 km = 0.55 km, 5 min + 4 min = 9 min
    expect(result!.steps[0].distanceKm).toBeCloseTo(0.25);
    expect(result!.steps[0].durationMin).toBeCloseTo(5);
    expect(result!.distanceKm).toBeCloseTo(0.55);
    expect(result!.durationMin).toBeCloseTo(9);
    expect(result!.geometry).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining("https://router.project-osrm.org/route/v1/driving/"),
      expect.objectContaining({ signal: expect.anything() })
    );
  });

  it("returns null when the response is not ok", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: false, status: 500, json: async () => ({}) })));
    const result = await fetchOsrmRoute({ lat: 37.21, lon: 28.36 }, { lat: 37.23, lon: 28.38 }, "driving");
    expect(result).toBeNull();
  });
});

describe("TransportSection — flight tracker placeholder and label", () => {
  it("replaces bare dash values with 'Sefer bilgisi yok' and labels the Flight Tracker", () => {
    const src = read("src/components/dashboard/sections/TransportSection.tsx");
    expect(src).toContain('value="Sefer bilgisi yok"');
    expect(src).toContain('helpText="Canlı değil — referans sefer planı"');
  });
});

describe("OSRM integration in MultimodalRoutePlanner", () => {
  it("uses steps=true, overview=full, AbortSignal.timeout(10000) and labels the result OSRM Açık Harita Tahmini", () => {
    const plannerSrc = read("src/components/dashboard/sections/MultimodalRoutePlanner.tsx");
    expect(plannerSrc).toContain("OSRM Açık Harita Tahmini");
    expect(plannerSrc).not.toContain("OSRM Açık Harita Tahimi");
    expect(plannerSrc).toMatch(/fetchOsrmRoute\(/);
    const osrmSrc = read("src/utils/osrmRouting.ts");
    expect(osrmSrc).toContain("steps=true");
    expect(osrmSrc).toContain("overview=full");
    expect(osrmSrc).toContain("AbortSignal.timeout(10000)");
  });
});
