// useRealtimeAlerts.ts
// Supabase Realtime WebSocket subscription for critical events.
// Replaces 5-minute polling for deprem/yangın/kriz channels with instant push,
// backed by a deduplicated React Query v5 `alert_events` history query.

import { useEffect, useState, useCallback, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { isSupabaseClientConfigured } from "@/integrations/supabase/client";
import {
  subscribeToRealtimeTable,
  subscribeToRealtimeBroadcast,
  subscribeToRealtimeStatus,
} from "@/lib/supabase-realtime-singleton";
import {
  dashboardQueryKeys,
  useAlertEventsQuery,
} from "@/queries/dashboardQueries";
import {
  buildTrafficAlertDedupeKey,
  extractAlertDistrict,
  filterValidTrafficSources,
  formatAlertSourceLabel,
  isTrafficVerificationAlertSource,
  normalizeAlertSourceUrl,
  sanitizeTrafficAlertBody,
  type TrafficCorroborationCandidate,
} from "@/utils/trafficVerification";
import { localizeUsgsLocation, localizeEarthquakeTitle } from "@/utils/usgsLocalization";
import { useMonitorStore, selectCitizenAlerts } from "@/store/useMonitorStore";

export type AlertSeverity = "critical" | "high" | "medium" | "info";

export type RealtimeAlertType =
  | "earthquake"
  | "fire"
  | "flood"
  | "crisis"
  | "social"
  | "energy"
  | "security"
  | "transport"
  | "environment"
  | "system";

export interface RealtimeAlert {
  id: string;
  type: RealtimeAlertType;
  severity: AlertSeverity;
  title: string;
  body: string;
  source: string;
  timestamp: string;
  district?: string;
  sourceUrl?: string;
  hasCorroboration?: boolean;
  lat?: number;
  lon?: number;
  dismissed?: boolean;
  metadata?: Record<string, unknown>;
}

interface UseRealtimeAlertsOptions {
  minSeverity?: AlertSeverity;
  maxAlerts?: number;
  onCritical?: (alert: RealtimeAlert) => void;
}

const SEVERITY_ORDER: Record<AlertSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  info: 1,
};

function normalizeKey(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c");
}

export function normalizeAlertSeverity(raw: unknown): AlertSeverity {
  const key = normalizeKey(raw);
  if (key === "critical" || key === "kritik" || key === "urgent" || key === "acil" || key === "extreme") {
    return "critical";
  }
  if (key === "high" || key === "yuksek" || key === "severe" || key === "error") {
    return "high";
  }
  if (key === "medium" || key === "orta" || key === "warning" || key === "warn" || key === "moderate") {
    return "medium";
  }
  if (key === "info" || key === "low" || key === "dusuk" || key === "normal") {
    return "info";
  }
  return "high";
}

export function normalizeAlertType(raw: unknown): RealtimeAlertType {
  const key = normalizeKey(raw);
  if (!key) return "system";
  if (key === "earthquake" || key.includes("deprem") || key.includes("quake") || key.includes("sismik")) {
    return "earthquake";
  }
  if (key === "fire" || key.includes("yangin") || key.includes("orman")) {
    return "fire";
  }
  if (key === "flood" || key.includes("sel") || key.includes("taskin") || key.includes("firtina")) {
    return "flood";
  }
  if (key === "energy" || key.includes("enerji") || key.includes("elektrik") || key.includes("kesinti") || key.includes("adm")) {
    return "energy";
  }
  if (key === "security" || key.includes("guvenlik") || key.includes("asayis") || key.includes("emniyet") || key.includes("jandarma")) {
    return "security";
  }
  if (key === "transport" || key.includes("ulasim") || key.includes("trafik") || key.includes("yol") || key.includes("altyapi")) {
    return "transport";
  }
  if (key === "environment" || key.includes("cevre") || key.includes("baraj") || key.includes("muski") || key.includes("su")) {
    return "environment";
  }
  if (key === "crisis" || key.includes("kriz") || key.includes("acil") || key.includes("anomali")) {
    return "crisis";
  }
  if (key === "social" || key.includes("sosyal") || key.includes("kamuoyu")) {
    return "social";
  }
  return "system";
}

function readDismissedAlertIds(): string[] {
  try {
    const raw = localStorage.getItem("rta_dismissed");
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((item) => String(item)) : [];
  } catch {
    return [];
  }
}

function getAlertDedupeKey(alert: Pick<RealtimeAlert, "district" | "title" | "sourceUrl" | "body">): string {
  const district = alert.district || extractAlertDistrict({ title: alert.title, body: alert.body });
  return buildTrafficAlertDedupeKey({
    district,
    title: alert.title,
    sourceUrl: alert.sourceUrl,
  });
}

/**
 * Detects spike scanner telemetry jargon that should never surface to citizens.
 * Matches: "Ani yoğunluk sıçraması", "Şehir Nabzı", "baseline ~X/sa", "×X artış", "Spike Scanner"
 */
export function isSpikeScannerTelemetry(title: string, body: string, source: string): boolean {
  const haystack = `${title} ${body} ${source}`.toLocaleLowerCase("tr-TR");
  const patterns = [
    /ani\s+yo[gğ]unluk\s+s[iı][cç]ramas[iı]/,
    /[şs]ehir\s+nabz[iı]/,
    /son\s+\d+\s+saatte\s+\d+\s+g[öo]nderi/,
    /baseline\s*~?\s*[\d.,]+\s*\/?\s*(?:sa|saat)/,
    /[×x]\s*[\d.,]+\s*art[iı][şs]/,
    /spike\s*[_-]?\s*scan(?:ner)?/,
  ];
  return patterns.some((re) => re.test(haystack));
}

/**
 * Determines if an alert has genuine corroboration (verified news/traffic sources).
 * Low-volume uncorroborated social spikes (4-8 posts) should be suppressed.
 */
export function hasGenuineCorroboration(alert: Partial<RealtimeAlert>): boolean {
  // Traffic alerts with verified sources (hasCorroboration flag from traffic-teyit)
  if (alert.hasCorroboration === true) return true;
  
  // Earthquake/fire/flood from official sources - always genuine
  const officialSources = ["afad", "usgs", "kandilli", "ogm", "orman", "adm", "canli trafik"];
  const source = String(alert?.source ?? "").toLocaleLowerCase("tr-TR");
  if (officialSources.some((s) => source.includes(s))) return true;
  
  // TomTom / TomTom Canlı Akış: only genuine if it has incident keywords (not just density)
  if (source.includes("tomtom")) {
    const body = String(alert?.body ?? "").toLocaleLowerCase("tr-TR");
    const title = String(alert?.title ?? "").toLocaleLowerCase("tr-TR");
    const combined = `${title} ${body}`;
    const incidentKeywords = /kaza|çarpış|zincirleme|can kaybı|yaralı|devril|takla|kapan|kapalı|heyelan|göçük|çökme|su baskını|patlama|yangın|barikat|yol kapal|sel/i;
    return incidentKeywords.test(combined);
  }
  
  // Crisis/environment from verified sources
  if (alert.type === "crisis" || alert.type === "environment") {
    return officialSources.some((s) => source.includes(s));
  }
  
  return false;
}

export function humanizeEarthquakeAlert(title: string, body: string, metadata?: Record<string, unknown>): string {
  // Extract magnitude and location from title/body
  const depthKm = metadata?.depth_km ?? metadata?.depthKm ?? metadata?.depth;
  const localized = localizeEarthquakeTitle(title, { metadata: { depth_km: depthKm } as any });
  
  // If localization worked, use it; otherwise clean up the title
  if (localized && localized !== title) {
    return localized;
  }
  
  // Fallback: clean up raw USGS text
  return title
    .replace(/(\d+(?:[.,]\d+)?)\s*km\s+([A-Z]{1,3})\s+of\s+([^,]+),\s*([^,]+)/gi, (_, dist, compass, place, region) => {
      const depth = depthKm ? `, ${Number(depthKm).toFixed(1)} km derinlikte` : "";
      return `${place.trim()} (${region.trim()}) ${dist} km ${compass}${depth}`;
    });
}

export function toSafeRealtimeAlert(row: Record<string, unknown>, fallbackId: string): RealtimeAlert {
  const rawLat = row.lat != null ? Number(row.lat) : undefined;
  const rawLon = row.lon != null ? Number(row.lon) : undefined;
  const type = normalizeAlertType(row.type ?? row.category);
  const meta =
    row.metadata && typeof row.metadata === "object"
      ? (row.metadata as Record<string, unknown>)
      : null;
  const title = String(row.title ?? "Uyarı");
  const rawBody = String(row.body ?? row.description ?? "");
  const district = extractAlertDistrict({
    title,
    body: rawBody,
    metadata: meta ? { district: meta.district } : null,
  });

  const isTrafficAlert = type === "transport" || isTrafficVerificationAlertSource(row.source);
  const rawSources = Array.isArray(meta?.verified_sources)
    ? (meta.verified_sources as TrafficCorroborationCandidate[])
    : [];
  const validSources = isTrafficAlert ? filterValidTrafficSources(district, rawSources) : [];
  const hasCorroboration = validSources.length > 0;
  const sourceUrl =
    validSources[0]?.url ??
    (normalizeAlertSourceUrl(meta?.source_url ?? meta?.url ?? row.url) || undefined);

  const sanitizedBody = isTrafficAlert
    ? sanitizeTrafficAlertBody(rawBody, hasCorroboration, "tr")
    : rawBody;
  const cleanSource = isTrafficVerificationAlertSource(row.source)
    ? formatAlertSourceLabel(row.source, "tr")
    : String(row.source ?? "Sistem");

  return {
    id: `evt_${row.id ?? fallbackId}`,
    type,
    severity: normalizeAlertSeverity(row.severity),
    title,
    body: sanitizedBody,
    source: cleanSource,
    timestamp: String(row.created_at ?? new Date().toISOString()),
    district: district || undefined,
    sourceUrl,
    hasCorroboration: isTrafficAlert ? hasCorroboration : undefined,
    lat: rawLat !== undefined && Number.isFinite(rawLat) ? rawLat : undefined,
    lon: rawLon !== undefined && Number.isFinite(rawLon) ? rawLon : undefined,
  };
}

export function useRealtimeAlerts(options: UseRealtimeAlertsOptions = {}) {
  const { minSeverity = "high", maxAlerts = 50, onCritical } = options;
  const queryClient = useQueryClient();
  const queryClientRef = useRef(queryClient);
  queryClientRef.current = queryClient;

  const [alerts, setAlerts] = useState<RealtimeAlert[]>([]);
  const [isConnected, setIsConnected] = useState(false);
  const notifiedKeysRef = useRef<Set<string>>(new Set());
  const { addCitizenAlert } = useMonitorStore(selectCitizenAlerts);

  const shouldSuppressAlert = useCallback((alert: RealtimeAlert): boolean => {
    // Suppress spike scanner telemetry jargon
    if (isSpikeScannerTelemetry(alert.title, alert.body, alert.source)) {
      return true;
    }
    
    // Suppress low-volume uncorroborated social spikes
    if (alert.type === "social" && !hasGenuineCorroboration(alert)) {
      // Check if it's a low-volume spike (we can't know exact volume here, but we can check for corroboration)
      // Only allow if it has genuine corroboration or is from official source
      return true;
    }
    
    // Suppress traffic alerts without corroboration that are just density noise
    if (alert.type === "transport" && !hasGenuineCorroboration(alert)) {
      // Allow if it's a verified incident (accident, road closure) - checked via body text
      const incidentKeywords = /kaza|çarpış|zincirleme|can kaybı|yaralı|devril|takla|kapan|kapalı|heyelan|göçük|çökme|su baskını|patlama|yangın|barikat|yol kapal|sel/i;
      if (!incidentKeywords.test(`${alert.title} ${alert.body}`)) {
        return true; // Suppress unverified density noise
      }
    }
    
    return false;
  }, []);

  // Deduplicated React Query v5 read for recent alert_events
  const { data: historyRows } = useAlertEventsQuery({ limit: 20 });

  const addAlert = useCallback(
    (alert: RealtimeAlert) => {
      const safeSeverity = normalizeAlertSeverity(alert?.severity);
      const safeType = normalizeAlertType(alert?.type);
      const normalizedMin = normalizeAlertSeverity(minSeverity);
      const alertRank = SEVERITY_ORDER[safeSeverity] ?? SEVERITY_ORDER.info;
      const minRank = SEVERITY_ORDER[normalizedMin] ?? SEVERITY_ORDER.high;
      if (alertRank < minRank) return;

      const isTrafficAlert =
        safeType === "transport" || isTrafficVerificationAlertSource(alert?.source);
      const cleanSource = isTrafficVerificationAlertSource(alert?.source)
        ? formatAlertSourceLabel(alert?.source, "tr")
        : String(alert?.source ?? "Sistem");
      const safeBody = isTrafficAlert
        ? sanitizeTrafficAlertBody(alert?.body ?? "", Boolean(alert?.hasCorroboration), "tr")
        : String(alert?.body ?? "");

      // Humanize earthquake alerts
      let humanizedTitle = String(alert?.title ?? "Uyarı");
      if (safeType === "earthquake") {
        humanizedTitle = humanizeEarthquakeAlert(alert.title, alert.body, alert.metadata as Record<string, unknown>);
      }

      const safeAlert: RealtimeAlert = {
        ...alert,
        id: String(alert?.id || `alert_${Date.now()}`),
        type: safeType,
        severity: safeSeverity,
        title: humanizedTitle,
        body: safeBody,
        source: cleanSource,
        timestamp: String(alert?.timestamp ?? new Date().toISOString()),
        district:
          alert?.district ||
          extractAlertDistrict({ title: alert?.title, body: safeBody }) ||
          undefined,
        sourceUrl: normalizeAlertSourceUrl(alert?.sourceUrl) || undefined,
      };

      // Suppress jargon and unverified noise
      if (shouldSuppressAlert(safeAlert)) {
        return;
      }

      const incomingKey = getAlertDedupeKey(safeAlert);

      setAlerts((prev) => {
        const deduped = prev.filter(
          (a) => a.id !== safeAlert.id && getAlertDedupeKey(a) !== incomingKey
        );
        return [safeAlert, ...deduped].slice(0, maxAlerts);
      });

      // Push to Notification Center for citizen-facing alerts
      if (alertRank >= SEVERITY_ORDER.medium) {
        addCitizenAlert({
          message: safeAlert.title,
          severity: safeSeverity === "critical" ? "critical" : safeSeverity === "high" ? "warning" : "info",
          timestamp: Date.parse(safeAlert.timestamp) || Date.now(),
          sourceLabel: safeAlert.source,
          sourceUrl: safeAlert.sourceUrl,
        });
      }

      if (safeSeverity === "critical" && !notifiedKeysRef.current.has(incomingKey)) {
        notifiedKeysRef.current.add(incomingKey);
        onCritical?.(safeAlert);
      }
    },
    [minSeverity, maxAlerts, onCritical, shouldSuppressAlert, addCitizenAlert]
  );

  const addAlertRef = useRef(addAlert);
  addAlertRef.current = addAlert;

  const dismissAlert = useCallback((id: string) => {
    // Kapatılan uyarılar localStorage'da kalıcı — yenilemede geri gelmez
    try {
      const dismissed = readDismissedAlertIds();
      localStorage.setItem(
        "rta_dismissed",
        JSON.stringify([...new Set([...dismissed, id])].slice(-200))
      );
    } catch {
      /* storage doluysa sessiz geç */
    }
    setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, dismissed: true } : a)));
  }, []);

  const clearDismissed = useCallback(() => {
    setAlerts((prev) => prev.filter((a) => !a.dismissed));
  }, []);

  // Hydrate alerts from shared React Query `alert_events` history
  useEffect(() => {
    if (!Array.isArray(historyRows) || historyRows.length === 0) return;
    const dismissed = readDismissedAlertIds();
    historyRows.forEach((rawRow, idx) => {
      try {
        if (!rawRow || typeof rawRow !== "object") return;
        const alertId = `evt_${rawRow.id ?? idx}`;
        if (dismissed.includes(alertId)) return;
        addAlertRef.current(toSafeRealtimeAlert(rawRow, String(idx)));
      } catch {
        /* bozuk satırı sessizce atla */
      }
    });
  }, [historyRows]);

  useEffect(() => {
    if (!isSupabaseClientConfigured) return;

    // Tekil singleton kanal üzerinden dinle; state değişiminde yeni soket join yapılmaz.
    const unsubAlertEvents = subscribeToRealtimeTable("alert_events", (payload) => {
      try {
        const row = (payload?.new ?? {}) as Record<string, unknown>;
        if (!row || typeof row !== "object") return;
        if (row.source === "Demo Veri") return; // demo uyarılar gerçek akışı kirletmez
        addAlertRef.current(toSafeRealtimeAlert(row, String(Date.now())));
        queryClientRef.current.setQueryData<Array<Record<string, unknown>>>(
          dashboardQueryKeys.alertEvents(20),
          (prev) => {
            if (!Array.isArray(prev)) return [row];
            const rowId = row.id != null ? String(row.id) : null;
            const filtered = rowId
              ? prev.filter((item) => String(item.id ?? "") !== rowId)
              : prev;
            return [row, ...filtered].slice(0, 20);
          }
        );
      } catch {
        /* bozuk payload'ı sessizce atla */
      }
    });

    const unsubSocialPosts = subscribeToRealtimeTable("social_posts", (payload) => {
      try {
        const row = (payload?.new ?? {}) as Record<string, unknown>;
        if (!row || typeof row !== "object") return;
        if (normalizeKey(row.sentiment) !== "negative") return;
        
        // Only push negative social posts if they have corroboration or are significant
        const content = String(row.content ?? "");
        const hasKeywords = /deprem|yangın|sel|kaza|açil|kriz|tehlike|risk|uyarı/i.test(content);
        if (!hasKeywords) return; // Suppress generic negative sentiment without crisis keywords
        
        addAlertRef.current({
          id: `social_${row.id ?? Date.now()}`,
          type: "social",
          severity: "high",
          title: String(row.author ? `${row.author} — Sosyal Medya Bildirimi` : "Sosyal Medya Uyarısı"),
          body: content,
          source: String(row.platform ? `Sosyal (${row.platform})` : "Sosyal Medya"),
          timestamp: String(row.published_at ?? row.created_at ?? new Date().toISOString()),
        });
      } catch {
        /* bozuk payload'ı sessizce atla */
      }
    });

    const unsubQuakeBroadcast = subscribeToRealtimeBroadcast("earthquake_alert", ({ payload }) => {
      try {
        const p = payload ?? {};
        addAlertRef.current({
          id: `eq_${p.eventId ?? Date.now()}`,
          type: "earthquake",
          severity: Number(p.magnitude) >= 5 ? "critical" : "high",
          title: `M${p.magnitude ?? "?"} Deprem — ${p.location ?? "Muğla"}`,
          body: `Derinlik: ${p.depth ?? "?"}km`,
          source: "AFAD / USGS",
          timestamp: String(p.time ?? new Date().toISOString()),
          lat: Number.isFinite(Number(p.lat)) ? Number(p.lat) : undefined,
          lon: Number.isFinite(Number(p.lon)) ? Number(p.lon) : undefined,
        });
      } catch {
        /* sessiz geç */
      }
    });

    const unsubFireBroadcast = subscribeToRealtimeBroadcast("fire_alert", ({ payload }) => {
      try {
        const p = payload ?? {};
        addAlertRef.current({
          id: `fire_${p.id ?? Date.now()}`,
          type: "fire",
          severity: normalizeKey(p.level) === "extreme" ? "critical" : "high",
          title: `Yangın Uyarısı — ${p.district ?? "Muğla"}`,
          body: String(p.message ?? ""),
          source: "OGM / Orman Genel Müdürlüğü",
          timestamp: String(p.timestamp ?? new Date().toISOString()),
        });
      } catch {
        /* sessiz geç */
      }
    });

    const unsubStatus = subscribeToRealtimeStatus(setIsConnected);

    return () => {
      unsubAlertEvents();
      unsubSocialPosts();
      unsubQuakeBroadcast();
      unsubFireBroadcast();
      unsubStatus();
      setIsConnected(false);
    };
  }, []);

  const activeAlerts = alerts.filter((a) => !a.dismissed);
  return {
    alerts: activeAlerts,
    allAlerts: alerts,
    isConnected,
    dismissAlert,
    clearDismissed,
    criticalCount: activeAlerts.filter((a) => a.severity === "critical").length,
  };
}