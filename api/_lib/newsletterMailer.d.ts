import type {
  AiSummaryRow,
  AlertEventRow,
  MonitorDataRow,
  ProtocolMemberRow,
} from "./telegramDigestFormatter.mjs";

export interface ResendProviderConfig {
  provider: "resend";
  apiKey: string;
  from: string;
}

export interface SmtpProviderConfig {
  provider: "smtp";
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}

export type EmailProviderConfig = ResendProviderConfig | SmtpProviderConfig;

export interface NewsletterSubscriber {
  email: string;
  districts: string[];
  unsubscribe_token: string;
}

export interface NewsletterEmailContent {
  subject: string;
  html: string;
  text: string;
  unsubscribeUrl: string;
  counts: {
    alerts: number;
    monitorItems: number;
    activeProtocol: number;
  };
}

export interface EmailDeliveryResult {
  ok: boolean;
  provider: "resend" | "smtp" | "none";
  messageId?: string | null;
  error?: string;
}

export interface NewsletterDispatchResult {
  ok: boolean;
  attempted: boolean;
  skipped: boolean;
  reason?: string;
  provider: "resend" | "smtp" | "none";
  schema?: string;
  date: string;
  totalSubscribers: number;
  sent: number;
  failed: number;
  error?: string;
}

export interface SmtpTransporterLike {
  sendMail: (options: Record<string, unknown>) => Promise<{ messageId?: string } | unknown>;
  close?: () => void;
}

export type SelectTableFn = (
  table: string,
  queryString: string
) => Promise<{ data?: unknown[]; error?: unknown }>;

export type UpsertCacheFn = (row: Record<string, unknown>) => Promise<unknown>;

export declare const NEWSLETTER_SUBJECT: string;
export declare const NEWSLETTER_DEDUP_CACHE_KEY: string;

export declare function resetNewsletterDigestMemoryGuard(): void;
export declare function resolveEmailProvider(env?: NodeJS.ProcessEnv): EmailProviderConfig | null;
export declare function buildUnsubscribeUrl(siteUrl?: string, unsubscribeToken?: string): string;
export declare function buildNewsletterEmailContent(params?: {
  dateHeader?: string;
  now?: Date;
  monitorData?: MonitorDataRow[];
  alerts?: AlertEventRow[];
  protocolMembers?: ProtocolMemberRow[];
  aiSummaries?: AiSummaryRow[];
  subscriberDistricts?: string[];
  unsubscribeToken?: string;
  siteUrl?: string;
}): NewsletterEmailContent;

export declare function fetchActiveNewsletterSubscribers(
  selectTable: SelectTableFn
): Promise<{
  subscribers: NewsletterSubscriber[];
  schema: string;
  error?: unknown;
}>;

export declare function sendEmailViaProvider(params: {
  providerConfig: EmailProviderConfig | null;
  to: string;
  subject: string;
  html: string;
  text?: string;
  unsubscribeUrl?: string;
  fetchImpl?: typeof fetch;
  smtpTransporter?: SmtpTransporterLike | null;
  createTransport?: ((options: Record<string, unknown>) => SmtpTransporterLike) | null;
}): Promise<EmailDeliveryResult>;

export declare function dispatchDailyNewsletterDigest(options?: {
  selectTable: SelectTableFn;
  upsertCache?: UpsertCacheFn;
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  createTransport?: ((options: Record<string, unknown>) => SmtpTransporterLike) | null;
  now?: Date;
  force?: boolean;
  sourceLabel?: string;
  fallbackMonitorData?: MonitorDataRow[];
  fallbackAlerts?: AlertEventRow[];
  fallbackProtocolMembers?: ProtocolMemberRow[];
  fallbackAiSummaries?: AiSummaryRow[];
  logger?: Pick<Console, "log" | "warn">;
  recordWarning?: (step: string, detail: string) => void;
}): Promise<NewsletterDispatchResult>;
