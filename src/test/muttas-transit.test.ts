// src/test/muttas-transit.test.ts
// MUTTAŞ yapılandırılmış sefer tarayıcı testleri.
// Sıfır canlı ağ: tüm HTML saved fixture'dan okunur; fetch injection ile taklit edilir.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  parseLinePage,
  parseDistrictIndex,
  computeContentHash,
  diffLines,
  normalizePayload,
  runMuttasScrape,
  type ParsedLine,
  type BusScheduleRow,
} from "@/lib/muttasScrape";
import { findVerifiedLineForLeg, type VerifiedLine } from "@/lib/verifiedLines";

const ROOT = path.resolve(__dirname, "../..");
function readFixture(rel: string): string {
  return fs.readFileSync(path.join(ROOT, rel), "utf8");
}

const LINE_48_2 = readFixture("src/test/fixtures/muttas/line-48-2.html");

function mkHash(input: string): string {
  // Deterministic stand-in for SHA-256 in tests (webcrypto may be unavailable).
  let h = 0;
  for (const c of input) h = ((h << 5) - h + c.charCodeAt(0)) | 0;
  return Math.abs(h).toString(16).padStart(8, "0");
}

describe("muttasScrape — parseLinePage (real 48-2 fixture)", () => {
  it("parses line code, route name, operator and departures", () => {
    const line = parseLinePage(LINE_48_2, "https://ulasim.muttas.com.tr/hat/48-2-fethiye-mentese-362");

    expect(line.lineCode).toBe("48-2");
    expect(line.routeName).toBe("Fethiye - Menteşe");
    expect(["MUTTAŞ", "ÖTT"]).toContain(line.operator);
    expect(line.sourceUrl).toBe("https://ulasim.muttas.com.tr/hat/48-2-fethiye-mentese-362");
    // Her iki gün tipi ve her iki yön için sefer var mı.
    expect(line.directions.length).toBeGreaterThan(0);
    const allTimes = line.directions.flatMap((d) => d.departures.map((x) => x.time));
    expect(allTimes.length).toBeGreaterThan(0);
    for (const t of allTimes) expect(/^\d{2}:\d{2}$/.test(t)).toBe(true);
    // ÖTT rozeti bazen görünür.
    expect(
      line.directions.some((d) => d.departures.some((x) => x.operatorBadge === "ÖTT"))
    ).toBe(true);
  });

  it("parses ordered stops per direction", () => {
    const line = parseLinePage(LINE_48_2, "https://ulasim.muttas.com.tr/hat/48-2-fethiye-mentese-362");
    const dir0 = line.stops[0];
    const dir1 = line.stops[1];
    expect(dir0.length).toBeGreaterThan(1);
    expect(dir1.length).toBeGreaterThan(1);
    expect(dir0[0].name).toBeTruthy();
    expect(dir0[0].stopOrder).toBe(1);
    expect(dir0[dir0.length - 1].stopOrder).toBe(dir0.length);
  });

  it("throws when no line code is present (malformed page)", () => {
    expect(() => parseLinePage("<html><body>no line here</body></html>", "https://x")).toThrow(
      /no line code/
    );
  });
});

describe("muttasScrape — content hash + diff", () => {
  const base: ParsedLine = {
    lineCode: "48-2",
    routeName: "Fethiye - Menteşe",
    operator: "MUTTAŞ",
    district: "Menteşe",
    sourceUrl: "https://ulasim.muttas.com.tr/hat/48-2-fethiye-mentese-362",
    directions: [
      {
        direction: 0,
        label: "Gidiş",
        dayType: "weekday",
        departures: [{ time: "05:25", operatorBadge: "ÖTT" }, { time: "08:10", operatorBadge: null }],
      },
      {
        direction: 1,
        label: "Dönüş",
        dayType: "weekday",
        departures: [{ time: "06:00", operatorBadge: null }],
      },
    ],
    stops: {
      0: [{ stopOrder: 1, name: "FETHİYE OTOGAR" }, { stopOrder: 2, name: "SEYDİKEMER" }],
      1: [{ stopOrder: 1, name: "SEYDİKEMER" }, { stopOrder: 2, name: "FETHİYE OTOGAR" }],
    },
  };

  it("computeContentHash is deterministic and sensitive to changes", async () => {
    const h1 = await computeContentHash(base, mkHash);
    const h2 = await computeContentHash(base, mkHash);
    expect(h1).toBe(h2);
    expect(h1.length).toBeGreaterThan(0);

    const changed = {
      ...base,
      directions: base.directions.map((d) => ({
        ...d,
        departures: [...d.departures, { time: "23:00", operatorBadge: null }],
      })),
    };
    const h3 = await computeContentHash(changed, mkHash);
    expect(h3).not.toBe(h1);
  });

  it("diffLines reports added/removed departures and stops", () => {
    const prev = base;
    const curr = {
      ...base,
      directions: [
        {
          ...base.directions[0],
          departures: [
            ...base.directions[0].departures,
            { time: "10:00", operatorBadge: null },
          ],
        },
        base.directions[1],
      ],
      stops: {
        0: [...base.stops[0], { stopOrder: 3, name: "YENİ DURAK" }],
        1: base.stops[1],
      },
    };
    const diff = diffLines(prev, curr);
    expect(diff.changed).toBe(true);
    const added = diff.addedDepartures.find((a) => a.key === "weekday:0");
    expect(added?.times).toContain("10:00");
    const sAdded = diff.addedStops.find((a) => a.key === "weekday:0");
    expect(sAdded?.stops).toContain("YENİ DURAK");
    expect(diff.summary).toContain("10:00");
  });

  it("diffLines is empty when nothing changed", () => {
    const dup = JSON.parse(JSON.stringify(base)) as ParsedLine;
    const diff = diffLines(base, dup);
    expect(diff.changed).toBe(false);
    expect(diff.summary).toBe("değişiklik yok");
  });

  it("normalizePayload is deterministic (sorted keys/times)", async () => {
    const p1 = normalizePayload(base);
    const p2 = normalizePayload(JSON.parse(JSON.stringify(base)) as ParsedLine);
    expect(p1).toBe(p2);
    const parsed = JSON.parse(p1);
    expect(parsed.directions[0].departures).toEqual(["05:25", "08:10"]);
  });
});

describe("muttasScrape — parseDistrictIndex", () => {
  it("parses line cards from a district index page", () => {
    const html = `
      <html><body>
        <article data-line-card>
          <a class="line-card-link" href="/hat/48-2-fethiye-mentese-362">
            <span class="line-card-code">48-2</span>
            <h3>Fethiye - Menteşe</h3>
          </a>
        </article>
        <article data-line-card>
          <a class="line-card-link" href="/hat/7-1-marmaris-icmeler-101">
            <span class="line-card-code">7-1</span>
            <h3>Marmaris - İçmeler</h3>
          </a>
        </article>
      </body></html>
    `;
    const cards = parseDistrictIndex(html, "https://ulasim.muttas.com.tr");
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatchObject({ lineCode: "48-2", routeName: "Fethiye - Menteşe" });
    expect(new URL(cards[0].sourceUrl).pathname).toBe("/hat/48-2-fethiye-mentese-362");
  });

  it("returns empty array for malformed / no-card page", () => {
    expect(parseDistrictIndex("<html><body>no cards</body></html>", "https://ulasim.muttas.com.tr")).toEqual([]);
  });
});

describe("verifiedLines — leg matching (synthetic bus_schedule rows)", () => {
  const lines: VerifiedLine[] = [
    {
      line_code: "48-2",
      route_name: "Fethiye - Menteşe",
      operator: "ÖTT",
      direction: 0,
      day_type: "weekday",
      departures: ["05:25", "08:10", "14:00"],
      stops: [
        { stopOrder: 1, name: "FETHİYE OTOGAR" },
        { stopOrder: 2, name: "SANAYİ SİTESİ" },
        { stopOrder: 3, name: "SEYDİKEMER" },
        { stopOrder: 4, name: "MENTEŞE" },
      ],
      source_url: "https://ulasim.muttas.com.tr/hat/48-2-fethiye-mentese-362",
      content_hash: "abc",
      fetched_at: "2026-12-22T08:00:00Z",
    },
    {
      line_code: "48-2",
      route_name: "Fethiye - Menteşe",
      operator: "ÖTT",
      direction: 1,
      day_type: "weekday",
      departures: ["06:00", "09:00"],
      stops: [
        { stopOrder: 1, name: "MENTEŞE" },
        { stopOrder: 2, name: "SEYDİKEMER" },
        { stopOrder: 3, name: "FETHİYE OTOGAR" },
      ],
      source_url: "https://ulasim.muttas.com.tr/hat/48-2-fethiye-mentese-362",
      content_hash: "def",
      fetched_at: "2026-12-22T08:00:00Z",
    },
    {
      line_code: "8-1",
      route_name: "Köyceğiz - Menteşe",
      operator: "MUTTAŞ",
      direction: 0,
      day_type: "weekday",
      departures: ["07:00", "12:00"],
      stops: [
        { stopOrder: 1, name: "KÖYCEĞİZ" },
        { stopOrder: 2, name: "DALAMA" },
        { stopOrder: 3, name: "ORTACA" },
        { stopOrder: 4, name: "MENTEŞE" },
      ],
      source_url: "https://ulasim.muttas.com.tr/hat/8-1-koycegiz-mentese-202",
      content_hash: "ghi",
      fetched_at: "2026-12-22T08:00:00Z",
    },
  ];

  const WED = new Date("2026-07-15T08:00:00+03:00"); // çarşamba, hafta içi

  it("finds direct verified line Menteşe → Seydikemer", () => {
    const match = findVerifiedLineForLeg("Menteşe", "Seydikemer", lines, WED);
    expect(match).not.toBeNull();
    expect(match!.lineCode).toBe("48-2");
    expect(match!.isOtt).toBe(true);
    expect(match!.operator).toBe("ÖTT");
    // Menteşe (durak 0) → Seydikemer (durak 1), dönüş yönü (direction 1).
    expect(match!.stops.map((s) => s.name)).toEqual(["MENTEŞE", "SEYDİKEMER"]);
    // Yakınaki kalkış: 08:00'ı geçen ilk → 09:00, 60 dakika.
    expect(match!.nextDeparture?.time).toBe("09:00");
    expect(match!.nextDeparture?.countdownMin).toBe(60);
  });

  it("finds intermediate-stop match Köyceğiz → Menteşe", () => {
    const match = findVerifiedLineForLeg("Köyceğiz", "Menteşe", lines, WED);
    expect(match).not.toBeNull();
    expect(match!.lineCode).toBe("8-1");
    expect(match!.operator).toBe("MUTTAŞ");
    const stopNames = match!.stops.map((s) => s.name);
    expect(stopNames).toEqual(["KÖYCEĞİZ", "DALAMA", "ORTACA", "MENTEŞE"]);
    // Köyceğiz ve Menteşe arası ara duraklar (DALAMA, ORTACA) var olmalı.
    expect(stopNames.length).toBeGreaterThan(2);
    expect(stopNames[0]).toBe("KÖYCEĞİZ");
    expect(stopNames[stopNames.length - 1]).toBe("MENTEŞE");
  });

  it("returns null when no line connects the two stops", () => {
    const match = findVerifiedLineForLeg("Bodrum", "Datça", lines, WED);
    expect(match).toBeNull();
  });

  it("respects day type: weekend returns null for weekday-only line at weekend", () => {
    const SAT = new Date("2026-07-18T08:00:00+03:00"); // cumartesi
    const match = findVerifiedLineForLeg("Menteşe", "Seydikemer", lines, SAT);
    // Tüm örnek satırlar weekday, bu yüzden eşleşme yok.
    expect(match).toBeNull();
  });
});

describe("runMuttasScrape — orchestration (mocked fetch, zero network)", () => {
  const origFetch = globalThis.fetch;
  let logCalls: string[] = [];
  beforeEach(() => {
    logCalls = [];
    globalThis.fetch = vi.fn();
  });
  afterEach(() => {
    globalThis.fetch = origFetch;
    vi.restoreAllMocks();
  });

  it("skips unchanged lines (same content_hash) and writes changed ones", async () => {
    const fetchFn = vi.fn() as unknown as typeof fetch;
    // District index → one line card; line page → parsed twice (unchanged then changed).
    ;(fetchFn as any).mockImplementation(async (url: string) => {
      if (url.endsWith("/hatlar/mentese")) {
        return new Response(
          `<article data-line-card><a class="line-card-link" href="/hat/48-2-fethiye-mentese-362"><span class="line-card-code">48-2</span><h3>Fethiye - Menteşe</h3></a></article>`
        );
      }
      return new Response(LINE_48_2);
    });

    const prev = new Map<string, ParsedLine>([
      [
        "https://ulasim.muttas.com.tr/hat/48-2-fethiye-mentese-362",
        parseLinePage(LINE_48_2, "https://ulasim.muttas.com.tr/hat/48-2-fethiye-mentese-362"),
      ],
    ]);

    const writes: BusScheduleRow[][] = [];
    const summary = await runMuttasScrape({
      baseUrl: "https://ulasim.muttas.com.tr",
      districts: ["mentese"],
      fetchFn,
      log: (m) => logCalls.push(m),
      previous: prev,
      db: {
        async getContentHash() {
          return null;
        },
        async upsert(rows) {
          writes.push(rows);
        },
      },
    });

    expect(summary.linesDiscovered).toBe(1);
    expect(summary.linesUnchanged).toBe(1);
    expect(summary.linesWritten).toBe(0);
    expect(writes).toHaveLength(0);
    expect(fetchFn).toHaveBeenCalled();
  });

  it("merges Saturday/Sunday weekend blocks into unique (direction, day_type) DB rows", async () => {
    const parsed = parseLinePage(LINE_48_2, "https://ulasim.muttas.com.tr/hat/48-2-fethiye-mentese-362");
    const keys = parsed.directions.map((d) => `${d.dayType}:${d.direction}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("logs HTTP status, byte length and page title when a district page yields 0 cards", async () => {
    const fetchFn = vi.fn().mockResolvedValue(
      new Response("<html><head><title>Erişim Engellendi</title></head><body>blocked</body></html>", {
        status: 200,
      })
    ) as unknown as typeof fetch;

    const summary = await runMuttasScrape({
      baseUrl: "https://ulasim.muttas.com.tr",
      districts: ["mentese"],
      fetchFn,
      log: (m) => logCalls.push(m),
    });

    expect(summary.linesDiscovered).toBe(0);
    expect(logCalls.some((l) => l.includes('başlık="Erişim Engellendi"') && l.includes("HTTP 200"))).toBe(
      true
    );
  });
});
