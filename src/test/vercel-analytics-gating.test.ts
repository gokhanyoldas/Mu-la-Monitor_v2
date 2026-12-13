import { describe, it, expect } from "vitest";
import { isVercelHostname } from "../lib/vercelAnalytics";

// ─────────────────────────────────────────────────────────────────────────────
// Vercel Web Analytics gating: inject() /_vercel/insights/script.js endpoint
// yalnızca Vercel platformunda mevcut. Vercel dışı host'lar (localhost,
// preview) bu isteği tetiklememeli; aksi halde runtime ağ bütünlüğü
// (404 / HTML-as-JS) testlerini bozar.
// ─────────────────────────────────────────────────────────────────────────────

describe("isVercelHostname — Vercel Web Analytics gating", () => {
  it("Vercel domain'lerini kabul eder", () => {
    expect(isVercelHostname("vercel.app")).toBe(true);
    expect(isVercelHostname("muglamonitor.vercel.app")).toBe(true);
  });

  it("Vercel dışı host'ları reddeder", () => {
    expect(isVercelHostname("localhost")).toBe(false);
    expect(isVercelHostname("127.0.0.1")).toBe(false);
    expect(isVercelHostname("work-1-zwbiqdduqptktlmq.prod-runtime.all-hands.dev")).toBe(false);
  });
});
