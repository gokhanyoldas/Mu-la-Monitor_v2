import { describe, expect, it } from "vitest";
import { fetchMuttasTransitOverrides } from "../../scripts/agent-collect.mjs";

const now = new Date("2026-12-26T12:00:00Z");

describe("agent-collect: MUTTAŞ override temizliği", () => {
  it("e-posta/boilerplate'i mesajdan atar; yalnızca gerçek iptal üretir (fare zammı penaltı eklemez)", async () => {
    const html = `
      <html>
        <nav>huseyin.basoglan@mugla.bel.tr · Anasayfa · Hakkımızda · İletişim</nav>
        <article>
          <p>Bodrum-Datça feribot seferleri iptal edildi.</p>
          <p>Bodrum-Datça feribot ücreti zamlandı.</p>
        </article>
        <footer>Tüm hakları saklıdır · müşteri dönerisi</footer>
      </html>
    `;
    const fetchImpl = (async () => new Response(html, { status: 200 })) as unknown as typeof fetch;

    const { overrides } = await fetchMuttasTransitOverrides(fetchImpl, now);
    const datca = overrides.filter((o) => o.edgeIds.includes("ferry-bodrum-datca"));

    expect(datca).toHaveLength(1);
    expect(datca[0].cancelled).toBe(true);
    expect(datca[0].penaltyMin).toBe(0);
    expect(datca[0].message).not.toContain("@");
    expect(datca[0].message).not.toMatch(/Anasayfa|Hakkımızda|İletişim|Tüm hakları|müşteri dönerisi/i);
    expect(datca[0].message).toContain("iptal");
  });
});