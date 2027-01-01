// Single-line JSON logging for Edge Functions.
//
// Supabase captures stdout/stderr per line; multi-line console.error output
// (objects, stack traces, per-source errors) is the main source of log ingress.
// Every helper here emits exactly one JSON line and never includes secrets.
// Routine success is logged only as a compact cron summary; errors always log.

export type LogLevel = "info" | "warn" | "error";
export type LogValue = string | number | boolean | null;

export interface LogMeta {
  [key: string]: LogValue | undefined;
}

const MAX_STRING = 500;

function safeValue(value: LogValue | undefined): LogValue | undefined {
  if (typeof value !== "string") return value;
  return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}...` : value;
}

export function logEvent(
  fn: string,
  level: LogLevel,
  event: string,
  meta: LogMeta = {},
): void {
  const entry: Record<string, LogValue> = {
    fn,
    level,
    event,
    ts: new Date().toISOString(),
  };
  for (const [key, value] of Object.entries(meta)) {
    const safe = safeValue(value);
    if (safe !== undefined) entry[key] = safe;
  }
  // JSON.stringify escapes newlines, so this is always a single log line.
  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export function logError(fn: string, error: unknown, meta: LogMeta = {}): void {
  const err = error instanceof Error ? error : new Error(String(error));
  logEvent(fn, "error", "error", {
    ...meta,
    name: err.name,
    message: err.message.slice(0, MAX_STRING),
    // Keep the first few stack frames but stay on one line.
    stack: err.stack?.split("\n").slice(0, 3).join(" | "),
  });
}

export function logWarn(fn: string, event: string, meta: LogMeta = {}): void {
  logEvent(fn, "warn", event, meta);
}

export interface CronSummaryMeta extends LogMeta {
  written?: number;
  skipped?: number;
}

/** Compact one-line summary for a completed cron/collector run. */
export function logCron(
  fn: string,
  status: "ok" | "partial" | "error",
  meta: CronSummaryMeta = {},
): void {
  logEvent(fn, status === "error" ? "error" : status === "partial" ? "warn" : "info", "cron_complete", meta);
}