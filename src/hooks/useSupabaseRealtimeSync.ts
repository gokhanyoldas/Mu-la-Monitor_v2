// src/hooks/useSupabaseRealtimeSync.ts
// Sayfa yenilemesiz Supabase Realtime senkronizasyonu:
// Arka plan 7/24 işçisi (scripts/run-autonomous-agent.mjs) veya cron job'lar
// `public.social_keywords`, `public.social_posts`, `public.alert_events` veya
// `public.live_data_cache` tablolarına yeni kayıt yazdığında açık tarayıcı
// ekranı ek Gemini API kotası tüketmeden sessizce güncellenir.

import { useCallback, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { isSupabaseClientConfigured } from "@/integrations/supabase/client";
import { useOptionalUnifiedIntelligence } from "@/contexts/UnifiedIntelligenceContext";
import { subscribeToRealtimeTable } from "@/lib/supabase-realtime-singleton";
import type { LexiconLayer } from "@/services/livingLexiconService";
import {
  TOPIC_GROUNDING_QUERIES,
  writeLocalTopicCache,
  mergeDamIntelligence,
  mergeSecurityIntelligence,
  mergeEconomyIntelligence,
  mergeTourismIntelligence,
  mergeEnergyIntelligence,
  type SectorTopicKey,
  type TopicGroundingPayload,
} from "@/services/topicGroundingService";
import { useMonitorStore, parseMonitorDataRow } from "@/store/useMonitorStore";
import {
  aiSummariesQueryOptions,
  dashboardQueryKeys,
  districtsQueryOptions,
  liveDataCacheBootstrapQueryOptions,
  monitorDataQueryOptions,
  protocolChangesQueryOptions,
  protocolMembersQueryOptions,
  socialPostsQueryOptions,
  type LiveDataCacheRow,
} from "@/queries/dashboardQueries";

function mapCategoryToLexiconLayer(category?: string | null): LexiconLayer {
  const low = String(category || "").toLocaleLowerCase("tr-TR");
  if (low === "belediye" || low === "protokol") return "protocol_subtext";
  if (low === "altyapi" || low === "ulasim" || low === "cevre") return "micro_geo";
  return "field_jargon";
}

function isSectorTopicKey(value: string): value is SectorTopicKey {
  return value in TOPIC_GROUNDING_QUERIES;
}

export const REALTIME_SYNC_EVENT = "mugla-supabase-realtime-sync";

export function useSupabaseRealtimeSync(enabled = true) {
  const queryClient = useQueryClient();
  const queryClientRef = useRef(queryClient);
  queryClientRef.current = queryClient;
  const hub = useOptionalUnifiedIntelligence();
  const addLexiconTermRef = useRef(hub?.addLexiconTerm);
  addLexiconTermRef.current = hub?.addLexiconTerm;

  const shouldQuery = enabled && isSupabaseClientConfigured;

  // Paylaşımlı, tekilleştirilmiş React Query v5 çekirdek tablo sorguları
  const monitorDataQuery = useQuery({
    ...monitorDataQueryOptions(50),
    enabled: shouldQuery,
  });
  const districtsQuery = useQuery({
    ...districtsQueryOptions(),
    enabled: shouldQuery,
  });
  const protocolMembersQuery = useQuery({
    ...protocolMembersQueryOptions(100),
    enabled: shouldQuery,
  });
  const protocolChangesQuery = useQuery({
    ...protocolChangesQueryOptions(20),
    enabled: shouldQuery,
  });
  const aiSummariesQuery = useQuery({
    ...aiSummariesQueryOptions(6),
    enabled: shouldQuery,
  });
  const liveCacheQuery = useQuery({
    ...liveDataCacheBootstrapQueryOptions(30),
    enabled: shouldQuery,
  });
  const socialPostsQuery = useQuery({
    ...socialPostsQueryOptions(120),
    enabled: shouldQuery,
  });

  const applyLiveCacheRow = useCallback((row: LiveDataCacheRow) => {
    try {
      if (
        !row ||
        typeof row !== "object" ||
        typeof row.data_type !== "string" ||
        !row.data_type ||
        row.data == null
      ) {
        return;
      }

      if (row.data_type.startsWith("topic_grounding:")) {
        const topicKey = row.data_type.slice("topic_grounding:".length);
        if (isSectorTopicKey(topicKey) && typeof row.data === "object") {
          const topicPayload = row.data as TopicGroundingPayload;
          writeLocalTopicCache(topicKey, topicPayload);
          queryClientRef.current.setQueryData(["topic-grounding", topicKey], topicPayload);
          if (topicKey === "environment_dams" && Array.isArray(topicPayload.damUpdates)) {
            const merged = mergeDamIntelligence({ groundedUpdates: topicPayload.damUpdates });
            useMonitorStore.getState().setDamsSnapshot({
              records: merged.dams,
              avgOccupancy: merged.avgOccupancy,
              verifiedCount: merged.verifiedCount,
              hasVerifiedLiveData: merged.hasVerifiedLiveData,
              latestSourceSummary: merged.latestSourceSummary,
              latestMeasuredAt: merged.latestMeasuredAt,
              updatedAt: topicPayload.fetchedAt || row.fetched_at || new Date().toISOString(),
            });
          }
          if (topicKey === "transport_infra" && Array.isArray(topicPayload.transportIncidents)) {
            useMonitorStore
              .getState()
              .setTransportOverride(
                topicPayload.transportIncidents,
                topicPayload.fetchedAt || row.fetched_at || new Date().toISOString()
              );
          }
          if (topicKey === "energy_outages" && Array.isArray(topicPayload.energyOutages)) {
            const energy = mergeEnergyIntelligence({
              groundedOutages: topicPayload.energyOutages,
            });
            useMonitorStore
              .getState()
              .setEnergyOverride(
                energy,
                topicPayload.fetchedAt || row.fetched_at || new Date().toISOString()
              );
          }
          if (topicKey === "security_quakes" && Array.isArray(topicPayload.securityEvents)) {
            const sec = mergeSecurityIntelligence({
              groundedEvents: topicPayload.securityEvents,
            });
            if (sec.quakes.length > 0) {
              useMonitorStore.getState().setEarthquakes(
                sec.quakes.map((q) => ({
                  id: q.id,
                  magnitude: q.magnitude,
                  location: q.location,
                  depthKm: q.depthKm,
                  occurredAt: q.occurredAt,
                  url: q.sourceUrl,
                  sourceName: q.sourceName,
                })),
                topicPayload.fetchedAt || row.fetched_at || new Date().toISOString()
              );
            }
            useMonitorStore
              .getState()
              .setSecurityOverride(
                sec,
                topicPayload.fetchedAt || row.fetched_at || new Date().toISOString()
              );
          }
          if (topicKey === "tourism_occupancy" && topicPayload.tourismMetrics) {
            const tour = mergeTourismIntelligence({
              groundedTourism: topicPayload.tourismMetrics,
            });
            useMonitorStore
              .getState()
              .setTourismOverride(
                tour,
                topicPayload.fetchedAt || row.fetched_at || new Date().toISOString()
              );
          }
          if (topicKey === "economy_budget" && topicPayload.economyUpdates) {
            const eco = mergeEconomyIntelligence({
              groundedEconomy: topicPayload.economyUpdates,
            });
            useMonitorStore
              .getState()
              .setEconomyOverride(
                eco,
                topicPayload.fetchedAt || row.fetched_at || new Date().toISOString()
              );
          }
          if (topicKey === "protocol_activity" && Array.isArray(topicPayload.protocolActivities)) {
            useMonitorStore
              .getState()
              .setProtocolActivitiesOverride(
                topicPayload.protocolActivities,
                topicPayload.fetchedAt || row.fetched_at || new Date().toISOString()
              );
          }
        }
      } else {
        // row.data'ın yanına canlı kayıt bilgisi (fetched_at) ekle;
        // aksi halde Realtime güncellemesi payload'tan fetched_at'i
        // kaybedip "CANLI" (bayrak yok) gibi yanıltıcı gösterirdi.
        const mergedRow = { ...(row.data as object) } as Record<string, unknown>;
        if (row.fetched_at) mergedRow.fetched_at = row.fetched_at;
        queryClientRef.current.setQueriesData(
          { queryKey: ["live-data", row.data_type] },
          mergedRow
        );
        if (row.data_type === "earthquakes") {
          const sec = mergeSecurityIntelligence({ earthquakeCache: row.data });
          if (sec.quakes.length > 0) {
            useMonitorStore.getState().setEarthquakes(
              sec.quakes.map((q) => ({
                id: q.id,
                magnitude: q.magnitude,
                location: q.location,
                depthKm: q.depthKm,
                occurredAt: q.occurredAt,
                url: q.sourceUrl,
                sourceName: q.sourceName,
              })),
              row.fetched_at || new Date().toISOString()
            );
          }
          useMonitorStore
            .getState()
            .setSecurityOverride(sec, row.fetched_at || new Date().toISOString());
        } else if (row.data_type === "dams") {
          const merged = mergeDamIntelligence({ cacheData: row.data });
          useMonitorStore.getState().setDamsSnapshot({
            records: merged.dams,
            avgOccupancy: merged.avgOccupancy,
            verifiedCount: merged.verifiedCount,
            hasVerifiedLiveData: merged.hasVerifiedLiveData,
            latestSourceSummary: merged.latestSourceSummary,
            latestMeasuredAt: merged.latestMeasuredAt,
            updatedAt: row.fetched_at || new Date().toISOString(),
          });
        } else if (row.data_type === "economy") {
          const eco = mergeEconomyIntelligence({ economyCache: row.data });
          useMonitorStore
            .getState()
            .setEconomyOverride(eco, row.fetched_at || new Date().toISOString());
        } else if (row.data_type === "tourism") {
          const tour = mergeTourismIntelligence({ tourismCache: row.data });
          useMonitorStore
            .getState()
            .setTourismOverride(tour, row.fetched_at || new Date().toISOString());
        } else if (row.data_type === "energy") {
          const energy = mergeEnergyIntelligence({ energyCache: row.data });
          useMonitorStore
            .getState()
            .setEnergyOverride(energy, row.fetched_at || new Date().toISOString());
        }
      }
      useMonitorStore.getState().touchLastSynced(row.fetched_at || new Date().toISOString());
    } catch (err) {
      console.warn("[RealtimeSync] live_data_cache satırı işlenemedi:", row?.data_type, err);
    }
  }, []);

  // Hydrate Zustand store from deduplicated React Query caches
  useEffect(() => {
    const rows = monitorDataQuery.data;
    if (!Array.isArray(rows) || rows.length === 0) return;
    try {
      const seenTabKeys = new Set<string>();
      const tabRows = [];
      for (const raw of rows) {
        try {
          if (!raw || typeof raw !== "object") continue;
          const parsed = parseMonitorDataRow(raw as Record<string, unknown>);
          if (!parsed || seenTabKeys.has(parsed.tabKey)) continue;
          seenTabKeys.add(parsed.tabKey);
          tabRows.push(parsed);
        } catch {
          // Hatalı monitor_data satırını atla
        }
      }
      if (tabRows.length > 0) {
        useMonitorStore.getState().setMonitorTabs(tabRows);
      }
    } catch (err) {
      console.warn("[RealtimeSync] monitor_data yüklenemedi:", err);
    }
  }, [monitorDataQuery.data]);

  useEffect(() => {
    const rows = districtsQuery.data;
    if (!Array.isArray(rows) || rows.length === 0) return;
    useMonitorStore.getState().setDistrictsRegistry(rows);
  }, [districtsQuery.data]);

  useEffect(() => {
    const rows = protocolMembersQuery.data;
    if (!Array.isArray(rows) || rows.length === 0) return;
    useMonitorStore.getState().setProtocolMembers(rows);
  }, [protocolMembersQuery.data]);

  useEffect(() => {
    const rows = protocolChangesQuery.data;
    if (!Array.isArray(rows) || rows.length === 0) return;
    const store = useMonitorStore.getState();
    for (const row of rows) {
      try {
        if (!row || typeof row !== "object") continue;
        const titleMatch = String(row.unvan || "").trim();
        const newName = String(row.isim_new || "").trim();
        if (titleMatch && newName) {
          store.upsertProtocolRoleOverride({
            titleMatch,
            newName,
            sourceName: "Resmî Protokol Kaydı",
            updatedAt:
              typeof row.scraped_at === "string"
                ? row.scraped_at
                : new Date().toISOString(),
          });
        }
      } catch {
        // Hatalı protocol_changes satırını atla
      }
    }
  }, [protocolChangesQuery.data]);

  useEffect(() => {
    const rows = aiSummariesQuery.data;
    if (!Array.isArray(rows) || rows.length === 0) return;
    const store = useMonitorStore.getState();
    for (const row of rows) {
      store.upsertAiSummary(row);
    }
  }, [aiSummariesQuery.data]);

  useEffect(() => {
    const rows = liveCacheQuery.data;
    if (!Array.isArray(rows) || rows.length === 0) return;
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      applyLiveCacheRow(row);
    }
  }, [liveCacheQuery.data, applyLiveCacheRow]);

  useEffect(() => {
    const rows = socialPostsQuery.data;
    if (!Array.isArray(rows) || rows.length === 0) return;
    try {
      const posts = rows
        .filter(
          (r): r is NonNullable<typeof r> & { content: string } =>
            typeof r === "object" && r !== null && typeof r.content === "string" && Boolean(r.content)
        )
        .map((r) => ({
          id: String(r.id ?? `sp-${Math.random().toString(36).slice(2)}`),
          platform: String(r.platform ?? "news"),
          content: String(r.content),
          sentiment: String(r.sentiment ?? "neutral"),
          districtName:
            typeof r.district === "string" && r.district.trim()
              ? r.district
              : typeof r.region === "string"
                ? r.region
                : undefined,
          author: typeof r.author === "string" ? r.author : undefined,
          url: typeof r.url === "string" ? r.url : undefined,
          publishedAt:
            typeof r.published_at === "string" && r.published_at
              ? r.published_at
              : new Date().toISOString(),
        }));
      if (posts.length > 0) {
        const store = useMonitorStore.getState();
        const posCount = posts.filter((p) => p.sentiment.toLowerCase() === "positive").length;
        const negCount = posts.filter((p) => p.sentiment.toLowerCase() === "negative").length;
        store.setSocialFeed({
          items: posts,
          totalMentions: Math.max(posts.length, store.socialFeed.totalMentions),
          positiveRatio: Math.round((posCount / posts.length) * 100),
          negativeRatio: Math.round((negCount / posts.length) * 100),
          lastUpdatedAt: posts[0]?.publishedAt || new Date().toISOString(),
        });
      }
    } catch (err) {
      console.warn("[RealtimeSync] social_posts yüklenemedi:", err);
    }
  }, [socialPostsQuery.data]);

  // Tekil singleton kanal üzerinden Realtime olaylarını dinle ve React Query cache'ini güncelle
  useEffect(() => {
    if (!enabled || !isSupabaseClientConfigured) return;

    const unsubscribers: Array<() => void> = [];

    // 1. Yeni takip kelimeleri (public.social_keywords) -> LivingLexicon + cache anında güncellenir
    unsubscribers.push(
      subscribeToRealtimeTable("social_keywords", (payload) => {
        const row = payload.new as
          | { keyword?: string; category?: string; region?: string; is_active?: boolean }
          | undefined;
        if (row?.keyword && row.is_active !== false && addLexiconTermRef.current) {
          addLexiconTermRef.current(
            row.keyword.trim(),
            mapCategoryToLexiconLayer(row.category),
            row.region || undefined
          );
        }
        queryClientRef.current.invalidateQueries({ queryKey: ["social-keywords"] });
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent(REALTIME_SYNC_EVENT, {
              detail: { table: "social_keywords", eventType: payload.eventType },
            })
          );
        }
      })
    );

    // 2. Yeni sosyal/haber kayıtları (public.social_posts) -> Sosyal & Baraj basın önbelleği sessizce yenilenir
    unsubscribers.push(
      subscribeToRealtimeTable("social_posts", (payload) => {
        const row = payload.new as
          | {
              id?: string;
              platform?: string;
              content?: string;
              sentiment?: string;
              region?: string;
              author?: string;
              url?: string;
              published_at?: string;
            }
          | undefined;
        if (row?.content) {
          useMonitorStore.getState().prependSocialPost({
            id: String(row.id || `rt-${Date.now()}`),
            platform: String(row.platform || "news"),
            content: String(row.content),
            sentiment: String(row.sentiment || "neutral"),
            districtName: row.region || undefined,
            author: row.author || undefined,
            url: row.url || undefined,
            publishedAt: row.published_at || new Date().toISOString(),
          });
        }
        queryClientRef.current.invalidateQueries({ queryKey: dashboardQueryKeys.socialPostsAll });
        queryClientRef.current.invalidateQueries({ queryKey: ["social-intel"] });
        queryClientRef.current.invalidateQueries({ queryKey: ["dam-press-observations"] });
        queryClientRef.current.invalidateQueries({ queryKey: ["district-pulse"] });
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent(REALTIME_SYNC_EVENT, {
              detail: { table: "social_posts", eventType: payload.eventType },
            })
          );
        }
      })
    );

    // 3. Yeni kritik olay/uyarı kayıtları (public.alert_events)
    unsubscribers.push(
      subscribeToRealtimeTable("alert_events", (payload) => {
        const row = payload.new as Record<string, unknown> | undefined;
        if (row && typeof row === "object" && row.source !== "Demo Veri") {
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
        }
        queryClientRef.current.invalidateQueries({ queryKey: dashboardQueryKeys.alertEventsAll });
        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent(REALTIME_SYNC_EVENT, {
              detail: { table: "alert_events", eventType: payload.eventType },
            })
          );
        }
      })
    );

    // 4. Canlı veri & konu tarama önbelleği (public.live_data_cache) -> sıfır ek Gemini çağrısıyla UI güncellenir
    unsubscribers.push(
      subscribeToRealtimeTable("live_data_cache", (payload) => {
        const row = payload.new as LiveDataCacheRow | undefined;
        if (!row?.data_type || row.data == null) return;
        applyLiveCacheRow(row);

        if (typeof window !== "undefined") {
          window.dispatchEvent(
            new CustomEvent(REALTIME_SYNC_EVENT, {
              detail: {
                table: "live_data_cache",
                dataType: row.data_type,
                eventType: payload.eventType,
              },
            })
          );
        }
      })
    );

    // 5. Protokol değişiklikleri (public.protocol_changes) -> Aktif protokol listesi canlı güncellenir
    unsubscribers.push(
      subscribeToRealtimeTable("protocol_changes", (payload) => {
        const row = payload.new as
          | {
              title?: string;
              unvan?: string;
              isim_new?: string;
              new_name?: string;
              isim?: string;
              scraped_at?: string;
              created_at?: string;
            }
          | undefined;
        const titleMatch = row?.title || row?.unvan || "";
        const newName = row?.isim_new || row?.new_name || row?.isim || "";
        if (titleMatch && newName) {
          useMonitorStore.getState().upsertProtocolRoleOverride({
            titleMatch,
            newName,
            sourceName: "Resmî Protokol Kaydı",
            updatedAt: row?.scraped_at || row?.created_at || new Date().toISOString(),
          });
        }
        queryClientRef.current.invalidateQueries({ queryKey: dashboardQueryKeys.protocolMembersAll });
      })
    );

    // 6. 11 ana sekme metrikleri (public.monitor_data — content JSON veya düz metin)
    unsubscribers.push(
      subscribeToRealtimeTable("monitor_data", (payload) => {
        try {
          const rawRow = payload.new as Record<string, unknown> | undefined;
          const parsed = parseMonitorDataRow(rawRow);
          if (parsed) {
            useMonitorStore.getState().upsertMonitorTab(parsed);
          }
          if (rawRow && typeof rawRow === "object") {
            queryClientRef.current.setQueriesData<Array<Record<string, unknown>>>(
              { queryKey: dashboardQueryKeys.monitorDataAll },
              (prev) => (Array.isArray(prev) ? [rawRow, ...prev].slice(0, 50) : [rawRow])
            );
          }
          queryClientRef.current.invalidateQueries({ queryKey: dashboardQueryKeys.monitorDataAll });
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent(REALTIME_SYNC_EVENT, {
                detail: {
                  table: "monitor_data",
                  tabKey: parsed?.tabKey || "",
                  eventType: payload.eventType,
                },
              })
            );
          }
        } catch (err) {
          console.warn("[RealtimeSync] monitor_data olayı işlenemedi:", err);
        }
      })
    );

    // 7. İlçeler (public.districts) ve Protokol üyeleri (public.protocol_members)
    unsubscribers.push(
      subscribeToRealtimeTable("districts", () => {
        queryClientRef.current.invalidateQueries({ queryKey: dashboardQueryKeys.districts() });
      })
    );

    unsubscribers.push(
      subscribeToRealtimeTable("protocol_members", (payload) => {
        const row = payload.new as
          | { isim?: string; unvan?: string; updated_at?: string }
          | undefined;
        if (row?.isim && row?.unvan) {
          useMonitorStore.getState().upsertProtocolRoleOverride({
            titleMatch: row.unvan,
            newName: row.isim,
            sourceName: "Supabase Protokol Kaydı",
            updatedAt: row.updated_at || new Date().toISOString(),
          });
        }
        queryClientRef.current.invalidateQueries({ queryKey: dashboardQueryKeys.protocolMembersAll });
      })
    );

    // 8. Günlük özet & şehir nabzı (public.ai_summaries)
    unsubscribers.push(
      subscribeToRealtimeTable("ai_summaries", (payload) => {
        const row = payload.new as
          | { type?: string; date?: string; summary?: string; generated_at?: string }
          | undefined;
        if (row?.type && row?.summary) {
          useMonitorStore.getState().upsertAiSummary({
            type: row.type,
            date: row.date || "",
            summary: row.summary,
            generatedAt: row.generated_at || new Date().toISOString(),
          });
        }
        queryClientRef.current.invalidateQueries({ queryKey: dashboardQueryKeys.aiSummariesAll });
      })
    );

    return () => {
      for (const unsubscribe of unsubscribers) {
        unsubscribe();
      }
    };
  }, [enabled, applyLiveCacheRow]);
}
