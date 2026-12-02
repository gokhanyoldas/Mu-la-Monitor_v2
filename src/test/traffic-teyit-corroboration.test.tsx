import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@/hooks/useTranslation";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  buildTrafficAlertDedupeKey,
  formatAlertSourceLabel,
  isPhysicalTrafficCondition,
  isValidTrafficCorroboration,
  matchesDistrictStrictly,
  processTrafficVerificationAlerts,
  sanitizeTrafficAlertBody,
  type RawTrafficVerificationAlert,
} from "@/utils/trafficVerification";
import { isValidDistrictTrafficCorroboration } from "../../supabase/functions/_shared/traffic";
import { AlertCard, RealtimeAlertBanner } from "@/components/RealtimeAlertBanner";
import { TrafficSummaryPanel } from "@/components/dashboard/sections/TransportSection";
import { toSafeRealtimeAlert, type RealtimeAlert } from "@/hooks/useRealtimeAlerts";

const mockAlertRows: Record<string, unknown>[] = [];

vi.mock("@/integrations/supabase/client", () => {
  const createChain = (rows: Record<string, unknown>[]) => {
    const chain: Record<string, unknown> = {};
    const pass = () => chain;
    chain.select = pass;
    chain.eq = pass;
    chain.neq = pass;
    chain.gte = pass;
    chain.order = pass;
    chain.limit = () => Promise.resolve({ data: rows, error: null });
    chain.maybeSingle = () => Promise.resolve({ data: null, error: null });
    chain.then = (resolve: (value: { data: Record<string, unknown>[]; error: null }) => void) =>
      resolve({ data: rows, error: null });
    return chain;
  };
  return {
    isSupabaseClientConfigured: true,
    supabase: {
      from: (table: string) => {
        if (table === "alert_events") return createChain(mockAlertRows);
        return createChain([]);
      },
      auth: {
        getSession: () => Promise.resolve({ data: { session: null }, error: null }),
      },
      functions: {
        invoke: () => Promise.resolve({ data: null, error: null }),
      },
    },
  };
});

vi.mock("@/lib/supabase-realtime-singleton", () => ({
  subscribeToRealtimeTable: () => () => {},
  subscribeToRealtimeBroadcast: () => () => {},
  subscribeToRealtimeStatus: (cb: (connected: boolean) => void) => {
    cb(true);
    return () => {};
  },
}));

vi.mock("@/hooks/useLiveData", () => ({
  useLiveData: (key: string) => {
    if (key === "traffic_density") {
      return {
        data: {
          hotspots: [{ name: "Bodrum", density: 68, speed: 24, freeFlow: 60 }],
          source: "TomTom Traffic Flow",
          fetched_at: "2026-11-29T10:00:00.000Z",
        },
        isLoading: false,
      };
    }
    return { data: null, isLoading: false };
  },
}));

vi.mock("@/services/topicGroundingService", () => ({
  useTransportTopicGrounding: () => ({
    incidents: [],
    refresh: vi.fn(),
  }),
  formatShortTurkishDate: () => "29 Kas",
}));

function renderWithProviders(ui: React.ReactElement, initialLang: "tr" | "en" = "tr") {
  localStorage.setItem("mugla-lang", initialLang);
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <TooltipProvider>{ui}</TooltipProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

describe("traffic-teyit — sıkı ilçe + fiziksel trafik doğrulaması, tekilleştirme ve dürüst atıf", () => {
  beforeEach(() => {
    mockAlertRows.length = 0;
    localStorage.removeItem("rta_dismissed");
    localStorage.setItem("mugla-lang", "tr");
  });

  it("Muğla'da Martı TAG Sürücüsüne 100 Bin TL Ceza! haberi ASLA Bodrum trafik teyidine bağlanmaz", () => {
    const martiNews = {
      title: "Muğla'da Martı TAG Sürücüsüne 100 Bin TL Ceza!",
      text: "Muğla'da Martı TAG Sürücüsüne 100 Bin TL Ceza! Trafik denetiminde korsan taşımacılık cezası kesildi.",
      region: "Muğla",
      source: "Yerel Basın",
      url: "https://example.com/mugla-marti-tag-ceza",
    };

    expect(isValidTrafficCorroboration("Bodrum", martiNews)).toBe(false);
    expect(isValidTrafficCorroboration("Menteşe", martiNews)).toBe(false);
    expect(
      isValidDistrictTrafficCorroboration("Bodrum", {
        text: martiNews.text,
        region: martiNews.region,
      }),
    ).toBe(false);

    // Bodrum adı geçse bile idari ceza / ihale / meclis / Martı TAG ASLA fiziksel trafik teyidi sayılmaz
    expect(
      isValidTrafficCorroboration("Bodrum", {
        title: "Bodrum'da Martı TAG sürücüsüne 100 bin TL ceza kesildi",
        region: "Bodrum",
      }),
    ).toBe(false);
    expect(
      isValidTrafficCorroboration("Bodrum", {
        title: "Bodrum Belediye Meclisi yeni yol ihalesi kararını görüştü",
        region: "Bodrum",
      }),
    ).toBe(false);
    expect(isPhysicalTrafficCondition("Bodrum belediye meclisinde bütçe ve ihale tartışması")).toBe(false);
  });

  it("yalnızca hedef ilçe adı + gerçek fiziksel yol/trafik durumu birlikte eşleştiğinde teyit kabul edilir", () => {
    // Doğru ilçe + fiziksel durum → KABUL
    expect(
      isValidTrafficCorroboration("Bodrum", {
        title: "Bodrum Torba Kavşağında zincirleme kaza: trafik durdu, araç kuyruğu uzadı",
        region: "Bodrum",
      }),
    ).toBe(true);

    // Türkçe karakter normalizasyonu (Menteşe / Köyceğiz / Datça) → KABUL
    expect(
      isValidTrafficCorroboration("Menteşe", {
        content: "Mentese cevre yolunda yol calismasi ve bakim nedeniyle sikisiklik olustu.",
      }),
    ).toBe(true);
    expect(
      isValidTrafficCorroboration("Datça", {
        title: "Heyelan nedeniyle yol ulaşıma kapandı",
        region: "Datça",
      }),
    ).toBe(true);

    // Farklı ilçe (Fethiye) haberi Bodrum'a bağlanmaz → RET
    expect(
      matchesDistrictStrictly("Bodrum", {
        title: "Fethiye çevre yolunda trafik kazası, yol kapandı",
        region: "Fethiye",
      }),
    ).toBe(false);
    expect(
      isValidTrafficCorroboration("Bodrum", {
        title: "Fethiye çevre yolunda trafik kazası, yol kapandı",
        region: "Fethiye",
      }),
    ).toBe(false);
  });

  it("mükerrer uyarıları normalize (district + title + sourceUrl) anahtarıyla tek kayda indirir ve dürüst atıf uygular", () => {
    const rawAlerts: RawTrafficVerificationAlert[] = [
      {
        id: 101,
        title: "Trafik: Bodrum",
        body: "Bodrum yoğunluğu %68 — TomTom + sosyal kaynak teyidi.",
        severity: "high",
        source: "traffic-teyit",
        created_at: "2026-11-29T09:00:00.000Z",
        metadata: {
          district: "Bodrum",
          verified: true,
          verified_sources: [
            {
              source: "Haber Sitesi",
              text: "Muğla'da Martı TAG Sürücüsüne 100 Bin TL Ceza!",
              region: "Muğla",
              url: "https://example.com/marti-tag-ceza",
            },
          ],
        },
      },
      {
        id: 102,
        title: "  trafik: bodrum  ",
        body: "Bodrum yoğunluğu %68 — TomTom + sosyal kaynak teyidi.",
        severity: "high",
        source: "traffic-teyit",
        created_at: "2026-11-29T09:15:00.000Z",
        metadata: {
          district: "BODRUM",
          verified: true,
          verified_sources: [
            {
              source: "Haber Sitesi",
              text: "Muğla'da Martı TAG Sürücüsüne 100 Bin TL Ceza!",
              region: "Muğla",
              url: "https://example.com/marti-tag-ceza",
            },
          ],
        },
      },
    ];

    const processed = processTrafficVerificationAlerts(rawAlerts, "tr");
    // 2 tekrar eden kayıt 1'e iner
    expect(processed).toHaveLength(1);
    expect(processed[0].verifiedSources).toHaveLength(0);
    expect(processed[0].hasGenuineCorroboration).toBe(false);
    // Dürüst atıf: gerçek teyit yoksa "TomTom + sosyal kaynak teyidi" ASLA yazmaz, "TomTom Canlı Akış" yazar
    expect(processed[0].attributionLabel).toBe("TomTom Canlı Akış");
    expect(processed[0].body).not.toMatch(/TomTom \+ sosyal kaynak teyidi/i);
    expect(processed[0].body).toContain("TomTom Canlı Akış");
    // Dahili "traffic-teyit" etiketi temizlenir
    expect(processed[0].sourceLabel).toBe("Canlı Trafik İzleme");
    expect(processed[0].sourceLabel).not.toContain("traffic-teyit");

    // İngilizce dilde yerelleştirilmiş etiketler
    expect(formatAlertSourceLabel("traffic-teyit", "en")).toBe("Live Traffic Monitor");
    expect(formatAlertSourceLabel("traffic-teyit", "tr")).toBe("Canlı Trafik İzleme");
    expect(
      sanitizeTrafficAlertBody("Bodrum yoğunluğu %68 — TomTom + sosyal kaynak teyidi.", false, "en"),
    ).toContain("TomTom Live Flow");
    expect(
      buildTrafficAlertDedupeKey({
        district: "Bodrum",
        title: "Trafik: Bodrum",
        sourceUrl: "https://example.com/news/",
      }),
    ).toBe(
      buildTrafficAlertDedupeKey({
        district: "BODRUM",
        title: "trafik: bodrum",
        sourceUrl: "https://example.com/news",
      }),
    );
  });

  it("TEYİTLİ TRAFİK UYARILARI bileşeninde Martı TAG cezasını gizler, tekrarları 1 karta indirir ve 'traffic-teyit' sızdırmaz", async () => {
    mockAlertRows.push(
      {
        id: 201,
        type: "traffic",
        title: "Trafik: Bodrum",
        body: "Bodrum yoğunluğu %68 — TomTom + sosyal kaynak teyidi.",
        severity: "high",
        source: "traffic-teyit",
        created_at: new Date().toISOString(),
        metadata: {
          district: "Bodrum",
          verified: true,
          verified_sources: [
            {
              source: "Yerel Haber",
              text: "Muğla'da Martı TAG Sürücüsüne 100 Bin TL Ceza!",
              region: "Muğla",
              url: "https://example.com/marti-tag-ceza",
            },
          ],
        },
      },
      {
        id: 202,
        type: "traffic",
        title: "Trafik: Bodrum",
        body: "Bodrum yoğunluğu %68 — TomTom + sosyal kaynak teyidi.",
        severity: "high",
        source: "traffic-teyit",
        created_at: new Date().toISOString(),
        metadata: {
          district: "Bodrum",
          verified: true,
          verified_sources: [
            {
              source: "Yerel Haber",
              text: "Muğla'da Martı TAG Sürücüsüne 100 Bin TL Ceza!",
              region: "Muğla",
              url: "https://example.com/marti-tag-ceza",
            },
          ],
        },
      },
    );

    renderWithProviders(<TrafficSummaryPanel />, "tr");

    await waitFor(() => {
      const cards = screen.getAllByTestId("verified-traffic-alert-card");
      expect(cards).toHaveLength(1);
    });

    const containerText = screen.getByTestId("verified-traffic-alerts").textContent ?? "";
    expect(containerText).not.toContain("Martı TAG");
    expect(containerText).not.toContain("100 Bin TL Ceza");
    expect(containerText).not.toContain("TomTom + sosyal kaynak teyidi");
    expect(containerText).not.toContain("traffic-teyit");
    expect(containerText).toContain("TomTom Canlı Akış");
    expect(containerText).toContain("Canlı Trafik İzleme");
  });

  it("AlertCard gösterir ve TR/EN temiz kaynak etiketi gösterir", async () => {
    mockAlertRows.push(
      {
        id: 301,
        type: "traffic",
        severity: "high",
        title: "Trafik: Bodrum",
        body: "Bodrum yoğunluğu %72 — TomTom + sosyal kaynak teyidi.",
        source: "traffic-teyit",
        created_at: new Date().toISOString(),
        metadata: {
          district: "Bodrum",
          verified: true,
          verified_sources: [
            {
              text: "Muğla'da Martı TAG Sürücüsüne 100 Bin TL Ceza!",
              region: "Muğla",
            },
          ],
        },
      },
      {
        id: 302,
        type: "traffic",
        severity: "high",
        title: "Trafik: Bodrum",
        body: "Bodrum yoğunluğu %72 — TomTom + sosyal kaynak teyidi.",
        source: "traffic-teyit",
        created_at: new Date().toISOString(),
        metadata: {
          district: "Bodrum",
          verified: true,
          verified_sources: [],
        },
      },
    );

    // Convert mock rows to RealtimeAlert and render AlertCard for each
    const alerts = mockAlertRows.slice(-2).map((row, idx) => toSafeRealtimeAlert(row, String(idx)));
    
    renderWithProviders(
      <div>
        {alerts.map((alert, i) => (
          <AlertCard key={i} alert={alert} onDismiss={vi.fn()} />
        ))}
      </div>,
      "tr"
    );

    // Both alerts should render (deduplication happens at hook level, not component level)
    await waitFor(() => {
      expect(screen.getAllByRole("alert")).toHaveLength(2);
    });

    const alertCards = screen.getAllByRole("alert");
    // Check first alert has proper Turkish source labels
    expect(alertCards[0].textContent).not.toContain("traffic-teyit");
    expect(alertCards[0].textContent).not.toContain("TomTom + sosyal kaynak teyidi");
    expect(alertCards[0].textContent).toContain("Canlı Trafik İzleme");
    expect(alertCards[0].textContent).toContain("TomTom Canlı Akış");

    // EN dil kontrolü
    const enAlert: RealtimeAlert = toSafeRealtimeAlert(mockAlertRows[0], "0");
    renderWithProviders(<AlertCard alert={enAlert} onDismiss={vi.fn()} />, "en");
    expect(screen.getByText(/Source:\s*Live Traffic Monitor/i)).toBeTruthy();
  });
});
