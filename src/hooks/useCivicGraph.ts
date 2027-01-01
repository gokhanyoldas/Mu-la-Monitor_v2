// src/hooks/useCivicGraph.ts
// Layer 3 — canlı `civic_entities` / `civic_entity_relations` okuma ve
// admin-only durum güncellemeleri için veri katmani.
//
// - Okuma Supabase anon client'ı boyunca yapilir; RLS satir seviyesi
//   erisimi burada tekrar uygulanmaz, sadece RLS'e uyar.
// - Yazarlar yalnizca `canMutate` (admin) oldugunda gonderilir; RLS yine de
//   hizmet tarafinda `admin` / `service_role` diye kilitler.
// - Hata (tablo yok, ag hatasi, RLS reddi) tuketiciye Türkçe mesajla
//   yansitilir; sahte veri doldurulmaz.

import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import {
  fetchCivicGraph,
  updateCivicEntityStatus,
  type CivicEntity,
  type CivicGraphData,
  type CivicGraphQueryClient,
} from "@/lib/civicGraphApi";

export interface UseCivicGraphOptions {
  /** Varsayilan true. Misafir/erişimsiz bağlamda çağırıcı false verebilir. */
  enabled?: boolean;
  /** Testler/alternatif okuyucular için enjekte edilebilir client. */
  client?: CivicGraphQueryClient;
  /** Admin-only mutasyonlara izin (component'te useAuth.isAdmin). */
  canMutate?: boolean;
}

export interface CivicMutationResult {
  ok: boolean;
  error?: string;
}

export interface UseCivicGraphResult {
  data: CivicGraphData | null;
  pendingReview: CivicEntity[];
  isLoading: boolean;
  error: string | null;
  canMutate: boolean;
  mutatingId: string | null;
  retry: () => void;
  trackEntity: (entityId: string) => Promise<CivicMutationResult>;
  ignoreEntity: (entityId: string) => Promise<CivicMutationResult>;
}

export function useCivicGraph({
  enabled = true,
  client: injectedClient,
  canMutate = false,
}: UseCivicGraphOptions = {}): UseCivicGraphResult {
  const client = useMemo<CivicGraphQueryClient>(
    () => injectedClient ?? (supabase as unknown as CivicGraphQueryClient),
    [injectedClient]
  );

  const [data, setData] = useState<CivicGraphData | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mutatingId, setMutatingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!enabled) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    try {
      const next = await fetchCivicGraph(client);
      setData(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bilinmeyen bir hata oluştu.");
    } finally {
      setIsLoading(false);
    }
  }, [client, enabled]);

  useEffect(() => {
    void load();
  }, [load]);

  const applyStatus = useCallback(
    async (entityId: string, status: "tracked" | "ignored"): Promise<CivicMutationResult> => {
      if (!canMutate) {
        return { ok: false, error: "Bu işlem için yeterli yetki yok." };
      }
      setMutatingId(entityId);
      try {
        const result = await updateCivicEntityStatus(client, entityId, status);
        if (result.error) {
          return { ok: false, error: result.error };
        }
        setData((previous) =>
          previous
            ? {
                ...previous,
                entities: previous.entities.map((entity) =>
                  entity.id === entityId ? { ...entity, status } : entity
                ),
              }
            : previous
        );
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : "Bilinmeyen bir hata oluştu.",
        };
      } finally {
        setMutatingId(null);
      }
    },
    [canMutate, client]
  );

  const trackEntity = useCallback(
    (entityId: string) => applyStatus(entityId, "tracked"),
    [applyStatus]
  );

  const ignoreEntity = useCallback(
    (entityId: string) => applyStatus(entityId, "ignored"),
    [applyStatus]
  );

  const pendingReview = useMemo(
    () =>
      data
        ? data.entities
            .filter((entity) => entity.status === "pending_review")
            .sort((a, b) => {
              if (b.distinct_source_count !== a.distinct_source_count) {
                return b.distinct_source_count - a.distinct_source_count;
              }
              return b.last_seen_at.localeCompare(a.last_seen_at);
            })
        : [],
    [data]
  );

  return {
    data,
    pendingReview,
    isLoading,
    error,
    canMutate,
    mutatingId,
    retry: load,
    trackEntity,
    ignoreEntity,
  };
}