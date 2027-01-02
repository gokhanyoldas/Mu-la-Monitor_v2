// src/lib/civicGraphApi.ts
// Layer 3 — Civic Knowledge Graph (PR #108 tabloları) için saf yardımcılar ve
// Supabase okuma/yazma arayüzü.
//
// Güvenlik ilkesleri:
// - RLS hem SELECT hem yazmayı kısıtlar; bu katman ek olarak http/https dışı
//   URL'leri asla bağlanabilir link olarak oluşturmaz.
// - Sahte/DEMO düğüm üretilmez; boş durum dürüst biçimde açıklanır.
// - Hiçbir secret/API anahtarı bu modülde tutulmaz.

export const CIVIC_ENTITY_TYPES = [
  "person",
  "institution",
  "association",
  "company",
  "project",
  "platform",
] as const;

export type CivicEntityType = (typeof CIVIC_ENTITY_TYPES)[number];

export const CIVIC_RELATION_TYPES = [
  "appointment",
  "meeting",
  "collaboration",
  "criticism",
  "lawsuit",
  "procurement",
  "statement",
  "mention",
] as const;

export type CivicRelationType = (typeof CIVIC_RELATION_TYPES)[number];

export const CIVIC_TONES = ["Bilgi", "Olumlu", "Eleştiri / Şikâyet"] as const;

export type CivicTone = (typeof CIVIC_TONES)[number];

export const CIVIC_ENTITY_STATUSES = ["core", "pending_review", "tracked", "ignored"] as const;

export type CivicEntityStatus = (typeof CIVIC_ENTITY_STATUSES)[number];

export interface CivicEntity {
  id: string;
  canonical_name: string;
  slug: string;
  entity_type: CivicEntityType;
  title_role: string | null;
  source_origin: "protocol_sync" | "watchlist" | "discovered";
  status: CivicEntityStatus;
  distinct_source_count: number;
  first_seen_at: string;
  last_seen_at: string;
  metadata: Record<string, unknown>;
}

export interface CivicRelation {
  id: string;
  source_entity_id: string;
  target_entity_id: string;
  relation_type: CivicRelationType;
  tone: CivicTone;
  topic: string | null;
  evidence_title: string | null;
  evidence_url: string;
  evidence_source: string | null;
  observed_at: string;
}

export interface CivicGraphData {
  entities: CivicEntity[];
  relations: CivicRelation[];
  fetchedAt: string;
}

export interface CivicGraphFilters {
  query: string;
  entityTypes: CivicEntityType[];
  relationTypes: CivicRelationType[];
  tones: CivicTone[];
}

export const EMPTY_CIVIC_GRAPH_FILTERS: CivicGraphFilters = {
  query: "",
  entityTypes: [],
  relationTypes: [],
  tones: [],
};

export const ENTITY_TYPE_LABELS: Record<CivicEntityType, string> = {
  person: "Kişi",
  institution: "Kurum",
  association: "Dernek / Birlik",
  company: "Şirket",
  project: "Proje / Tesis",
  platform: "Platform",
};

export const ENTITY_TYPE_SHORT_LABELS: Record<CivicEntityType, string> = {
  person: "Kişi",
  institution: "Kurum",
  association: "Dernek",
  company: "Şirket",
  project: "Proje",
  platform: "Platform",
};

export const RELATION_TYPE_LABELS: Record<CivicRelationType, string> = {
  appointment: "Atama",
  meeting: "Toplantı",
  collaboration: "İş Birliği",
  criticism: "Eleştiri",
  lawsuit: "Dava",
  procurement: "İhale / Alım",
  statement: "Açıklama",
  mention: "Anma",
};

export const TONE_LABELS: Record<CivicTone, string> = {
  Bilgi: "Bilgi",
  Olumlu: "Olumlu",
  "Eleştiri / Şikâyet": "Eleştiri / Şikâyet",
};

export const ENTITY_STATUS_LABELS: Record<CivicEntityStatus, string> = {
  core: "Çekirdek",
  pending_review: "Onay bekliyor",
  tracked: "İzleniyor",
  ignored: "Yoksayıldı",
};

// Okabe-Ito kablu renk paleti + şekil: renk tek başına ayrım değil.
export const ENTITY_TYPE_COLORS: Record<CivicEntityType, string> = {
  person: "#56B4E9",
  institution: "#009E73",
  association: "#CC79A7",
  company: "#E69F00",
  project: "#D55E00",
  platform: "#0072B2",
};

export const RELATION_TYPE_COLORS: Record<CivicRelationType, string> = {
  appointment: "#0072B2",
  meeting: "#009E73",
  collaboration: "#CC79A7",
  criticism: "#D55E00",
  lawsuit: "#E69F00",
  procurement: "#56B4E9",
  statement: "#F0E442",
  mention: "#9AA5B1",
};

export const TONE_DASHES: Record<CivicTone, string> = {
  Bilgi: "",
  Olumlu: "7 5",
  "Eleştiri / Şikâyet": "2 4",
};

export const ENTITY_TYPE_DESCRIPTIONS: Record<CivicEntityType, string> = {
  person: "Protokoldeki kişiler ve haberlerde anılan isimler",
  institution: "Belediye, valilik, müdürlük, üniversite ve benzeri kurumlar",
  association: "Birlik, dernek, platform ve federasyon gibi kuruluşlar",
  company: "Ltd. Şti., A.Ş., şirket ve yükleniciler",
  project: "Liman, tesis, yol/proje ve altyapı projeleri",
  platform: "Siber/veri platformları ve dijital araçlar",
};

function toStringValue(value: unknown): string {
  if (typeof value === "string") return value;
  if (value == null) return "";
  return String(value);
}

function toCount(value: unknown, fallback = 0): number {
  const parsed = typeof value === "number" ? value : Number.parseInt(String(value ?? ""), 10);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : fallback;
}

function isEntityType(value: unknown): value is CivicEntityType {
  return typeof value === "string" && (CIVIC_ENTITY_TYPES as readonly string[]).includes(value);
}

function isRelationType(value: unknown): value is CivicRelationType {
  return (
    typeof value === "string" &&
    (CIVIC_RELATION_TYPES as readonly string[]).includes(value)
  );
}

function isTone(value: unknown): value is CivicTone {
  return typeof value === "string" && (CIVIC_TONES as readonly string[]).includes(value);
}

function isStatus(value: unknown): value is CivicEntityStatus {
  return (
    typeof value === "string" &&
    (CIVIC_ENTITY_STATUSES as readonly string[]).includes(value)
  );
}

function isSourceOrigin(
  value: unknown
): value is CivicEntity["source_origin"] {
  return (
    value === "protocol_sync" || value === "watchlist" || value === "discovered"
  );
}

/** yalnızca http:/https: URL'leri güvenli kabul eder (javascript:, data: vb. reddedilir). */
export function isSafeHttpUrl(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  // Görünmez/kontrol karakterleri ve iç içe whitespace enjeksiyonlarını reddet.
  for (const character of trimmed) {
    const code = character.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function normalizeSearchText(value: unknown): string {
  return toStringValue(value)
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function normalizeCivicEntities(rows: unknown): CivicEntity[] {
  if (!Array.isArray(rows)) return [];
  const entities: CivicEntity[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    const id = toStringValue(record.id).trim();
    const canonicalName = toStringValue(record.canonical_name).trim();
    if (!id || !canonicalName) continue;
    if (!isEntityType(record.entity_type)) continue;
    entities.push({
      id,
      canonical_name: canonicalName,
      slug: toStringValue(record.slug) || canonicalName,
      entity_type: record.entity_type,
      title_role: toStringValue(record.title_role) || null,
      source_origin: isSourceOrigin(record.source_origin)
        ? record.source_origin
        : "watchlist",
      status: isStatus(record.status) ? record.status : "pending_review",
      distinct_source_count: toCount(record.distinct_source_count),
      first_seen_at: toStringValue(record.first_seen_at) || new Date(0).toISOString(),
      last_seen_at: toStringValue(record.last_seen_at) || toStringValue(record.first_seen_at) || new Date(0).toISOString(),
      metadata: record.metadata && typeof record.metadata === "object"
        ? ({ ...(record.metadata as Record<string, unknown>) })
        : {},
    });
  }
  return entities;
}

export function normalizeCivicRelations(rows: unknown): CivicRelation[] {
  if (!Array.isArray(rows)) return [];
  const relations: CivicRelation[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const record = row as Record<string, unknown>;
    const id = toStringValue(record.id).trim();
    const sourceEntityId = toStringValue(record.source_entity_id).trim();
    const targetEntityId = toStringValue(record.target_entity_id).trim();
    if (!id || !sourceEntityId || !targetEntityId) continue;
    if (!isRelationType(record.relation_type)) continue;
    if (sourceEntityId === targetEntityId) continue;
    relations.push({
      id,
      source_entity_id: sourceEntityId,
      target_entity_id: targetEntityId,
      relation_type: record.relation_type,
      tone: isTone(record.tone) ? record.tone : "Bilgi",
      topic: toStringValue(record.topic) || null,
      evidence_title: toStringValue(record.evidence_title) || null,
      evidence_url: toStringValue(record.evidence_url),
      evidence_source: toStringValue(record.evidence_source) || null,
      observed_at: toStringValue(record.observed_at) || new Date(0).toISOString(),
    });
  }
  return relations;
}

/** Yalnızca onaylı/çekirdek (core, tracked) düğümler ana grafikte yayınlanır; pending_review yalnızca Onay Kuyruğu'nda kalır. */
export function isGraphEntity(entity: CivicEntity): boolean {
  return entity.status === "core" || entity.status === "tracked";
}

function matchesEntityQuery(entity: CivicEntity, query: string): boolean {
  if (!query) return true;
  const haystack = normalizeSearchText(
    `${entity.canonical_name} ${entity.title_role ?? ""} ${ENTITY_TYPE_LABELS[entity.entity_type]}`
  );
  return haystack.includes(query);
}

/**
 * Filtreleri uygular: yoksayılan düğümler ve ilişkiler, varlık türü,
 * arama (düğüm adları/unvanları/tür etiketi), ilişki türü ve ton.
 * İlişki yalnızca iki uçu da filtreye uyanıysa görünür.
 */
export function filterCivicGraph(
  entities: CivicEntity[],
  relations: CivicRelation[],
  filters: CivicGraphFilters
): { entities: CivicEntity[]; relations: CivicRelation[] } {
  const entityTypeSet = new Set(filters.entityTypes);
  const relationTypeSet = new Set(filters.relationTypes);
  const toneSet = new Set(filters.tones);
  const query = normalizeSearchText(filters.query);

  const visibleEntities = entities
    .filter(isGraphEntity)
    .filter((entity) => entityTypeSet.size === 0 || entityTypeSet.has(entity.entity_type))
    .filter((entity) => matchesEntityQuery(entity, query));

  const visibleIds = new Set(visibleEntities.map((entity) => entity.id));
  const visibleRelations = relations.filter((relation) => {
    if (!visibleIds.has(relation.source_entity_id)) return false;
    if (!visibleIds.has(relation.target_entity_id)) return false;
    if (relationTypeSet.size > 0 && !relationTypeSet.has(relation.relation_type)) return false;
    if (toneSet.size > 0 && !toneSet.has(relation.tone)) return false;
    return true;
  });

  return { entities: visibleEntities, relations: visibleRelations };
}

export function getIncidentRelations(entityId: string, relations: CivicRelation[]): CivicRelation[] {
  return relations.filter(
    (relation) =>
      relation.source_entity_id === entityId || relation.target_entity_id === entityId
  );
}

export function getDistinctEvidenceCount(entityId: string, relations: CivicRelation[]): number {
  return new Set(
    getIncidentRelations(entityId, relations).map((relation) => relation.evidence_url)
  ).size;
}

export interface LinkedActor {
  entity: CivicEntity;
  relation: CivicRelation;
}

/** Bir düğümü bağlayan komşu varlıkları ve bağlantı tiplerini döndürür. */
export function getLinkedActors(
  entity: CivicEntity,
  entities: CivicEntity[],
  relations: CivicRelation[]
): LinkedActor[] {
  const entityMap = new Map(entities.map((item) => [item.id, item]));
  const linked = new Map<string, LinkedActor>();
  for (const relation of getIncidentRelations(entity.id, relations)) {
    const otherId =
      relation.source_entity_id === entity.id ? relation.target_entity_id : relation.source_entity_id;
    const other = entityMap.get(otherId);
    if (!other) continue;
    const existing = linked.get(other.id);
    if (!existing || relation.relation_type !== "mention") {
      linked.set(other.id, { entity: other, relation });
    }
  }
  return [...linked.values()].sort((a, b) => {
    const typeOrder = (type: CivicRelationType) => Object.keys(RELATION_TYPE_LABELS).indexOf(type);
    return typeOrder(a.relation.relation_type) - typeOrder(b.relation.relation_type) ||
      a.entity.canonical_name.localeCompare(b.entity.canonical_name, "tr");
  });
}

export function filterRelationsByEntities(
  relations: CivicRelation[],
  entityIds: Iterable<string>
): CivicRelation[] {
  const ids = new Set(entityIds);
  return relations.filter(
    (relation) => ids.has(relation.source_entity_id) && ids.has(relation.target_entity_id)
  );
}

export function formatCivicDate(
  value: unknown,
  options?: Intl.DateTimeFormatOptions
): string {
  if (value === null || value === undefined || value === "") return "—";
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("tr-TR", options ?? { dateStyle: "medium", timeStyle: "short" });
}

export function isPendingReview(entity: CivicEntity): boolean {
  return entity.status === "pending_review";
}

export function isSuggestedForTracking(entity: CivicEntity): boolean {
  return isPendingReview(entity) && entity.distinct_source_count >= 2;
}

interface CivicQueryResult {
  data: unknown[] | null;
  error: unknown;
}

interface SelectQuery {
  select(columns: string): {
    order(
      column: string,
      options?: { ascending?: boolean }
    ): { limit(count: number): PromiseLike<CivicQueryResult> };
  };
}

interface UpdateQuery {
  update(values: { status: "tracked" | "ignored" }): {
    eq(column: string, value: string): PromiseLike<{ error: unknown }>;
  };
}

/** Supabase Reader arayüzünün en küçük ihtiyaç duyduğu şekil. */
export interface CivicGraphQueryClient {
  from(table: "civic_entities"): SelectQuery & UpdateQuery;
  from(table: "civic_entity_relations"): SelectQuery;
}

export const CIVIC_ENTITY_COLUMNS =
  "id,canonical_name,slug,entity_type,title_role,source_origin,status,distinct_source_count,first_seen_at,last_seen_at,metadata";

export const CIVIC_RELATION_COLUMNS =
  "id,source_entity_id,target_entity_id,relation_type,tone,topic,evidence_title,evidence_url,evidence_source,observed_at";

export async function fetchCivicGraph(
  client: CivicGraphQueryClient
): Promise<CivicGraphData> {
  const [entitiesResult, relationsResult] = await Promise.all([
    client.from("civic_entities")
      .select(CIVIC_ENTITY_COLUMNS)
      .order("canonical_name", { ascending: true })
      .limit(1000),
    client.from("civic_entity_relations")
      .select(CIVIC_RELATION_COLUMNS)
      .order("observed_at", { ascending: false })
      .limit(2000),
  ]);

  if (entitiesResult?.error) {
    throw new Error(toErrorMessage(entitiesResult.error));
  }
  if (relationsResult?.error) {
    throw new Error(toErrorMessage(relationsResult.error));
  }

  return {
    entities: normalizeCivicEntities(entitiesResult?.data),
    relations: normalizeCivicRelations(relationsResult?.data),
    fetchedAt: new Date().toISOString(),
  };
}

export interface UpdateEntityStatusResult {
  error: string | null;
}

export async function updateCivicEntityStatus(
  client: CivicGraphQueryClient,
  entityId: string,
  status: "tracked" | "ignored"
): Promise<UpdateEntityStatusResult> {
  const result = await client
    .from("civic_entities")
    .update({ status })
    .eq("id", entityId);
  if (result?.error) {
    return { error: toErrorMessage(result.error) };
  }
  return { error: null };
}

function toErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  if (/does not exist|undefined_table|42P01|schema .* cache/i.test(message)) {
    return "Civic graph tabloları henüz veritabanında yok (migration uygulanmamış). Otomatik ajan çalışmaya başladığında veri oluşacaktır.";
  }
  return message || "Bilinmeyen bir hata oluştu.";
}