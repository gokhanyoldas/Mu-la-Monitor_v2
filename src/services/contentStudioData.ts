// src/services/contentStudioData.ts
// İçerik Stüdyosu için canlı/kayıtlı kaynak okuma.
//
// Kaynaklar (yalnızca Supabase, ek ücretli API yok):
//   - alert_events (son 40)
//   - social_posts (son 60; doğrulama filtresi lib'te uygulanır)
//   - metric_update_proposals (status IN ('auto_approved','approved'), son 50)
//
// Hiçbir yerde sahte DEMO veri üretilmez; tabloya erişilemezse honest boş/error
// durumu döner. Muğla filtresi buildContentStudioSources içindedir.

import { supabase, isSupabaseClientConfigured } from "@/integrations/supabase/client";
import {
  isSupabaseRuntimeAvailable,
  markSupabaseUnavailableIfFatal,
} from "@/lib/supabase-runtime-guard";
import {
  buildContentStudioSources,
  type RawAlertEvent,
  type RawMetricProposal,
  type RawSocialPost,
  type StudioSource,
} from "@/lib/contentStudio";

const ALERT_COLUMNS = "id, type, severity, title, body, source, created_at";
const SOCIAL_COLUMNS =
  "id, platform, content, author, url, published_at, verification_status, verification_score";
const METRIC_COLUMNS =
  "id, metric_id, tab_key, proposed_value, previous_value, unit, period, source_name, source_url, evidence_excerpt, status, detected_at";

type StudioTable = "alert_events" | "social_posts" | "metric_update_proposals";

async function fetchRows<T>(
  table: StudioTable,
  columns: string,
  orderColumn: string,
  limit: number
): Promise<T[]> {
  try {
    const query = (supabase.from(table as any) as any)
      .select(columns)
      .order(orderColumn, { ascending: false })
      .limit(limit);
    const { data, error } = await query;

    if (error) {
      // Eksik tablo/rol hatası studio'yu tamamen kapatmasın; bu kaynak havuzdan düşer.
      console.warn(`[contentStudio] ${table} read failed:`, error.message);
      return [];
    }
    return Array.isArray(data) ? (data as T[]) : [];
  } catch (error) {
    console.warn(`[contentStudio] ${table} read threw:`, error);
    return [];
  }
}

export interface ContentStudioSourceResult {
  sources: StudioSource[];
  loadedAlerts: number;
  loadedSocialPosts: number;
  loadedMetricProposals: number;
  error: string | null;
}

/**
 * Üç kaynak havuzunu çeker, Muğla allowlist + doğrulama kurallarıyla süzüp
 * hazır kaynak listesi döner. Supabase yoksa boş dizi + error döner (uydurma yok).
 */
export async function fetchContentStudioSources(): Promise<ContentStudioSourceResult> {
  if (!isSupabaseRuntimeAvailable(isSupabaseClientConfigured)) {
    return {
      sources: [],
      loadedAlerts: 0,
      loadedSocialPosts: 0,
      loadedMetricProposals: 0,
      error: "Supabase istemcisi yapılandırılmış değil.",
    };
  }

  const [alerts, socialPosts, metricProposals] = await Promise.all([
    fetchRows<RawAlertEvent>("alert_events", ALERT_COLUMNS, "created_at", 40),
    fetchRows<RawSocialPost>("social_posts", SOCIAL_COLUMNS, "published_at", 60),
    fetchRows<RawMetricProposal>("metric_update_proposals", METRIC_COLUMNS, "detected_at", 50),
  ]);

  const sources = buildContentStudioSources({ alerts, socialPosts, metricProposals });

  return {
    sources,
    loadedAlerts: alerts.length,
    loadedSocialPosts: socialPosts.length,
    loadedMetricProposals: metricProposals.length,
    error: null,
  };
}