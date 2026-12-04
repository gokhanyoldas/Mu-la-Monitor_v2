// src/test/istanbul-time.test.ts
// Verifies Istanbul (Europe/Istanbul) timezone helpers anchor to Muğla local
// time regardless of the server/process timezone (e.g. TZ=UTC in CI or when
// accessed from abroad).

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import {
  ISTANBUL_TZ,
  istanbulNow,
  istanbulNowMini,
  toIstanbul,
  formatIstanbulTime,
  formatIstanbulLocale,
  istanbulHour,
  istanbulMinute,
  istanbulMinutesSinceMidnight,
  istanbulDayOfWeek,
} from "@/lib/istanbulTime";

const ORIGINAL_TZ = process.env.TZ;

beforeEach(() => {
  // Simulate a non-Istanbul environment (e.g. CI runner in UTC)
  process.env.TZ = "UTC";
  vi.useFakeTimers();
});

afterEach(() => {
  process.env.TZ = ORIGINAL_TZ ?? "";
  vi.useRealTimers();
});

describe("istanbulTime — Europe/Istanbul anchor under TZ=UTC", () => {
  it("exports ISTANBUL_TZ as Europe/Istanbul", () => {
    expect(ISTANBUL_TZ).toBe("Europe/Istanbul");
  });

  it("istanbulNow() returns Istanbul time even when TZ=UTC", () => {
    // 2026-12-04T19:45:00Z == 2026-12-04T22:45:00+03:00 (Istanbul)
    vi.setSystemTime(new Date("2026-12-04T19:45:00Z").getTime());
    const now = istanbulNow();
    expect(now.getHours()).toBe(22);
    expect(now.getMinutes()).toBe(45);
  });

  it("istanbulNowMini() returns Istanbul hour/minute under TZ=UTC", () => {
    vi.setSystemTime(new Date("2026-12-04T19:45:00Z").getTime());
    const mini = istanbulNowMini();
    expect(mini.getHours()).toBe(22);
    expect(mini.getMinutes()).toBe(45);
  });

  it("22:45 boundary check under TZ=UTC", () => {
    // UTC 19:45 → Istanbul 22:45
    vi.setSystemTime(new Date("2026-12-04T19:45:00Z").getTime());
    expect(process.env.TZ).toBe("UTC");
    expect(istanbulHour()).toBe(22);
    expect(istanbulMinute()).toBe(45);
    const minutes = istanbulMinutesSinceMidnight();
    expect(minutes).toBe(22 * 60 + 45); // 1365
    // Boundary semantics: at or past 22:45, before 23:00
    expect(minutes).toBeGreaterThanOrEqual(22 * 60 + 45);
    expect(minutes).toBeLessThan(23 * 60);
  });

  it("00:15 boundary check under TZ=UTC", () => {
    // UTC 21:15 on Dec 4 → Istanbul 00:15 on Dec 5 (next day)
    vi.setSystemTime(new Date("2026-12-04T21:15:00Z").getTime());
    expect(process.env.TZ).toBe("UTC");
    expect(istanbulHour()).toBe(0);
    expect(istanbulMinute()).toBe(15);
    const minutes = istanbulMinutesSinceMidnight();
    expect(minutes).toBe(15);
    // Boundary semantics: just past midnight, before 00:30
    expect(minutes).toBeGreaterThanOrEqual(15);
    expect(minutes).toBeLessThan(30);
  });

  it("istanbulDayOfWeek() returns Istanbul weekday under TZ=UTC", () => {
    // 2026-12-04T19:45Z is still Dec 4 in Istanbul (22:45) → Friday (5)
    vi.setSystemTime(new Date("2026-12-04T19:45:00Z").getTime());
    expect(istanbulDayOfWeek()).toBe(5);
  });

  it("toIstanbul() converts a UTC date to Istanbul time", () => {
    const utcDate = new Date("2026-12-04T19:45:00Z");
    const istanbul = toIstanbul(utcDate);
    expect(istanbul.getHours()).toBe(22);
    expect(istanbul.getMinutes()).toBe(45);
    expect(istanbul.getTime()).toBe(utcDate.getTime()); // same instant
  });

  it("formatIstanbulTime() returns HH:mm in Istanbul time", () => {
    const utcDate = new Date("2026-12-04T19:45:00Z");
    expect(formatIstanbulTime(utcDate)).toBe("22:45");
  });

  it("formatIstanbulLocale() returns locale-formatted Istanbul time", () => {
    const utcDate = new Date("2026-12-04T19:45:00Z");
    const tr = formatIstanbulLocale(utcDate, "tr-TR");
    const en = formatIstanbulLocale(utcDate, "en-US");
    expect(tr).toContain("22");
    expect(tr).toContain("45");
    expect(en).toContain("22");
    expect(en).toContain("45");
  });

  it("TZ=UTC does not shift Istanbul anchor — 06:00 UTC = 09:00 Istanbul", () => {
    vi.setSystemTime(new Date("2026-12-04T06:00:00Z").getTime());
    expect(process.env.TZ).toBe("UTC");
    expect(istanbulHour()).toBe(9);
    expect(istanbulMinute()).toBe(0);
    expect(istanbulMinutesSinceMidnight()).toBe(9 * 60); // 540
  });
});
