import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";

// ─────────────────────────────────────────────────────────────────────────────
// MM-05 koruması: e2e test kodunda gerçek credential (Supabase
// service_role anahtarı, gerçek e-posta/şifre) ASLA hardcoded edilmez.
// Rol sınırlandırmaları yalnızca ortam değişkenlerinden okunur.
// ─────────────────────────────────────────────────────────────────────────────

const ROOT = path.resolve(__dirname, "../..");

function listE2eFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...listE2eFiles(full));
    } else if (/\.(ts|tsx|js|mjs)$/.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

describe("MM-05 — e2e kodunda hardcoded credential yok", () => {
  it("e2e dosyalarında SUPABASE_SERVICE_ROLE / service_role / hardcoded şifre yok", () => {
    const files = listE2eFiles(path.join(ROOT, "e2e"));
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, "utf8");
      if (/SUPABASE_SERVICE_ROLE|service_role/i.test(content)) {
        offenders.push(file);
      }
      // Basit hardcoded şifre desenleri: password: "..." veya password: '...'
      // (değer env değişken adı formatındaysa kabul edilir, örn. password: 'MM05_TEST_...').
      const passMatches = content.matchAll(/password:\s*["']([^"']+)["']/g);
      for (const m of passMatches) {
        if (!/^[A-Z][A-Z0-9_]*$/.test(m[1])) {
          offenders.push(file + " (hardcoded password: " + m[1] + ")");
        }
      }
    }
    expect(offenders, `Hardcoded credential kullanımı: ${offenders.join(", ")}`).toEqual([]);
  });

  it("roller sınırlandırması yalnızca MM05_TEST_* ortam değişkenlerini kullanıyor", () => {
    const content = fs.readFileSync(path.join(ROOT, "e2e", "mm05", "roles.spec.ts"), "utf8");
    expect(content).toContain("MM05_TEST_CITIZEN_EMAIL");
    expect(content).toContain("MM05_TEST_CITIZEN_PASSWORD");
    expect(content).toContain("MM05_TEST_ANALYST_EMAIL");
    expect(content).toContain("MM05_TEST_ANALYST_PASSWORD");
    expect(content).toContain("MM05_TEST_ADMIN_EMAIL");
    expect(content).toContain("MM05_TEST_ADMIN_PASSWORD");
  });
});
