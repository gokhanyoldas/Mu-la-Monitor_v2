import { describe, it, expect } from "vitest";

// Mirrored from supabase/functions/_shared/cors.ts (Deno runtime).
// isOriginAllowed keeps an explicit allowlist plus a strict Vercel pattern.
function isOriginAllowed(origin: string | null, allowed: string[] = []): boolean {
  if (!origin) return false;
  const clean = origin.trim().replace(/\/$/, "");
  if (allowed.includes(clean)) return true;
  if (clean === "https://muglamonitor.vercel.app") return true;
  if (/^https:\/\/muglamonitor-[a-z0-9-]+-gokhanyoldas48-7273s-projects\.vercel\.app$/i.test(clean)) {
    return true;
  }
  return false;
}

describe("isOriginAllowed (cors.ts allowlist)", () => {
  it("allows production origin", () => {
    expect(isOriginAllowed("https://muglamonitor.vercel.app")).toBe(true);
  });
  it("allows production origin with trailing slash", () => {
    expect(isOriginAllowed("https://muglamonitor.vercel.app/")).toBe(true);
  });
  it("allows Vercel preview origin", () => {
    expect(isOriginAllowed("https://muglamonitor-abc123-gokhanyoldas48-7273s-projects.vercel.app")).toBe(true);
  });
  it("rejects other origins", () => {
    expect(isOriginAllowed("https://evil.com")).toBe(false);
    expect(isOriginAllowed("https://random.vercel.app")).toBe(false);
    expect(isOriginAllowed("https://muglamonitor-other.vercel.app")).toBe(false);
    expect(isOriginAllowed("https://anotherproject-gokhanyoldas48-7273s-projects.vercel.app")).toBe(false);
    expect(isOriginAllowed(null)).toBe(false);
  });
  it("respects configured allowed origins", () => {
    expect(isOriginAllowed("https://gokhanyoldas.github.io", ["https://gokhanyoldas.github.io"])).toBe(true);
  });
});
