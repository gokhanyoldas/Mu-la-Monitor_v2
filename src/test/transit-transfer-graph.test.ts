import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  discoverTransferRoutes,
  TRANSFER_PENALTY_MIN,
  AIRPORT_SHUTTLE_BONUS,
  type TransferRouteOption,
} from "@/utils/transitTransferGraph";
import {
  MUGLA_TRANSIT_EDGES,
  TRANSIT_NODE_BY_ID,
} from "@/utils/muglaTransitData";

const ROOT = path.resolve(__dirname, "../..");

function read(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

const EDGE_BY_ID = new Map(MUGLA_TRANSIT_EDGES.map((e) => [e.id, e]));

/** Adayın yapısal bütünlüğünü doğrular (nodePath, leg edge id'leri,
 * süre toplamı, skor formülü). */
function assertValidOption(o: TransferRouteOption): void {
  // nodePath origin → destination ve node'lar tekrarsız
  expect(o.nodePath[0]).toBe(o.origin);
  expect(o.nodePath[o.nodePath.length - 1]).toBe(o.destination);
  expect(new Set(o.nodePath).size).toBe(o.nodePath.length);

  // transferStops, nodePath içinde sırayla geçer
  const boundaries = [o.origin, ...o.transferStops, o.destination];
  expect(o.legEdgeIds.length).toBe(boundaries.length - 1);
  for (let i = 0; i < boundaries.length - 1; i++) {
    expect(o.nodePath.indexOf(boundaries[i])).toBeLessThan(
      o.nodePath.indexOf(boundaries[i + 1])
    );
  }

  // leg edge id'leri gerçek edge id'lerinden gelir; süre toplamı
  // totalRideMin ile eşit olur.
  let total = 0;
  for (const leg of o.legEdgeIds) {
    for (const id of leg) {
      const e = EDGE_BY_ID.get(id);
      expect(e).toBeDefined();
      total += e!.durationMin;
    }
  }
  expect(total).toBe(o.totalRideMin);

  // transferPenaltyMin ve score formülü
  expect(o.transferPenaltyMin).toBe(TRANSFER_PENALTY_MIN * o.transferStops.length);
  const destNode = TRANSIT_NODE_BY_ID[o.destination];
  const bonus = destNode && destNode.type === "airport" ? -AIRPORT_SHUTTLE_BONUS : 0;
  expect(o.score).toBe(o.totalRideMin + o.transferPenaltyMin + bonus);
}

describe("transitTransferGraph — otomatik transfer keşfi", () => {
  it("sabitler: TRANSFER_PENALTY_MIN=10, AIRPORT_SHUTTLE_BONUS=20", () => {
    expect(TRANSFER_PENALTY_MIN).toBe(10);
    expect(AIRPORT_SHUTTLE_BONUS).toBe(20);
  });

  it("Menteşe → Dalaman Havalimanı: Gökova Kavşağı aktarma noktası keşfedilir ve Fethiye üzerinden daha düşük skor alır", () => {
    const opts = discoverTransferRoutes({ origin: "mentese", destination: "dlm", limit: 50 });
    expect(opts.length).toBeGreaterThan(0);
    for (const o of opts) assertValidOption(o);

    // Gökova Kavşağı aktarma noktası içeren aday var
    const gokova = opts.find((o) => o.transferStops.includes("gokova_kavsagi"));
    expect(gokova).toBeDefined();
    expect(gokova!.nodePath).toContain("gokova_kavsagi");

    // Fethiye detoru da var ama Gökova'dan sonra (skor sırası)
    const fethiyeOpts = opts.filter((o) => o.transferStops.includes("fethiye"));
    expect(fethiyeOpts.length).toBeGreaterThan(0);
    for (const f of fethiyeOpts) {
      expect(gokova!.score).toBeLessThan(f.score);
    }
    const idxGokova = opts.findIndex((o) => o.transferStops.includes("gokova_kavsagi"));
    const idxFethiye = opts.findIndex((o) => o.transferStops.includes("fethiye"));
    expect(idxGokova).toBeGreaterThanOrEqual(0);
    expect(idxFethiye).toBeGreaterThan(idxGokova);
  });

  it("Fethiye → Bodrum geçerli rota döner ve birden fazla aktarma noktası keşfedilir", () => {
    const opts = discoverTransferRoutes({ origin: "fethiye", destination: "bodrum", limit: 50 });
    expect(opts.length).toBeGreaterThan(0);
    for (const o of opts) assertValidOption(o);
    expect(opts[0].origin).toBe("fethiye");
    expect(opts[0].destination).toBe("bodrum");
    expect(opts[0].totalRideMin).toBeGreaterThan(0);
    // en az iki farklı aktarma noktası (mentese, bjv vb.)
    const stops = new Set<string>();
    for (const o of opts) for (const s of o.transferStops) stops.add(s);
    expect(stops.has("mentese")).toBe(true);
    expect(stops.has("bjv")).toBe(true);
    // her aday transfer sayısından sonraki sayıda leg olur
    for (const o of opts) {
      expect(o.legEdgeIds.length).toBe(o.transferStops.length + 1);
    }
  });

  it("diğer OD'ler: ayrı çoklu ilçe transferleri (mentese→marmaris, koycegiz→bodrum)", () => {
    // mentese → marmaris: Gökova Kavşağı aktarma noktası
    const marmarisOpts = discoverTransferRoutes({ origin: "mentese", destination: "marmaris", limit: 50 });
    expect(marmarisOpts.some((o) => o.transferStops.includes("gokova_kavsagi"))).toBe(true);

    // koycegiz → bodrum: mentese ve bjv aktarma noktaları
    const koyceOpts = discoverTransferRoutes({ origin: "koycegiz", destination: "bodrum", limit: 50 });
    expect(koyceOpts.some((o) => o.transferStops.includes("mentese"))).toBe(true);
    expect(koyceOpts.some((o) => o.transferStops.includes("bjv"))).toBe(true);
  });

  it("doğrudan kenar olan OD'da 0-transfer (direct) aday üretilir", () => {
    const opts = discoverTransferRoutes({ origin: "mentese", destination: "bodrum", limit: 10 });
    const direct = opts.find((o) => o.transferStops.length === 0);
    expect(direct).toBeDefined();
    expect(direct!.legEdgeIds).toHaveLength(1);
    expect(direct!.nodePath).toEqual(["mentese", "bodrum"]);
  });

  it("regresyon: fake lineCode yok; leg kenar id'leri gerçek edge id'lerinden gelir", () => {
    expect(MUGLA_TRANSIT_EDGES.length).toBeGreaterThan(0);
    for (const e of MUGLA_TRANSIT_EDGES) {
      expect(e.lineCode).toBeUndefined();
    }
    const opts = discoverTransferRoutes({ origin: "mentese", destination: "dlm", limit: 50 });
    expect(opts.length).toBeGreaterThan(0);
    for (const o of opts) {
      for (const leg of o.legEdgeIds) {
        for (const id of leg) {
          expect(EDGE_BY_ID.has(id)).toBe(true);
        }
      }
    }
  });
});

describe("MultimodalRoutePlanner — transfer alternatifleri UI", () => {
  it("Aktarma/Etap adım ayrıştırılmış metin ve testid'ler var", () => {
    const src = read("src/components/dashboard/sections/MultimodalRoutePlanner.tsx");
    expect(src).toContain("Aktarma: ");
    expect(src).toContain("Etap: ");
    expect(src).toContain('data-testid="transfer-alternatives"');
    expect(src).toContain('data-testid="transfer-alternative"');
  });

  it("korunan string'ler ve testid'ler yerinde", () => {
    const src = read("src/components/dashboard/sections/MultimodalRoutePlanner.tsx");
    expect(src).toContain("Konumumu kullan");
    expect(src).toContain("Yürüyüş");
    expect(src).toContain("OSRM Açık Harita Tahmini");
    expect(src).toContain('data-testid="route-map"');
    expect(src).toContain('data-testid="mode-transit"');
    expect(src).toContain('data-testid="mode-driving"');
    expect(src).toContain('data-testid="mode-walk"');
  });
});
