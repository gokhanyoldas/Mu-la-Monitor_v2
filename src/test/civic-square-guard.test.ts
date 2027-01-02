import { describe, it, expect } from "vitest";
import {
  CIVIC_SQUARE_DISTRICTS,
  containsProfanityOrAbuse,
  sanitizeCivicSquareText,
  validateCivicSquareSubmission,
} from "@/lib/civicSquareGuard";

describe("civicSquareGuard — KVKK, profanity/abuse, and 13-district validation", () => {
  it("includes Muğla Geneli and all 13 canonical districts (Menteşe, Datça, never Muğla Merkez)", () => {
    expect(CIVIC_SQUARE_DISTRICTS).toHaveLength(14);
    expect(CIVIC_SQUARE_DISTRICTS).toEqual(
      expect.arrayContaining(["Muğla Geneli", "Menteşe", "Datça", "Ula", "Kavaklıdere"])
    );
    expect(CIVIC_SQUARE_DISTRICTS).not.toContain("Muğla Merkez");
  });

  it("masks phone numbers, emails, IBANs, TC IDs, license plates, and door numbers (KVKK)", () => {
    const raw =
      "Bana 0532 123 45 67 veya test@example.com üzerinden ulaşın, 48 ABC 123 plakalı araç Daire: 4 önünde, TC 12345678901";
    const safe = sanitizeCivicSquareText(raw);
    expect(safe).not.toContain("0532 123 45 67");
    expect(safe).not.toContain("test@example.com");
    expect(safe).not.toContain("48 ABC 123");
    expect(safe).not.toContain("12345678901");
    expect(safe).not.toMatch(/Daire:\s*4/i);
    expect(safe).toContain("[telefon gizlendi]");
    expect(safe).toContain("[e-posta gizlendi]");
    expect(safe).toContain("[plaka gizlendi]");
    expect(safe).toContain("[kimlik gizlendi]");
    expect(safe).toContain("[adres detayı gizlendi]");
  });

  it("rejects profanity and abuse without false positives on normal Muğla civic sentences", () => {
    expect(containsProfanityOrAbuse("Bu sürücü tam bir gerizekalı")).toBe(true);
    expect(containsProfanityOrAbuse("siktir git buradan")).toBe(true);
    expect(containsProfanityOrAbuse("Menteşe Stadyum otobüsü 10 dakika gecikti.")).toBe(false);
    expect(containsProfanityOrAbuse("Datça köy pazarında taze badem ve zeytinyağı var.")).toBe(false);
  });

  it("validates clean civic posts and rejects profanity, hashtag spam, and invalid districts", () => {
    const ok = validateCivicSquareSubmission({
      handle: "DatçalıKomşu",
      content: "Datça iskelesinde sabah 08:30 seferinde yoğunluk vardı, ek sefer iyi olur.",
      district: "Datça",
      category: "ulasim",
    });
    expect(ok.ok).toBe(true);

    const abusive = validateCivicSquareSubmission({
      handle: "Vatandaş",
      content: "Böyle şerefsiz bir düzen olmaz!",
      district: "Menteşe",
      category: "oneri",
    });
    expect(abusive.ok).toBe(false);
    expect(abusive.errorTr).toMatch(/küfür|hakaret/i);

    const spam = validateCivicSquareSubmission({
      handle: "Bot",
      content: "#Muğla #Bodrum #Deprem #Haber #Acil #SonDakika",
      district: "Bodrum",
      category: "cevre",
    });
    expect(spam.ok).toBe(false);

    const badDistrict = validateCivicSquareSubmission({
      handle: "Komşu",
      content: "Menteşe pazarında bugün organik ürünler çok taze.",
      district: "Muğla Merkez",
      category: "pazar_uretici",
    });
    expect(badDistrict.ok).toBe(false);
  });
});
