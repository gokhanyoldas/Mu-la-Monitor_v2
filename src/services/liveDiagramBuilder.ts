// src/services/liveDiagramBuilder.ts
// Diyagram sekmesi için yalnızca gerçek Supabase kayıtlarından (`social_posts`,
// `protocol_members`, `alert_events`) ve merkezi store'dan canlı düğüm, bağlantı
// ve çapraz doğrulama sonucu üretir. Hiçbir sahte/DEMO veri içermez.
//
// Hijyi kurallar:
// - Tüm kayıtlar `filterVerificationRecords` ile sıkı Muğla alanına göre elenir;
//   dahili "Spike Scanner" telemetrisi ve ham JSON snapshot'lar görünmez.
// - Politikacı/protokol ümesine ilişki YALNIZCA metinde ad veya tam unvan
//   açıkça geçiyorsa kurulur; ilçe etiketi paylaşılması tek başına yeterli değildir.

import { supabase, isSupabaseClientConfigured } from "@/integrations/supabase/client";
import type {
  InvestigationDossier,
  InvestigationLink,
  InvestigationNode,
} from "@/data/investigationData";
import type {
  MonitorProtocolMemberRecord,
  MonitorSocialItem,
} from "@/store/useMonitorStore";
import { filterVerificationRecords } from "@/lib/verificationFilters";
import { findExplicitPersonOrRoleMatch } from "@/lib/verificationMatching";

export interface LiveAlertRecord {
  id: string;
  type: string;
  severity: string;
  title: string;
  body: string;
  source: string;
  created_at: string;
}

export interface LiveDiagramEvent {
  id: string;
  tab:
    | "ekonomi"
    | "cevre"
    | "turizm"
    | "ulasim"
    | "sosyal"
    | "guvenlik"
    | "enerji"
    | "protokol"
    | "ilce";
  district: string;
  title: string;
  summary?: string;
  sourceName: string;
  sourceUrl?: string;
  publishedAt: string;
}

export interface LiveDiagramDataset {
  nodes: InvestigationNode[];
  links: InvestigationLink[];
  dossiers: InvestigationDossier[];
  posts: MonitorSocialItem[];
  alerts: LiveAlertRecord[];
  protocolMembers: MonitorProtocolMemberRecord[];
  diagramEvents: LiveDiagramEvent[];
  dropped: {
    posts: number;
    alerts: number;
    protocolMembers: number;
    diagramEvents: number;
  };
  fetchedAt: string;
}

export interface LiveCrossCheckResult {  query: string;
  statusLabel: "DOĞRULANMIŞ KAYIT BULUNDU" | "GÜNDEM TAKİBİNDE" | "KAYIT BULUNAMADI";
  statusTone: "verified" | "monitoring" | "empty";
  matchedDistrict: string;
  matchedPosts: MonitorSocialItem[];
  matchedAlerts: LiveAlertRecord[];
  matchedProtocol: MonitorProtocolMemberRecord[];
  highlightedNodeIds: string[];
  highlightedLinkIds: string[];
  summary: string;
}

const MUGLA_DISTRICTS = [
  "Menteşe",
  "Bodrum",
  "Marmaris",
  "Fethiye",
  "Milas",
  "Datça",
  "Dalaman",
  "Ortaca",
  "Köyceğiz",
  "Yatağan",
  "Ula",
  "Seydikemer",
  "Kavaklıdere",
];

function normTr(text: string): string {
  return String(text || "")
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function detectDistrict(text: string, fallback?: string | null): string {
  const low = normTr(`${fallback || ""} ${text || ""}`);
  for (const d of MUGLA_DISTRICTS) {
    if (low.includes(normTr(d))) return d;
  }
  return fallback && fallback.trim() ? fallback.trim() : "Menteşe";
}

function districtToId(name: string): string {
  return normTr(name).replace(/[^a-z0-9]+/g, "");
}

export async function fetchLiveDiagramSources(): Promise<{
  posts: MonitorSocialItem[];
  alerts: LiveAlertRecord[];
  protocolMembers: MonitorProtocolMemberRecord[];
}> {
  if (!isSupabaseClientConfigured || typeof supabase?.from !== "function") {
    return { posts: [], alerts: [], protocolMembers: [] };
  }

  const safeFetch = async <T,>(
    loader: () => PromiseLike<{ data: T[] | null; error: unknown }>
  ): Promise<T[]> => {
    try {
      const res = await loader();
      return !res?.error && Array.isArray(res?.data) ? res.data : [];
    } catch {
      return [];
    }
  };

  const [rawPosts, rawAlerts, rawMembers] = await Promise.all([
    safeFetch(() =>
      supabase
        .from("social_posts")
        .select("id, platform, content, sentiment, region, author, url, published_at")
        .order("published_at", { ascending: false })
        .limit(40)
    ),
    safeFetch(() =>
      supabase
        .from("alert_events")
        .select("id, type, severity, title, body, source, created_at")
        .order("created_at", { ascending: false })
        .limit(20)
    ),
    safeFetch(() =>
      supabase
        .from("protocol_members")
        .select("id, isim, unvan, kategori, telefon, faks, district, updated_at")
        .order("updated_at", { ascending: false })
        .limit(30)
    ),
  ]);

  const posts: MonitorSocialItem[] = rawPosts
    .filter((r) => Boolean(r && typeof r.content === "string" && r.content.trim()))
    .map((r) => ({
      id: String(r.id ?? `sp-${Math.random().toString(36).slice(2)}`),
      platform: String(r.platform ?? "news"),
      content: String(r.content),
      sentiment: String(r.sentiment ?? "neutral"),
      districtName: typeof r.region === "string" ? r.region : undefined,
      author: typeof r.author === "string" ? r.author : undefined,
      url: typeof r.url === "string" ? r.url : undefined,
      publishedAt: typeof r.published_at === "string" ? r.published_at : new Date().toISOString(),
    }));

  const alerts: LiveAlertRecord[] = rawAlerts
    .filter((r) => Boolean(r && (r.title || r.body)))
    .map((r) => ({
      id: String(r.id ?? `al-${Math.random().toString(36).slice(2)}`),
      type: String(r.type ?? "bildirim"),
      severity: String(r.severity ?? "info"),
      title: String(r.title ?? "Sistem Bildirimi"),
      body: String(r.body ?? ""),
      source: String(r.source ?? "Muğla Monitör"),
      created_at: typeof r.created_at === "string" ? r.created_at : new Date().toISOString(),
    }));

  const protocolMembers: MonitorProtocolMemberRecord[] = rawMembers
    .filter((r) => Boolean(r && r.isim && r.unvan))
    .map((r) => ({
      id: String(r.id ?? ""),
      isim: String(r.isim),
      unvan: String(r.unvan),
      kategori: String(r.kategori ?? "Protokol"),
      telefon: String(r.telefon ?? ""),
      faks: String(r.faks ?? ""),
      district: typeof r.district === "string" ? r.district : null,
      updatedAt: typeof r.updated_at === "string" ? r.updated_at : new Date().toISOString(),
    }));

  // Sakıncaları: doğrudan bu servisi tüketen tüm çağrılar temiz veri alır.
  const filtered = filterVerificationRecords({ posts, alerts, protocolMembers });
  return {
    posts: filtered.posts,
    alerts: filtered.alerts,
    protocolMembers: filtered.protocolMembers,
  };
}

export function buildLiveDiagramGraph(params: {
  posts: MonitorSocialItem[];
  alerts: LiveAlertRecord[];
  protocolMembers: MonitorProtocolMemberRecord[];
  diagramEvents?: LiveDiagramEvent[];
}): LiveDiagramDataset {
  const { posts, alerts, protocolMembers, diagramEvents = [] } = params;

  // Tüm görünümler (graf, dosyalar, çapraz kontrol) bu filtreden geçer.
  const filtered = filterVerificationRecords({ posts, alerts, protocolMembers, diagramEvents });
  const safePosts = filtered.posts;
  const safeAlerts = filtered.alerts;
  const safeProtocolMembers = filtered.protocolMembers;
  const safeDiagramEvents = filtered.diagramEvents;

  const nodes: InvestigationNode[] = [];
  const links: InvestigationLink[] = [];
  const dossiers: InvestigationDossier[] = [];
  const districtNodeIds = new Map<string, string[]>();
  const protoMetaById = new Map<string, { isim: string; unvan: string }>();

  const registerDistrictNode = (district: string, nodeId: string) => {
    const list = districtNodeIds.get(district) ?? [];
    list.push(nodeId);
    districtNodeIds.set(district, list);
  };

  // 1. Resmi Protokol Aktörleri (üst şerit — y: -185)
  const topProtocol = safeProtocolMembers.slice(0, 5);
  topProtocol.forEach((m, idx) => {
    const id = `proto-${m.id || idx}`;
    const district = detectDistrict(`${m.unvan} ${m.district || ""}`, m.district || "Menteşe");
    const spacing = topProtocol.length > 1 ? 640 / (topProtocol.length - 1) : 0;
    const x = topProtocol.length > 1 ? Math.round(-320 + idx * spacing) : 0;
    nodes.push({
      id,
      type: "resmi_teyit",
      label: "Resmi Makam",
      title: `${m.isim}`,
      source: m.unvan,
      date: m.updatedAt || new Date().toISOString(),
      districtId: districtToId(district),
      districtName: district,
      status: "dogrulandi",
      credibilityScore: 98,
      claimSummary: `${m.unvan} (${m.kategori || "Muğla İl Protokolü"})`,
      involvedActors: [m.isim, m.unvan].filter(Boolean),
      tags: [m.kategori || "Protokol", district],
      x,
      y: -185,
    });
    protoMetaById.set(id, { isim: m.isim, unvan: m.unvan });
    registerDistrictNode(district, id);
  });

  // 2. Aktif Uyarılar (`alert_events` — orta şerit y: -15)
  const topAlerts = safeAlerts.slice(0, 5);
  topAlerts.forEach((al, idx) => {
    const id = `alert-${al.id || idx}`;
    const district = detectDistrict(`${al.title} ${al.body}`);
    const spacing = topAlerts.length > 1 ? 660 / (topAlerts.length - 1) : 0;
    const x = topAlerts.length > 1 ? Math.round(-330 + idx * spacing) : 0;
    const sevLow = al.severity.toLowerCase();
    nodes.push({
      id,
      type: "belge_kanit",
      label: "Aktif Uyarı",
      title: al.title.slice(0, 48),
      source: al.source || "Uyarı Merkezi",
      date: al.created_at,
      districtId: districtToId(district),
      districtName: district,
      status: sevLow.includes("crit") || sevLow.includes("high") ? "arastiriliyor" : "dogrulandi",
      credibilityScore: 92,
      claimSummary: al.body || al.title,
      involvedActors: [al.source || "Uyarı Merkezi"],
      tags: [al.type || "uyari", district],
      x,
      y: -15,
    });
    registerDistrictNode(district, id);
  });

  // 3. Canlı Sosyal/Haber Akışı (`social_posts` + `diagramEvents` — alt şerit y: 155)
  const mergedPosts = [
    ...safeDiagramEvents.slice(0, 3).map((ev) => ({
      id: `ev-${ev.id}`,
      platform: "yerel_haber",
      content: ev.title,
      sentiment: "neutral",
      districtName: ev.district,
      author: ev.sourceName,
      url: ev.sourceUrl,
      publishedAt: ev.publishedAt,
    })),
    ...safePosts.slice(0, 6),
  ].slice(0, 7);

  mergedPosts.forEach((p, idx) => {
    const id = `post-${p.id || idx}`;
    const district = detectDistrict(p.content, p.districtName);
    const spacing = mergedPosts.length > 1 ? 720 / (mergedPosts.length - 1) : 0;
    const x = mergedPosts.length > 1 ? Math.round(-360 + idx * spacing) : 0;
    const isNews = ["news", "google_news", "rss", "yerel_haber", "yerel_basin"].includes(
      String(p.platform || "").toLowerCase()
    );
    nodes.push({
      id,
      type: isNews ? "yerel_haber" : "sosyal_medya",
      label: isNews ? "Yerel Basın" : "Sosyal Medya",
      title: p.content.replace(/\s+/g, " ").trim().slice(0, 44),
      source: p.author || p.platform || "Yerel Akış",
      date: p.publishedAt || new Date().toISOString(),
      districtId: districtToId(district),
      districtName: district,
      status: p.sentiment === "negative" ? "arastiriliyor" : "dogrulandi",
      credibilityScore: isNews ? 84 : 72,
      claimSummary: p.content.replace(/\s+/g, " ").trim().slice(0, 200),
      involvedActors: [p.author || p.platform || "Yerel Akış"],
      tags: [p.platform || "akis", district],
      x,
      y: 155,
    });
    registerDistrictNode(district, id);
  });

  // 4. AÇIK kişi/makam eşleşmeleriyle bağlantı kur.
  // İlçe etiketi paylaşımı tek başına bağlantı sebebi DEĞİLDİR; yalnızca
  // metinde kişi adı veya tam unvan geçiyorsa bağlanır.
  const protoNodes = nodes.filter((n) => n.type === "resmi_teyit");
  const alertNodes = nodes.filter((n) => n.type === "belge_kanit");
  const postNodes = nodes.filter((n) => n.type === "yerel_haber" || n.type === "sosyal_medya");
  const recordNodes = [...postNodes, ...alertNodes];

  let linkSeq = 0;
  for (const recordNode of recordNodes) {
    const recordText = `${recordNode.title} ${recordNode.claimSummary} ${recordNode.source}`;
    for (const proto of protoNodes) {
      const meta = protoMetaById.get(proto.id);
      if (!meta) continue;
      const matched = findExplicitPersonOrRoleMatch(recordText, meta);
      if (!matched) continue;
      linkSeq += 1;
      links.push({
        id: `live-link-${linkSeq}`,
        source: recordNode.id,
        target: proto.id,
        relation: "teyit_ediyor",
        label: "Doğrudan kişi/makam eşleşmesi",
        confidence: 95,
        evidenceQuote: `${recordNode.source}: "${matched}"`,
        isContradiction: false,
      });
    }
  }

  // 5. İlçe Bazlı Canlı Dosyalar (yalnızca gerçek kayıt içeren ilçeler)
  const districtEntries = Array.from(districtNodeIds.entries())
    .filter(([, ids]) => ids.length > 0)
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, 5);

  districtEntries.forEach(([districtName, ids], idx) => {
    const dLinks = links
      .filter((l) => ids.includes(l.source) || ids.includes(l.target))
      .map((l) => l.id);
    const hasHighUrgency = ids.some((nodeId) =>
      alertNodes.some((a) => a.id === nodeId && a.status === "arastiriliyor")
    );
    dossiers.push({
      id: `live-dosya-${districtToId(districtName)}`,
      code: `CANLI-${idx + 1}`,
      title: `${districtName} Canlı Akış & Protokol İlişkileri`,
      districtId: districtToId(districtName),
      districtName,
      category: `${ids.length} Kayıt`,
      urgency: hasHighUrgency ? "Yüksek" : "Orta",
      summary: `${districtName} ilçesine ait doğrulanmış paylaşım, uyarı ve protokol kayıtları.`,
      officialVerdict: `${ids.length} canlı kayıt ve ${dLinks.length} açık doğrulama bağlantısı aktif olarak izleniyor.`,
      verdictScore: 88,
      nodeIds: ids,
      linkIds: dLinks,
      interrogationPromptQuestions: [],
    });
  });

  return {
    nodes,
    links,
    dossiers,
    posts: safePosts,
    alerts: safeAlerts,
    protocolMembers: safeProtocolMembers,
    diagramEvents: safeDiagramEvents,
    dropped: filtered.dropped,
    fetchedAt: new Date().toISOString(),
  };
}

export function runLiveCrossCheck(
  query: string,
  dataset: LiveDiagramDataset
): LiveCrossCheckResult {
  const cleanQuery = query.trim();
  const normQ = normTr(cleanQuery);
  const tokens = normQ
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3);

  // Girişteki dataset zaten filtrelidir; ancak doğrudan çağrılar için tekrar güvenceye al.
  const safe = filterVerificationRecords({
    posts: dataset.posts,
    alerts: dataset.alerts,
    protocolMembers: dataset.protocolMembers,
  });

  const scoreText = (haystack: string): number => {
    const h = normTr(haystack);
    let score = 0;
    for (const tok of tokens) {
      if (h.includes(tok)) score += 1;
    }
    return score;
  };

  const matchedDistrict = detectDistrict(cleanQuery, "Muğla Geneli");

  const matchedPosts = safe.posts
    .map((p) => ({
      item: p,
      score: scoreText(`${p.content} ${p.districtName || ""} ${p.author || ""} ${p.platform}`),
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((x) => x.item);

  const matchedAlerts = safe.alerts
    .map((a) => ({
      item: a,
      score: scoreText(`${a.title} ${a.body} ${a.source} ${a.type}`),
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map((x) => x.item);

  // Resmi makamlar yalnızca sorgu veya eşleşen kayıt metninde AD/TAM unvan
  // açıkça geçiyorsa gösterilir. İlçe etiketi paylaşımı tek başına yeterli değildir.
  const matchedProtocolIds = new Set<string>();
  for (const member of safe.protocolMembers) {
    if (findExplicitPersonOrRoleMatch(cleanQuery, member)) matchedProtocolIds.add(member.id);
  }
  for (const post of matchedPosts) {
    for (const member of safe.protocolMembers) {
      if (findExplicitPersonOrRoleMatch(`${post.content} ${post.author ?? ""}`, member)) {
        matchedProtocolIds.add(member.id);
      }
    }
  }
  for (const alert of matchedAlerts) {
    for (const member of safe.protocolMembers) {
      if (findExplicitPersonOrRoleMatch(`${alert.title} ${alert.body}`, member)) {
        matchedProtocolIds.add(member.id);
      }
    }
  }
  const matchedProtocol = safe.protocolMembers
    .filter((m) => matchedProtocolIds.has(m.id))
    .slice(0, 4);

  // Eşleşen düğüm ve bağlantıları vurgula (ilçe bazlı geniş vurgulama yok).
  const matchedPostIds = new Set(matchedPosts.map((p) => `post-${p.id}`));
  const matchedAlertIds = new Set(matchedAlerts.map((a) => `alert-${a.id}`));
  const matchedProtoIds = new Set(matchedProtocol.map((m) => `proto-${m.id}`));

  const highlightedNodeIds = dataset.nodes
    .filter(
      (n) =>
        matchedPostIds.has(n.id) ||
        matchedAlertIds.has(n.id) ||
        matchedProtoIds.has(n.id)
    )
    .map((n) => n.id);

  const highlightedLinkIds = dataset.links
    .filter((l) => highlightedNodeIds.includes(l.source) || highlightedNodeIds.includes(l.target))
    .map((l) => l.id);

  const totalHits = matchedPosts.length + matchedAlerts.length;
  const statusLabel: LiveCrossCheckResult["statusLabel"] =
    matchedAlerts.length > 0 && matchedPosts.length > 0
      ? "DOĞRULANMIŞ KAYIT BULUNDU"
      : totalHits > 0 || matchedProtocol.length > 0
      ? "GÜNDEM TAKİBİNDE"
      : "KAYIT BULUNAMADI";

  const statusTone: LiveCrossCheckResult["statusTone"] =
    statusLabel === "DOĞRULANMIŞ KAYIT BULUNDU"
      ? "verified"
      : statusLabel === "GÜNDEM TAKİBİNDE"
      ? "monitoring"
      : "empty";

  const summary =
    totalHits > 0
      ? `"${cleanQuery}" sorgusu için canlı akışta ${matchedPosts.length} paylaşım, ${matchedAlerts.length} resmi uyarı ve ${matchedProtocol.length} açık kişi/makam eşleşmesi bulundu.`
      : `Canlı akışta "${cleanQuery}" ile doğrudan eşleşen yeni bir paylaşım veya uyarı kaydı bulunmadı; mevcut protokol ve saha akışı izlenmeye devam ediyor.`;

  return {
    query: cleanQuery,
    statusLabel,
    statusTone,
    matchedDistrict,
    matchedPosts,
    matchedAlerts,
    matchedProtocol,
    highlightedNodeIds,
    highlightedLinkIds,
    summary,
  };
}