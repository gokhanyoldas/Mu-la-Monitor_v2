import { describe, it, expect, vi } from "vitest";
import {
  fetchMuttasTransitOverrides,
  MUTTAS_TRANSIT_CACHE_TYPE,
} from "../../scripts/run-autonomous-agent.mjs";

const NOW = new Date("2026-08-01T00:00:00Z");

function htmlResponse(body: string) {
  return { ok: true, text: async () => `<html><body><div>${body}</div></body></html>` };
}

describe("fetchMuttasTransitOverrides — MUTTAŞ duyuru çıkarımı", () => {
  it("feribot iptalini doğrulanmış override'a çevirir", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      htmlResponse(
        "<p>Bodrum-Datça feribot seferleri olumsuz hava koşulları nedeniyle iptal edilmiştir.</p>"
      )
    );
    const { overrides, cacheRow } = await fetchMuttasTransitOverrides(fetchMock, NOW);

    expect(overrides.length).toBeGreaterThan(0);
    const ferryCancel = overrides.find((o) => o.edgeIds?.includes("ferry-bodrum-datca"));
    expect(ferryCancel).toBeTruthy();
    expect(ferryCancel).toMatchObject({ kind: "ferry", cancelled: true });
    expect(ferryCancel.sourceUrl).toContain("muttas.com.tr");

    expect(cacheRow).toBeTruthy();
    expect(cacheRow.data_type).toBe(MUTTAS_TRANSIT_CACHE_TYPE);
    expect(Array.isArray(cacheRow.data.overrides)).toBe(true);
    // fetch, tanımlı tüm duyuru kaynakları için çağrılmalı
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ücret/tarife bildirimini (iptal olmayan) bilgilendirici ceza olarak işaretler", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      htmlResponse(
        "<p>Marmaris feribot hattı tarifesinde ücret güncellemesi yapılmıştır.</p>"
      )
    );
    const { overrides } = await fetchMuttasTransitOverrides(fetchMock, NOW);
    const fareNotice = overrides.find((o) => o.edgeIds?.includes("ferry-bodrum-marmaris"));
    expect(fareNotice).toBeTruthy();
    expect(fareNotice.cancelled).toBe(false);
    expect(fareNotice.penaltyMin).toBeGreaterThan(0);
  });

  it("transit ile ilgisiz duyuruları yok sayar (uydurma override üretmez)", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(htmlResponse("<p>Yeni bina hizmete açılmıştır, hayırlı olsun.</p>"));
    const { overrides, cacheRow } = await fetchMuttasTransitOverrides(fetchMock, NOW);
    expect(overrides).toHaveLength(0);
    expect(cacheRow).toBeNull();
  });

  it("kaynak erişilemezse sessizce boş döner (ağ hatası sızdırmaz)", async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    const { overrides, cacheRow } = await fetchMuttasTransitOverrides(fetchMock, NOW);
    expect(overrides).toHaveLength(0);
    expect(cacheRow).toBeNull();
  });

  it("geçersiz fetchImpl ile güvenli boş sonuç döner", async () => {
    const { overrides, cacheRow } = await fetchMuttasTransitOverrides(null as never, NOW);
    expect(overrides).toHaveLength(0);
    expect(cacheRow).toBeNull();
  });
});
