// src/lib/istanbulTime.ts
// Istanbul (Europe/Istanbul, UTC+3) timezone anchor for Muğla Monitör.
// All client-side "now" hour/day checks and relative-time labels use this
// helper so travelers abroad and UTC test runners always see accurate
// Muğla local times instead of system-local time.
//
// Uses @date-fns/tz TZDate / TZDateMini which shift the clock to Istanbul
// without mutating the global process.env.TZ.

import { TZDate, TZDateMini } from "@date-fns/tz";

export const ISTANBUL_TZ = "Europe/Istanbul";

/**
 * Current time in Europe/Istanbul as a full TZDate.
 * Use when you need methods like getDate(), getDay(), toISOString(), etc.
 */
export function istanbulNow(): TZDate {
  return new TZDate(new Date(), ISTANBUL_TZ);
}

/**
 * Current time in Europe/Istanbul as a lightweight TZDateMini.
 * Suitable for hour/minute comparisons (e.g., "is it past 22:45?").
 */
export function istanbulNowMini(): TZDate {
  return new TZDateMini(new Date(), ISTANBUL_TZ);
}

/**
 * Convert any Date to its Europe/Istanbul equivalent TZDate.
 * Use when rendering timestamps fetched from the server (UTC ISO strings).
 */
export function toIstanbul(date: Date | string | number): TZDate {
  return new TZDate(new Date(date), ISTANBUL_TZ);
}

/**
 * Format an Istanbul time as HH:mm (24-hour) for display.
 */
export function formatIstanbulTime(date: Date | string | number): string {
  const d = toIstanbul(date);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * Format an Istanbul timestamp for locale-aware display (e.g. "04 Ara, 09:29").
 * `locale` defaults to "tr-TR".
 */
export function formatIstanbulLocale(
  date: Date | string | number,
  locale = "tr-TR",
): string {
  return toIstanbul(date).toLocaleString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

/**
 * Get the current hour in Europe/Istanbul (0-23).
 * Replaces `new Date().getHours()` for Istanbul-anchored checks.
 */
export function istanbulHour(): number {
  return istanbulNowMini().getHours();
}

/**
 * Get the current minute in Europe/Istanbul (0-59).
 */
export function istanbulMinute(): number {
  return istanbulNowMini().getMinutes();
}

/**
 * Get total minutes since midnight in Europe/Istanbul.
 * Replaces `new Date().getHours() * 60 + new Date().getMinutes()`.
 */
export function istanbulMinutesSinceMidnight(): number {
  const d = istanbulNowMini();
  return d.getHours() * 60 + d.getMinutes();
}

/**
 * Get the current day of week in Europe/Istanbul (0=Sun … 6=Sat).
 * Replaces `new Date().getDay()`.
 */
export function istanbulDayOfWeek(): number {
  return istanbulNow().getDay();
}
