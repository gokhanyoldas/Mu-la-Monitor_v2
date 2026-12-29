/**
 * Muğla Monitör v2 — Medya İzleme Motoru: Dedup / Kümeleme / Sınıflandırma / 4-bölümlük bülten
 *
 * Bu modül tamamen deterministik ve framework'tir (Supabase, HTTP, React yok).
 * Ajan, e-posta ve Telegram renderer'ları bu modüldeki fonksiyonları kullanır.
 *
 * Kritik kurallar:
 * - Aynı olay 24 saat içinde, büyüklük/ilçe/gerçeklik örtüşmesiyle birleşir.
 * - 3 kopyalanan Datça/Astypalaya depremi 1 öğe + 3 kaynak link olarak görünür.
 * - Her öğe bölüm (section), kanal (channel) ve ton (tone) etiketi taşır.
 * - Boş bölümler çıktıda hiç yazılmaz (yalnızca gerçekten boşsa).
 */

import {
  MEDIA_SECTIONS,
  MEDIA_TONES,
  classifyMediaItem,
  cleanMediaText,
  extractDistricts,
  extractEventRegions,
  extractInstitutions,
  extractMagnitudes,
  buildClusterTitle,
  formatMagnitudeRange,
  formatTurkishDecimal,
  isEmergencyText,
  isForeignOrOutOfRangeQuake,
  isInternalCollectorSource,
  isInternalSnapshotOrScannerItem,
  isNonGeographicDeepLevelNoise,
  isQuakeText,
  isRedundantSummary,
  isUnrelatedMemeOrTechNoise,
  matchesAny,
  normalizeMediaText,
  pickQuakePlace,
  DISTRICTS,
  escapeRegExp,
} from "./mediaWatchlist.mjs";
import {
  decodeHtmlEntities,
  stripRepeatedTitleHalf,
  sanitizeHeadline,
  sanitizeSummary,
  cleanPublisherLabel,
} from "./mediaText.mjs";

export { MEDIA_SECTIONS, MEDIA_TONES, classifyMediaItem };

const STOP_WORDS = new Set(
  (
    "ve ile için içinin veja mi mı mu mü bir birer bu şu o su buğu olan olarak gibi gibiyle sonra önce arası arasındaki nedeni nedir neddi birini birer birlikte hakkında hakkinda icin icinun icinde icindeki uzerine uzerineki icin sekiz üçü altı yedi sekiz yirmi bin lira tl km sa saat dk gün güncel yeni yeniysa yoksa da veve mi"
  )
    .split(" ")
    .map((s) => s.trim())
    .filter(Boolean)
);

const SEVERITY_RANK = { kritik: 4, critical: 4, yüksek: 3, high: 3, normal: 2, medium: 2, low: 1, bilgi: 1 };

function compareNewestFirst(a, b) {
  const aTime = a?.publishedAt ? Date.parse(a.publishedAt) : 0;
  const bTime = b?.publishedAt ? Date.parse(b.publishedAt) : 0;
  if (bTime !== aTime) return bTime - aTime;
  return String(a?.title || "").localeCompare(String(b?.title || ""), "tr");
}

function compareOldestFirst(a, b) {
  const aTime = a?.publishedAt ? Date.parse(a.publishedAt) : 0;
  const bTime = b?.publishedAt ? Date.parse(b.publishedAt) : 0;
  return aTime - bTime;
}

function stableHash(value) {
  let hash = 2166136261;
  const text = String(value ?? "");
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function deterministicId(namespace, key) {
  return `${namespace}_${stableHash(`${namespace}::${key}`).slice(0, 16)}`;
}

function sanitizeHttpUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

function parseDate(value, fallback = new Date()) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? fallback : value;
  if (typeof value === "number" && Number.isFinite(value)) {
    const fromMs = new Date(value);
    if (!Number.isNaN(fromMs.getTime())) return fromMs;
  }
  if (typeof value === "string" && value.trim()) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return fallback;
}

function normalizeSentimentValue(value, score) {
  if (typeof score === "number" && Number.isFinite(score)) {
    return score > 0.1 ? "positive" : score < -0.1 ? "negative" : "neutral";
  }
  const raw = String(value ?? "").trim().toLowerCase();
  if (!raw) return "neutral";
  if (/^(positive|olumlu|pozitif|good|up|1)$/.test(raw)) return "positive";
  if (/^(negative|olumsuz|negatif|bad|down|-1)$/.test(raw)) return "negative";
  if (/^(neutral|nötr|notr|bilgi|zero|0)$/.test(raw)) return "neutral";
  const n = Number(raw.replace(",", "."));
  if (Number.isFinite(n)) return normalizeSentimentValue(null, n);
  return "neutral";
}

function pickString(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

function truncate(text, max) {
  const value = String(text ?? "").replace(/\s+/g, " ").trim();
  if (value.length <= max) return value;
  const slice = value.slice(0, max - 1);
  const boundary = slice.lastIndexOf(" ");
  return `${boundary > 40 ? slice.slice(0, boundary) : slice}…`;
}

function uniqueByUrl(sources) {
  const seen = new Set();
  return sources.filter((source) => {
    const key = source?.url || `${source?.source || ""}::${source?.title || ""}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * Kaynak listesini tekilleştirir: aynı URL'yi veya aynı yayıncı adını iki kez
 * göstermez. İç toplama/ajan etiketleri (autonomous-intel-agent, otonom-ajan,
 * Spike Scanner) gerçek yayıncı varsa tamamen gizlenir; yalnızca iç kaynak
 * varsa "Muğla Monitör" olarak gösterilir.
 */
function dedupeSources(sources = []) {
  const list = (Array.isArray(sources) ? sources : []).filter(Boolean);
  const isInternal = (source) => isInternalCollectorSource(source?.source || source?.platform);
  const real = list.filter((source) => !isInternal(source));
  const internal = list.filter(isInternal);
  const pool = real.length > 0 ? real : internal.length > 0 ? internal : list;

  const seenUrls = new Set();
  const seenNames = new Set();
  const deduped = [];
  for (const source of pool) {
    const url = source?.url || null;
    const name = normalizeMediaText(source?.source || source?.platform || "");
    if (url && seenUrls.has(url)) continue;
    if (name && seenNames.has(name)) continue;
    if (url) seenUrls.add(url);
    if (name) seenNames.add(name);
    deduped.push(
      isInternal(source)
        ? { ...source, source: "Muğla Monitör", platform: source.platform || "internal" }
        : source
    );
  }
  return deduped;
}

function extractTopics(text) {
  const topics = [];
  const normalized = normalizeMediaText(text);
  for (const topic of [
    "deprem",
    "yangin_sel",
    "acil_saha",
    "su_elektrik_kesintisi",
    "altyapi_kazi",
    "ulasim_ucreti",
    "personel_alimi",
    "ihale",
    "atama_protokol",
    "dava_cevre",
    "kultur_etkinlik",
    "bakim_onarim",
  ]) {
    if (topic === "deprem" && /deprem|earthquake|tsunami|sars/i.test(normalized)) topics.push(topic);
    if (topic === "yangin_sel" && /yangin|sel|heyelan|fugai|tnf|fire|flood|landslide/i.test(normalized)) topics.push(topic);
    if (topic === "acil_saha" && /acil|can kaybi|yarali|tahliye|itfaiye|jandarma|emniyet|afad|kaza|trafik kazasi/i.test(normalized)) topics.push(topic);
    if (topic === "su_elektrik_kesintisi" && /kesinti|sebeke|trafo|transformator|basinc|su boru|hat bakimi|water outage|electricity outage/i.test(normalized)) topics.push(topic);
    if (topic === "altyapi_kazi" && /kazi|altyapi|insaat|asfalt|yol kapanmasi|kavsak|kaldirim|baglanti|temel|road works|construction/i.test(normalized)) topics.push(topic);
    if (topic === "ulasim_ucreti" && /otobus|otobüs|feribot|ulasim|metrobus|dolusmus|ucret|bilet|sefer|guzergah|48-10|shuttle|fare/i.test(normalized)) topics.push(topic);
    if (topic === "personel_alimi" && /personel alimi|is alimi|kadro|ilan|ilama|on gorusme|recruitment|hiring/i.test(normalized)) topics.push(topic);
    if (topic === "ihale" && /ihale|ekip calisma|teklif|pedd|direct award/i.test(normalized)) topics.push(topic);
    if (topic === "atama_protokol" && /atama|atanacak|goreve|protokol degisikligi|kararname|vali|valisi|belediye basani|mudur|baskan|atandi|appointment|protocol change/i.test(normalized)) topics.push(topic);
    if (topic === "dava_cevre" && /dava|sorusturma|ceza|cevre|kirlilik|atik|bertaraf|orman|lawsuit|environmental/i.test(normalized)) topics.push(topic);
    if (topic === "kultur_etkinlik" && /festival|turneba|konser|sergi|etkinlik|kultur|tatil|yayla|damin|beach|culture|concert|exhibition/i.test(normalized)) topics.push(topic);
    if (topic === "bakim_onarim" && /bakim|onarim|planli kesinti|yenileme|tasinmaz|tadilat|calisma|maintenance|repair|works/i.test(normalized)) topics.push(topic);
  }
  return [...new Set(topics)];
}

function toSourceRecord(item) {
  const title = pickString(item.title, item.headline, item.content, "Doğrulanmış gelişme");
  return {
    title: truncate(title, 240),
    source: pickString(item.source, item.author, item.sourceName, item.platform, "Yerel Basın"),
    platform: pickString(item.platform, "unknown"),
    url: sanitizeHttpUrl(item.url || item.source_url || item.link),
    publishedAt: item.publishedAt ? new Date(item.publishedAt).toISOString() : null,
  };
}

/**
 * Farklı kaynak şekillerini (social_posts, monitor_data, alert_events, RSS,
 * protocol_changes) ortak medya öğe şekline dönüştürür.
 */
const CONTENT_GENERIC_WORDS = new Set([
  "haber",
  "haberler",
  "güncel",
  "gazete",
  "ajans",
  "ajansi",
  "ajansı",
  "basın",
  "basin",
  "medya",
  "tv",
  "radyo",
  "news",
  "press",
  "breaking",
]);

function contentWords(value) {
  return String(value ?? "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

function contentToken(value) {
  return String(value ?? "")
    .toLocaleLowerCase("tr-TR")
    .replace(/[^\p{L}\p{N}]/gu, "");
}

function contentDomain(url) {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

function isContentPublisherToken(token) {
  const value = contentToken(token);
  if (!value) return false;
  return (
    CONTENT_GENERIC_WORDS.has(value) ||
    value.startsWith("haber") ||
    value.startsWith("ajans") ||
    value.startsWith("gazete") ||
    value.startsWith("bas") && (value.endsWith("sin") || value.endsWith("bin")) ||
    value.startsWith("medya") ||
    value === "tv" ||
    value.startsWith("radyo") ||
    value === "news" ||
    value === "press" ||
    value === "breaking"
  );
}

function isContentTitleCandidate(head, source) {
  const value = String(head ?? "").trim();
  if (value.length < 10) return false;
  if (contentWords(value).length < 2) return false;
  if (/https?:\/\//i.test(value)) return false;
  const normalizedSource = normalizeMediaText(source);
  return !normalizedSource || normalizeMediaText(value) !== normalizedSource;
}

function isContentPublisherLead(lead, vocab) {
  const value = String(lead ?? "").trim();
  if (!value) return true;
  if (value.length > 240) return false;
  if (/[.!?]/.test(value)) return false;
  const tokens = contentWords(value);
  if (tokens.length > 10) return false;
  if (tokens.some((token) => isContentPublisherToken(token))) {
    return tokens.length <= 8;
  }
  return tokens.every((token) => vocab.has(contentToken(token)));
}

function isContentPublisherRun(text, vocab) {
  const value = String(text ?? "").replace(/^[\s\-–—|•·]+|[\s\-–—|•·]+$/g, "").trim();
  if (!value) return false;
  const tokens = contentWords(value);
  if (tokens.length < 1 || tokens.length > 8) return false;
  const hits = tokens.filter(
    (token) => isContentPublisherToken(token) || vocab.has(contentToken(token))
  );
  if (hits.length === 0) return false;
  if (tokens.length === 1) return hits.length === 1;
  if (tokens.length === 2) return hits.length >= 1;
  return hits.length === tokens.length;
}

/**
 * social_posts yalnızca content/author/url taşır; news-scrape content'i
 * "<başlık> <açıklama>" biçiminde yazar ve Google News açıklaması başlığı
 * tekrarlayabilir. Tekrar eden başlık/yayıncı metnini ayırarak başlık ile
 * özeti üretir; tekrar kanıtı yoksa tireli meşru başlıkları kesmez.
 */
export function splitContentTitle(content, { source = "", url = "" } = {}) {
  const text = sanitizeDigestText(content, { max: 2000 });
  if (!text) return { title: "", summary: "" };

  const domain = contentDomain(url);
  const baseVocab = new Set([
    ...contentWords(source).map(contentToken),
    ...contentWords(domain).map(contentToken),
  ]);
  const separators = [...text.matchAll(/\s+[-–—]\s+/g)];

  for (const match of separators) {
    const head = text.slice(0, match.index).trim();
    const tail = text.slice(match.index + match[0].length).trim();
    if (!isContentTitleCandidate(head, source)) continue;

    const first = tail.indexOf(head);
    if (first < 0) continue;
    const lead = tail.slice(0, first).trim();
    if (!isContentPublisherLead(lead, baseVocab)) continue;

    const vocab = new Set([...baseVocab, ...contentWords(lead).map(contentToken)]);
    let rest = tail.slice(first + head.length);
    rest = rest.replace(new RegExp(escapeRegExp(head), "g"), " ");
    rest = rest.replace(/^[\s\-–—|•·]+/, "").trim();
    const cleanedRest = sanitizeDigestText(rest, { max: 900 });
    if (isContentPublisherRun(cleanedRest, vocab)) {
      return { title: head, summary: "" };
    }
    return { title: head, summary: cleanedRest };
  }

  // Tekrar yoksa yalnızca "Başlık - Yayıncı" gibi temiz yayıncı ekiini kes;
  // açıklama içeren veya tireli meşru başlıkları kesme.
  for (const match of separators) {
    const head = text.slice(0, match.index).trim();
    const tail = text.slice(match.index + match[0].length).trim();
    if (!isContentTitleCandidate(head, source)) continue;
    if (!isContentPublisherRun(tail, baseVocab)) continue;
    return { title: head, summary: "" };
  }

  return { title: text, summary: "" };
}

export function normalizeMediaItems(rawItems = [], options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const items = Array.isArray(rawItems) ? rawItems : [];
  const stats = options.stats;
  if (stats && !stats.initialized) {
    stats.input = items.length;
    stats.initialized = true;
  }
  const drop = (reason = "geo") => {
    if (!stats || stats.inClustering) return;
    if (reason === "quake") stats.dropped_quake = (stats.dropped_quake || 0) + 1;
    else stats.dropped_geo = (stats.dropped_geo || 0) + 1;
  };
  const normalized = [];

  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    try {
      // Dashboard snapshot'ları ("tabKey", `{`/`[`) ve bot/scanner alert'leri
      // sessizce elenir; hiçbir hata/başlık e-posta veya Telegram'a sızmaz.
      if (isInternalSnapshotOrScannerItem(raw)) {
        drop("geo");
        continue;
      }

      const source = cleanMediaText(
        pickString(
          raw.source,
          raw.sourceName,
          raw.author,
          raw.platform,
          raw.raw_metadata?.source_name,
          "Yerel Basın"
        )
      );
      const platform = cleanMediaText(raw.platform) || "unknown";
      const url = sanitizeHttpUrl(raw.url || raw.source_url || raw.link || raw.raw_metadata?.source_url);
      const firstText = (...values) =>
        values.find((value) => typeof value === "string" && value.trim()) || "";
      let title = firstText(raw.title, raw.headline, raw.summary_title);
      let summary = firstText(raw.summary, raw.description, raw.body, raw.contentSnippet, raw.text);
      if (!title) {
        // social_posts yalnızca content/author/url taşır; news-scrape content'i
        // "<başlık> <açıklama>" olarak saklar. Başlık yoksa tekrar eden metni
        // ayır; ayırt edilemezse içeriği başlık kabul et (tireli başlıkları kesme).
        if (raw.content) {
          const split = splitContentTitle(raw.content, { source, url });
          title = split.title;
          summary = split.summary || summary;
        } else if (summary) {
          title = summary;
          summary = "";
        }
      } else if (
        !summary &&
        raw.content &&
        ![
          raw.summary,
          raw.description,
          raw.body,
          raw.contentSnippet,
          raw.text,
        ].some((value) => typeof value === "string" && value.trim()) &&
        raw.content !== title
      ) {
        // Kaynak satırında özet alanı yoksa content'i özet olarak kullan; ancak
        // normalize edilmiş bir öğe (content === title) ikinci turda özet üretsin.
        summary = sanitizeDigestText(raw.content, { max: 900 });
      }
      if (!title && !summary) continue;
      // Google News / kurum başlıkları genelde "Başlık - Yayıncı" biçimindedir.
      // Yayıncı ekiyi kaynağın kendisinden/URL'inden tespit edip başlıktan kaldırır;
      // uydurma özet/fetch yok, yalnızca mevcut metin temizlenir.
      title = truncate(
        stripPublisherFromTitle(
          sanitizeDigestText(title, { max: 260, stripTitle: true }),
          source,
          url
        ),
        260
      );
      summary = sanitizeDigestText(summary, { max: 900 });
      const content = title && summary && title !== summary ? `${title} — ${summary}` : title || summary;
      const district = cleanMediaText(pickString(raw.district, raw.region, raw.district_name, raw.ilce));
      const districts = new Set(extractDistricts(`${title} ${summary} ${district}`));
      if (district) districts.add(district);
      const text = `${title} ${summary} ${source}`;
      // Meme/tek-teşhis "bodrum katı" / "dip nokta" ve Muğla kurumu-olmayan
      // teknoloji spam'i (Huawei Pura X, iPhone, Samsung) bültenlenmez.
      if (isNonGeographicDeepLevelNoise(text)) {
        drop("geo");
        continue;
      }
      if (isUnrelatedMemeOrTechNoise(text)) {
        drop("geo");
        continue;
      }
      // Strict geography: yabancı/bounds dışı depremler (Alaska, CA, Kimbe,
      // koordinat 35.0–38.2 / 26.0–30.5 dışı, koordinatsız yabancı yer) sessizce
      // elenir; "Muğla açıklarında" etiketi asla yanlış coğrafyaya yazılmaz.
      if (isQuakeText(text) && isForeignOrOutOfRangeQuake(text)) {
        drop("geo");
        continue;
      }
      const institutions = extractInstitutions(text);
      const eventRegions = extractEventRegions(text);
      const magnitudes = extractMagnitudes(text);
      const hasDate = [raw.published_at, raw.publishedAt, raw.published_date, raw.pubDate, raw.occurred_at, raw.created_at, raw.collected_at, raw.updated_at].some((v) => v !== undefined && v !== null && String(v).trim() !== "");
       if (!hasDate) { drop("geo"); continue; }
       const publishedAt = parseDate(
        raw.published_at ||
          raw.publishedAt ||
          raw.published_date ||
          raw.pubDate ||
          raw.occurred_at ||
          raw.created_at ||
          raw.collected_at ||
          raw.updated_at,
        now
      );
      if (now.getTime() - publishedAt.getTime() > 36 * 60 * 60 * 1000) { drop("geo"); continue; }
      const collectedAt = parseDate(raw.collected_at || raw.analyzed_at || now, now);
      const sentiment = normalizeSentimentValue(
        raw.sentiment,
        raw.sentiment_score ?? raw.score ?? raw.sentimentScore
      );

      normalized.push({
        id: pickString(raw.id) || deterministicId("media", `${title}|${url || source}|${publishedAt.toISOString()}`),
        title: truncate(title, 260),
        summary: truncate(summary, 900),
        content: truncate(content, 1400),
        url,
        source,
        platform,
        district: district || null,
        districts: [...districts],
        institutions,
        eventRegions,
        topics: extractTopics(text),
        magnitudes,
        emergency: isEmergencyText(text),
        severity: pickString(raw.severity, raw.priority).toLowerCase() || "normal",
        sentiment,
        sentimentScore:
          typeof raw.sentiment_score === "number"
            ? raw.sentiment_score
            : typeof raw.score === "number"
              ? raw.score
              : typeof raw.sentimentScore === "number"
                ? raw.sentimentScore
                : null,
        publishedAt: publishedAt.toISOString(),
        collectedAt: collectedAt.toISOString(),
        raw: {
          type: raw.type || null,
          category: raw.category || null,
          keywords_matched: Array.isArray(raw.keywords_matched) ? raw.keywords_matched : [],
          raw_metadata: raw.raw_metadata || raw.metadata || null,
        },
        sourceRecord: toSourceRecord({ ...raw, title, summary, source, platform, url, publishedAt }),
      });
    } catch (error) {
      // Tek kirli/unparseable kayıt diğerlerini durdurmasın: kısa uyarı + atla.
      console.warn("[Medya] Atılan kayıt: işleme sırasında hata");
      continue;
    }
  }

  return normalized;
}

/**
 * Ham kayıtları dashboard snapshot'ları/bot alert'lerinden ve yabancı deprem
 * kayıtlarından arındırır. `normalizeMediaItems` içinde de çağrılır; tek başına
 * dispatcher ön kontrolü için de kullanılabilir.
 */
export function sanitizeMediaItems(rawItems = []) {
  const items = Array.isArray(rawItems) ? rawItems : [];
  const clean = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    if (isInternalSnapshotOrScannerItem(raw)) continue;
    const text = cleanMediaText(
      `${pickString(raw.title, raw.headline, raw.summary_title, raw.content, raw.description, raw.body)} ${pickString(
        raw.summary,
        raw.description,
        raw.body,
        raw.contentSnippet,
        raw.content,
        raw.text
      )}`
    );
    if (isNonGeographicDeepLevelNoise(text)) continue;
    if (isUnrelatedMemeOrTechNoise(text)) continue;
    if (isQuakeText(text) && isForeignOrOutOfRangeQuake(text)) continue;
    clean.push(raw);
  }
  return clean;
}

function tokenSet(text) {
  const tokens = normalizeMediaText(text)
    .split(" ")
    .filter((token) => token.length >= 3 && !STOP_WORDS.has(token) && !/^\d+$/.test(token));
  return new Set(tokens);
}

function titleSimilarity(a, b) {
  const aTokens = tokenSet(a);
  const bTokens = tokenSet(b);
  if (aTokens.size === 0 || bTokens.size === 0) return 0;
  let intersection = 0;
  for (const token of aTokens) if (bTokens.has(token)) intersection += 1;
  const union = new Set([...aTokens, ...bTokens]).size;
  return intersection / union;
}

/**
 * İki öğenin başlık/özetleri arasındaki ortak non-stopword içerik token sayısı.
 * Anlamlı birleşme kararı için kullanılır (en az 2 eş token gerekli).
 */
function contentTokenOverlapCount(item, cluster) {
  const a = tokenSet(`${item.title ?? ""} ${item.summary ?? ""}`);
  const b = tokenSet(`${cluster.title ?? ""} ${cluster.summary ?? ""}`);
  let count = 0;
  for (const token of a) if (b.has(token)) count += 1;
  return count;
}

function sharedValues(a = [], b = []) {
  const setB = new Set(b.map((v) => String(v)));
  return a.filter((value) => setB.has(String(value)));
}

function magnitudesClose(a = [], b = []) {
  if (a.length === 0 || b.length === 0) return true;
  return a.some((ma) => b.some((mb) => Math.abs(ma - mb) <= 0.7));
}

/** Deprem kümeleme için büyüklük kutusu: ±0.5 içinde aynı olay kabul edilir. */
function magnitudesBucketClose(a = [], b = [], tolerance = 0.5) {
  if (a.length === 0 || b.length === 0) return false;
  return a.some((ma) => b.some((mb) => Math.abs(ma - mb) <= tolerance));
}

const MUGLA_REGION_PATTERN =
  /(mugla|datça|datca|menteşe|mentese|marmaris|fethiye|dalaman|ula|milas|ortaca|köyceğiz|koycegez|seydikemer|yatağan|yatagan|kavaklıdere|kavaklidere|bodrum)/i;

/** Deprem kümeleme bölgesi: Muğla/Güney Ege ilçeleri tek bölge olarak gruplanır. */
function quakeRegionGroup(item) {
  const values = [...(item.districts || []), ...(item.eventRegions || [])];
  if (values.some((value) => MUGLA_REGION_PATTERN.test(value))) return "mugla-south-aegean";
  if (values.some((value) => /(datça-astypalaya|datca-astypalaya|gökova|gokova)/i.test(value))) {
    return "mugla-south-aegean";
  }
  return null;
}

/** Yerel (Türkiye) takvim günü; aynı gün birleştirme anahtarıdır. */
function quakeDayKey(dateString) {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return null;
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Europe/Istanbul",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(date);
    const get = (type) => parts.find((part) => part.type === type)?.value;
    return `${get("year")}-${get("month")}-${get("day")}`;
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

/** Büyüklük kutusu: en küçük/temsili büyüklüğü 0,5'e yuvarlar. */
function magnitudeBucket(magnitudes = []) {
  const values = (Array.isArray(magnitudes) ? magnitudes : [])
    .map(Number)
    .filter((value) => Number.isFinite(value) && value > 0);
  if (values.length === 0) return null;
  const primary = values[0];
  return Math.round(primary * 2) / 2;
}

function timeGapHours(a, b) {
  const ta = Date.parse(a?.publishedAt || 0);
  const tb = Date.parse(b?.publishedAt || 0);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 0;
  return Math.abs(ta - tb) / 36e5;
}

function canMerge(item, cluster, windowHours = 24) {
  if (!item || !cluster) return false;

  // Depremler: aynı Muğla/Güney Ege bölgesi + (aynı gün ve 0,5 büyüklük
  // kutusu) veya 24 saat içinde ±0.5 büyüklük. Aynı olayın farklı yayıncı
  // kopyaları ("6 kaynak" notları, koordinatlı USGS metinleri) tek karta girer.
  const itemQuake = isQuakeText(`${item.title} ${item.summary}`);
  const clusterQuake = isQuakeText(`${cluster.title} ${cluster.summary}`);
  if (itemQuake && clusterQuake && item.magnitudes.length > 0 && cluster.magnitudes.length > 0) {
    const itemRegion = quakeRegionGroup(item);
    const clusterRegion = quakeRegionGroup(cluster);
    if (!itemRegion || !clusterRegion || itemRegion !== clusterRegion) return false;

    const sameDay = quakeDayKey(item.publishedAt) === quakeDayKey(cluster.publishedAt);
    const itemBucket = magnitudeBucket(item.magnitudes);
    const clusterBucket = magnitudeBucket(cluster.magnitudes);
    if (sameDay && itemBucket !== null && clusterBucket !== null && itemBucket === clusterBucket) return true;
    if (timeGapHours(item, cluster) > windowHours) return false;
    return magnitudesBucketClose(item.magnitudes, cluster.magnitudes, 0.5);
  }

  if (timeGapHours(item, cluster) > windowHours) return false;

  const similarity = titleSimilarity(`${item.title} ${item.summary}`, `${cluster.title} ${cluster.summary}`);
  const itemEmergency = Boolean(item.emergency) || isEmergencyText(`${item.title} ${item.summary}`);
  const clusterEmergency = Boolean(cluster.emergency) || isEmergencyText(`${cluster.title} ${cluster.summary}`);
  const bothEmergency = itemEmergency && clusterEmergency;
  const magClose = magnitudesClose(item.magnitudes, cluster.magnitudes);
  const sharedDistrict = sharedValues(item.districts || [], cluster.districts || []).length > 0;
  const sharedEventRegion = sharedValues(item.eventRegions || [], cluster.eventRegions || []).length > 0;
  const sharedInstitution = sharedValues(item.institutions || [], cluster.institutions || []).length > 0;
  const sharedTopic = sharedValues(item.topics || [], cluster.topics || []).length > 0;

  // Depremler ile non-depremler asla birleştirilmez (Bodrum depremi ≠ Yatağan kaza).
  if (itemQuake !== clusterQuake) return false;

  // Farklı büyüklükteki depremler (örn. M4.2 ile M6.1) aynı olay değildir.
  if (item.magnitudes.length > 0 && cluster.magnitudes.length > 0 && !magClose) return false;

  // Yüksek benzerlik (yakın aynı başlık) her zaman birleştirir.
  if (similarity >= 0.62) return true;

  // Eş kanonik URL (aynı makalenin farklı kopyası) yalnızca anlamlı içerik
  // örtüşmesiyle birleştirilir — farklı kurumların aynı Yerel-Basın placeholder
  // URL'sini paylaşması gibi yanlış birleşmeleri engeller.
  const sameUrl = Boolean(item.url && cluster.url && item.url === cluster.url);
  const overlap = contentTokenOverlapCount(item, cluster);
  if (sameUrl && (overlap < 2 || similarity < 0.4)) return false;

  if (bothEmergency) {
    if (magClose && (sharedDistrict || sharedEventRegion || sharedInstitution)) return true;
    // Büyüklük bilgisi yoksa da yer/kayıt örtüşmesi güçlüyü birleştir.
    if (item.magnitudes.length === 0 && cluster.magnitudes.length === 0 && similarity >= 0.35) return true;
    if (similarity >= 0.72) return true;
  }

  if (sharedInstitution && sharedTopic && similarity >= 0.45) return true;
  if (sharedDistrict && sharedTopic && similarity >= 0.5) return true;
  if (sharedEventRegion && sharedTopic && similarity >= 0.5) return true;

  return false;
}

function mergeItemIntoCluster(cluster, item) {
  const source = item.sourceRecord || toSourceRecord(item);
  const alreadyPresent = cluster.sources.some(
    (existing) =>
      (existing.url && source.url && existing.url === source.url) ||
      (!existing.url && !source.url && existing.source === source.source && existing.title === source.title)
  );
  if (!alreadyPresent) cluster.sources.push(source);
  cluster.sources = dedupeSources(cluster.sources);

  cluster.magnitudes = [...new Set([...(cluster.magnitudes || []), ...(item.magnitudes || [])])].sort(
    (a, b) => a - b
  );
  cluster.districts = [...new Set([...(cluster.districts || []), ...(item.districts || [])])];
  cluster.institutions = [
    ...new Set([...(cluster.institutions || []), ...(item.institutions || [])]),
  ];
  cluster.eventRegions = [...new Set([...(cluster.eventRegions || []), ...(item.eventRegions || [])])];
  cluster.topics = [...new Set([...(cluster.topics || []), ...(item.topics || [])])];

  cluster.emergency = Boolean(cluster.emergency) || Boolean(item.emergency);
  cluster.title = [cluster.title, item.title].filter(Boolean).sort((a, b) => b.length - a.length)[0];
  cluster.summary = [cluster.summary, item.summary].filter(Boolean).sort((a, b) => b.length - a.length)[0];
  cluster.district = cluster.districts.find((d) => d !== "Muğla (il geneli)") || cluster.district || item.district || null;

  if (item.publishedAt && (!cluster.publishedAt || Date.parse(item.publishedAt) > Date.parse(cluster.publishedAt))) {
    cluster.publishedAt = item.publishedAt;
  }
  if (item.collectedAt && (!cluster.collectedAt || Date.parse(item.collectedAt) > Date.parse(cluster.collectedAt))) {
    cluster.collectedAt = item.collectedAt;
  }

  const itemRank = SEVERITY_RANK[item.severity] ?? 2;
  const clusterRank = SEVERITY_RANK[cluster.severity] ?? 2;
  if (itemRank > clusterRank) cluster.severity = item.severity;

  // En yeni kaynağın duyu/kaynak bilgisini temsilci yap; ton/şikâyet kaybı olmasın.
  // Aşırı net negatif sentiment korunur; nötr deprem kartı "Bilgi" kalır.
  if (item.collectedAt && (!cluster.representativeCollectedAt || Date.parse(item.collectedAt) >= Date.parse(cluster.representativeCollectedAt))) {
    cluster.representativeCollectedAt = item.collectedAt;
    if (
      cluster.sentiment !== "negative" &&
      (item.sentiment === "negative" ||
        item.sentiment === "positive" ||
        !cluster.sentiment ||
        cluster.sentiment === "neutral")
    ) {
      cluster.sentiment = item.sentiment;
      cluster.sentimentScore = item.sentimentScore;
    }
    cluster.platform = item.platform;
    cluster.source = item.source;
    cluster.url = item.url;
  }
  cluster.sourceCount = cluster.sources.length;
  return cluster;
}

function finalizeCluster(cluster) {
  // Kaynakları teksil et: tekrarlayan URL/yayıncı gider, iç etiketler gerçek
  // yayıncı varsa gizlenir. Başlık ve kaynak sayısı teksilden sonra hesaplanır.
  cluster.sources = dedupeSources(cluster.sources);
  cluster.sourceCount = cluster.sources.length;

  const title = buildClusterTitle({
    title: cluster.title,
    summary: cluster.summary,
    sources: cluster.sources,
    magnitudes: cluster.magnitudes,
    districts: cluster.districts,
    eventRegions: cluster.eventRegions,
    emergency: cluster.emergency,
    sourceCount: cluster.sources.length,
  });
  const cleanSummary = summarySuppressed(title, cluster.summary || "", cluster) ? "" : (cluster.summary || "");

  const representative =
    cluster.sources
      .map((source) => ({
        ...source,
        publishedAt: source.publishedAt || cluster.publishedAt,
      }))
      .sort((a, b) => compareNewestFirst(a, b))[0] || {};

  const classification = classifyMediaItem({
    title,
    summary: cluster.summary || "",
    source: representative.source || cluster.source || "Yerel Basın",
    platform: representative.platform || cluster.platform || "unknown",
    url: representative.url || cluster.url,
    sentiment: cluster.sentiment,
    sentiment_score: cluster.sentimentScore,
    severity: cluster.severity,
  });

  const first = cluster.sources[0] || {};
  return {
    id: deterministicId("media_cluster", `${title}|${cluster.publishedAt}`),
    title,
    summary: cleanSummary,
    content: [title, cluster.summary].filter(Boolean).join(" — ").slice(0, 1400),
    url: representative.url || cluster.url || first.url || null,
    source: representative.source || cluster.source || "Yerel Basın",
    platform: representative.platform || cluster.platform || "unknown",
    district: cluster.district,
    districts: cluster.districts || [],
    institutions: cluster.institutions || [],
    eventRegions: cluster.eventRegions || [],
    topics: cluster.topics || [],
    magnitudes: cluster.magnitudes || [],
    emergency: cluster.emergency,
    severity: cluster.severity || "normal",
    sentiment: cluster.sentiment || "neutral",
    sentimentScore: cluster.sentimentScore ?? null,
    publishedAt: cluster.publishedAt,
    collectedAt: cluster.collectedAt || new Date().toISOString(),
    section: classification.section,
    channel: classification.channel,
    tone: classification.tone,
    sourceCount: cluster.sources.length,
    sources: cluster.sources.map((source) => ({
      title: source.title,
      source: source.source,
      platform: source.platform,
      url: source.url,
      publishedAt: source.publishedAt || cluster.publishedAt,
    })),
    firstPublishedAt: cluster.sources
      .map((source) => source.publishedAt)
      .filter(Boolean)
      .sort(compareOldestFirst)[0] || cluster.publishedAt,
    lastPublishedAt: cluster.publishedAt,
    raw: cluster.raw || null,
  };
}

function buildCluster(item) {
  return {
    title: item.title,
    summary: item.summary,
    url: item.url,
    source: item.source,
    platform: item.platform,
    district: item.district,
    districts: item.districts || [],
    institutions: item.institutions || [],
    eventRegions: item.eventRegions || [],
    topics: item.topics || [],
    magnitudes: item.magnitudes || [],
    emergency: item.emergency,
    severity: item.severity || "normal",
    sentiment: item.sentiment || "neutral",
    sentimentScore: item.sentimentScore ?? null,
    publishedAt: item.publishedAt,
    collectedAt: item.collectedAt,
    sources: [item.sourceRecord || toSourceRecord(item)],
    representativeCollectedAt: item.collectedAt,
  };
}

/**
 * Aynı olayları 24 saatlik pencerede tek öğeye eşler. Kaynaklar URL/title bazında
 * tekilleştirilir ve her birinin linki korunur.
 */
export function clusterMediaItems(rawItems = [], options = {}) {
  const now = options.now instanceof Date ? options.now : new Date();
  const windowHours = Number.isFinite(Number(options.windowHours))
    ? Number(options.windowHours)
    : 24;
  const stats = options.stats;
  if (stats) stats.inClustering = true;
  const normalized = normalizeMediaItems(rawItems, { now, stats });
  const clusters = [];

  for (const item of [...normalized].sort(compareNewestFirst)) {
    let target = null;
    for (const cluster of clusters) {
      if (canMerge(item, cluster, windowHours)) {
        if (!target || cluster.sources.length < target.sources.length) target = cluster;
      }
    }
    if (target) mergeItemIntoCluster(target, item);
    else clusters.push(buildCluster(item));
  }

  const finalized = clusters.map(finalizeCluster).filter((cluster) => {
    const quake = isQuakeText(`${cluster.title} ${cluster.summary}`);
    if (!quake) return true;
    const maxMag = Math.max(...(cluster.magnitudes || []).map(Number).filter(Number.isFinite), -Infinity);
    const multi = (cluster.sourceCount || 1) >= 2;
    if (!multi && Number.isFinite(maxMag) && maxMag < 3.0) {
      if (stats) stats.dropped_quake = (stats.dropped_quake || 0) + 1;
      return false;
    }
    return true;
  });
  if (stats) stats.inClustering = false;
  return finalized.sort((a, b) => {
    const srcDiff = (b.sourceCount || 1) - (a.sourceCount || 1);
    if (srcDiff !== 0) return srcDiff;
    return compareNewestFirst(a, b);
  });
}

/** Aliased deterministic dedupe API. */
export function deduplicateMediaItems(rawItems = [], options = {}) {
  return clusterMediaItems(rawItems, options);
}

function protocolChangeToItem(change = {}) {
  const title = pickString(
    change.title,
    change.change_title,
    change.headline,
    change.name,
    change.description
  );
  if (!title) return null;
  return {
    title,
    summary: pickString(change.description, change.summary, change.body, change.details),
    source: pickString(change.source, change.source_name, "Muğla Valiliği / Protokol"),
    platform: "protocol_scrape",
    url: sanitizeHttpUrl(change.url || change.source_url),
    district: change.district || null,
    publishedAt:
      change.effective_date ||
      change.published_at ||
      change.publishedAt ||
      change.updated_at ||
      change.created_at ||
      new Date().toISOString(),
    severity: pickString(change.severity, "normal"),
    sentiment: "neutral",
  };
}

function flattenInputs(inputs = {}) {
  const items = [];
  if (Array.isArray(inputs.items)) items.push(...inputs.items);
  if (Array.isArray(inputs.mediaItems)) items.push(...inputs.mediaItems);
  if (Array.isArray(inputs.socialPosts)) items.push(...inputs.socialPosts);
  if (Array.isArray(inputs.monitorData)) items.push(...inputs.monitorData);
  if (Array.isArray(inputs.alerts)) items.push(...inputs.alerts);
  if (Array.isArray(inputs.protocolChanges)) {
    for (const change of inputs.protocolChanges) {
      const item = protocolChangeToItem(change);
      if (item) items.push(item);
    }
  }
  if (Array.isArray(inputs.protocolMembers)) {
    // Protokol üyelerini statik rozet olarak doldurmazsak da, atama/değişiklik
    // kayıtları yukarıdaki protocolChanges kanalından gelir. Üyeler yalnızca
    // doğrudan "atama/görev" alanı olanlara indirgenir.
    for (const member of inputs.protocolMembers) {
      if (!member) continue;
      const text = `${member.unvan || ""} ${member.kategori || ""}`;
      if (/(atama|atandı|atandi|görev|değişiklik|degisiklik)/i.test(text)) {
        items.push({
          title: `${member.isim || "Protokol üyesi"} — ${member.unvan || "görev"}`,
          summary: member.kategori || "",
          source: "Muğla Valiliği / Protokol",
          platform: "protocol_scrape",
          publishedAt: member.updated_at || new Date().toISOString(),
        });
      }
    }
  }
  return items;
}

/**
 * Ham inputlardan 4 bölümlük, tekilleştirilmiş medya bülteni üretir.
 * `socialPosts`, `monitorData`, `alerts`, `protocolChanges` birlikte verilebilir.
 */
export function buildMediaDigest(inputs = {}) {
  const now = inputs.now instanceof Date ? inputs.now : new Date();
  let rawItems = [];
  try {
    rawItems = flattenInputs(inputs);
  } catch (error) {
    console.warn("[Medya] Girdi okunamadı: boş bültenle devam ediliyor");
  }
  const stats = { input: rawItems.length, dropped_geo: 0, dropped_quake: 0, dropped_no_url: 0, kept: 0 };
  const normalized = normalizeMediaItems(rawItems, { now, stats });

  let clusters;
  try {
    clusters = clusterMediaItems(normalized, { now, stats });
  } catch (error) {
    // Kümeleme hatası olsa bile tekil kayıtlarla devam et; teslimat durmasın.
    console.warn("[Medya] Kümeleme hatası: tekil kayıtlarla devam ediliyor");
    if (stats) stats.inClustering = false;
    clusters = normalized.map((item) => ({
      ...item,
      sources: [item.sourceRecord].filter(Boolean),
      sourceCount: 1,
      representativeCollectedAt: item.collectedAt,
    }));
  }

  const items = [];
  for (const cluster of clusters) {
    try {
      const classification = classifyMediaItem(cluster);
      items.push({
        ...cluster,
        section: classification.section,
        channel: classification.channel,
        tone: classification.tone,
      });
    } catch (error) {
      // Tek kirli küme diğerlerinin yanında gizli kalır; bülten tamamlanır.
      console.warn("[Medya] Atılan küme: sınıflandırma sırasında hata");
    }
  }

  items.sort((a, b) => {
    const sectionRank = { acil_saha_deprem: 0, kurum_protokol: 1, vatandas_sesi: 2, ilan_duyuru_kultur: 3 };
    const rankDiff = sectionRank[a.section] - sectionRank[b.section];
    if (rankDiff !== 0) return rankDiff;
    const severityDiff = (SEVERITY_RANK[b.severity] ?? 2) - (SEVERITY_RANK[a.severity] ?? 2);
    if (severityDiff !== 0) return severityDiff;
    return compareNewestFirst(a, b);
  });

  const sections = MEDIA_SECTIONS.map((definition) => ({
    ...definition,
    items: items.filter((item) => item.section === definition.id),
  }));

  const bySection = Object.fromEntries(
    MEDIA_SECTIONS.map((definition) => [definition.id, sections.find((s) => s.id === definition.id)?.items.length ?? 0])
  );

  const gateDiagnostics = {
    ...stats,
    dropped_no_url: items.filter((item) => !item.url).length,
    kept: items.length,
  };

  return {
    generatedAt: now.toISOString(),
    items,
    sections,
    gateDiagnostics,
    counts: {
      total: items.length,
      sources: items.reduce((sum, item) => sum + item.sourceCount, 0),
      duplicatesMerged: Math.max(0, normalized.length - items.length),
      bySection,
    },
  };
}

function formatDigestDate(now = new Date()) {
  try {
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul",
      day: "numeric",
      month: "long",
      year: "numeric",
      weekday: "long",
    }).format(now);
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeTelegram(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function safeLink(url) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function sourceListText(item) {
  return (item.sources || [])
    .map((source) => {
      const label = source.source || source.platform || "Kaynak";
      const url = safeLink(source.url);
      return url ? `${label} — ${url}` : label;
    })
    .join(" | ");
}

function sourceListHtml(item, max = 6) {
  return (item.sources || [])
    .slice(0, max)
    .map((source) => {
      const label = escapeHtml(source.source || source.platform || "Kaynak");
      const url = safeLink(source.url);
      return url
        ? `${label} — <a href="${escapeHtml(url)}" style="color:#34d399;text-decoration:underline;">↗</a>`
        : label;
    })
    .join(" · ");
}

/**
 * Düz metin (e-posta plain text / Telegram ön cevap) sürümü.
 * Boş bölümler atlanır; her öğede kaynak linkleri yer alır.
 */
export function renderMediaDigestText(digest, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(digest?.generatedAt || Date.now());
  const siteUrl = (safeLink(options.siteUrl) || "https://muglamonitor.vercel.app").replace(/\/+$/, "");
  const unsubscribeUrl = safeLink(options.unsubscribeUrl) || `${siteUrl}/?newsletter_manage=1`;
  const body = renderMediaDigestSectionsText(digest, options);
  const lines = [
    "Muğla Monitör — Günlük Bülten",
    formatDigestDate(now),
    "",
    body,
    "",
    `Muğla Monitör'ü Aç: ${siteUrl}`,
    `Abonelikten çık (KVKK/İYS): ${unsubscribeUrl}`,
    "Bu bülten yalnızca Muğla ile ilgili doğrulanmış gelişmeleri içerir.",
  ];
  return lines.filter((line, index, array) => !(line === "" && array[index - 1] === "")).join("\n").trim();
}

const RAW_URL_IN_TEXT = /https?:\/\/\S+/gi;
const HASHTAG_ONLY_LINE = /^#[\w\u00c0-\u024f-]+(?:\s+#\w+)*$/;
const CHANNEL_TONE_LABEL = /(?:Kanal|Ton)\s*:\s*[^·|]{1,120}/gi;

function stripInlineUrls(text) {
  return String(text ?? "")
    .replace(RAW_URL_IN_TEXT, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stripHashtagSpam(text) {
  const lines = String(text ?? "").split(/\n+/).filter((line) => {
    const trimmed = line.trim();
    if (!trimmed) return true;
    return !HASHTAG_ONLY_LINE.test(trimmed);
  });
  let out = lines.join(" ");
  out = out.replace(/\s*#[\w\u00c0-\u024f-]{2,}/g, " ");
  return out.replace(/\s+/g, " ").trim();
}

function stripChannelToneLabels(text) {
  return String(text ?? "")
    .replace(CHANNEL_TONE_LABEL, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Tek ortak temizleme: HTML varlıkları (decodeHtmlEntities), tekrarlayan başlık
 * yarısı (stripRepeatedTitleHalf), ham URL'ler, &nbsp; ve #hashtag spam,
 * "Kanal: ... · Ton: ..." etiketleri kaldırır.
 */
export function sanitizeDigestText(raw, options = {}) {
  const { max = 0, stripTitle = false } = options;
  let text = decodeHtmlEntities(raw);
  text = stripChannelToneLabels(text);
  text = stripInlineUrls(text);
  text = stripHashtagSpam(text);
  text = text.replace(/[\u200B-\u200D\u200E\u200F\uFEFF\u00AD]/g, "");
  text = text.replace(/\s+/g, " ").trim();
  if (stripTitle) text = stripRepeatedTitleHalf(text);
  if (max > 0) text = truncate(text, max);
  return text;
}

function formatItemTime(iso) {
  const value = iso ? new Date(iso) : new Date();
  if (Number.isNaN(value.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul",
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(value);
  } catch {
    return value.toISOString().slice(0, 16).replace("T", " ");
  }
}

function domainOf(url) {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

const SOCIAL_PLATFORMS = new Set(["bluesky", "mastodon"]);
const MAX_DIGEST_NEWS = 15;
const MAX_DIGEST_SOCIAL = 5;

const BARE_SITE_OR_SECTION_RE =
  /^(?:https?:\/\/)?(?:www\.)?[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(?:[/?#]\S*)?$/i;
const SECTION_NAME_RE =
  /^(?:haber|haberler|duyuru|duyurular|sosyal\s+medya|etkinlik|etkinlikler|ilan|ilanlar|ana\s+sayfa|giris|hakinda|iletisim|site|web\s+sitesi)$/i;

const PLACE_NAME_KEYS = new Set(
  [...DISTRICTS, "Muğla", "Muğla Büyükşehir"].map((value) => normalizeMediaText(value))
);

function isSocialPlatform(item) {
  return SOCIAL_PLATFORMS.has(String(item?.platform || "").toLowerCase());
}

/**
 * Yayıncı adayıları: temiz etiket, ham handle/e-posta, alan adı ve (çok
 * kelimeli kurum adlarındaki) ilk kelime. "Yatağan" gibi ilçe adları yayıncı
 * değildir; bu yüzden place adları listeye alınmaz.
 */
function publisherLabelCandidates({ source, sources = [], url } = {}) {
  const labels = new Set();
  const multiWordSources = [];

  const addSource = (value) => {
    const raw = String(value ?? "").trim();
    if (!raw) return;
    const clean = cleanPublisherLabel(raw);
    if (clean && clean !== "Yerel Basın") {
      labels.add(clean);
      multiWordSources.push(clean);
    }
    if (raw && clean !== "Yerel Basın") labels.add(raw);
  };

  addSource(source);
  for (const entry of sources) addSource(entry?.source || entry?.platform);

  const domains = new Set();
  for (const candidate of [url, ...sources.map((entry) => entry?.url)]) {
    const domain = domainOf(candidate);
    if (!domain) continue;
    domains.add(domain);
    const host = domain.split(".")[0];
    if (host && !PLACE_NAME_KEYS.has(normalizeMediaText(host)) && host.length >= 4) {
      domains.add(host);
    }
  }
  for (const domain of domains) labels.add(domain);

  for (const label of multiWordSources) {
    if (label.includes(".") && !label.includes(" ")) continue;
    const firstWord = label.split(/\s+/)[0];
    if (firstWord && firstWord.length >= 4 && !PLACE_NAME_KEYS.has(normalizeMediaText(firstWord))) {
      labels.add(firstWord);
    }
  }

  return [...labels].sort((a, b) => b.length - a.length);
}

/**
 * Başlığın sonda " - Yayıncı" ekinini kaldırır. "(N kaynak)" soneki korunur;
 * HTML render'da bu sonek ayrıca düşürülür. Kısa/kırık başlıklarda asla
 * üzerinde tahmin yok: orijinal başlık döner.
 */
export function stripPublisherFromTitle(title, source = "", url = "", sources = []) {
  const value = String(title ?? "").trim();
  if (!value) return value;

  const countMatch = value.match(/^(.*?)\s*\((\d+)\s*kaynak\)\s*$/i);
  const base = countMatch ? countMatch[1].trim() : value;
  const suffix = countMatch ? ` (${countMatch[2]} kaynak)` : "";

  const labels = publisherLabelCandidates({ source, url, sources });
  if (labels.length === 0) return value;

  let stripped = base;
  for (const label of labels) {
    const escaped = escapeRegExp(label);
    const re = new RegExp(`\\s+[-\\u2013\\u2014]\\s+${escaped}$`, "i");
    if (re.test(stripped)) {
      stripped = stripped.replace(re, "").trim();
      break;
    }
  }

  if (stripped.length < 8) return value;
  return stripped + suffix;
}

function displayTitleHtml(item) {
  const raw = sanitizeDigestText(item.title, { max: 260, stripTitle: true });
  const countMatch = raw.match(/^(.*?)\s*\((\d+)\s*kaynak\)\s*$/i);
  const base = countMatch ? countMatch[1].trim() : raw;
  const stripped = stripPublisherFromTitle(base, item.source, item.url, item.sources);
  return stripped || "Doğrulanmış gelişme";
}

function displayTitleText(item) {
  const raw = sanitizeDigestText(item.title, { max: 260, stripTitle: true });
  const countMatch = raw.match(/^(.*?)\s*\((\d+)\s*kaynak\)\s*$/i);
  const base = countMatch ? countMatch[1].trim() : raw;
  const suffix = countMatch ? ` (${countMatch[2]} kaynak)` : "";
  const stripped = stripPublisherFromTitle(base, item.source, item.url, item.sources);
  return `${stripped || "Doğrulanmış gelişme"}${suffix}`;
}

/** Özet yalnızca başlığı veya yayıncıyı tekrarlıyorsa gizle; fetch/uydurma yok. */
function summarySuppressed(title, summary, item) {
  const cleanTitle = String(title || "").trim();
  const cleanSummary = String(summary || "").trim();
  if (!cleanSummary) return true;

  const source = item?.source || item?.sources?.[0]?.source || "";
  if (isRedundantSummary(cleanTitle, cleanSummary, source)) return true;

  const labels = publisherLabelCandidates({
    source,
    url: item?.url,
    sources: item?.sources || [],
  });
  const normalizedTitle = normalizeMediaText(cleanTitle);
  let withoutPublishers = normalizeMediaText(cleanSummary);
  for (const label of labels) {
    const key = normalizeMediaText(label);
    if (key) withoutPublishers = withoutPublishers.split(key).join(" ");
  }
  withoutPublishers = normalizeMediaText(withoutPublishers);

  if (!withoutPublishers) return true;
  if (normalizedTitle && withoutPublishers === normalizedTitle) return true;
  if (
    normalizedTitle.length >= 20 &&
    withoutPublishers.length <= 140 &&
    normalizedTitle.includes(withoutPublishers)
  ) {
    return true;
  }
  return false;
}

function renderSourceEntries(item, limit = Infinity) {
  const seen = new Set();
  const entries = [];
  const sources =
    Array.isArray(item?.sources) && item.sources.length > 0
      ? item.sources
      : [{ source: item?.source, platform: item?.platform, url: item?.url }];

  for (const entry of sources) {
    const label = cleanPublisherLabel(entry?.source || entry?.platform || "");
    if (!label) continue;
    const key = label.toLocaleLowerCase("tr-TR");
    if (seen.has(key)) continue;
    seen.add(key);
    entries.push({ label, url: safeLink(entry?.url) || "" });
    if (entries.length >= limit) break;
  }
  return entries;
}

function renderSourceNamesHtml(item) {
  if ((item.sourceCount || 1) <= 1) return "";
  const entries = renderSourceEntries(item);
  if (entries.length === 0) return "";
  const visible = entries.slice(0, 3);
  const extra = Math.max(0, entries.length - visible.length);
  const names = visible
    .map(({ label, url }) =>
      url
        ? `<a href="${escapeHtml(url)}" style="color:#70757a;text-decoration:underline;">${escapeHtml(label)}</a>`
        : escapeHtml(label)
    )
    .join(" · ");
  return `<div style="margin-top:6px;font-size:12px;line-height:1.4;color:#70757a;">${names}${
    extra > 0 ? ` · +${extra} daha` : ""
  }</div>`;
}

function isBareSocialItem(item) {
  const title = sanitizeDigestText(item.title, { max: 260 });
  if (!title) return true;
  const source = String(item.source || item.sources?.[0]?.source || "").trim();
  if (BARE_SITE_OR_SECTION_RE.test(title)) return true;
  if (SECTION_NAME_RE.test(normalizeMediaText(title))) return true;
  if (source && normalizeMediaText(title) === normalizeMediaText(source)) return true;
  if (source && BARE_SITE_OR_SECTION_RE.test(source) && normalizeMediaText(title) === normalizeMediaText(domainOf(source))) {
    return true;
  }
  return false;
}

function itemPublishedAt(item) {
  return item?.publishedAt || item?.firstPublishedAt || item?.published_at || item?.collectedAt || "";
}

/** DD MMM HH:MM · <İlçe> · <domain> — kanal/ton etiketleri yok. */
function itemMetaText(item) {
  const parts = [formatItemTime(itemPublishedAt(item))];
  if (item.district) parts.push(item.district);
  const domain = domainOf(item.url || (item.sources || [])[0]?.url);
  if (domain) parts.push(domain);
  return parts.join(" · ");
}

function itemMetaHtml(item) {
  return escapeHtml(itemMetaText(item));
}

function formatDigestSourceDate(publishedAt = "") {
  if (!publishedAt) return "";
  try {
    const d = new Date(publishedAt);
    if (Number.isNaN(d.getTime())) return "";
    const parts = new Intl.DateTimeFormat("tr-TR", {
      timeZone: "Europe/Istanbul",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(d);
    const get = (type) => parts.find((p) => p.type === type)?.value || "";
    return `${get("day")} ${get("month")} ${get("hour")}:${get("minute")}`;
  } catch {
    return "";
  }
}

/** Başlığın öndeki varlık kelimesini (Muğla / ilçe / Muğla Büyükşehir) kalınlaştırır. */
function renderLeadEntityHeadline(headline = "") {
  const escaped = escapeHtml(headline);
  const entities = [...DISTRICTS, "Muğla Büyükşehir", "Muğla", "Büyükşehir"].sort(
    (a, b) => b.length - a.length
  );
  let result = escaped;
  for (const ent of entities) {
    const re = new RegExp(`(^|\\s)(${escapeRegExp(ent)})(\\s|$|[:.,])`, "i");
    if (re.test(result)) {
      result = result.replace(re, "$1<strong>$2</strong>$3");
      break;
    }
  }
  return result;
}

function renderNewsCardHtml(item) {
  const title = displayTitleHtml(item);
  const url = safeLink(item.url) || safeLink(item.sources?.[0]?.url);
  const headlineHtml = url
    ? `<a href="${escapeHtml(url)}" style="color:#1155cc;text-decoration:none;">${renderLeadEntityHeadline(title)}</a>`
    : renderLeadEntityHeadline(title);

  const firstSource = item.sources?.[0] || {};
  const sourceLabel = cleanPublisherLabel(firstSource.source || firstSource.platform || item.source || "");
  const dateStr = formatDigestSourceDate(itemPublishedAt(item));
  const district = item.district || "";
  const domain = domainOf(item.url || firstSource.url);
  const clustered = (item.sourceCount || 1) > 1;
  const metaParts = clustered
    ? [dateStr, district, domain].filter(Boolean)
    : [sourceLabel, dateStr, district].filter(Boolean);

  const summaryRaw = sanitizeDigestText(item.summary, { max: 900 });
  const summary = summarySuppressed(title, summaryRaw, item) ? "" : truncate(summaryRaw, 220);
  const summaryHtml = summary
    ? `<div style="color:#202124;font-size:13px;line-height:1.5;max-height:42px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;margin-bottom:6px;">${escapeHtml(summary)}…</div>`
    : "";

  return `
      <tr>
        <td style="padding:0 0 12px 0;">
          <div style="background:#ffffff;border:none;border-radius:0;padding:12px 16px;">
            <div style="color:#1155cc;font-size:18px;font-weight:400;line-height:1.4;margin-bottom:5px;">${headlineHtml}</div>
            ${
              metaParts.length
                ? `<div style="color:#70757a;font-size:13px;line-height:1.4;margin-bottom:5px;">${escapeHtml(metaParts.join(" · "))}</div>`
                : ""
            }
            ${summaryHtml}
            ${renderSourceNamesHtml(item)}
          </div>
        </td>
      </tr>`;
}

function renderNewsBlockHtml(newsItems, remaining) {
  const cards = newsItems.map(renderNewsCardHtml).join("");
  return `
    <tr>
      <td style="padding:0 0 16px 0;">
        <div style="font-size:11px;font-weight:600;letter-spacing:1px;text-transform:uppercase;color:#5f6368;border-bottom:1px solid #e5e7eb;padding-bottom:8px;margin-bottom:12px;">HABERLER</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          ${cards}
          ${remaining > 0 ? `<tr><td style="padding:8px 0;font-size:12px;line-height:1.5;color:#70757a;">... ve ${remaining} daha haber</td></tr>` : ""}
        </table>
      </td>
    </tr>`;
}

function renderSocialCardHtml(item) {
  const title = sanitizeDigestText(item.title, { max: 260 });
  const url = safeLink(item.url) || safeLink(item.sources?.[0]?.url);
  const headline = url
    ? `<a href="${escapeHtml(url)}" style="color:#1155cc;text-decoration:none;">${escapeHtml(title)}</a>`
    : escapeHtml(title);
  const platformLabel = String(item.platform || "").toLowerCase() === "bluesky" ? "Bluesky" : "Mastodon";
  const author = String(item.source || item.sources?.[0]?.source || "").trim() || "Sosyal Medya";
  const date = formatDigestSourceDate(itemPublishedAt(item));
  const meta = [platformLabel, author, date].filter(Boolean).join(" · ");
  return `
      <tr>
        <td style="padding:0 0 10px 0;">
          <div style="padding:10px 12px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:8px;">
            <div style="color:#1155cc;font-size:15px;font-weight:400;line-height:1.4;margin-bottom:3px;">${headline}</div>
            <div style="color:#70757a;font-size:12px;line-height:1.4;">${escapeHtml(meta)}</div>
          </div>
        </td>
      </tr>`;
}

function renderSocialBlockHtml(socialItems, remaining) {
  const rows = socialItems.map(renderSocialCardHtml).join("");
  return `
    <tr>
      <td style="padding:16px 0 0 0;">
        <div style="font-size:11px;font-weight:600;letter-spacing:1px;text-transform:uppercase;color:#5f6368;border-bottom:1px solid #e5e7eb;padding-bottom:8px;margin-bottom:12px;">Sosyal Medya</div>
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0">
          ${rows}
          ${remaining > 0 ? `<tr><td style="padding:6px 0;font-size:12px;line-height:1.5;color:#70757a;">... ve ${remaining} daha sosyal gönderi</td></tr>` : ""}
        </table>
      </td>
    </tr>`;
}

export function renderMediaDigestSectionsHtml(digest, options = {}) {
  const requestedMaxNews = Number.isFinite(Number(options.maxPerSection))
    ? Number(options.maxPerSection)
    : MAX_DIGEST_NEWS;
  const maxNews = Math.min(MAX_DIGEST_NEWS, requestedMaxNews);
  const maxSocial = Number.isFinite(Number(options.maxSocial))
    ? Number(options.maxSocial)
    : MAX_DIGEST_SOCIAL;

  const allItems = digest?.items || [];
  const newsItems = allItems.filter((item) => !isSocialPlatform(item));
  const socialItems = allItems.filter((item) => isSocialPlatform(item));

  if (newsItems.length === 0 && socialItems.length === 0) return "";

  const blocks = [];
  if (newsItems.length > 0) {
    const visible = newsItems.slice(0, maxNews);
    blocks.push(renderNewsBlockHtml(visible, newsItems.length - visible.length));
  }

  const visibleSocial = socialItems.filter((item) => !isBareSocialItem(item));
  if (visibleSocial.length > 0) {
    const visible = visibleSocial.slice(0, maxSocial);
    blocks.push(
      renderSocialBlockHtml(visible, visibleSocial.length - visible.length)
    );
  }

  return blocks.join("");
}

function renderNewsTextItem(item) {
  const headline = displayTitleText(item);
  const summaryRaw = sanitizeDigestText(item.summary, { max: 220 });
  const summary = summarySuppressed(headline, summaryRaw, item) ? "" : summaryRaw;
  const lines = ["• " + headline];
  if (summary) lines.push(summary);
  lines.push(itemMetaText(item));

  const entries = renderSourceEntries(item);
  if ((item.sourceCount || 1) > 1 && entries.length > 0) {
    const visible = entries.slice(0, 3);
    const extra = Math.max(0, entries.length - visible.length);
    lines.push(
      `↳ ${item.sourceCount} benzer kaynak: ${visible
        .map((entry) => entry.label)
        .join(" · ")}${extra > 0 ? ` +${extra} daha` : ""}`
    );
  }
  return lines.join("\n");
}

function renderSocialTextItem(item) {
  const title = sanitizeDigestText(item.title, { max: 260 });
  const platformLabel = String(item.platform || "").toLowerCase() === "bluesky" ? "Bluesky" : "Mastodon";
  const author = String(item.source || item.sources?.[0]?.source || "").trim() || "Sosyal Medya";
  const date = formatItemTime(itemPublishedAt(item));
  return `• ${title}\n  ${[platformLabel, author, date].filter(Boolean).join(" · ")}`;
}

export function renderMediaDigestSectionsText(digest, options = {}) {
  const requestedMaxNews = Number.isFinite(Number(options.maxPerSection))
    ? Number(options.maxPerSection)
    : MAX_DIGEST_NEWS;
  const maxNews = Math.min(MAX_DIGEST_NEWS, requestedMaxNews);
  const maxSocial = Number.isFinite(Number(options.maxSocial))
    ? Number(options.maxSocial)
    : MAX_DIGEST_SOCIAL;

  const allItems = digest?.items || [];
  const newsItems = allItems.filter((item) => !isSocialPlatform(item));
  const socialItems = allItems
    .filter((item) => isSocialPlatform(item))
    .filter((item) => !isBareSocialItem(item));

  if (newsItems.length === 0 && socialItems.length === 0) {
    return "Bu dönem için gösterilebilir medya kaydı bulunmuyor.";
  }

  const parts = [];
  if (newsItems.length > 0) {
    parts.push(newsItems.slice(0, maxNews).map(renderNewsTextItem).join("\n\n"));
    const remaining = newsItems.length - Math.min(newsItems.length, maxNews);
    if (remaining > 0) parts.push(`... ve ${remaining} daha haber`);
  }
  if (socialItems.length > 0) {
    parts.push("Sosyal Medya");
    parts.push(socialItems.slice(0, maxSocial).map(renderSocialTextItem).join("\n\n"));
    const remaining = socialItems.length - Math.min(socialItems.length, maxSocial);
    if (remaining > 0) parts.push(`... ve ${remaining} daha sosyal gönderi`);
  }
  return parts.join("\n\n");
}

/** E-posta HTML sürümü — Google Alerts / Talkwalker Alerts tarzı düz akış (beyaz zemin, mavi başlık linkleri). */
export function renderMediaDigestHtml(digest, options = {}) {
  const now = options.now instanceof Date ? options.now : new Date(digest?.generatedAt || Date.now());
  const siteUrl = (safeLink(options.siteUrl) || "https://muglamonitor.vercel.app").replace(/\/+$/, "");
  const dateLabel = escapeHtml(formatDigestDate(now));
  const feedHtml = renderMediaDigestSectionsHtml(digest, options);
  const unsubscribeUrl = safeLink(options.unsubscribeUrl) || `${siteUrl}/?newsletter_manage=1`;

  return `<!doctype html>
<html lang="tr">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width,initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>Muğla Monitör — Günlük Bülten</title>
  </head>
  <body style="margin:0;padding:0;background-color:#ffffff;color:#202124;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#ffffff;padding:20px 10px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:640px;background-color:#ffffff;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;">
            <tr>
              <td style="background-color:#ffffff;border-bottom:1px solid #e5e7eb;padding:20px 24px;">
                <div style="font-size:16px;line-height:1.3;font-weight:700;color:#202124;">Muğla Monitör — Günlük Bülten</div>
                <div style="font-size:13px;line-height:1.5;color:#5f6368;margin-top:4px;">${dateLabel}</div>
              </td>
            </tr>
            ${feedHtml || `<tr><td style="padding:20px 24px;font-size:14px;color:#3c4043;">Bu dönem için gösterilebilir medya kaydı bulunmuyor.</td></tr>`}
            <tr>
              <td style="background-color:#ffffff;border-top:1px solid #e5e7eb;padding:18px 24px 22px;">
                <div style="font-size:13px;line-height:1.6;color:#3c4043;text-align:center;">
                  <a href="${escapeHtml(siteUrl)}" style="color:#1a0dab;font-weight:600;text-decoration:underline;">Muğla Monitör'ü Aç</a>
                </div>
                <div style="font-size:11px;line-height:1.6;color:#5f6368;text-align:center;margin-top:10px;">
                  Bu bülten yalnızca Muğla ile ilgili doğrulanmış gelişmeleri içerir. Abonelikten çıkmak için <a href="${escapeHtml(unsubscribeUrl)}" style="color:#5f6368;text-decoration:underline;">buraya</a> tıklayın.
                </div>
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function telegramItemLines(item, summaryMax = 200) {
  const rawHeadline = sanitizeDigestText(item.title, { max: 260, stripTitle: true });
  const rawSummary = sanitizeDigestText(item.summary, { max: summaryMax });
  const headline = escapeTelegram(rawHeadline);
  const summary = isRedundantSummary(rawHeadline, rawSummary, item.source)
    ? ""
    : escapeTelegram(rawSummary);
  const lines = [`• <a href="${escapeTelegram(safeLink(item.url) || "https://muglamonitor.vercel.app")}"><b>${headline}</b></a>`];
  if (summary) lines.push(summary);

  const meta = itemMetaHtml(item)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  lines.push(`<i>${escapeTelegram(meta)}</i>`);

  const clustered = (item.sources || []).filter((source) => safeLink(source.url));
  if (clustered.length > 1 && (item.sourceCount || 1) > 1) {
    const links = clustered
      .slice(0, 5)
      .map(
        (source) =>
          `<a href="${escapeTelegram(safeLink(source.url))}">${escapeTelegram(source.source || source.platform || "Kaynak")}</a>`
      )
      .join(" · ");
    const extra = Math.max(0, (item.sourceCount || 1) - Math.min(5, clustered.length));
    lines.push(`<i>↳ ${item.sourceCount} benzer kaynak: ${links}${extra > 0 ? ` +${extra} daha` : ""}</i>`);
  }
  return lines;
}

function buildTelegramMessage(digest, options, maxItems) {
  const now = options.now instanceof Date ? options.now : new Date(digest?.generatedAt || Date.now());
  const siteUrl = safeLink(options.siteUrl) || "https://muglamonitor.vercel.app";
  const parts = [`📍 <b>Muğla Monitör — Günlük Bülten</b>`, `<i>${escapeTelegram(formatDigestDate(now))}</i>`, ""];

  const items = (digest?.items || []).slice(0, maxItems);
  for (const item of items) {
    parts.push(...telegramItemLines(item));
    parts.push("");
  }

  parts.push(`🔗 <a href="${escapeTelegram(siteUrl)}">Muğla Monitör Canlı Panel</a>`);
  return parts.join("\n").replace(/\n{3,}/g, "\n\n");
}

/** Telegram HTML (`parse_mode: HTML`) sürümü — düz akış, 4096 sınırına temiz biçimde uyar. */
export function renderMediaDigestTelegramHtml(digest, options = {}) {
  const maxLength = Number.isFinite(Number(options.maxLength))
    ? Number(options.maxLength)
    : 4096;
  const siteUrl = safeLink(options.siteUrl) || "https://muglamonitor.vercel.app";
  const now = options.now instanceof Date ? options.now : new Date(digest?.generatedAt || Date.now());

  for (let maxItems = 20; maxItems >= 1; maxItems -= 1) {
    const message = buildTelegramMessage(digest, { ...options, now, siteUrl }, maxItems);
    if (message.length <= maxLength) return message;
  }

  // Son çare: yalnızca başlık + en yeni tek öğe (etiket yarım kalmaz).
  const single = digest?.items?.[0];
  const fallback = single
    ? `📍 <b>Muğla Monitör — Günlük Bülten</b>\n${telegramItemLines(single).join("\n")}\n🔗 <a href="${escapeTelegram(siteUrl)}">Muğla Monitör Canlı Panel</a>`
    : `📍 <b>Muğla Monitör — Günlük Bülten</b>\n🔗 <a href="${escapeTelegram(siteUrl)}">Muğla Monitör Canlı Panel</a>`;
  return fallback.length <= maxLength ? fallback : `${fallback.slice(0, Math.max(0, maxLength - 40))}…`;
}
export function buildMediaDigestEmail(inputsOrDigest, options = {}) {
  const digest = inputsOrDigest && Array.isArray(inputsOrDigest.sections) ? inputsOrDigest : buildMediaDigest(inputsOrDigest || {});
  const now = options.now instanceof Date ? options.now : new Date(digest?.generatedAt || Date.now());
  const siteUrl = safeLink(options.siteUrl) || "https://muglamonitor.vercel.app";
  const unsubscribeUrl = options.unsubscribeUrl || `${siteUrl}/?newsletter_manage=1`;
  const html = renderMediaDigestHtml(digest, { ...options, now, siteUrl });
  const text = renderMediaDigestText(digest, {
    ...options,
    now,
    siteUrl,
    unsubscribeUrl: options.unsubscribeUrl || `${siteUrl.replace(/\/+$/, "")}/?newsletter_manage=1`,
  });
  return {
    subject: "Muğla Monitör — Günlük Şehir Bülteni",
    html,
    text,
    unsubscribeUrl,
    counts: digest?.counts || null,
  };
}

/**
 * Ajan/dispatcher için pratik sarmalar. `buildAgentTelegramDigestHtml` ve
 * `buildAgentNewsletterEmailHtml` bu sarmalları kullanır.
 */
export function buildMediaMonitoringDigest(inputs = {}) {
  return buildMediaDigest(inputs);
}

export function buildMediaMonitoringTelegramHtml(inputs = {}) {
  const digest = buildMediaDigest(inputs);
  return renderMediaDigestTelegramHtml(digest, {
    now: inputs.now,
    siteUrl: inputs.siteUrl,
  });
}

export function buildMediaMonitoringEmail(inputs = {}) {
  const digest = buildMediaDigest(inputs);
  return buildMediaDigestEmail(digest, {
    now: inputs.now,
    siteUrl: inputs.siteUrl,
    unsubscribeUrl: inputs.unsubscribeUrl,
  });
}

export function buildMediaMonitoringText(inputs = {}) {
  const digest = buildMediaDigest(inputs);
  return renderMediaDigestText(digest, { now: inputs.now, siteUrl: inputs.siteUrl });
}

const GATE_BANNED_PATTERNS = [
  /ortalama duygu/i,
  /baseline\s*~?\s*[\d.,]+\s*\/?\s*(?:sa|saat)/i,
  /[×x]\s*[\d.,]+\s*art[iı][şs]/i,
  /\bspike[ _-]?scan(?:ner)?\b/i,
  /\bşehir\s+nabz[ıi]\b/i,
  /\bani\s+yo[ğg]unluk\s+s[ıi][çc]ramas[ıi]/i,
  /\bprotocol\s+change:/i,
  /\bprotokol\s+değişikliği\b/i,
  /\bDEMO\b/i,
  /\bgenel\b(?=\s*:)/i,
  /\b\d+\s+(?:kayıt|sinyal|gönderi|gelişme|başlık)\s+(?:işlendi|incelendi|analiz\s+edildi)/i,
  /\bolumlu\s+\d+\s*\/\s*olumsuz\s+\d+\s*\/\s*n[oö]tr\s+\d+/i,
];

function stripTagsLite(value) {
  return String(value ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isValidHttpUrl(value) {
  const match = String(value ?? "").match(/href=["'](https?:\/\/[^"']+)["']/i)
    || String(value ?? "").match(/(https?:\/\/[^\s<>"']+)/i);
  if (!match) return false;
  try {
    const parsed = new URL(match[1]);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Quality gate sayacı — düz (Google Alerts) akış ile eski bullet akışını birlikte
 * tanır. PR #125'in düz akışına geçmesiyle `•`/`<li>` tabanlı sayaç 0 dönüyordu;
 * şimdi HTML item bloklarını (veya metin bloklarını) doğrudan sayar.
 * Kriter: metin ≥15 karakter, yasaklı telemetri yokü ve (HTML'de) geçerli kaynak linki.
 */
export function countVerifiedDigestItemsFromContent({ html = "", text = "" } = {}) {
  const htmlStr = String(html ?? "");
  const textStr = String(text ?? "");
  const flatCandidates = new Map();
  const legacyCandidates = new Map();
  const addFlat = (raw) => {
    const clean = stripTagsLite(raw);
    if (!clean) return;
    if (/Canlı Panel|Saha gözlemlerinizi|Muğla Monitör'ü Aç|Bu bülten yalnızca/i.test(clean)) return;
    flatCandidates.set(clean, raw);
  };
  const addLegacy = (raw) => {
    const clean = stripTagsLite(raw);
    if (clean) legacyCandidates.set(clean, raw);
  };

  // Telegram düz akış: boş satırlarla ayrılmış bloklar; <b> başlık + geçerli link.
  for (const block of htmlStr.split(/\n{2,}/)) {
    if (/<b>[^<]{15,}/.test(block) && /href=["']https?:\/\//i.test(block) && !/^[•\-\*]\s*/m.test(block)) {
      addFlat(block);
    }
  }

  // E-posta düz akış: her öğe `padding:14px 0 16px;border-top:...` div'inde başlar.
  for (const block of htmlStr.split(/padding:14px 0 16px;border-top:1px solid #e5e7eb/i)) {
    if (/font-size:16px/.test(block) && /<a href=["']https?:\/\//i.test(block) && !/^[•\-\*]\s*/m.test(block)) {
      addFlat(block);
    }
  }

  const usedFlat = flatCandidates.size > 0;
  const candidates = usedFlat ? flatCandidates : legacyCandidates;

  // Eski akış (• / <li>) ve "Günün Özeti" paragrafları yalnızca düz akış yoksa.
  if (!usedFlat) {
    for (const line of `${htmlStr}\n${textStr}`.split("\n")) {
      const trimmed = line.trim();
      if (/^[•\-\*]/.test(trimmed) || /^<li[^>]*>/i.test(trimmed)) addLegacy(trimmed);
    }
    const summary = `${htmlStr}\n${textStr}`.split(/Günün Özeti|GÜNÜN ÖZETİ/i)[1];
    if (summary) {
      for (const paragraph of summary.split(/<\/p>|\n\n|\.\s+/)) {
        const clean = stripTagsLite(paragraph);
        if (clean.length >= 20) addLegacy(clean);
      }
    }
  }

  let count = 0;
  for (const [candidate, raw] of candidates) {
    if (candidate.length < 15) continue;
    if (GATE_BANNED_PATTERNS.some((pattern) => pattern.test(candidate))) continue;
    // Düz akış (HTML blokları): geçerli kaynak linki zorunludur.
    // Eski akış (• / <li> / paragraf): link opsiyoneldir, başlık özeti sayılır.
    if (usedFlat) {
      const hasUrl = /href=["']?https?:/i.test(raw) || /https?:\/\//i.test(candidate);
      if (!hasUrl) continue;
      if (!isValidHttpUrl(raw)) continue;
    }
    count += 1;
  }
  return count;
}

/** Eski imza: e-posta içeriği ({ html, text }) ile gate sayacı. */
export function countVerifiedDigestItems(emailContent) {
  return countVerifiedDigestItemsFromContent({
    html: emailContent?.html ?? "",
    text: emailContent?.text ?? "",
  });
}

/** Eski imza: Telegram HTML ile gate sayacı. */
export function countVerifiedDigestItemsTelegram(htmlText) {
  return countVerifiedDigestItemsFromContent({ html: htmlText ?? "", text: "" });
}

export {
  extractDistricts,
  extractInstitutions,
  extractMagnitudes,
  isEmergencyText,
  matchesAny,
  normalizeMediaText,
};