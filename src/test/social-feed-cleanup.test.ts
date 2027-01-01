import { describe, expect, it } from "vitest";
import { cleanFeedText, headlineKey, isOtherCityStory, redactPersonalIdentifiers } from "@/components/dashboard/sections/SocialPostFeed";
import { isInEmergencyScope } from "../../supabase/functions/_shared/emergency-scope";

describe("sosyal akış temizliği", () => {
  it("tarih ve saati telefon sanmaz", () => {
    const text = "Time2026-12-31 04:44:07 UTC 2027-01-01 00:34:47";
    expect(redactPersonalIdentifiers(text)).toBe(text);
  });
  it("telefon numaralarını gizlemeyi sürdürür", () => {
    for (const phone of ["0532 123 45 67", "+90 252 214 10 10", "05321234567", "(0252) 214 10 10"]) {
      expect(redactPersonalIdentifiers(`Ara: ${phone}`)).toContain("[telefon numarası gizlendi]");
    }
  });
  it("derece işaretini çözer", () => {
    expect(cleanFeedText("19.160&deg;N")).toBe("19.160°N");
  });
  it("Muğla dışı depremi kapsam dışı bırakır", () => {
    expect(isInEmergencyScope("M 2.7 - 16 km ESE of Pāhala, Hawaii", null)).toBe(false);
    expect(isInEmergencyScope("Mugla, Turkey", null)).toBe(true);
    expect(isInEmergencyScope("Datça açıkları", "Datça")).toBe(true);
  });
});

describe("kullanıcının gördüğü akış", () => {
  it("bağlantıları yer tutucu bırakmadan çıkarır", () => {
    expect(cleanFeedText("Sağanak uyarısı https:// m.emsc.eu/?id=1 youtu.be/nEFdmn7g")).toBe("Sağanak uyarısı");
  });
  it("aynı başlığı farklı kaynak ekiyle tek sayar", () => {
    expect(headlineKey("Muğla'da motosiklet kazası - Hürriyet")).toBe(headlineKey("Muğla'da motosiklet kazası - NTV Haber"));
  });
});

describe("başka il haberleri", () => {
  it("yalnız başka ili anlatanı eler, Muğla geçeni tutar", () => {
    expect(isOtherCityStory("İzmir ve çevresinde sağanak, kuvvetli rüzgar ve don uyarısı")).toBe(true);
    expect(isOtherCityStory("Meteoroloji İzmir, Aydın ve Muğla için sağanak uyarısı yaptı")).toBe(false);
    expect(isOtherCityStory("Antalya, Bodrum ve Dalaman'da uzun park eden uçağa zam")).toBe(false);
  });
});
