// src/components/investigation/LiveCivicGraph.tsx
// Layer 3 — "Canlı İlişki Ağı": PR #108'in `civic_entities` /
// `civic_entity_relations` tablolarından okunan, SVG tabanlı interaktif
// ilişki grafiği.
//
// İlkeler:
// - Sahte/DEMO düğüm üretilmez; veri yoksa dürüst boş durum gösterilir.
// - Her düğüm/ilişki tıklanınca kanıt paneli açılır; kanıt linki yalnızca
//   http/https ise tıklanabilir (javascript:, data: vb. render edilmez).
// - `Takip Et` / `Yoksay` yalnızca admin (canMutate) görünürdür; analyst
//   salt-okunurdur.
// - Admin-only review actions remain isolated from the read-only network view.

import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ExternalLink,
  Loader2,
  Network,
  RefreshCw,
  ShieldAlert,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/useAuth";
import { useCivicGraph } from "@/hooks/useCivicGraph";
import { stripRepeatedTitleHalf } from "@/lib/muglaRelevance";
import {
  CIVIC_ENTITY_TYPES,
  CIVIC_RELATION_TYPES,
  CIVIC_TONES,
  EMPTY_CIVIC_GRAPH_FILTERS,
  ENTITY_TYPE_COLORS,
  ENTITY_TYPE_DESCRIPTIONS,
  ENTITY_TYPE_LABELS,
  ENTITY_TYPE_SHORT_LABELS,
  ENTITY_STATUS_LABELS,
  RELATION_TYPE_COLORS,
  RELATION_TYPE_LABELS,
  TONE_DASHES,
  TONE_LABELS,
  filterCivicGraph,
  formatCivicDate,
  getDistinctEvidenceCount,
  getIncidentRelations,
  getLinkedActors,
  isSafeHttpUrl,
  isSuggestedForTracking,
  type CivicEntityType,
  type CivicEntity,
  type CivicGraphFilters,
  type CivicRelation,
  type CivicRelationType,
  type CivicTone,
} from "@/lib/civicGraphApi";
import type { CivicGraphQueryClient } from "@/lib/civicGraphApi";

export interface LiveCivicGraphProps {
  /** Testler için enjekte edilebilir Supabase Reader. Varsayılan gerçek client. */
  client?: CivicGraphQueryClient;
  /** Admin-only mutasyon kapısı. Varsayılan auth rolü `admin`. */
  canMutate?: boolean;
  initialMode?: "network" | "queue";
  className?: string;
}

const GRAPH_WIDTH = 900;
const GRAPH_HEIGHT = 560;

function truncate(label: string, max = 28): string {
  return label.length > max ? `${label.slice(0, max - 1)}…` : label;
}

function layoutEntities(
  entities: CivicEntity[],
  degreeMap: Map<string, number>
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();
  const count = entities.length;
  if (count === 0) return positions;
  if (count === 1) {
    positions.set(entities[0].id, { x: GRAPH_WIDTH / 2, y: GRAPH_HEIGHT / 2 });
    return positions;
  }

  const sorted = [...entities].sort(
    (a, b) =>
      (degreeMap.get(b.id) ?? 0) - (degreeMap.get(a.id) ?? 0) ||
      a.canonical_name.localeCompare(b.canonical_name, "tr")
  );

  if (count <= 14) {
    const radius = Math.min(220, 120 + count * 8);
    sorted.forEach((entity, index) => {
      const angle = (index / count) * Math.PI * 2 - Math.PI / 2;
      positions.set(entity.id, {
        x: GRAPH_WIDTH / 2 + radius * Math.cos(angle),
        y: GRAPH_HEIGHT / 2 + radius * Math.sin(angle),
      });
    });
    return positions;
  }

  const innerCount = Math.min(10, Math.max(6, Math.round(count * 0.28)));
  const inner = sorted.slice(0, innerCount);
  const outer = sorted.slice(innerCount);

  inner.forEach((entity, index) => {
    const angle = (index / inner.length) * Math.PI * 2 - Math.PI / 2;
    positions.set(entity.id, {
      x: GRAPH_WIDTH / 2 + 120 * Math.cos(angle),
      y: GRAPH_HEIGHT / 2 + 115 * Math.sin(angle),
    });
  });

  outer.forEach((entity, index) => {
    const angle = (index / outer.length) * Math.PI * 2 - Math.PI / 2 + Math.PI / outer.length;
    positions.set(entity.id, {
      x: GRAPH_WIDTH / 2 + 250 * Math.cos(angle),
      y: GRAPH_HEIGHT / 2 + 225 * Math.sin(angle),
    });
  });

  return positions;
}

function EntityShape({
  type,
  x,
  y,
  color,
  selected,
}: {
  type: CivicEntityType;
  x: number;
  y: number;
  color: string;
  selected: boolean;
}) {
  const style = {
    fill: color,
    stroke: selected ? "#ffffff" : "#020617",
    strokeWidth: selected ? 2.5 : 1.5,
  };
  switch (type) {
    case "person":
      return <circle cx={x} cy={y} r={17} {...style} />;
    case "institution":
      return <rect x={x - 16} y={y - 16} width={32} height={32} rx={5} {...style} />;
    case "association":
      return (
        <polygon
          points={`${x},${y - 18} ${x + 18},${y} ${x},${y + 18} ${x - 18},${y}`}
          {...style}
        />
      );
    case "company":
      return (
        <polygon
          points={`${x},${y - 18} ${x + 18},${y + 12} ${x - 18},${y + 12}`}
          {...style}
        />
      );
    case "project":
      return (
        <polygon
          points={`${x},${y - 18} ${x + 9},${y - 9} ${x + 18},${y} ${x + 9},${y + 9} ${x},${y + 18} ${x - 9},${y + 9} ${x - 18},${y} ${x - 9},${y - 9}`}
          {...style}
        />
      );
    case "platform":
      return (
        <polygon
          points={`${x},${y - 18} ${x + 12},${y - 12} ${x + 18},${y} ${x + 12},${y + 12} ${x},${y + 18} ${x - 12},${y + 12} ${x - 18},${y} ${x - 12},${y - 12}`}
          {...style}
        />
      );
    default:
      return <circle cx={x} cy={y} r={17} {...style} />;
  }
}

function EntitySwatch({ type }: { type: CivicEntityType }) {
  const color = ENTITY_TYPE_COLORS[type];
  const style = { fill: color, stroke: "#020617", strokeWidth: 1 };
  switch (type) {
    case "person":
      return <circle cx="10" cy="10" r="7" {...style} />;
    case "institution":
      return <rect x="4" y="4" width="12" height="12" rx="2" {...style} />;
    case "association":
      return <polygon points="10,3 17,10 10,17 3,10" {...style} />;
    case "company":
      return <polygon points="10,3 17,15 3,15" {...style} />;
    case "project":
      return <polygon points="10,2 16.5,6 16.5,14 10,18 3.5,14 3.5,6" {...style} />;
    case "platform":
      return <polygon points="10,2 15.5,6 15.5,14 10,18 4.5,14 4.5,6" {...style} />;
    default:
      return <circle cx="10" cy="10" r="7" {...style} />;
  }
}

interface BoundaryState {
  error: Error | null;
}

class CivicGraphBoundary extends React.Component<
  { children: React.ReactNode },
  BoundaryState
> {
  state: BoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): BoundaryState {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div
          data-testid="civic-boundary-error"
          role="alert"
          className="flex flex-col items-start gap-2 rounded-lg border border-rose-900/60 bg-rose-950/30 p-4 text-xs text-rose-200"
        >
          <p className="font-bold">Beklenmeyen bir hata oluştu ve ilişki ağı güncelleştirilemedi.</p>
          <Button type="button" size="sm" onClick={() => this.setState({ error: null })}>
            Tekrar dene
          </Button>
        </div>
      );
    }
    return this.props.children;
  }
}

export const LiveCivicGraph: React.FC<LiveCivicGraphProps> = ({
  client,
  canMutate: canMutateProp,
  initialMode = "network",
  className = "",
}) => {
  const auth = useAuth();
  const canMutate = canMutateProp ?? auth.isAdmin;
  const [mode, setMode] = useState<"network" | "queue">(initialMode);
  const [filters, setFilters] = useState<CivicGraphFilters>(EMPTY_CIVIC_GRAPH_FILTERS);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedRelationId, setSelectedRelationId] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);

  const {
    data,
    pendingReview,
    isLoading,
    error,
    mutatingId,
    retry,
    trackEntity,
    ignoreEntity,
  } = useCivicGraph({ client, canMutate });

  const { entities: visibleEntities, relations: visibleRelations } = useMemo(() => {
    if (!data) return { entities: [], relations: [] };
    return filterCivicGraph(data.entities, data.relations, filters);
  }, [data, filters]);

  const selectedNode = useMemo(
    () => visibleEntities.find((entity) => entity.id === selectedNodeId) ?? null,
    [visibleEntities, selectedNodeId]
  );
  const selectedRelation = useMemo(
    () => visibleRelations.find((relation) => relation.id === selectedRelationId) ?? null,
    [visibleRelations, selectedRelationId]
  );

  useEffect(() => {
    if (selectedNodeId && !visibleEntities.some((entity) => entity.id === selectedNodeId)) {
      setSelectedNodeId(null);
    }
    if (selectedRelationId && !visibleRelations.some((relation) => relation.id === selectedRelationId)) {
      setSelectedRelationId(null);
    }
  }, [selectedNodeId, selectedRelationId, visibleEntities, visibleRelations]);

  const effectiveMode: "network" | "queue" =
    mode === "queue" && canMutate ? "queue" : "network";

  const handleSelectNode = (entityId: string) => {
    setSelectedNodeId(entityId);
    setSelectedRelationId(null);
  };

  const handleSelectRelation = (relationId: string) => {
    setSelectedRelationId(relationId);
    setSelectedNodeId(null);
  };

  const handleStatus = async (
    entity: CivicEntity,
    status: "tracked" | "ignored"
  ) => {
    const result =
      status === "tracked"
        ? await trackEntity(entity.id)
        : await ignoreEntity(entity.id);
    if (result.ok) {
      setActionMessage(
        status === "tracked"
          ? `“${entity.canonical_name}” artık izleniyor.`
          : `“${entity.canonical_name}” yoksayıldı.`
      );
    } else {
      setActionMessage(`Güncellenemedi: ${result.error ?? "Bilinmeyen hata"}`);
    }
  };

  const clearFilters = () => {
    setFilters(EMPTY_CIVIC_GRAPH_FILTERS);
    setSelectedNodeId(null);
    setSelectedRelationId(null);
  };

  const hasFilters =
    filters.query.trim().length > 0 ||
    filters.entityTypes.length > 0 ||
    filters.relationTypes.length > 0 ||
    filters.tones.length > 0;

  const isEmpty = data !== null && (data.entities.length === 0 || data.relations.length === 0);
  const isFilteredEmpty =
    data !== null && !isEmpty && visibleEntities.length === 0 && visibleRelations.length === 0;

  return (
    <div
      data-testid="live-civic-graph"
      className={`space-y-3 ${className}`.trim()}
    >
      <CivicGraphBoundary>
        <div className="bg-[#0b0c14] border border-slate-800 rounded-xl p-3 sm:p-4 space-y-3 shadow-xl">
          {/* ── BAŞLIK / DURUM ── */}
          <div className="flex flex-col md:flex-row md:items-start md:justify-between gap-3">
            <div className="flex items-start gap-2">
              <Network className="w-5 h-5 text-emerald-400 mt-0.5 shrink-0" />
              <div>
                <h3 className="text-sm sm:text-base font-bold font-mono text-white">
                  Canlı İlişki Ağı
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Onaylı Muğla aktörleri ve haber/resmî kaynak kanıtlı ilişki kayıtları.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {data && (
                <span className="text-[10px] font-mono text-slate-400">
                  {data.entities.length} varlık · {data.relations.length} ilişki
                </span>
              )}
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={retry}
                disabled={isLoading}
                aria-label="Yeniden çek"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
                {isLoading ? "Çekiliyor…" : "Yeniden çek"}
              </Button>
            </div>
          </div>

          {actionMessage && (
            <div
              data-testid="civic-action-message"
              role="status"
              className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200"
            >
              {actionMessage}
            </div>
          )}

          {error && (
            <div
              data-testid="civic-error"
              role="alert"
              className="flex flex-col sm:flex-row sm:items-center gap-3 rounded-lg border border-rose-900/70 bg-rose-950/30 p-3 text-xs text-rose-200"
            >
              <div className="flex items-start gap-2 flex-1">
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <p>{error}</p>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={retry} disabled={isLoading}>
                <RefreshCw className="w-3.5 h-3.5" />
                Tekrar dene
              </Button>
            </div>
          )}

          {!error && isLoading && !data && (
            <div
              data-testid="civic-loading"
              className="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/40 p-4 text-xs text-slate-300"
            >
              <Loader2 className="w-4 h-4 animate-spin" />
              Veri yükleniyor…
            </div>
          )}

          {!error && !isLoading && (!data || isEmpty) && (
            <div
              data-testid="civic-empty"
              className="flex flex-col items-start gap-2 rounded-lg border border-slate-800 bg-slate-900/40 p-4 text-xs text-slate-300"
            >
              <Network className="w-5 h-5 text-slate-500" />
              <p className="font-medium">
                Henüz kanıtlı ilişki verisi oluşmadı — otonom ajan çalıştığında bu ağ
                otomatik dolacaktır.
              </p>
              <p className="text-[11px] text-slate-400">
                Bu ekran yalnızca veritabanındaki gerçek kayıtları gösterir; sahte veya
                demo düğüm üretilmez.
              </p>
            </div>
          )}

          {!error && data && !isEmpty && (
            <>
              {/* ── MOD / BÖLÜM SEÇİCİ ── */}
              <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Canlı ilişki ağı bölümleri">
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveMode === "network"}
                  data-testid="civic-mode-network"
                  onClick={() => setMode("network")}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                    effectiveMode === "network"
                      ? "bg-emerald-600 text-white"
                      : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                  }`}
                >
                  İlişki Ağı
                </button>
                {canMutate && (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={effectiveMode === "queue"}
                    data-testid="civic-mode-queue"
                    onClick={() => setMode("queue")}
                    className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer ${
                      effectiveMode === "queue"
                        ? "bg-amber-600 text-white"
                        : "bg-slate-800 text-slate-300 hover:bg-slate-700"
                    }`}
                  >
                    Onay Bekleyen
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-slate-400">
                <span>
                  Son güncelleme: {formatCivicDate(data.fetchedAt)}
                </span>
                {hasFilters && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      Filtreli görünüm: {visibleEntities.length} varlık ·{" "}
                      {visibleRelations.length} ilişki
                    </span>
                  </>
                )}
              </div>

              {effectiveMode === "queue" ? (
                <QueueView
                  items={pendingReview}
                  mutatingId={mutatingId}
                  onStatus={handleStatus}
                />
              ) : (
                <NetworkView
                  entities={visibleEntities}
                  relations={visibleRelations}
                  selectedNodeId={selectedNodeId}
                  selectedRelationId={selectedRelationId}
                  onSelectNode={handleSelectNode}
                  onSelectRelation={handleSelectRelation}
                  filters={filters}
                  onFiltersChange={setFilters}
                  onClearFilters={clearFilters}
                  hasFilters={hasFilters}
                  isFilteredEmpty={isFilteredEmpty}
                  selectedNode={selectedNode}
                  selectedRelation={selectedRelation}
                  onCloseSelection={() => {
                    setSelectedNodeId(null);
                    setSelectedRelationId(null);
                  }}
                />
              )}
            </>
          )}
        </div>
      </CivicGraphBoundary>
    </div>
  );
};

/* ── İlişki Ağı modu: filtreler, SVG grafik, kanıt paneli ── */

interface NetworkViewProps {
  entities: CivicEntity[];
  relations: CivicRelation[];
  selectedNodeId: string | null;
  selectedRelationId: string | null;
  onSelectNode: (entityId: string) => void;
  onSelectRelation: (relationId: string) => void;
  filters: CivicGraphFilters;
  onFiltersChange: (next: CivicGraphFilters) => void;
  onClearFilters: () => void;
  hasFilters: boolean;
  isFilteredEmpty: boolean;
  selectedNode: CivicEntity | null;
  selectedRelation: CivicRelation | null;
  onCloseSelection: () => void;
}

function NetworkView({
  entities,
  relations,
  selectedNodeId,
  selectedRelationId,
  onSelectNode,
  onSelectRelation,
  filters,
  onFiltersChange,
  onClearFilters,
  hasFilters,
  isFilteredEmpty,
  selectedNode,
  selectedRelation,
  onCloseSelection,
}: NetworkViewProps) {
  const [showIsolated, setShowIsolated] = useState(false);

  // Node degree (ilişki sayısı) — düşük dereceli düğümlerin etiketleri
  // gizlenerek grafik okunabilirliği artırılır. Seçili ve yüksek dereceli
  // düğümlerin etiketleri her zaman görünür.
  const degreeMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of relations) {
      map.set(r.source_entity_id, (map.get(r.source_entity_id) || 0) + 1);
      map.set(r.target_entity_id, (map.get(r.target_entity_id) || 0) + 1);
    }
    return map;
  }, [relations]);

  const hasTextOrTypeFilter =
    filters.query.trim().length > 0 || filters.entityTypes.length > 0;

  const { displayEntities, isolatedCount } = useMemo(() => {
    let isolated = 0;
    const connected: CivicEntity[] = [];
    for (const entity of entities) {
      if ((degreeMap.get(entity.id) ?? 0) > 0) {
        connected.push(entity);
      } else {
        isolated += 1;
      }
    }
    // Arama/tür filtresi aktifken veya kullanıcı izole düğümleri açtığında ya da
    // hiç bağlantılı düğüm yoksa tüm eşleşen düğümleri göster.
    if (showIsolated || hasTextOrTypeFilter || connected.length === 0) {
      return { displayEntities: entities, isolatedCount: isolated };
    }
    return { displayEntities: connected, isolatedCount: isolated };
  }, [entities, degreeMap, showIsolated, hasTextOrTypeFilter]);

  const entityMap = useMemo(
    () => new Map(displayEntities.map((entity) => [entity.id, entity])),
    [displayEntities]
  );

  const positions = useMemo(
    () => layoutEntities(displayEntities, degreeMap),
    [displayEntities, degreeMap]
  );

  const linkedActors = useMemo(() => {
    if (!selectedNode) return [];
    return getLinkedActors(selectedNode, entities, relations);
  }, [selectedNode, entities, relations]);

  const showLabel = (entity: CivicEntity) => {
    if (selectedNodeId === entity.id) return true;
    const degree = degreeMap.get(entity.id) || 0;
    if (displayEntities.length <= 16) return true;
    return degree >= 2;
  };

  const updateEntityTypes = (value: string) =>
    onFiltersChange({
      ...filters,
      entityTypes: value === "all" ? [] : [value as CivicEntityType],
    });
  const updateRelationTypes = (value: string) =>
    onFiltersChange({
      ...filters,
      relationTypes: value === "all" ? [] : [value as CivicRelationType],
    });
  const updateTones = (value: string) =>
    onFiltersChange({
      ...filters,
      tones: value === "all" ? [] : [value as CivicTone],
    });

  return (
    <div className="space-y-3">
      {/* ── FİLTRELER ── */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))] gap-2">
        <div className="flex flex-col gap-1">
          <label htmlFor="civic-search" className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            Ara
          </label>
          <input
            id="civic-search"
            type="search"
            value={filters.query}
            onChange={(event) =>
              onFiltersChange({ ...filters, query: event.target.value })
            }
            placeholder="Kişi, kurum, unvan…"
            className="h-8 w-full rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          />
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="civic-entity-type" className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            Varlık türü
          </label>
          <select
            id="civic-entity-type"
            value={filters.entityTypes[0] ?? "all"}
            onChange={(event) => updateEntityTypes(event.target.value)}
            className="h-8 w-full rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          >
            <option value="all">Tümü</option>
            {CIVIC_ENTITY_TYPES.map((type) => (
              <option key={type} value={type}>
                {ENTITY_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="civic-relation-type" className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            İlişki türü
          </label>
          <select
            id="civic-relation-type"
            value={filters.relationTypes[0] ?? "all"}
            onChange={(event) => updateRelationTypes(event.target.value)}
            className="h-8 w-full rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100 focus:border-emerald-500 focus:ring-emerald-500"
          >
            <option value="all">Tümü</option>
            {CIVIC_RELATION_TYPES.map((type) => (
              <option key={type} value={type}>
                {RELATION_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor="civic-tone" className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
            Ton
          </label>
          <select
            id="civic-tone"
            value={filters.tones[0] ?? "all"}
            onChange={(event) => updateTones(event.target.value)}
            className="h-8 w-full rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          >
            <option value="all">Tümü</option>
            {CIVIC_TONES.map((tone) => (
              <option key={tone} value={tone}>
                {TONE_LABELS[tone]}
              </option>
            ))}
          </select>
        </div>

        {(hasFilters || isolatedCount > 0) && (
          <div className="flex flex-wrap items-end gap-2 md:col-span-2 xl:col-span-4">
            {isolatedCount > 0 && !hasTextOrTypeFilter && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                data-testid="civic-toggle-isolated"
                onClick={() => setShowIsolated((prev) => !prev)}
                className="h-7 text-[10px] font-mono"
              >
                {showIsolated
                  ? `İzole aktörleri gizle (${isolatedCount})`
                  : `İzole aktörleri göster (${isolatedCount})`}
              </Button>
            )}
            {hasFilters && (
              <Button type="button" size="sm" variant="ghost" onClick={onClearFilters}>
                Filtreleri temizle
              </Button>
            )}
          </div>
        )}
      </div>

      {isFilteredEmpty ? (
        <div
          data-testid="civic-no-match"
          className="flex flex-col items-start gap-2 rounded-lg border border-slate-800 bg-slate-900/40 p-4 text-xs text-slate-300"
        >
          <p>Filtrelere uyan bir ilişki veya aktör bulunamadı.</p>
          <Button type="button" size="sm" variant="ghost" onClick={onClearFilters}>
            Filtreleri temizle
          </Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_340px] gap-3 items-start">
          {/* ── GRAFİK ── */}
          <div className="rounded-lg border border-slate-800 bg-[#07090f] p-2">
            <svg
              viewBox={`0 0 ${GRAPH_WIDTH} ${GRAPH_HEIGHT}`}
              role="group"
              aria-label="Aktör ve ilişki grafiği"
              className="w-full h-auto"
            >
              {relations.map((relation) => {
                const source = entityMap.get(relation.source_entity_id);
                const target = entityMap.get(relation.target_entity_id);
                if (!source || !target) return null;
                const sourcePos = positions.get(source.id);
                const targetPos = positions.get(target.id);
                if (!sourcePos || !targetPos) return null;
                const highlighted =
                  selectedRelationId === relation.id ||
                  (selectedNodeId !== null &&
                    (source.id === selectedNodeId || target.id === selectedNodeId));
                const dimmed =
                  (selectedNodeId !== null && !highlighted) ||
                  (selectedRelationId !== null && relation.id !== selectedRelationId);
                return (
                  <g
                    key={relation.id}
                    data-testid={`civic-edge-${relation.id}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${RELATION_TYPE_LABELS[relation.relation_type]}: ${source.canonical_name} → ${target.canonical_name}`}
                    onClick={() => onSelectRelation(relation.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelectRelation(relation.id);
                      }
                    }}
                    className="cursor-pointer focus-visible:outline-none"
                  >
                    <line
                      x1={sourcePos.x}
                      y1={sourcePos.y}
                      x2={targetPos.x}
                      y2={targetPos.y}
                      stroke={RELATION_TYPE_COLORS[relation.relation_type]}
                      strokeWidth={selectedRelationId === relation.id ? 3.5 : 2}
                      strokeDasharray={TONE_DASHES[relation.tone] || undefined}
                      opacity={dimmed ? 0.12 : highlighted ? 1 : 0.55}
                    />
                    <line
                      x1={sourcePos.x}
                      y1={sourcePos.y}
                      x2={targetPos.x}
                      y2={targetPos.y}
                      stroke="transparent"
                      strokeWidth={14}
                      style={{ pointerEvents: "stroke" }}
                    />
                  </g>
                );
              })}

              {displayEntities.map((entity) => {
                const position = positions.get(entity.id);
                if (!position) return null;
                const selected = selectedNodeId === entity.id;
                return (
                  <g
                    key={entity.id}
                    data-testid={`civic-node-${entity.id}`}
                    role="button"
                    tabIndex={0}
                    aria-label={`${entity.canonical_name} — ${ENTITY_TYPE_LABELS[entity.entity_type]}${
                      entity.title_role ? `, ${entity.title_role}` : ""
                    }`}
                    onClick={() => onSelectNode(entity.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelectNode(entity.id);
                      }
                    }}
                    className="cursor-pointer focus-visible:outline-none"
                  >
                    <EntityShape
                      type={entity.entity_type}
                      x={position.x}
                      y={position.y}
                      color={ENTITY_TYPE_COLORS[entity.entity_type]}
                      selected={selected}
                    />
                    {showLabel(entity) && (
                      <text
                        x={position.x}
                        y={position.y + 34}
                        textAnchor="middle"
                        fontSize={selected ? 11 : 10}
                        fontWeight={selected ? 700 : 400}
                        fill={selected ? "#ffffff" : "#cbd5e1"}
                        style={{ pointerEvents: "none" }}
                      >
                        {truncate(entity.canonical_name)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>

            {/* ── LEGEND (renk + şekil: renk tek başına ayrım değil) ── */}
            <div className="flex flex-wrap gap-x-3 gap-y-1 px-1 pb-1 text-[10px] font-mono text-slate-400">
              <span className="font-bold text-slate-300">Varlık:</span>
              {CIVIC_ENTITY_TYPES.map((type) => (
                <span key={type} className="inline-flex items-center gap-1">
                  <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
                    <EntitySwatch type={type} />
                  </svg>
                  {ENTITY_TYPE_SHORT_LABELS[type]}
                </span>
              ))}
              <span className="font-bold text-slate-300 ml-2">İlişki:</span>
              {CIVIC_RELATION_TYPES.map((type) => (
                <span key={type} className="inline-flex items-center gap-1">
                  <svg width="20" height="12" viewBox="0 0 24 12" aria-hidden="true">
                    <line
                      x1="1"
                      y1="6"
                      x2="23"
                      y2="6"
                      stroke={RELATION_TYPE_COLORS[type]}
                      strokeWidth="2.5"
                    />
                  </svg>
                  {RELATION_TYPE_LABELS[type]}
                </span>
              ))}
              <span className="w-full text-[9px] text-slate-500">
                Renk ve şekil birlikte kullanılır; düz çizgi Bilgi, kesikli çizgi
                Olumlu, noktalı çizgi Eleştiri / Şikâyet anlamına gelir.
              </span>
            </div>
          </div>

          {/* ── DETAY PANELİ ── */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 text-[11px]">
            {selectedNode && (
              <div data-testid="civic-node-detail" className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Badge variant="outline" className="mb-1">
                      {ENTITY_TYPE_LABELS[selectedNode.entity_type]}
                    </Badge>
                    <p className="font-mono font-bold text-white break-words">
                      {selectedNode.canonical_name}
                    </p>
                    {selectedNode.title_role && (
                      <p className="text-slate-400">{selectedNode.title_role}</p>
                    )}
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Detayı kapat"
                    onClick={onCloseSelection}
                  >
                    <X className="w-3.5 h-3.5" />
                  </Button>
                </div>

                <dl className="grid grid-cols-2 gap-1 rounded-md bg-slate-950/50 p-2 text-[10px] font-mono">
                  <div>
                    <dt className="text-slate-400">Durum</dt>
                    <dd className="text-slate-200">
                      {ENTITY_STATUS_LABELS[selectedNode.status]}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Kaynak sayısı</dt>
                    <dd className="text-slate-200">{selectedNode.distinct_source_count}</dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">İlişki sayısı</dt>
                    <dd className="text-slate-200">
                      {getIncidentRelations(selectedNode.id, relations).length}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Farklı kanıt</dt>
                    <dd className="text-slate-200">
                      {getDistinctEvidenceCount(selectedNode.id, relations)}
                    </dd>
                  </div>
                </dl>

                <p className="text-[10px] text-slate-400">
                  {ENTITY_TYPE_DESCRIPTIONS[selectedNode.entity_type]}
                </p>

                <div className="pt-1">
                  <a
                    href="/social-intel#protokol-istatistik"
                    className="inline-flex items-center gap-1 text-[10px] font-mono text-emerald-300 hover:underline"
                  >
                    Medya İstatistiklerinde Gör →
                  </a>
                </div>

                <div>
                  <p className="font-bold text-slate-300">
                    Bağlı aktörler ({linkedActors.length})
                  </p>
                  {linkedActors.length === 0 ? (
                    <p className="text-slate-400 mt-1">Bu varlığa bağlı ilişki yok.</p>
                  ) : (
                    <ul className="mt-1 space-y-1">
                      {linkedActors.map(({ entity, relation }) => (
                        <li key={entity.id}>
                          <button
                            type="button"
                            className="text-left text-slate-200 hover:text-emerald-300 hover:underline"
                            onClick={() => onSelectNode(entity.id)}
                          >
                            <span
                              style={{ color: ENTITY_TYPE_COLORS[entity.entity_type] }}
                              aria-hidden="true"
                            >
                              ●
                            </span>{" "}
                            {entity.canonical_name}
                            <span className="text-slate-400">
                              {" "}— {RELATION_TYPE_LABELS[relation.relation_type]} ·{" "}
                              {TONE_LABELS[relation.tone]}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {!selectedNode && selectedRelation && (
              <div data-testid="civic-edge-detail" className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <Badge variant="outline" className="mb-1">
                      {RELATION_TYPE_LABELS[selectedRelation.relation_type]}
                    </Badge>
                    <p className="font-mono font-bold text-white break-words">
                      {TONE_LABELS[selectedRelation.tone]}
                    </p>
                    <p className="text-slate-400 break-words">
                      {entityMap.get(selectedRelation.source_entity_id)?.canonical_name ??
                        entities.find((entity) => entity.id === selectedRelation.source_entity_id)
                          ?.canonical_name ??
                        "Bilinmeyen aktör"}{" "}
                      →{" "}
                      {entityMap.get(selectedRelation.target_entity_id)?.canonical_name ??
                        entities.find((entity) => entity.id === selectedRelation.target_entity_id)
                          ?.canonical_name ??
                        "Bilinmeyen aktör"}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Detayı kapat"
                    onClick={onCloseSelection}
                  >
                    <X className="w-3.5 h-3.5" />
                  </Button>
                </div>

                <dl className="grid grid-cols-2 gap-1 rounded-md bg-slate-950/50 p-2 text-[10px] font-mono">
                  <div>
                    <dt className="text-slate-400">Tarih</dt>
                    <dd className="text-slate-200">
                      {formatCivicDate(selectedRelation.observed_at)}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-400">Konu</dt>
                    <dd className="text-slate-200">
                      {selectedRelation.topic ?? "—"}
                    </dd>
                  </div>
                </dl>

                <div>
                  <p className="font-bold text-slate-300">Kanıt</p>
                  <p className="mt-1 text-slate-200">
                    {selectedRelation.evidence_title
                      ? stripRepeatedTitleHalf(selectedRelation.evidence_title)
                      : "Kanıt başlığı yok"}
                  </p>
                  <p className="text-slate-400">
                    Kaynak: {selectedRelation.evidence_source ?? "Belirtilmedi"}
                  </p>
                  {(() => {
                    const evidenceUrl = (selectedRelation.evidence_url ?? "").trim();
                    if (isSafeHttpUrl(evidenceUrl)) {
                      return (
                        <a
                          href={evidenceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-emerald-300 hover:underline break-all"
                        >
                          {evidenceUrl}
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      );
                    }
                    return (
                      <span
                        data-testid="civic-unsafe-url"
                        className="mt-1 block text-amber-300"
                      >
                        {evidenceUrl
                          ? `Güvenli bağlantı yok: ${evidenceUrl}`
                          : "Kanıt bağlantısı yok"}
                      </span>
                    );
                  })()}
                </div>
              </div>
            )}

            {!selectedNode && !selectedRelation && (
              <div className="flex flex-col items-start gap-1 text-slate-400">
                <p className="font-bold text-slate-300">Kanıt paneli</p>
                <p>Bir düğüm veya ilişki seçin.</p>
                <p className="text-[10px]">
                  Düğümde unvan, bağlı aktörler ve kanıt sayısı; ilişkide kanıt
                  başlığı, kaynağı, tarihi, tonu ve güvenli bağlantı görünür.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ── Onay bekleyen aktörler kuyruğu (admin only) ── */

interface QueueViewProps {
  items: CivicEntity[];
  mutatingId: string | null;
  onStatus: (entity: CivicEntity, status: "tracked" | "ignored") => void;
}

function QueueView({ items, mutatingId, onStatus }: QueueViewProps) {
  return (
    <div className="space-y-2" data-testid="civic-queue">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="font-mono font-bold text-white">Onay Bekleyen Yeni Aktörler</p>
          <p className="text-[10px] text-slate-400">
            Otonom ajanın keşfettiği, kanıtı var ama henüz izlenmeye alınmamış aktörler.
          </p>
        </div>
        <Badge variant="secondary">{items.length}</Badge>
      </div>

      {items.length === 0 ? (
        <p className="rounded-lg border border-slate-800 bg-slate-900/40 p-4 text-xs text-slate-400">
          Onay bekleyen yeni aktör yok.
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((entity) => {
            const suggested = isSuggestedForTracking(entity);
            const isMutating = mutatingId === entity.id;
            return (
              <li
                key={entity.id}
                data-testid={`civic-queue-${entity.id}`}
                className={`rounded-lg border p-3 text-[11px] ${
                  suggested
                    ? "border-amber-500/40 bg-amber-500/10"
                    : "border-slate-800 bg-slate-900/40"
                }`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    style={{ color: ENTITY_TYPE_COLORS[entity.entity_type] }}
                    aria-hidden="true"
                  >
                    ●
                  </span>
                  <span className="font-bold text-white">{stripRepeatedTitleHalf(entity.canonical_name)}</span>
                  <Badge variant="outline">
                    {ENTITY_TYPE_SHORT_LABELS[entity.entity_type]}
                  </Badge>
                  {entity.title_role && (
                    <span className="text-slate-400">{entity.title_role}</span>
                  )}
                  <span className="ml-auto rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-mono text-amber-300">
                    {entity.distinct_source_count} kaynak
                  </span>
                </div>

                {suggested && (
                  <p className="mt-1 text-[10px] font-bold text-amber-300">
                    ≥ 2 kaynak — takip önerisi
                  </p>
                )}

                <div className="mt-2 flex gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => onStatus(entity, "tracked")}
                    disabled={isMutating}
                  >
                    Takip Et
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onStatus(entity, "ignored")}
                    disabled={isMutating}
                  >
                    Yoksay
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}