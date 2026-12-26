/**
 * Muğla Monitör v2 — Otonom Ajan: Veri Toplama (Fetch / Collect)
 *
 * Bu modül, dış kaynaklardan veri çekmeyi (Gemini Search Grounding, RSS,
 * MUTTAŞ ulaşım, MUSKİ su kesintileri) ve Supabase REST istemcisi oluşturmayı
 * içerir. Tüm ortam sabitleri agent-config.mjs'den gelir.
 */

import {
  AGENT_MODEL,
  MODEL_ERROR_STATUS,
  readGeminiErrorStatus,
  reportGeminiModelFailure,
  normalizeSupabaseUrl,
  deterministicUuid,
  sanitizeHttpUrl,
  pLimitDefault,
  getDynamicQueryYears,
  buildSectorTopicQueries,
  selectTopicsForGroup,
  GEMINI_MODEL_FALLBACK_CHAIN,
} from "./agent-config.mjs";

import {
  getFreshnessCutoffIso,
} from "../api/_lib/telegramDigestFormatter.mjs";

// ──────────────────────────────────────────────────────────────────────────────
// feedsmith v3.x — RFC-compliant RSS/Atom/JSON Feed parsing
// ──────────────────────────────────────────────────────────────────────────────

import { parseFeed } from "feedsmith";

/**
 * Basit XML well-formedness kontrolü: kök elementin (rss/feed) doğru kapandığını doğrular.
 * feedsmith çok toleranslıdır ve bozuk XML'leri de parse edebilir; bu fonksiyon
 * eksik kapanış etiketlerini tespit edip uyarı loglamak için kullanılır.
 */
function isXmlWellFormed(xml) {
  const trimmed = xml.trim();
  if (trimmed.startsWith("<rss") || trimmed.includes("<rss ")) {
    return trimmed.endsWith("</rss>");
  }
  if (trimmed.startsWith("<feed") || trimmed.includes("<feed ")) {
    return trimmed.endsWith("</feed>");
  }
  return true; // Bilinmeyen format, risk almayalım
}

// ──────────────────────────────────────────────────────────────────────────────
// HTTP / geri çekilme yardımcıları
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Geçici ağ ve 5xx hatalarında üstel geri çekilme (exponential backoff) ile
 * yeniden deneyen fetch sarmalayıcı. Node.js 20+ yerleşik `fetch` ve
 * `AbortSignal.timeout` kullanır.
 */
function redactUrlsInLog(message) {
  return String(message ?? "").replace(/https?:\/\/\S+/g, "[REDACTED_URL]");
}

export async function fetchWithRetry(fetchFn, url, init = {}, retryOpts = {}) {
  const maxRetries = Number.isInteger(retryOpts.maxRetries) ? retryOpts.maxRetries : 2;
  const baseDelayMs = Number.isFinite(retryOpts.retryDelayMs) ? retryOpts.retryDelayMs : 800;
  const timeoutMs = Number.isFinite(retryOpts.timeoutMs) ? retryOpts.timeoutMs : 20000;
  const label = retryOpts.label || "HTTP";

  let lastError = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const requestInit = {
        ...init,
        signal:
          init.signal ??
          (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
            ? AbortSignal.timeout(timeoutMs)
            : undefined),
      };
      const res = await fetchFn(url, requestInit);
      if (isRetryableHttpStatus(res.status) && attempt < maxRetries) {
        const delay = baseDelayMs * (attempt + 1);
        console.warn(
          `[1. Ajan] [${label}] Geçici HTTP ${res.status} yanıtı (deneme ${attempt + 1}/${maxRetries + 1}), ${delay}ms sonra tekrar deneniyor...`
        );
        await sleep(delay);
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        const delay = baseDelayMs * (attempt + 1);
        console.warn(
          `[1. Ajan] [${label}] Geçici ağ hatası (deneme ${attempt + 1}/${maxRetries + 1}): ${redactUrlsInLog(
            err?.message || err
          )} — ${delay}ms sonra tekrar deneniyor...`
        );
        await sleep(delay);
        continue;
      }
    }
  }
  throw lastError || new Error(`${label} isteği başarısız oldu.`);
}

async function parseErrorBody(res) {
  try {
    const text = await res.text();
    if (!text) return `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(text);
      const detail =
        parsed?.message ||
        parsed?.error?.message ||
        parsed?.hint ||
        parsed?.details ||
        text;
      return `HTTP ${res.status}: ${String(detail).slice(0, 300)}`;
    } catch {
      return `HTTP ${res.status}: ${text.slice(0, 300)}`;
    }
  } catch {
    return `HTTP ${res.status}`;
  }
}

function isRetryableHttpStatus(status) {
  return (
    status === 408 ||
    status === 425 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

function isRateLimitMessage(errOrText) {
  const msg = errOrText instanceof Error ? errOrText.message : String(errOrText || "");
  return /RESOURCE_EXHAUSTED|"code"\s*:\s*429|\b429\b|exceeded your current quota|rate[- ]?limit/i.test(
    msg
  );
}

export { sleep, isRetryableHttpStatus, isRateLimitMessage, GEMINI_MODEL_FALLBACK_CHAIN };

function sleep(ms) {
  if (!ms || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Gemini SDK çağrıları için sabit üst sınır (ms) — kırpma yok, reddetme.
const GEMINI_SDK_TIMEOUT_MS = 25000;

function withTimeout(promise, ms, label) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(label + " timeout after " + ms + "ms"));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

// ──────────────────────────────────────────────────────────────────────────────
// Supabase REST istemcisi (@supabase/supabase-js kurulumu gerektirmez)
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Node.js 20+ üzerinde `@supabase/supabase-js` kurulumu gerektirmeden çalışan
 * yerleşik PostgREST istemcisi.
 */
export function createSupabaseRestClient({
  supabaseUrl,
  supabaseKey,
  fetchImpl = globalThis.fetch,
  retryDelayMs = 800,
  timeoutMs = 15000,
}) {
  const baseRestUrl = `${normalizeSupabaseUrl(supabaseUrl)}/rest/v1`;
  const baseHeaders = {
    apikey: supabaseKey,
    Authorization: `Bearer ${supabaseKey}`,
    Accept: "application/json",
    "Content-Type": "application/json",
  };

  return {
    async select(table, queryString) {
      const url = `${baseRestUrl}/${encodeURIComponent(table)}?${queryString}`;
      const res = await fetchWithRetry(
        fetchImpl,
        url,
        { method: "GET", headers: baseHeaders },
        { label: `Supabase SELECT ${table}`, retryDelayMs, timeoutMs }
      );
      if (!res.ok) {
        const errMsg = await parseErrorBody(res);
        return { data: null, error: { status: res.status, message: errMsg } };
      }
      const data = await res.json();
      return { data: Array.isArray(data) ? data : [], error: null };
    },

    async insert(table, rows, opts = {}) {
      if (!Array.isArray(rows) || rows.length === 0) {
        return { error: null, count: 0 };
      }
      const url = `${baseRestUrl}/${encodeURIComponent(table)}`;
      const prefer = opts.ignoreDuplicates
        ? "resolution=ignore-duplicates,return=minimal"
        : "return=minimal";
      const headers = {
        ...baseHeaders,
        Prefer: prefer,
      };
      const res = await fetchWithRetry(
        fetchImpl,
        url,
        { method: "POST", headers, body: JSON.stringify(rows) },
        { label: `Supabase INSERT ${table}`, retryDelayMs, timeoutMs }
      );
      if (!res.ok) {
        const errMsg = await parseErrorBody(res);
        return { error: { status: res.status, message: errMsg }, count: 0 };
      }
      return { error: null, count: rows.length, data: null };
    },

    async upsert(table, rows, opts = {}) {
      const url = `${baseRestUrl}/${encodeURIComponent(table)}`;
      const headers = {
        ...baseHeaders,
        Prefer: "resolution=merge-duplicates,return=minimal",
      };
      const query = opts.onConflict ? `?on_conflict=${encodeURIComponent(opts.onConflict)}` : "";
      const res = await fetchWithRetry(
        fetchImpl,
        `${url}${query}`,
        { method: "POST", headers, body: JSON.stringify(rows) },
        { label: `Supabase UPSERT ${table}`, retryDelayMs, timeoutMs }
      );
      if (!res.ok) {
        const errMsg = await parseErrorBody(res);
        return { error: { status: res.status, message: errMsg } };
      }
      return { error: null, data: null };
    },
  };
}

// ──────────────────────────────────────────────────────────────────────────────
// Gemini Search Grounding çağrısı
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Gemini Search Grounding çağrısı.
 * Node.js 20+ üzerinde ek paket olmadan yerleşik `fetch` ile çalışır;
 * `@google/genai` yüklüyse (ve özel `fetchImpl` enjekte edilmediyse) SDK üzerinden de çağırabilir.
 */
/**
 * Gemini Search Grounding çağrısı.
 * Node.js 20+ üzerinde ek paket olmadan yerleşik `fetch` ile çalışır;
 * `@google/genai` yüklüyse (ve özel `fetchImpl` enjekte edilmediyse) SDK üzerinden de çağırabilir.
 *
 * Model zinciri (fallback): `GEMINI_MODEL_FALLBACK_CHAIN` sabiti (veya
 * `GEMINI_MODEL_FALLBACK_CHAIN` ortam değişkeni) ile tanımlanır. Varsayılan:
 * gemini-3.5-flash-lite → gemini-3.1-flash-lite → gemini-3.8-flash → gemini-4-hydrogen.
 * HTTP 429 (RESOURCE_EXHAUSTED) veya 400/404 model hatası alınması durumunda
 * zincirdeki sıradaki modele geçilir; hiçbiri başarılı olursa son hatta fırlatılır.
 */
export async function callGeminiSearchGrounding({
  apiKey,
  model = AGENT_MODEL,
  prompt,
  fetchImpl = globalThis.fetch,
  preferNativeFetch = false,
  retryDelayMs = 1000,
  timeoutMs = 45000,
  modelFallbackChain = GEMINI_MODEL_FALLBACK_CHAIN,
}) {
  // Zincir: kullanıcının belirttiği `model` başta, ardından varsayılan fallback listesi.
  const chain = [];
  if (model && model !== AGENT_MODEL) chain.push(model);
  for (const m of modelFallbackChain) {
    if (!chain.includes(m)) chain.push(m);
  }

  let lastError = null;
  for (const modelName of chain) {
    try {
      return await callGeminiSingleModel({
        apiKey,
        model: modelName,
        prompt,
        fetchImpl,
        preferNativeFetch,
        retryDelayMs,
        timeoutMs,
      });
    } catch (err) {
      lastError = err;
      const status = readGeminiErrorStatus(err);
      // 429 (kota/hız limiti) veya 400/404 (model tanınmadı/geçersiz) → sıradaki modele geç.
      if (status === 429 || status === 400 || status === 404) {
        reportGeminiModelFailure("[1. Ajan] [Gemini Fallback]", modelName, status, err?.message || err);
        continue;
      }
      continue;
    }
  }
  throw lastError || new Error("Gemini Search Grounding: tüm fallback modelleri denendi, hiçbiri başarılı olmadı.");
}

/**
 * Tek bir Gemini modeli için Search Grounding çağrısı (SDK veya native REST).
 * Model zinciri dışında, bu işlev tek modelden sorumludur.
 */
async function callGeminiSingleModel({
  apiKey,
  model = AGENT_MODEL,
  prompt,
  fetchImpl = globalThis.fetch,
  preferNativeFetch = false,
  retryDelayMs = 1000,
  timeoutMs = 45000,
}) {
  const useSdk = !preferNativeFetch && fetchImpl === globalThis.fetch;
  if (useSdk) {
    let sdkModule = null;
    try {
      sdkModule = await import("@google/genai");
    } catch {
      sdkModule = null;
    }
    if (sdkModule?.GoogleGenAI) {
      const ai = new sdkModule.GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: { "User-Agent": "aistudio-build" },
        },
      });
      const config = {
        tools: [{ googleSearch: {} }],
      };
      if (model.startsWith("gemini-4") || model.startsWith("gemini-3")) {
        config.thinkingConfig = {
          thinkingLevel: sdkModule.ThinkingLevel?.LOW ?? "LOW",
        };
      }
      let lastSdkErr = null;
      for (let attempt = 0; attempt <= 2; attempt++) {
        try {
          const response = await withTimeout(
            ai.models.generateContent({ model, contents: prompt, config }),
            GEMINI_SDK_TIMEOUT_MS,
            "[Gemini SDK]"
          );
          return {
            text: response?.text || "",
            groundingChunks:
              response?.candidates?.[0]?.groundingMetadata?.groundingChunks || [],
          };
        } catch (err) {
          lastSdkErr = err;
          const status = readGeminiErrorStatus(err);
          const modelFault = status === 400 || status === 404;
          if (MODEL_ERROR_STATUS.has(status)) {
            reportGeminiModelFailure("[1. Ajan] [Gemini SDK]", model, status, err?.message || err);
          }
          // 400/404 model hatası: tekrar denemenin anlamı yok, hemen çık.
          if (modelFault || isRateLimitMessage(err) || attempt === 2) break;
          const delay = retryDelayMs * (attempt + 1);
          console.warn(
            `[1. Ajan] [Gemini SDK] Geçici hata (deneme ${attempt + 1}/3): ${err?.message || err} — ${delay}ms sonra tekrar deneniyor...`
          );
          await sleep(delay);
        }
      }
      throw lastSdkErr;
    }
  }

  // Sıfır bağımlılıklı Node.js 20+ native fetch Gemini REST v1beta çağrısı
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    tools: [{ google_search: {} }],
  };
  if (model.startsWith("gemini-4") || model.startsWith("gemini-3")) {
    body.generationConfig = {
      thinkingConfig: { thinkingLevel: "LOW" },
    };
  }

  const res = await fetchWithRetry(
    fetchImpl,
    endpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
        "User-Agent": "aistudio-build",
      },
      body: JSON.stringify(body),
    },
    { label: "Gemini REST Grounding", retryDelayMs, timeoutMs }
  );

  if (!res.ok) {
    const errMsg = await parseErrorBody(res);
    reportGeminiModelFailure("[1. Ajan] [Gemini REST]", model, res.status, errMsg);
    const err = new Error(`Gemini API hatası: ${errMsg}`);
    err.status = res.status;
    throw err;
  }

  const payload = await res.json();
  const candidate = payload?.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : [];
  const text = parts
    .map((p) => (typeof p?.text === "string" ? p.text : ""))
    .filter(Boolean)
    .join("\n");
  const groundingChunks = Array.isArray(candidate?.groundingMetadata?.groundingChunks)
    ? candidate.groundingMetadata.groundingChunks
    : [];

  return { text, groundingChunks };
}

/**
 * Gemini Search Grounding için sistem emri ve kullanıcı istemini üretir.
 * Grup bazlı sektörel konu sorguları ve ilçe listesini içeren tam prompt döner.
 */
export function buildGroundingPrompt(group, now = new Date()) {
  const { currentYear, nextYear } = getDynamicQueryYears(now);
  const dynamicQueries = buildSectorTopicQueries(now);
  const districtList = group.districts.join(", ");
  const assignedTopics = selectTopicsForGroup(group);
  const topicLines = assignedTopics.map(
    (topicKey) => `- [${topicKey}] sorgusu: ${dynamicQueries[topicKey]}`
  );

  return [
    `Sen Muğla Monitör v2 için yazan kıdemli bir yerel yönetim ve şehir editörüsün. Muğla'da yaşayan vatandaş için sade, doğrulanmış ve eyleme dönük 1-2 cümlelik brifingler üretirsin. Aktif tarama dönemi: ${currentYear}/${nextYear}.`,
    `Görev: Google Arama (Search Grounding) kullanarak hem şu ilçelerdeki (${districtList}) güncel gelişmeleri hem de bu 6 saatlik dilime atanan sektörel topic-grounding konularını tara:`,
    ...topicLines,
    `EDİTORYAL SES (zorunlu):`,
    `- Sıcak, doğrudan ve aktif Türkçe gazetecilik diliyle yaz; okuyan Muğla sakinine seslenir gibi net ve sade ol.`,
    `- KESİNLİKLE "-mıştır / -miştir / - olmuştur / -miştir" ile biten kuru bürokratik kalıpları KULLANMA; eylemi geçmişte edilgen değil, doğrudan ve aktif çatıyla anlat (örn. "Bodrum'da su kesintisi yarın 09.00'da başlıyor" — "Bodrum'da su kesintisi başlatılmıştır" DEĞİL).`,
    `- Her özet/kısa bilgi, "bu, Muğla'da yaşayan birini bugün etkiler mi?" sorusunu yanıtlasın; sansasyon, abartı ve genel geçer dolgu cümlesi kullanma.`,
    `- Başlığı kopyalamakla yetinme: haberin detayından GERÇEK yaşam etkisini özetle — etkilenen mahalle/sokak, kesinti saat aralığı, rüzgâr hızı ve feribot/deniz seferi etkisi, yeni yakıt/ulaşım fiyatı veya hat değişikliği, yol çalışmasının süresi gibi somut bilgiyi ver. RSS kaynağından gelen "description" / "contentSnippet" alanını da kullanarak somut detayı zenginleştir.`,
    `- İçeriği gerçek etki alanına göre ayır ve brifingle: Hava & Deniz, Ulaşım & Trafik, Altyapı & Kesintiler, Kent & Ekonomi.`,
    `- YALNIZCA gerçekten doğrulanmış gelişmeyi yaz. Ham sensör/dahili motor jargonu KESİNLİKLE yasaktır: duygu/sentiment puanı (örn. "-0.08 ortalama duygu"), sıçrama çarpanı ("×4.0 artış", "9 katlık sıçrama"), baz çizgisi ("baseline ~0.3/sa"), "ani yoğunluk sıçraması" ve boş sayım satırları ("215 yerel gündem başlığı incelendi", "7 çevre gündemi", "12 ulaşım gelişmesi", "440 protokol kaydı").`,
    `- Gürültüyü ele: M < 3.0 mikro-depremler ile kış aylarındaki gerçek dışı "%100" trafik yoğunluğu yanlış alarmları bültene GİRMEZ; trafik/ yol gelişmesini yalnızca gerçek kaza, yol kapanması veya doğrulanmış ağır tıkanıklık varsa bildir.`,
    `- Protokolde Muğla Valisi olarak yalnızca güncel vali Seddar Yavuz'u esas al; eski vali kayıtlarını (Dr. İdris Akbıyık) kullanma.`,
    `KESİN DOĞRULAMA KURALLARI:`,
    `1. Yalnızca arama sonuçlarında doğrudan yer alan, geçerli ve doğrulanabilir bir kaynak URL'sine (https://...) sahip gelişmeleri bildir; teyitsiz sosyal medya dedikodusu, varsayım veya sentetik uyarı ASLA üretme.`,
    `2. Doğrulanmış kaynak bulunamazsa uydurma veri üretme; ilgili dizileri boş ([]) veya nesneleri null döndür.`,
    `3. Her kayıt için geçerli "source_url" alanını mutlaka doldur; ilçe adını listeden seç (${districtList}).`,
    `4. Yalnızca bu turda atanan sektörel konular (${assignedTopics.join(", ")}) için ilgili alanları doldur; diğer sektörel alanları boş bırak.`,
    `5. Hem bölgesel ilçe taramasında hem de barajlar, ulaşım/altyapı ve enerji kesintileri dahil taranan topic-grounding haberlerinde öne çıkan yeni yerel kavram, mevki veya kurum terimlerini "new_keywords" dizisine ekle.`,
    `6. Yalnızca doğrulanmış acil/yüksek öncelikli olayları (resmi kesinti, yol kapanması, isale hattı patlaması, yangın/sel, deprem) "alerts" dizisine koy.`,
    `7. Her haber/uyarı için olayın GERÇEK yayın tarihini "published_date" alanına YYYY-MM-DD (veya ISO 8601) olarak yaz; bugünden 48 saatten daha eski hiçbir içeriği bildirme.`,
    `8. Yalnızca aşağıdaki geçerli JSON formatında yanıt ver (ek açıklama yazma):`,
    JSON.stringify(
      {
        posts: [
          {
            title: "Kısa haber başlığı",
            summary: "1-2 cümlelik, etki odaklı ve net özet",
            district: group.districts[0],
            category: "altyapi | ulasim | cevre | turizm | ekonomi | guvenlik | saglik | belediye | genel",
            sentiment: "positive | negative | neutral",
            severity: "low | medium | high | critical",
            source_name: "Kaynak adı",
            source_url: "https://...",
            published_date: "YYYY-MM-DD",
            keywords: ["kelime1", "kelime2"],
          },
        ],
        new_keywords: [
          {
            keyword: "Yeni yerel kavram veya mevki",
            category: "altyapi",
            district: group.districts[0],
          },
        ],
        alerts: [
          {
            title: "Yüksek öncelikli uyarı başlığı",
            body: "Kısa detay",
            district: group.districts[0],
            severity: "high | critical",
            type: "altyapi | trafik | cevre | guvenlik",
            source_url: "https://...",
          },
        ],
        dam_updates: [
          {
            dam_name: "Mumcular Barajı | Geyik Barajı | Akgedik Barajı | Marmaris (Atatürk) Barajı",
            occupancy_rate: 80,
            source_name: "Anter Haber | AA | MUSKİ | DSİ",
            source_url: "https://...",
            published_date: "YYYY-MM-DD",
            confidence: "high | medium",
          },
        ],
        transport_incidents: [
          {
            title: "Yol çalışması veya isale hattı gelişmesi",
            district: group.districts[0],
            category: "yol_calismasi | isale_hatti | trafik",
            status: "devam | tamamlandı | uyarı",
            source_name: "Kaynak adı",
            source_url: "https://...",
            published_date: "YYYY-MM-DD",
          },
        ],
        energy_outages: [
          {
            district: group.districts[0],
            neighborhoods: "Etkilenen mahalleler",
            type: "planli | ariza",
            status: "aktif | planli | giderildi",
            summary: "ADM Elektrik kesinti özeti",
            source_name: "ADM Elektrik",
            source_url: "https://...",
            published_date: "YYYY-MM-DD",
          },
        ],
        security_events: [
          {
            category: "deprem | asayis | deniz_guvenligi | trafik_kazasi | yangin",
            title: "Gelişme başlığı (asayiş, trafik kazası, Sahil Güvenlik, yangın veya deprem)",
            district: group.districts[0],
            magnitude: null,
            depth_km: null,
            severity: "kritik | yuksek | normal",
            source_name: "AFAD | Kandilli | Sahil Güvenlik | Muğla Emniyet | OGM | Yerel Basın",
            source_url: "https://...",
            published_date: "YYYY-MM-DD",
          },
        ],
        tourism_metrics: assignedTopics.includes("tourism_occupancy")
          ? {
              hotel_occupancy_pct: null,
              annual_tourists: null,
              airport_passengers: null,
              source_name: "BODER | GETOB | TÜRSAB | DHMİ",
              source_url: "https://...",
              published_date: "YYYY-MM-DD",
              district_rates: [
                {
                  district: "Bodrum | Marmaris | Fethiye",
                  occupancy_pct: 68,
                  source_name: "Kaynak adı",
                  source_url: "https://...",
                  published_date: "YYYY-MM-DD",
                },
              ],
              headlines: [
                {
                  title: "Doğrulanmış turizm veya havalimanı yolcu gelişmesi",
                  district: group.districts[0],
                  source_name: "Kaynak adı",
                  source_url: "https://...",
                  published_date: "YYYY-MM-DD",
                },
              ],
            }
          : null,
        economy_updates: assignedTopics.includes("economy_budget")
          ? {
              budget_year: currentYear,
              combined_total_billion_try: null,
              budget_yoy_change_pct: null,
              municipal_budgets: [
                {
                  institution: "Muğla Büyükşehir Belediyesi | MUSKİ | Bodrum Belediyesi | Marmaris Belediyesi",
                  amount_billion_try: 24.3,
                  year: currentYear,
                  yoy_change_pct: 30.35,
                  investment_billion_try: null,
                  source_name: "Muğla Büyükşehir | MUSKİ | Yerel Basın",
                  source_url: "https://...",
                  published_date: "YYYY-MM-DD",
                },
              ],
              unemployment_rate: null,
              unemployment_period: null,
              unemployment_source: null,
              source_name: "Muğla Büyükşehir | MUSKİ | Yerel Basın",
              source_url: "https://...",
              published_date: "YYYY-MM-DD",
              items: [
                {
                  institution: "Muğla Büyükşehir Belediyesi | MUSKİ | Bodrum Belediyesi",
                  category: "butce | ihale | yatirim | isgucu",
                  title: "Resmi meclis bütçesi veya ihale gelişmesi",
                  amount_label: "44.8 Milyar ₺",
                  source_name: "Kaynak adı",
                  source_url: "https://...",
                  published_date: "YYYY-MM-DD",
                },
              ],
            }
          : null,
        protocol_activities: [],
      },
      null,
      2
    ),
  ].join("\n");
}

// ──────────────────────────────────────────────────────────────────────────────

/**
 * İsteğe bağlı ek RSS/Atom feed'leri için ortam değişkenini okur.
 *
 * `EXTRA_RSS_FEEDS` yalnızca virgül (veya satır sonu) ayraçlı http/https URL'leri
 * kabul eder, tekrarlari temizler ve en fazla 20 feed'e indirger.
 * URL'ler hiçbir log/hatalı mesajda yazdırılmaz; yalnızca sayısı kullanılır.
 */
export function readExtraRssFeeds(env = process.env) {
  const raw = typeof env?.EXTRA_RSS_FEEDS === "string" ? env.EXTRA_RSS_FEEDS : "";
  const urls = raw
    .split(/[\n,]+/)
    .map((value) => value.trim())
    .filter(Boolean);
  const valid = [];
  const seen = new Set();
  for (const value of urls) {
    if (seen.has(value)) continue;
    try {
      const parsed = new URL(value);
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") continue;
      seen.add(value);
      valid.push(value);
      if (valid.length >= 20) break;
    } catch {
      // Geçersiz/kırık feed URL'si sessizce atlanır (URL loglanmaz).
    }
  }
  return valid;
}

/**
 * Google News RSS/Atom yedeği: Gemini kota tükenmesi durumunda Muğla başlıklarını
 * ücretsiz açık kaynaklardan sentezler.
 * feedsmith v3.x kullanarak RSS 2.0, Atom 1.0 ve JSON Feed'i standartlaştırır.
 *
 * `EXTRA_RSS_FEEDS` ortam değişkeni tanımlandığında Talkwalker/Google Alerts gibi
 * ücretsiz RSS akışları da bu yedeye eklenir. Değişken boşsa davranış tamamen
 * eskisiyle aynıdır.
 */
export async function fetchOpenSourceRssFallback(
  group,
  fetchImpl = globalThis.fetch,
  now = new Date(),
  extraFeeds = readExtraRssFeeds()
) {
  if (typeof fetchImpl !== "function") return [];
  const districts = Array.isArray(group?.districts) ? group.districts : ["Muğla"];

  // Multiple RSS/Atom sources for better coverage (Google News + optional local sources)
  const extra = (Array.isArray(extraFeeds) ? extraFeeds : readExtraRssFeeds())
    .map((url, index) => ({ label: "EXTRA_RSS_FEED", url, extra: true, index }));

  const rssSources = [
    {
      label: "Google News (Muğla Genel)",
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(`Muğla OR ${districts.slice(0, 3).join(" OR ")} belediye OR baraj OR elektrik OR turizm`)}&hl=tr&gl=TR&ceid=TR:tr`,
    },
    {
      label: "Google News (İlçe Odaklı)",
      url: `https://news.google.com/rss/search?q=${encodeURIComponent(districts.slice(0, 4).join(" OR "))}&hl=tr&gl=TR&ceid=TR:tr`,
    },
    ...extra,
  ];

  const limit = pLimitDefault;

  const results = await Promise.all(
    rssSources.map((source) =>
      limit(async () => {
        try {
          const res = await fetchWithRetry(
            fetchImpl,
            source.url,
            {
              method: "GET",
              headers: {
                Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, */*;q=0.8",
                "User-Agent": "MuglaMonitor-RSS/2.0",
              },
            },
            { label: `RSS ${source.label}`, maxRetries: 1, retryDelayMs: 300, timeoutMs: 8000 }
          );
          if (!res?.ok) return { source, xml: "", error: `HTTP ${res.status}` };
          const xml = await res.text();
          return { source, xml, error: null };
        } catch (err) {
          return { source, xml: "", error: String(err) };
        }
      })
    )
  );

  const allItems = [];
  const seenTitles = new Set();
  const rssCutoffMs = Date.parse(getFreshnessCutoffIso(now));

  for (const { source, xml, error } of results) {
    const sourceTag = source.extra ? "EXTRA RSS" : `RSS ${source.label}`;
    if (error || !xml || typeof xml !== "string") {
      if (error) {
        // Ek feed URL'leri/log mesajları asla yazdırılmaz.
        console.warn(
          source.extra
            ? "[1. Ajan] [EXTRA RSS] Atlandı (ağlı hata)."
            : `[1. Ajan] [${sourceTag}] Atlandı: ${error}`
        );
      }
      continue;
    }

    // XML well-formedness kontrolü: feedsmith bozuk XML'leri de parse edebilir,
    // ama eksik kapanış etiketleri veri kaybına yol açabilir.
    if (!isXmlWellFormed(xml)) {
      console.warn(`[1. Ajan] [${sourceTag}] Parse hatası (bozuk XML: eksik kapanış etiketleri), kaynak atlanıyor`);
      continue;
    }

    // Parse with feedsmith (handles RSS 2.0, Atom 1.0, JSON Feed)
    // Returns { format: 'rss'|'atom'|'json', feed: FeedObject }
    let result;
    try {
      result = parseFeed(xml, { url: source.url });
    } catch (parseErr) {
      console.warn(
        source.extra
          ? "[1. Ajan] [EXTRA RSS] Parse hatası, kaynak atlanıyor."
          : `[1. Ajan] [${sourceTag}] Parse hatası, kaynak atlanıyor: ${parseErr?.message || parseErr}`
      );
      continue;
    }

    // feedsmith returns { format, feed } where feed.items (RSS) or feed.entries (Atom)
    const feed = result?.feed;
    if (!feed) {
      console.warn(`[1. Ajan] [RSS ${source.label}] Parse sonucu boş, kaynak atlanıyor`);
      continue;
    }

    // Get items array - RSS uses feed.items, Atom uses feed.entries
    const items = feed.items ?? feed.entries ?? [];
    if (!Array.isArray(items) || items.length === 0) continue;

    for (const item of items) {
      if (allItems.length >= 20) break;

      // Handle different title structures: RSS=string, Atom={value: string}
      const rawTitle = (typeof item.title === "string" ? item.title : item.title?.value || "").trim();
      if (!rawTitle) continue;

      // Handle different link structures: RSS=string, Atom=links[].href
      const rawLink = (item.link || (Array.isArray(item.links) && item.links[0]?.href) || "").trim();

      // Handle different author structures: RSS=source.title, Atom=authors[].name
      const rawSource = (
        item.source?.title ||
        (Array.isArray(item.authors) && item.authors[0]?.name) ||
        feed.title?.value ||  // Atom feed title
        feed.title ||         // RSS feed title
        "Yerel Basın RSS"
      ).trim();

      // Handle different date structures: RSS=pubDate, Atom=published/updated
      const rawPubDate = item.pubDate ?? item.published ?? item.updated ?? item.date ?? null;

      // Handle different content structures:
      // RSS: prefer content:encoded (fuller) over description; Atom: content.value/summary.value
      let rawContent = "";
      if (item.content?.encoded) {
        // RSS <content:encoded> - fullest content
        rawContent = item.content.encoded;
      } else if (typeof item.content === "string") {
        rawContent = item.content;
      } else if (item.content?.value) {
        // Atom <content>
        rawContent = item.content.value;
      } else if (item.summary?.value) {
        // Atom <summary>
        rawContent = item.summary.value;
      } else if (typeof item.summary === "string") {
        rawContent = item.summary;
      } else if (typeof item.description === "string") {
        // RSS <description> - fallback
        rawContent = item.description;
      }
      const description = rawContent
        .replace(/<[^>]+>/g, " ")
        .replace(/&amp;/g, "&")
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&nbsp;/g, " ")
        .replace(/\s+/g, " ")
        .trim();

      // Deduplicate by title across sources (Turkish locale)
      const titleKey = rawTitle.toLocaleLowerCase("tr-TR");
      if (seenTitles.has(titleKey)) continue;
      seenTitles.add(titleKey);

      // Normalize published date to ISO string
      let parsedDate = now.toISOString();
      if (rawPubDate) {
        const d = rawPubDate instanceof Date ? rawPubDate : new Date(rawPubDate);
        if (!Number.isNaN(d.getTime())) {
          parsedDate = d.toISOString();
        }
      }

      // Veri tazeliği: 48 saatten eski öğeleri ele
      if (Date.parse(parsedDate) < rssCutoffMs) continue;

      allItems.push({
        id: `rss-${deterministicUuid("rss_item", rawTitle).slice(0, 12)}`,
        platform: "rss_fallback",
        author: rawSource,
        content: rawTitle,
        description,
        contentSnippet: description,
        sentiment: "neutral",
        region: districts[0] || "Muğla",
        url: sanitizeHttpUrl(rawLink),
        keywords_matched: districts.slice(0, 2),
        raw_metadata: {
          origin: source.extra
            ? `extra_rss_feed:${source.index}`
            : `google_news_rss_fallback:${source.label}`,
        },
        published_at: parsedDate,
        collected_at: now.toISOString(),
      });
    }
  }

  return allItems.slice(0, 15);
}

// ──────────────────────────────────────────────────────────────────────────────
// MUTTAŞ ulaşım duyuruları (feribot/tarife)
// ──────────────────────────────────────────────────────────────────────────────

export const MUTTAS_TRANSIT_SOURCES = [
  { url: "https://muttas.com.tr/duyurular", label: "MUTTAŞ Duyurular" },
  { url: "https://ulasim.muttas.com.tr", label: "MUTTAŞ Ulaşım" },
];

// Feribot kenarlarını duyuru metnindeki yer adlarıyla eşleştirir (rota grafiği id'leri).
export const FERRY_EDGE_MATCHERS = [
  { edgeId: "ferry-bodrum-datca", keywords: ["datça", "datca", "körme", "korme"] },
  { edgeId: "ferry-bodrum-marmaris", keywords: ["marmaris"] },
];

const FERRY_CANCEL_RE = /iptal|sefer[^.]{0,24}(yok|durdu|kaldır|kaldir|yapılmayacak|yapilmayacak)|çalışmayacak|calismayacak|ask[ıi]ya al/i;
const TRANSIT_NOTICE_RE = /feribot|ferry|deniz otob|sefer|iskele|hat/i;

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;
// Duyuru sayfasının menü/altbilgi artıkları: e-posta ve bu kalıplar mesaj olarak
// yazılmaz; aksi halde "huseyin.basoglan@mugla.bel.tr" gibi veri kirliği düşer.
const BOILERPLATE_RE =
  /anasayfa|hakk\u0131m\u0131zda|ileti\u015fim|sitemiz|t\u00fcm haklar\u0131|gizlilik|kvkk|c\u0131mar\u0131|i\u015f al\u0131mlar|m\u00fchteri d\u00f6nem|referens/i;

function stripHtmlTags(value) {
  return String(value || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function cleanTransitMessage(value) {
  return String(value || "")
    .replace(EMAIL_RE, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(BOILERPLATE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * MUTTAŞ / ulaşım duyuru sayfalarını (`muttas.com.tr/duyurular` ve
 * `ulasim.muttas.com.tr`) tarar; feribot iptali ve ücret/tarife bildirimlerini
 * doğrulanmış rota override kayıtlarına dönüştürür.
 *
 * Çıktı, `live_data_cache(muttas_transit_overrides)` şemasıyla uyumlu tek bir
 * `cacheRow` (mevcut sütunlar: data_type, data, fetched_at) içerir ve
 * `transitLive.ts` tarafından grafik bozulmalarına çevrilir. Doğrulanamayan
 * metin YAZILMAZ; uydurma iptal üretilmez.
 */
export async function fetchMuttasTransitOverrides(fetchImpl = globalThis.fetch, now = new Date()) {
  if (typeof fetchImpl !== "function") {
    return { cacheRow: null, overrides: [] };
  }
  const nowIso = now.toISOString();
  const overrides = [];
  const seen = new Set();

  // Use bounded concurrency (pLimitDefault=3) for free-tier API protection
  const limit = pLimitDefault;

  const results = await Promise.all(
    MUTTAS_TRANSIT_SOURCES.map((source) =>
      limit(async () => {
        let text = "";
        try {
          const res = await fetchWithRetry(
            fetchImpl,
            source.url,
            {
              method: "GET",
              headers: {
                Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
                "User-Agent": "MuglaMonitor-Transit/2.0",
              },
            },
            { label: `MUTTAŞ ${source.label}`, maxRetries: 1, retryDelayMs: 400, timeoutMs: 9000 }
          );
          if (!res?.ok) return { source, text: "", error: `HTTP ${res.status}` };
          const rawHtml = await res.text();
          // Menü/altbilgi (e-posta, gezinme kalıntısı) duyuru içeriğine karışmasın;
          // sayfada article/main varsa yalnızca o bölümü dikkate al.
          const contentMatch = rawHtml.match(/<(?:article|main)[\s\S]*?<\/(?:article|main)>/i);
          const html = contentMatch ? contentMatch[0] : rawHtml;
          text = cleanTransitMessage(stripHtmlTags(html));
        } catch (err) {
          return { source, text: "", error: String(err) };
        }
        return { source, text, error: null };
      })
    )
  );

  for (const { source, text, error } of results) {
    if (error || !text) continue;

    const sentences = text.split(/[.!?]\\s+/).filter((s) => s.length >= 20);
    for (const sentence of sentences) {
      const low = sentence.toLocaleLowerCase("tr-TR");
      if (!TRANSIT_NOTICE_RE.test(low)) continue;
      for (const matcher of FERRY_EDGE_MATCHERS) {
        if (!matcher.keywords.some((k) => low.includes(k))) continue;
        const cancelled = FERRY_CANCEL_RE.test(low);
        // Yalnızca gerçek bir iptal/sefer durdurma bildirimi override üretir.
        // Ücret/tarife duyurusu seferi bozmaz; penaltyMin:10 uydurmaz.
        if (!cancelled) continue;
        const message = cleanTransitMessage(sentence);
        if (!message || EMAIL_RE.test(message) || BOILERPLATE_RE.test(message)) continue;
        const id = "muttas-ferry-" + matcher.edgeId + "-" + deterministicUuid("muttas", message).slice(0, 8);
        if (seen.has(id)) continue;
        seen.add(id);
        overrides.push({
          id,
          kind: "ferry",
          edgeIds: [matcher.edgeId],
          cancelled,
          penaltyMin: 0,
          message: message.slice(0, 220).trim(),
          source: source.label,
          sourceUrl: source.url,
          updatedAt: nowIso,
        });
      }
    }
  }

  const cacheRow =
    overrides.length > 0
      ? {
          data_type: "muttas_transit_overrides",
          data: { overrides, source: "MUTTAŞ", fetched_at: nowIso },
          fetched_at: nowIso,
        }
      : null;

  return { cacheRow, overrides };
}

// ──────────────────────────────────────────────────────────────────────────────
// MUSKİ su kesintileri
// ──────────────────────────────────────────────────────────────────────────────

/**
 * MUSKİ su kesintileri sayfasını tarar ve ilçe/mahalle/saat bilgilerini çıkarır.
 */
export async function fetchMuskiWaterOutages(fetchImpl = globalThis.fetch, now = new Date()) {
  if (typeof fetchImpl !== "function") return { outages: [], cacheRow: null };
  const url = "https://muski.gov.tr/su-kesintileri";
  const nowIso = now.toISOString();

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 10000); // 10 saniye sınırı

    const res = await fetchImpl(url, {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "User-Agent": "MuglaMonitor-MUSKI/2.0",
      },
      signal: controller.signal,
    });

    clearTimeout(timeoutId);

    if (!res?.ok) {
      return { outages: [], cacheRow: null };
    }

    const html = await res.text();
    if (!html || html.length < 100) return { outages: [], cacheRow: null };

    // Basit HTML parsing: tablo satırlarından ilçe/mahalle/saat bilgisini çıkar
    // MUSKİ sayfası yapısına göre: <tr><td>İlçe</td><td>Mahalle</td><td>Saat</td></tr>
    const outages = [];
    const rowRe = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch;
    while ((rowMatch = rowRe.exec(html)) !== null && outages.length < 20) {
      const row = rowMatch[1];
      const cells = row.match(/<td[^>]*>([\s\S]*?)<\/td>/gi);
      if (!cells || cells.length < 2) continue;
      const cleanCells = cells.map((c) =>
        c
          .replace(/<[^>]+>/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/&nbsp;/g, " ")
          .replace(/\s+/g, " ")
          .trim()
      );
      const district = cleanCells[0] || "";
      const neighborhood = cleanCells[1] || "";
      const hours = cleanCells[2] || "";
      if (!district && !neighborhood) continue;
      outages.push({
        district,
        neighborhood,
        hours,
        type: "planli",
        status: "aktif",
        source: "MUSKİ",
        sourceUrl: url,
        published_at: nowIso,
      });
    }

    const cacheRow =
      outages.length > 0
        ? {
            data_type: "muski_water_outages",
            data: { outages, source: "MUSKİ su kesintileri", source_url: url, fetched_at: nowIso },
            fetched_at: nowIso,
          }
        : null;

    return { outages, cacheRow };
  } catch {
    return { outages: [], cacheRow: null };
  }
}

// ──────────────────────────────────────────────────────────────────────────────
// CLI argüman ayrıştırma
// ──────────────────────────────────────────────────────────────────────────────

export function parseCliArgs(argv = process.argv.slice(2)) {
  const dryRun = argv.includes("--dry-run") || process.env.DRY_RUN === "true";
  const groupArg = argv.find((a) => a.startsWith("--group="));
  const groupOverride = groupArg
    ? groupArg.split("=")[1]
    : process.env.AGENT_GROUP_OVERRIDE || "";
  return { dryRun, groupOverride };
}
