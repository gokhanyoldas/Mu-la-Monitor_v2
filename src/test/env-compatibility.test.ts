import { describe, it, expect, vi, afterEach } from "vitest";
import { ENV, getGeminiApiKey, getAppUrl, resolveEnv, getRuntimeEnvSummary, validateEnvAndWarn } from "@/config/env";

describe("Merkezi ENV Yapılandırması (Vite + Vercel + AI Studio)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("VITE_GEMINI_API_KEY istemci paketine asla gömülmez (footgun kaldırıldı)", () => {
    vi.stubEnv("VITE_GEMINI_API_KEY", "vite-key-123");
    vi.stubEnv("GEMINI_API_KEY", "ai-studio-key-456");

    // ENV üzerinde artık böyle bir alan yok; `VITE_` önekli anahtar client JS'e gömülemez.
    expect((ENV as Record<string, unknown>).VITE_GEMINI_API_KEY).toBeUndefined();
    expect(getGeminiApiKey()).toBe("");
  });

  it("GEMINI_API_KEY server secret’ı frontend ENV fallback’i olarak okunmaz", () => {
    vi.stubEnv("VITE_GEMINI_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "ai-studio-key-456");

    expect((ENV as Record<string, unknown>).VITE_GEMINI_API_KEY).toBeUndefined();
    expect(getGeminiApiKey()).toBe("");
  });

  it("VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY ve VITE_TOMTOM_API_KEY değerlerini okur", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "anon-key-xyz");
    vi.stubEnv("VITE_TOMTOM_API_KEY", "tomtom-key-789");

    expect(ENV.VITE_SUPABASE_URL).toBe("https://example.supabase.co");
    expect(ENV.VITE_SUPABASE_ANON_KEY).toBe("anon-key-xyz");
    expect(ENV.VITE_TOMTOM_API_KEY).toBe("tomtom-key-789");
  });

  it("VITE_SUPABASE_ANON_KEY || VITE_SUPABASE_PUBLISHABLE_KEY çift anahtar önceliğini otomatik çözer", () => {
    // İkisi de tanımlıysa VITE_SUPABASE_ANON_KEY önceliklidir
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", ' "anon-primary-key" ');
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_secondary");
    expect(ENV.VITE_SUPABASE_ANON_KEY).toBe("anon-primary-key");

    // VITE_SUPABASE_ANON_KEY boş veya yalnızca tırnaksa VITE_SUPABASE_PUBLISHABLE_KEY otomatik devreye girer
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", '""');
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", " 'sb_publishable_vercel_key' ");
    expect(ENV.VITE_SUPABASE_ANON_KEY).toBe("sb_publishable_vercel_key");
    expect(ENV.VITE_SUPABASE_PUBLISHABLE_KEY).toBe("sb_publishable_vercel_key");
  });

  it("APP_URL ve VITE_APP_URL değişkenlerini birleştirir", () => {
    vi.stubEnv("VITE_APP_URL", "");
    vi.stubEnv("APP_URL", "https://muglamonitor.vercel.app");

    expect(ENV.VITE_APP_URL).toBe("https://muglamonitor.vercel.app");
    expect(getAppUrl()).toBe("https://muglamonitor.vercel.app");
  });

  it("eksik anahtarlarda çökmez, güvenli fallback ve açıklayıcı uyarılar üretir", () => {
    vi.stubEnv("VITE_SUPABASE_URL", "");
    vi.stubEnv("VITE_SUPABASE_ANON_KEY", "");
    vi.stubEnv("VITE_SUPABASE_PUBLISHABLE_KEY", "");
    vi.stubEnv("VITE_GEMINI_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("VITE_TOMTOM_API_KEY", "");
    vi.stubEnv("TOMTOM_API_KEY", "");

    const warnings = validateEnvAndWarn();
    expect(warnings.length).toBe(2);
    expect(ENV.VITE_SUPABASE_URL).toBe("");
    expect((ENV as Record<string, unknown>).VITE_GEMINI_API_KEY).toBeUndefined();
    expect(ENV.VITE_TOMTOM_API_KEY).toBe("");
  });

  it("boşlukları temizler ve çalışma zamanı özetini güvenli döndürür", () => {
    vi.stubEnv("VITE_TEST_CUSTOM", "  hello-env  ");
    expect(resolveEnv("VITE_TEST_CUSTOM")).toBe("hello-env");
    expect(resolveEnv("VITE_NON_EXISTENT_KEY")).toBe("");

    const summary = getRuntimeEnvSummary();
    expect(summary).toHaveProperty("appVersion");
    expect(summary).toHaveProperty("hasGeminiKey");
    expect(summary).toHaveProperty("hasSupabaseKey");
    expect(summary).toHaveProperty("hasTomTomKey");
  });
});
