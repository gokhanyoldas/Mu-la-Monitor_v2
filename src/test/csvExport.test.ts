// src/test/csvExport.test.ts
// Verifies CSV export: UTF-8 BOM for Turkish characters and CSV formula
// injection neutralization.

import { describe, it, expect } from "vitest";

import { exportToCsv, sanitizeCell, sanitizeRows } from "@/lib/csvExport";

describe("csvExport — UTF-8 BOM and Turkish characters", () => {
  it("prepends UTF-8 BOM to CSV output", () => {
    const rows = [
      ["İlçe", "Nüfus"],
      ["Bodrum", "180000"],
    ];
    const csv = exportToCsv(rows, "test-bom", false);
    expect(csv.startsWith("\uFEFF")).toBe(true);
  });

  it("preserves Turkish characters in CSV output", () => {
    const rows = [
      ["İlçe", "Açıklama"],
      ["Muğla", "ğ ü ş ı ö ç"],
      ["Fethiye", "Marmaris Köyceğiz Dalaman"],
    ];
    const csv = exportToCsv(rows, "test-turkish", false);
    expect(csv).toContain("ğ");
    expect(csv).toContain("ü");
    expect(csv).toContain("ş");
    expect(csv).toContain("ı");
    expect(csv).toContain("ö");
    expect(csv).toContain("ç");
  });
});

describe("csvExport — formula injection neutralization", () => {
  it("neutralizes cells starting with =", () => {
    expect(sanitizeCell("=SUM(A1:A10)")).toBe("\t=SUM(A1:A10)");
  });

  it("neutralizes cells starting with +", () => {
    expect(sanitizeCell("+123")).toBe("\t+123");
  });

  it("neutralizes cells starting with -", () => {
    expect(sanitizeCell("-5")).toBe("\t-5");
  });

  it("neutralizes cells starting with @", () => {
    expect(sanitizeCell("@CMD|'CALC'!A1")).toBe("\t@CMD|'CALC'!A1");
  });

  it("does not modify cells not starting with formula prefix", () => {
    expect(sanitizeCell("normal text")).toBe("normal text");
    expect(sanitizeCell("=not a formula but starts with equals")).toBe("\t=not a formula but starts with equals");
    expect(sanitizeCell("123")).toBe("123");
    expect(sanitizeCell("")).toBe("");
  });

  it("returns non-string values unchanged", () => {
    expect(sanitizeCell(42)).toBe(42);
    expect(sanitizeCell(null)).toBe(null);
    expect(sanitizeCell(undefined)).toBe(undefined);
    expect(sanitizeCell(true)).toBe(true);
  });

  it("sanitizes all data rows but preserves header by default", () => {
    const rows = [
      ["=BAD", "OK"],
      ["+INJECTION", "safe"],
    ];
    const sanitized = sanitizeRows(rows, false);
    expect(sanitized[0]).toEqual(["=BAD", "OK"]); // header preserved
    expect(sanitized[1]).toEqual(["\t+INJECTION", "safe"]); // data sanitized
  });

  it("sanitizes header when sanitizeHeader is true", () => {
    const rows = [
      ["=BAD", "OK"],
      ["safe", "data"],
    ];
    const sanitized = sanitizeRows(rows, true);
    expect(sanitized[0]).toEqual(["\t=BAD", "OK"]);
    expect(sanitized[1]).toEqual(["safe", "data"]);
  });
});

describe("csvExport — end-to-end export", () => {
  it("neutralizes formula injection in exported CSV", () => {
    const rows = [
      ["İlçe", "Not"],
      ["Bodrum", "=SUM(A1:A10)"],
      ["Fethiye", "normal note"],
    ];
    const csv = exportToCsv(rows, "test-formula", false);
    // BOM is present
    expect(csv.startsWith("\uFEFF")).toBe(true);
    // Formula cell is neutralized with tab prefix
    expect(csv).toContain("\t=SUM(A1:A10)");
    // Normal cell is not modified
    expect(csv).toContain("normal note");
  });

  it("includes BOM before any content", () => {
    const rows = [["a", "b"]];
    const csv = exportToCsv(rows, "test", false);
    expect(csv[0]).toBe("\uFEFF");
  });
});
