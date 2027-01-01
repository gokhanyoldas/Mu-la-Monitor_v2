import { describe, expect, it } from "vitest";
import { normalizeAgentFindings } from "../../scripts/agent-dedupe.mjs";

const now = new Date("2026-12-26T12:00:00Z");
const chunks = [{ web: { uri: "https://example.com/security" } }];

describe("agent-dedupe: güvenlik/enerji entity temizliği ve dedupe", () => {
  it("&nbsp;/HTML etiketlerini temizler ve aynı başlık+URL'yi tek kayda indirger", () => {
    const findings = normalizeAgentFindings(
      {
        security_events: [
          {
            title: "Muğla'da &nbsp;deprem",
            published_date: "2026-12-26T10:00:00Z",
            source_url: "https://example.com/quake-1",
            magnitude: 2.1,
          },
          {
            title: "Muğla'da deprem",
            published_date: "2026-12-26T10:00:00Z",
            source_url: "https://example.com/quake-1",
            magnitude: 2.1,
          },
        ],
        energy_outages: [
          {
            summary: "Menteşe'de &nbsp;akşam <b>kesinti</b>",
            published_date: "2026-12-26T10:00:00Z",
            source_url: "https://example.com/outage-1",
            status: "aktif",
          },
          {
            summary: "Menteşe'de akşam kesinti",
            published_date: "2026-12-26T10:00:00Z",
            source_url: "https://example.com/outage-1",
            status: "aktif",
          },
        ],
      },
      { districts: ["Menteşe"] },
      chunks,
      { allowDryRun: true, now },
    );

    expect(findings.securityEvents).toHaveLength(1);
    expect(findings.securityEvents[0].title).not.toContain("&nbsp;");
    expect(findings.securityEvents[0].title).toContain("deprem");

    expect(findings.energyOutages).toHaveLength(1);
    expect(findings.energyOutages[0].summary).not.toMatch(/<|&nbsp;/);
    expect(findings.energyOutages[0].summary).toContain("kesinti");
  });
});