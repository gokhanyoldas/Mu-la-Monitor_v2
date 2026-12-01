export interface MonitorDataRow {
  source?: string | null;
  district_name?: string | null;
  content?: string | null;
  sentiment?: string | null;
  category?: string | null;
  created_at?: string | null;
}

export interface AlertEventRow {
  type?: string | null;
  severity?: string | null;
  title?: string | null;
  body?: string | null;
  message?: string | null;
  description?: string | null;
  summary?: string | null;
  source?: string | null;
  district?: string | null;
  region?: string | null;
  district_name?: string | null;
  metadata?: Record<string, unknown> | null;
  created_at?: string | null;
}

export interface ProtocolMemberRow {
  isim?: string | null;
  name?: string | null;
  unvan?: string | null;
  title?: string | null;
  kategori?: string | null;
  district?: string | null;
  province?: string | null;
  il?: string | null;
  is_active?: boolean | null;
  active?: boolean | null;
  status?: string | null;
  updated_at?: string | null;
  scraped_at?: string | null;
  created_at?: string | null;
}

export interface AiSummaryRow {
  type?: string | null;
  date?: string | null;
  summary?: string | null;
  content?: string | null;
  generated_at?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
}

export interface BuildDailyDigestHtmlParams {
  dateHeader?: string;
  now?: Date;
  monitorData?: MonitorDataRow[];
  alerts?: AlertEventRow[];
  protocolMembers?: ProtocolMemberRow[];
  aiSummaries?: AiSummaryRow[];
  siteUrl?: string;
}

export interface ResolvedProtocolResult {
  activeMembers: ProtocolMemberRow[];
  governor: { isim: string; unvan: string } | null;
  mayor: { isim: string; unvan: string } | null;
}

export declare const TELEGRAM_MAX_MESSAGE_LENGTH: number;
export declare const VERIFIED_ACTIVE_MUGLA_GOVERNOR: { isim: string; unvan: string };

export declare function getIstanbulDateKey(now?: Date): string;
export declare function formatTurkishDateHeader(now?: Date): string;
export declare function escapeTelegramHtml(input: unknown): string;
export declare function decodeHtmlEntities(input: unknown): string;
export declare function sanitizeTelemetryText(input: unknown): string;
export declare function getFreshnessCutoffIso(now?: Date, hours?: number): string;
export declare function filterRowsByFreshness<T>(
  rows: T[] | undefined,
  fields: string[],
  now?: Date,
  hours?: number
): T[];
export declare const ALERT_RECENCY_FIELDS: string[];
export declare function sortRowsByRecency<T>(rows: T[] | undefined, fields?: string[]): T[];
export declare function extractAlertDistrict(
  alert: AlertEventRow | Record<string, unknown> | null | undefined
): string;
export declare function isSuppressedInternalAlert(
  alert: AlertEventRow | Record<string, unknown> | null | undefined
): boolean;
export declare function sanitizePublicSiteUrl(raw?: string): string;
export declare function sanitizeDailySummaryAgainstAlerts(
  rawSummary: string,
  alerts: Array<AlertEventRow | Record<string, unknown>>
): string;
export declare const DIGEST_COMMUNITY_FOOTER: string;
export declare const DIGEST_FRESHNESS_HOURS: number;
export declare function softenBureaucraticTone(input: unknown): string;
export declare function extractMagnitude(rawText: unknown): number | null;
export declare function isMicroEarthquake(
  alert: AlertEventRow | Record<string, unknown> | null | undefined
): boolean;
export declare function isMicroEarthquakeAlert(
  alert: AlertEventRow | Record<string, unknown> | null | undefined
): boolean;
export declare function isUnverifiedTrafficNoise(rawTitle: string, rawBody?: string): boolean;
export declare const UNREALISTIC_TRAFFIC_DENSITY_THRESHOLD: number;
export declare function isUnrealisticTrafficAlert(
  alert: AlertEventRow | Record<string, unknown> | null | undefined
): boolean;
export declare function isSuppressedDigestAlert(
  alert: AlertEventRow | Record<string, unknown> | null | undefined
): boolean;
export declare function truncateAtBoundary(
  rawText: string,
  maxLength: number,
  options?: { preferSentence?: boolean }
): string;
export declare function stripMarkdownPlain(input: string): string;
export declare function formatMarkdownToTelegramHtml(
  rawMarkdown: string,
  maxVisibleChars?: number
): string;
export interface StructuredDigestAlert {
  icon: string;
  severity: "critical" | "high" | "medium";
  district: string;
  title: string;
  description: string;
  headline: string;
  sourceLabel: string;
  /** Temiz, öneksiz kısa başlık (e-posta kartında ayrı satır). */
  title: string;
  /** Başlığı yinelemeyen ek açıklama; tekrar/boşsa "". */
  description: string;
}

export interface CitizenMonitorItem {
  category: string;
  label: string;
  district: string;
  rawDistrict: string;
  snippet: string;
}

export declare function extractStructuredAlerts(
  alerts: AlertEventRow[],
  maxAlerts?: number
): StructuredDigestAlert[];
export declare function extractCitizenMonitorItems(
  monitorData: MonitorDataRow[],
  maxItems?: number
): CitizenMonitorItem[];
export declare function selectPrimaryAiSummary(aiSummaries: AiSummaryRow[]): string;
export declare function resolveEffectiveDailySummary(params?: {
  aiSummaries?: AiSummaryRow[];
  structuredAlerts?: StructuredDigestAlert[];
  monitorItems?: CitizenMonitorItem[];
}): string;
export declare function formatAlertsForTelegram(
  alerts: AlertEventRow[],
  maxAlerts?: number
): string[];
export declare function summarizeMonitorRowForCitizen(row: MonitorDataRow): string;
export declare function resolveActiveMuglaProtocol(
  protocolMembers: ProtocolMemberRow[]
): ResolvedProtocolResult;
export declare function buildDailyDigestHtml(params?: BuildDailyDigestHtmlParams): string;
