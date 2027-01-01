import { describe, expect, it } from "vitest";
import { getAqiLabelTr } from "@/hooks/useAISummary";

describe("EAQI etiket/numara eşleşmesi", () => {
  it("23–27 EAQI için 'Orta' değil 'İyi' döner (yeşil halka ile uyumlu)", () => {
    for (const aqi of [23, 24, 25, 26, 27]) {
      expect(getAqiLabelTr(aqi)).toBe("İyi");
    }
  });

  it("41–60 EAQI için 'Orta' döner", () => {
    expect(getAqiLabelTr(42)).toBe("Orta");
    expect(getAqiLabelTr(60)).toBe("Orta");
  });

  it("61–80 'Hassas', 81+ 'Kötü/Çok Kötü'", () => {
    expect(getAqiLabelTr(80)).toBe("Hassas");
    expect(getAqiLabelTr(81)).toBe("Kötü");
    expect(getAqiLabelTr(150)).toBe("Çok Kötü");
  });

  it("cache etiketi sayısal etiketi ezer", () => {
    // Eski cache 26 için "Orta" taşıyabilirdi; helper artık yalnızca sayıya bakar.
    expect(getAqiLabelTr(26, "Orta")).toBe("İyi");
  });
});