/**
 * Muğla Monitör v2 — Medya İzleme İzleme Listesi (Entity / Topic Watchlist)
 *
 * Bu dosya, otonom ajanın ve günlük bülten renderersının ortak kullandığı
 * deterministik "kim / ne / nereden / nasıl etiketlenir" tabanlıdır.
 *
 * Tasarım ilkeleri:
 * - Kişi bazlı veri HARD-CODED EDİLMEZ. İsimler yalnızca repoda doğrulanmış
 *   `VERIFIED_PROTOCOL_MEMBERS_SEED` kaynaktan okunur; rol adları ise sabittir.
 * - Tüm kalıplar Türkçe karakterleri düşürmek için `normalizeMediaText` ile
 *   normalize edilir; böylece "Muğla / Mugla", "Şikâyet / Sikayet" farkları
 *   ayakta kalmaz.
 * - Ücretli API, Upstash veya gizli anahtar içermez. Bu dosya yalnızca
 *   yapılandırma/etiketleme verisi tutar.
 */

import { VERIFIED_PROTOCOL_MEMBERS_SEED } from "./agent-config.mjs";

export const MEDIA_SECTIONS = Object.freeze([
  {
    id: "acil_saha_deprem",
    title: "Acil Saha & Deprem",
    emoji: "🚨",
    description: "Deprem, yangın, sel/heyelan, acil sahada doğrulanmış gelişmeler.",
  },
  {
    id: "kurum_protokol",
    title: "Kurum & Protokol",
    emoji: "🏛️",
    description: "Kurum hareketleri, protokol/atama duyuruları, ihale ve resmî yanıtlar.",
  },
  {
    id: "vatandas_sesi",
    title: "Vatandaş Sesi & Şikâyetler",
    emoji: "🗣️",
    description: "Şikâyetler, otobüs/ulaşım ücreti, kazı/trafik ve hizmet kesintileri.",
  },
  {
    id: "ilan_duyuru_kultur",
    title: "İlan, Duyuru & Kültür",
    emoji: "📢",
    description: "Personel alımı, festival/kültür etkinlikleri ve bakım/onarım duyuruları.",
  },
]);

export const MEDIA_CHANNELS = Object.freeze([
  "Haber",
  "Resmi Duyuru",
  "Sosyal Medya",
  "Şikâyet / Forum",
]);

export const MEDIA_TONES = Object.freeze([
  "Eleştiri / Şikâyet",
  "Bilgi",
  "Olumlu",
]);

export const DISTRICTS = Object.freeze([
  "Bodrum",
  "Datça",
  "Dalaman",
  "Fethiye",
  "Kavaklıdere",
  "Köyceğiz",
  "Marmaris",
  "Menteşe",
  "Milas",
  "Ortaca",
  "Seydikemer",
  "Ula",
  "Yatağan",
]);

/** İlçe adı varyantları (yazım/kısa ad). "Muğla merkez" il merkezi olarak Menteşe'ye eşlenir. */
export const DISTRICT_ALIASES = Object.freeze({
  mugla: "Menteşe",
  "mugla merkez": "Menteşe",
  mentese: "Menteşe",
  kavaklidere: "Kavaklıdere",
  bodrum: "Bodrum",
  datca: "Datça",
  datça: "Datça",
  dalaman: "Dalaman",
  fethiye: "Fethiye",
  "koycegez": "Köyceğiz",
  köyceğiz: "Köyceğiz",
  marmaris: "Marmaris",
  "milas": "Milas",
  ortaca: "Ortaca",
  "seydikemer": "Seydikemer",
  ula: "Ula",
  "yatağan": "Yatağan",
  yatagan: "Yatağan",
});

/**
 * Deprem/afet olayı için genişletilmiş coğrafi alan. Datça–Astypalaya arasındaki
 * sismik alanı tek olay olarak gruplamak için kullanılır; Astypalaya ilçe değil,
 * olay coğrafyasının parçasıdır.
 */
export const EVENT_REGION_ALIASES = Object.freeze({
  "astypálaia": "datça-astypalaya",
  "astypaláia": "datça-astypalaya",
  datça: "datça-astypalaya",
  datca: "datça-astypalaya",
  astypalaya: "datça-astypalaya",
  astypalaia: "datça-astypalaya",
  astypara: "datça-astypalaya",
  astypalaea: "datça-astypalaya",
  gökova: "gökova",
  gokova: "gökova",
});

export const INSTITUTIONS = Object.freeze([
  {
    key: "mugla_buyuksehir_belediyesi",
    label: "Muğla Büyükşehir Belediyesi",
    aliases: ["Muğla Büyükşehir Belediyesi", "Büyükşehir Belediyesi", "BMB", "Büyükşehir"],
    kind: "local_government",
  },
  {
    key: "muski",
    label: "MUSKİ",
    aliases: ["MUSKİ", "MUSKI", "Muğla Su ve Kanalizasyon İdaresi", "Muğla Su"],
    kind: "water_utility",
  },
  {
    key: "muttas",
    label: "MUTTAŞ",
    aliases: ["MUTTAŞ", "MUTTAS", "Muğla Tramvay ve Otobüs İşletmesi", "Muğla Tramvay"],
    kind: "transit",
  },
  {
    key: "adm_elektrik",
    label: "ADM Elektrik",
    aliases: ["ADM Elektrik", "ADEDA", "Anadolu Elektrik Dağıtım", "ADM"],
    kind: "energy_utility",
  },
  {
    key: "mugla_valiligi",
    label: "Muğla Valiliği",
    aliases: ["Muğla Valiliği", "Valilik", "Muğla Valisi", "Valim"],
    kind: "governorate",
  },
  {
    key: "tmmob",
    label: "TMMOB",
    aliases: ["TMMOB", "Türkiye Mühendisler Odası", "Mühendisler Odası"],
    kind: "professional_union",
  },
  {
    key: "ilce_belediyeleri",
    label: "İlçe Belediyeleri",
    aliases: ["İlçe Belediyesi", "Ilce Belediyesi", "Belediyesi", "Belediye"],
    kind: "local_government",
  },
  {
    key: "mugla_universitesi",
    label: "Muğla Sıtkı Koçman Üniversitesi",
    aliases: [
      "Muğla Sıtkı Koçman Üniversitesi",
      "Muğla Üniversitesi",
      "MSKÜ",
      "Muğla Sıtkı Koçman",
    ],
    kind: "university",
  },
  {
    key: "il_emniyet_mudurlugu",
    label: "Muğla İl Emniyet Müdürlüğü",
    aliases: ["İl Emniyet Müdürlüğü", "Il Emniyet Mudurugu", "Emniyet Müdürlüğü", "Polis"],
    kind: "security",
  },
  {
    key: "il_jandarma_komutanligi",
    label: "Muğla İl Jandarma Komutanlığı",
    aliases: ["İl Jandarma Komutanlığı", "Il Jandarma Komutanligi", "Jandarma"],
    kind: "security",
  },
  {
    key: "afad_il_mudurlugu",
    label: "AFAD İl Müdürlüğü",
    aliases: ["AFAD", "AFAD İl Müdürlüğü", "Afad Il Mudurugu"],
    kind: "disaster_management",
  },
  {
    key: "orman_genel_mudurlugu",
    label: "Orman Genel Müdürlüğü",
    aliases: ["Orman Genel Müdürlüğü", "Orman Genel Mudurugu", "OGM"],
    kind: "environment",
  },
  {
    key: "dsi",
    label: "DSİ",
    aliases: ["DSİ", "DSI", "Devlet Su İşleri"],
    kind: "water_authority",
  },
  {
    key: "kultur_turizm_il_mudurlugu",
    label: "Kültür ve Turizm İl Müdürlüğü",
    aliases: [
      "Kültür ve Turizm İl Müdürlüğü",
      "Kultur ve Turizm Il Mudurugu",
      "Kültür ve Turizm İl Müdürlüğu",
    ],
    kind: "culture_tourism",
  },
  {
    key: "tarim_orman_il_mudurlugu",
    label: "Tarım ve Orman İl Müdürlüğü",
    aliases: ["Tarım ve Orman İl Müdürlüğü", "Tarim ve Orman Il Mudurugu"],
    kind: "agriculture",
  },
  {
    key: "cevre_sehirlik_iklim_il_mudurlugu",
    label: "Çevre, Şehircilik ve İklim Değişikliği İl Müdürlüğü",
    aliases: [
      "Çevre, Şehircilik ve İklim Değişikliği İl Müdürlüğü",
      "Cevre, Sehircilik ve Iklim Degisikligi Il Mudurugu",
      "Çevre İl Müdürlüğü",
      "Cevre Il Mudurugu",
    ],
    kind: "environment",
  },
]);

/**
 * Kişi ismi değil, görev/rol esaslı izleme listesi. Kişi isimleri yalnızca
 * `VERIFIED_PROTOCOL_OFFICIALS` (repodaki doğrulanmış seed) üzerinden gelir.
 */
export const PUBLIC_PROTOCOL_ROLES = Object.freeze([
  { key: "mugla_valisi", label: "Muğla Valisi", patterns: ["vali", "valisi", "valim"] },
  { key: "büyükşehir_belediye_baskanı", label: "Büyükşehir Belediye Başkanı", patterns: ["büyükşehir belediye başkanı", "büyükşehir belediye başkanı", "belediye başkanı"] },
  { key: "muski_genel_muduru", label: "MUSKİ Genel Müdürü", patterns: ["muski genel müdürü", "muski muduru"] },
  { key: "muttas_genel_muduru", label: "MUTTAŞ Genel Müdürü", patterns: ["muttas genel müdürü", "muttas muduru"] },
  { key: "adm_genel_muduru", label: "ADM Elektrik Genel Müdürü", patterns: ["adm elektrik genel müdürü", "adm genel müdürü"] },
  { key: "il_emniyet_muduru", label: "İl Emniyet Müdürü", patterns: ["il emniyet müdürü", "emniyet müdürü"] },
  { key: "il_jandarma_komutanı", label: "İl Jandarma Komutanı", patterns: ["il jandarma komutanı", "jandarma komutanı"] },
  { key: "afad_il_muduru", label: "AFAD İl Müdürü", patterns: ["afad il müdürü", "afad muduru"] },
  { key: "cumhuriyet_basmsavcisi", label: "Muğla Cumhuriyet Başsavcısı", patterns: ["cumhuriyet başsavcısı", "basmsavci"] },
  { key: "universite_rektoru", label: "Üniversite Rektörü", patterns: ["rektör", "rektor"] },
  { key: "ilce_kaymakami", label: "İlçe Kaymakamı", patterns: ["kaymakam"] },
  { key: "ilce_belediye_baskanı", label: "İlçe Belediye Başkanı", patterns: ["ilçe belediye başkanı", "ilce belediye başkanı", "belediye başkanı"] },
  { key: "mudur", label: "Müdür", patterns: ["müdür", "mudur"] },
  { key: "baskan", label: "Başkan", patterns: ["başkan", "baskan"] },
]);

/**
 * Repodaki `VERIFIED_PROTOCOL_MEMBERS_SEED` içindeki doğrulanmış isim/rol
 * eşleşmeleri. Burada yeniden yazılmaz; yalnızca yayına hazır büyütülür.
 */
export const VERIFIED_PROTOCOL_OFFICIALS = Object.freeze(
  VERIFIED_PROTOCOL_MEMBERS_SEED.map((member) => ({
    name: String(member.isim || "").trim(),
    title: String(member.unvan || "").trim(),
    category: String(member.kategori || "").trim(),
    district: String(member.district || "").trim(),
  })).filter((member) => member.name && member.title)
);

export const HIGH_SIGNAL_TOPICS = Object.freeze([
  {
    id: "deprem",
    label: "Deprem / sismik",
    patterns: ["deprem", "depremli", "sarsıntı", "sarsinti", "earthquake", "seismic", "tsunami"],
    sections: ["acil_saha_deprem"],
  },
  {
    id: "yangin_sel",
    label: "Yangın / sel / heyelan",
    patterns: [
      "yangın",
      "yangin",
      "orman yangını",
      "orman yangini",
      "ev yangını",
      "sel",
      "taze su",
      "heyelan",
      "heyelan",
      "fugai",
      "tnf",
      "yangın çıkarma",
      "fire",
      "flood",
      "landslide",
    ],
    sections: ["acil_saha_deprem"],
  },
  {
    id: "acil_saha",
    label: "Acil sahada gelişme",
    patterns: [
      "acil",
      "can kaybı",
      "can kaybi",
      "yaralı",
      "tahliye",
      "itfaiye",
      "jandarma",
      "emniyet",
      "afad",
      "kaza",
      "trafik kazası",
      "trafik kazasi",
      "kim yandi",
      "yandı",
    ],
    sections: ["acil_saha_deprem"],
  },
  {
    id: "su_elektrik_kesintisi",
    label: "Su / elektrik kesintisi",
    patterns: [
      "su kesintisi",
      "elektrik kesintisi",
      "kesinti",
      "şebeke",
      "şebeke",
      "trafo",
      "transformator",
      "basınç",
      "basinc",
      "su boru",
      "hat bakım",
      "hat bakimi",
      "electricity outage",
      "water outage",
    ],
    sections: ["vatandas_sesi", "kurum_protokol"],
  },
  {
    id: "altyapi_kazi",
    label: "Altyapı / kazı",
    patterns: [
      "kazı",
      "kazi",
      "altyapı",
      "altyapi",
      "inşaat",
      "asfalt",
      "yol kapanması",
      "yol kapanmasi",
      "kavşak",
      "kaldırım",
      "kaldirim",
      "bağlantı",
      "baglanti",
      "temel",
      "yapı işleri",
      "yapi isleri",
      "road works",
      "construction",
    ],
    sections: ["vatandas_sesi", "kurum_protokol"],
  },
  {
    id: "ulasim_ucreti",
    label: "Ulaşım / otobüs ücreti",
    patterns: [
      "otobüs",
      "otobus",
      "feribot",
      "ulaşım",
      "ulasim",
      "metrobüs",
      "dolmuş",
      "ücret",
      "ucret",
      "bilet",
      "sefer",
      "güzergâh",
      "guzergah",
      "48-10",
      "shuttle",
      "fare",
      "transport",
      "bus fare",
    ],
    sections: ["vatandas_sesi"],
  },
  {
    id: "personel_alimi",
    label: "Personel alımı / kadro",
    patterns: [
      "personel alımı",
      "personel alimi",
      "alım",
      "alim",
      "kadro",
      "iş alımı",
      "is alimi",
      "ilan",
      "ilama",
      "ön görüşme",
      "on gorusme",
      "recruitment",
      "hiring",
      "job opening",
    ],
    sections: ["ilan_duyuru_kultur"],
  },
  {
    id: "ihale",
    label: "İhale / teklif",
    patterns: [
      "ihale",
      "ihale ilanı",
      "ekip çalışma",
      "ekip calisma",
      "teklif",
      "pedd",
      "ihale doğrudan",
      "direct award",
    ],
    sections: ["kurum_protokol"],
  },
  {
    id: "atama_protokol",
    label: "Atama / protokol / karar",
    patterns: [
      "atama",
      "atanacak",
      "göreve",
      "goreve",
      "protokol değişikliği",
      "protokol degisikligi",
      "kararname",
      "vali",
      "valisi",
      "belediye başkanı",
      "belediye basani",
      "müdür",
      "mudur",
      "başkan",
      "baskan",
      "atandı",
      "atandi",
      "appointment",
      "protocol change",
    ],
    sections: ["kurum_protokol"],
  },
  {
    id: "dava_cevre",
    label: "Dava / çevre",
    patterns: [
      "dava",
      "dava açıldı",
      "dava acildi",
      "soruşturma",
      "ceza",
      "idari dava",
      "çevre",
      "cevre",
      "kirlilik",
      "atık",
      "atik",
      "bertaraf",
      "orman",
      "deniz kirliliği",
      "deniz kirliligi",
      "lawsuit",
      "law suit",
      "lawsuit",
      "environmental",
    ],
    sections: ["kurum_protokol", "vatandas_sesi"],
  },
  {
    id: "kultur_etkinlik",
    label: "Kültür / festival / etkinlik",
    patterns: [
      "festival",
      "turneba",
      "konser",
      "sergi",
      "etkinlik",
      "kültür",
      "kultur",
      "tatil",
      "yayla",
      "damıt",
      "beach",
      "culture",
      "festival",
      "concert",
      "exhibition",
    ],
    sections: ["ilan_duyuru_kultur"],
  },
  {
    id: "bakim_onarim",
    label: "Bakım / onarım / planlı çalışma",
    patterns: [
      "bakım",
      "bakim",
      "onarım",
      "onarim",
      "planlı kesinti",
      "planli kesinti",
      "yenileme",
      "taşınmaz",
      "tasinmaz",
      "tadilat",
      "çalışma",
      "calisma",
      "maintenance",
      "repair",
      "works",
    ],
    sections: ["ilan_duyuru_kultur", "kurum_protokol"],
  },
]);

/** Resmî kaynak alan adları / domenler. Bu liste haber kaynağı ile resmî duyuruyu ayırır. */
export const OFFICIAL_SOURCE_PATTERNS = Object.freeze([
  "gov.tr",
  "gov.cn",
  "bel.tr",
  "bld.gov.tr",
  "muski.gov.tr",
  "muttas",
  "adm",
  "tmmob.org.tr",
  "afad.gov.tr",
  "ogm.gov.tr",
  "dsi.gov.tr",
  "mugla.gov.tr",
  "iusm.edu.tr",
  "maritim.gov.tr",
  "env.gov.tr",
]);

const OFFICIAL_SOURCE_PATTERN_RE = new RegExp(
  OFFICIAL_SOURCE_PATTERNS.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
  "i"
);

export function isOfficialSource(source = "", url = "") {
  const rawSource = normalizeMediaText(source);
  const rawUrl = normalizeMediaText(url);
  if (OFFICIAL_SOURCE_PATTERN_RE.test(String(url || ""))) return true;
  if (/(valilik|belediye|büyükşehir|muski|muttas|adm|tmmob|afad|ogm|dsi|il emniyet|jandarma|universite|valilik)/i.test(rawSource)) {
    return true;
  }
  if (/(valilik|belediye|muski|muttas|adm|tmmob|afad|ogm|dsi)/i.test(rawUrl)) return true;
  return false;
}

/** Platform bazlı kanal tespiti. Forumlar "Şikâyet / Forum", sosyal ağlar "Sosyal Medya". */
export function inferChannel({ platform = "", source = "", title = "", url = "" } = {}) {
  const p = normalizeMediaText(platform);
  const s = normalizeMediaText(source);
  const t = normalizeMediaText(title);
  const u = normalizeMediaText(url);

  if (
    /(forum|reddit|eksisozluk|hytt|soru-cevap|soru cevap|messageboard|board)/i.test(p) ||
    /(forum|yorum|tartışma|tartisma|kullanıcı|kullanici|soru soran|soru sorma)/i.test(t)
  ) {
    return "Şikâyet / Forum";
  }
  if (/(twitter|x|instagram|facebook|threads|youtube|tiktok|telegram|whatsapp|snapchat)/i.test(p)) {
    return "Sosyal Medya";
  }
  if (isOfficialSource(source, url)) return "Resmi Duyuru";
  if (/(resmî|resmi|duyuru|ilân|ilan|ihale|açıktan|aciktan|karar|atama|protokol)/i.test(t)) {
    return "Resmi Duyuru";
  }
  return "Haber";
}

const NEGATIVE_SENTIMENT_WORDS = [
  "şikayet",
  "sikayet",
  "şikâyet",
  "şikayetler",
  "yakınma",
  "yakinka",
  "artık",
  "artik",
  "öfke",
  "ofke",
  "yetki",
  "yetkisiz",
  "ihtar",
  "dava",
  "soruşturma",
  "sorusturma",
  "fazla ücret",
  "fazla ucret",
  "artış",
  "artis",
  "arttı",
  "artti",
  "kusur",
];

const POSITIVE_SENTIMENT_WORDS = [
  "olumlu",
  "pozitif",
  "başarılı",
  "basarili",
  "başarı",
  "basari",
  "gelişti",
  "gelistti",
  "doldu",
  "hizmete girdi",
  "destekledi",
  "cozum",
  "iyi",
  "güzel",
  "guzel",
  "arttı",
  "artti",
  "increase",
  "progress",
  "opened",
];

const COMPLAINT_TEXT_RE =
  /(şikayet|sikayet|şikâyet|yakınma|yakinka|artık|artik|öfke|ofke|yetki|yetkisiz|ihtar|dava|soruşturma|sorusturma|fazla ücret|fazla ucret|artış|artis|kusur|tazminat|shikayet|complaint|grievance)/i;

// Acil Saha & Deprem kartlarında varsayılan ton Bilgi'dir. Yalnızca kurum/
// ekipman tepkisine dair açık eleştiri ifadeleri tonu Eleştiri'ye çevirir.
const EMERGENCY_INSTITUTIONAL_CRITICISM_RE = /\b(?:ihmal|yetersiz|tepki|gecikme|skandal)\b/i;

const POSITIVE_TEXT_RE =
  /(olumlu|pozitif|başarılı|basarili|başarı|basari|gelişti|gelistti|doldu|hizmete girdi|destekledi|cozum|iyi|guzel|increase|progress|opened)/i;

export function normalizeSentiment(sentiment, score = null) {
  if (typeof score === "number" && Number.isFinite(score)) {
    if (score > 0.1) return "positive";
    if (score < -0.1) return "negative";
    return "neutral";
  }
  const raw = String(sentiment ?? "").trim().toLowerCase();
  if (!raw) return "neutral";
  if (/^(positive|olumlu|pozitif|good|up|1)$/.test(raw)) return "positive";
  if (/^(negative|olumsuz|negatif|bad|down|-1)$/.test(raw)) return "negative";
  if (/^(neutral|nötr|notr|bilgi|zero|0)$/.test(raw)) return "neutral";
  const n = Number(raw.replace(",", "."));
  if (Number.isFinite(n)) return normalizeSentiment(null, n);
  return "neutral";
}

export function inferTone({ sentiment = null, score = null, title = "", summary = "", source = "" } = {}) {
  const normalized = normalizeSentiment(sentiment, score);
  const text = cleanMediaText(`${title} ${summary} ${source}`).trim();
  const disasterContext = /\b(?:deprem|earthquake|tsunami|yangin|sel|heyelan|fugai|tnf|afet|disaster|fire|flood|storm|typhoon|volcan)\b/i.test(
    text
  );
  // Deprem/afet başlıklarında nötr haber "Bilgi"dir: "soruşturma", "dava",
  // "olay" gibi kelimeler tek başına şikâyet tonu üretmez. Yalnızca açık
  // şikâyet ifadesi (şikâyet, fazla ücret, öfke, yetkisiz...) Eleştiri olur.
  const strongComplaint =
    /şikayet|sikayet|şikâyet|yakınma|yakinka|artık|artik|öfke|ofke|yetkisiz|ihtar|fazla ücret|fazla ucret|artış|artis|kusur|tazminat|shikayet|complaint|grievance|\b(?:ihmal|yetersiz|tepki|gecikme|skandal)\b/i.test(
      text
    );
  if (disasterContext && normalized !== "negative" && !strongComplaint) return "Bilgi";
  if (strongComplaint) return "Eleştiri / Şikâyet";
  if (normalized === "negative") return "Eleştiri / Şikâyet";
  if (normalized === "positive") return "Olumlu";
  if (COMPLAINT_TEXT_RE.test(text)) return "Eleştiri / Şikâyet";
  if (POSITIVE_TEXT_RE.test(text)) return "Olumlu";
  return "Bilgi";
}

export function classifyMediaItem(item = {}) {
  const title = String(item.title || item.headline || "");
  const summary = String(item.summary || item.description || item.body || item.content || "");
  const source = String(item.source || item.author || item.sourceName || item.platform || "");
  const text = cleanMediaText(`${title} ${summary} ${source}`);

  const emergency = isEmergencyText(text);
  const hiring = matchesAny(text, ["personel alımı", "personel alimi", "iş alımı", "is alimi", "kadro", "ilan", "ilama", "ön görüşme", "on gorusme", "recruitment", "hiring"]);
  const culture = matchesAny(text, ["festival", "turneba", "konser", "sergi", "etkinlik", "kültür", "kultur", "tatil", "yayla", "damıt", "damit", "culture", "festival", "concert", "exhibition"]);
  const maintenance = matchesAny(text, ["bakım", "bakim", "onarım", "onarim", "planlı kesinti", "planli kesinti", "yenileme", "taşınmaz", "tasinmaz", "tadilat", "maintenance", "repair"]);
  const appointment = matchesAny(text, ["atama", "atanacak", "göreve", "goreve", "protokol değişikliği", "protokol degisikligi", "kararname", "vali", "valisi", "belediye başkanı", "belediye basani", "müdür", "mudur", "başkan", "baskan", "atandı", "atandi", "appointment", "protocol change"]);
  const tender = matchesAny(text, ["ihale", "ekip çalışma", "ekip calisma", "teklif", "pedd", "direct award"]);
  const complaint = COMPLAINT_TEXT_RE.test(text) || /(şikayet|sikayet|yakınma|yakinka|artık|artik|öfke|ofke|fazla ücret|fazla ucret|artış|artis|kusur)/i.test(text);
  const transport = matchesAny(text, ["otobüs", "otobus", "feribot", "ulaşım", "ulasim", "metrobüs", "dolmuş", "ücret", "ucret", "bilet", "sefer", "güzergâh", "guzergah", "48-10", "shuttle", "fare", "transport", "bus fare"]);
  const excavation = matchesAny(text, ["kazı", "kazi", "altyapı", "altyapi", "inşaat", "asfalt", "yol kapanması", "yol kapanmasi", "kavşak", "kaldırım", "kaldirim", "bağlantı", "baglanti", "temel", "road works", "construction"]);
  const utility = matchesAny(text, ["su kesintisi", "elektrik kesintisi", "kesinti", "şebeke", "sebeke", "trafo", "transformator", "basınç", "basinc", "su boru", "hat bakım", "hat bakimi", "water outage", "electricity outage"]);
  const environment = matchesAny(text, ["çevre", "cevre", "kirlilik", "atık", "atik", "bertaraf", "orman", "dava", "soruşturma", "lawsuit", "environmental"]);
  const official = isOfficialSource(source, item.url || "") || /(resmî|resmi|duyuru|ilân|ilan|ihale|açıktan|aciktan|karar|atama|protokol)/i.test(text);
  const institutions = extractInstitutions(text);
  // Kurum & Protokol yalnızca doğrulanmış kurum + protokol konusu
  // (atama, ihale, protokol değişikliği, dava, karar) varsa kullanılır.
  // Sporda/generic spor-teknik haberler burada doldurulmaz.
  const protocolTopic =
    /(ihale|atama|atanacak|atadı|atandim|atandı|atandi|protokol|kararname|vali|valisi|belediye başkanı|belediye basani|müdür|mudur|başkan|baskan|dava|soruşturma|sorusturma|ceza|appointment|protocol change)/i.test(
      text
    );
  const kurumEntity = institutions.length > 0 || official;

  let section;
  if (emergency) {
    section = "acil_saha_deprem";
  } else if (hiring) {
    section = "ilan_duyuru_kultur";
  } else if (culture) {
    section = "ilan_duyuru_kultur";
  } else if (tender || appointment) {
    section = "kurum_protokol";
  } else if (protocolTopic && kurumEntity) {
    section = "kurum_protokol";
  } else if (complaint || transport || excavation || utility || environment) {
    section = "vatandas_sesi";
  } else if (maintenance) {
    section = "ilan_duyuru_kultur";
  } else {
    // Varsayılan: kurum etiketi yok. Eski davranışta her şey Kurum'a düşüyordu;
    // generic spor/teknik haberler yanlış resmî bölümde görünmesin diye
    // Vatandaş Sesi kapısıyla verilir (veya gürültü filtresinde düşer).
    section = "vatandas_sesi";
  }

  const channel = inferChannel({ platform: item.platform, source, title, url: item.url || "" });

  const tone =
    section === "acil_saha_deprem" && !EMERGENCY_INSTITUTIONAL_CRITICISM_RE.test(text)
      ? "Bilgi"
      : inferTone({
          sentiment: item.sentiment,
          score: item.sentiment_score ?? item.score ?? item.sentimentScore,
          title,
          summary,
          source,
        });

  return {
    section,
    channel,
    tone,
    emergency,
    hiring,
    culture,
    maintenance,
    appointment,
    tender,
    complaint,
    transport,
    excavation,
    utility,
    environment,
    official,
    protocolTopic,
    kurumEntity,
  };
}

/** Gelişme/afet anahtar sözlüğü. "Fırtına" da acil saha başlığı altında tutulur. */
export function isEmergencyText(text = "") {
  const compact = normalizeMediaText(text);
  // Türkçe çekimleri (depremde, yangında, selde...) de eşleşsin; "selam" gibi
  // kelimeleri yanlışlıkla "sel" olarak eşlememek için \b kalıcıdır.
  const disasterNouns =
    "deprem(?:de|den|le|ler|li|linde|lerde|ley|lerden)?|earthquake|tsunami|" +
    "yangin(?:da|dan|lar|li|de|den|inda|ini)?|sel(?:de|den|le|ler)?|flood|" +
    "heyelan(?:da|den|ler)?|landslide|fugai|tnf|afet|disaster|fire|storm|typhoon";
  const emergencyPattern = new RegExp(
    `\\b(?:${disasterNouns}|itfaiye|acil|can kaybi|yarali(?:dır|di)?|tahliye|trafik kazasi|kim yandi|firina|invata|help)\\b`,
    "i"
  );
  // Kurum adları (AFAD/Jandarma/Emniyet) tek başına acil işaret değil;
  // yalnızca afet/acil bağlamıyla birlikte acil saha sayılır.
  const institutionEmergency =
    /\b(?:jandarma|emniyet|afad)\b/.test(compact) &&
    new RegExp(`\\b(?:${disasterNouns})\\b`, "i").test(compact);
  const magnitudePattern = /\bM\s*\d(?:[.,]\d+)?\b/i;
  return emergencyPattern.test(compact) || institutionEmergency || magnitudePattern.test(text);
}

export function matchesAny(text, patterns) {
  const normalized = normalizeMediaText(text);
  return patterns.some((pattern) => {
    const p = normalizeMediaText(pattern);
    if (!p) return false;
    if (p.includes(" ")) return normalized.includes(p);
    return new RegExp(`(^|\\s)${escapeRegExp(p)}(\\s|$)`).test(normalized);
  });
}

export function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const NAMED_HTML_ENTITIES = Object.freeze({
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: "\u00a0",
});

/** HTML entitelerini (örn. &nbsp;, &amp;, &quot;, &#39;, &#x27;) çözür. */
export function decodeHtmlEntities(raw) {
  let text = String(raw ?? "");
  if (!text.includes("&")) return text;

  text = text.replace(/&([a-zA-Z][a-zA-Z0-9]*);/g, (match, name) => {
    const key = String(name).toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, key)) {
      return NAMED_HTML_ENTITIES[key];
    }
    return match;
  });
  text = text.replace(/&#x([0-9a-f]+);/gi, (match, hex) => {
    const code = Number.parseInt(hex, 16);
    return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match;
  });
  text = text.replace(/&#(\d+);/g, (match, decimal) => {
    const code = Number.parseInt(decimal, 10);
    return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match;
  });
  return text;
}

/** HTML entitelerini çözüp tekrarları/control karakterleri temizler; işaretleme bozulmaz. */
export function cleanMediaText(raw) {
  return decodeHtmlEntities(raw)
    .replace(/[\u200B-\u200D\u200E\u200F\uFEFF\u00AD]/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, " ")
    .replace(/[\u00A0\u2007\u202F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Canlı verideki dashboard snapshot'larını ve bot/scanner alert'lerini sessizce eler.
 * JSON tablı satırlar ("tabKey": ...), `{`/`[` ile başlayan başlık/gövde,
 * `Spike Scanner` ve `Ani yoğunluk sıçraması:` bildirimleri bültene girmez.
 */
export function isInternalSnapshotOrScannerItem(raw = {}) {
  if (!raw || typeof raw !== "object") return true;
  const title = cleanMediaText(
    pickStringSafe(raw.title, raw.headline, raw.summary_title, raw.content, raw.description, raw.body)
  );
  const body = cleanMediaText(
    pickStringSafe(raw.summary, raw.description, raw.body, raw.content, raw.contentSnippet, raw.text)
  );
  const source = cleanMediaText(raw.source || raw.sourceName || raw.author || raw.platform || "");
  const platform = cleanMediaText(raw.platform || "");
  const metadata =
    raw.raw_metadata && typeof raw.raw_metadata === "object"
      ? JSON.stringify(raw.raw_metadata)
      : "";
  const haystack = `${title}\n${body}\n${source}\n${platform}\n${metadata}`;

  // `{`-başlıklı JSON snapshot'ları (dashboard tabKey'li) elenir.
  // `[İlçe] Başlık` biçimindeki alert_events (örn. agent-dedupe köprüsü) buradan
  // GEÇMELidir; köşeli ayraçla başlayan her şeyi yutmamak için sadece `{` kontrolü kalır.
  // `[...]` içeriği zaten "tabKey" kontrolü, spike-scanner kaynak/ön-eki ve
  // "ani yoğunluk sıçraması" ön-eki kontrolleriyle ele alınır.
  if (/^\s*\{/.test(title) || /^\s*\{/.test(body)) return true;
  if (/"tabKey"\s*:/i.test(haystack)) return true;
  if (/spike\s*scanner/i.test(`${source} ${platform}`)) return true;
  if (/^\s*spike\s*scanner\s*[-:]/i.test(`${title}\n${body}`)) return true;
  if (/^\s*ani\s+yoğunluk\s+sıçraması\s*:/i.test(`${title}\n${body}`)) return true;
  return false;
}

function pickStringSafe(...values) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

/** İç toplama/ajan etiketleri: gerçek yayıncı varsa kaynak listesinde gizlenir. */
export function isInternalCollectorSource(source = "") {
  const raw = String(source ?? "").trim();
  if (!raw) return false;
  // normalizeMediaText tireleri boşluğa çevirir; karşılaştırmayı tireli biçime
  // getirir ki "autonomous-intel-agent" ve "autonomous intel agent" eşnelsin.
  const compact = normalizeMediaText(raw).replace(/\s+/g, "-");
  return /^(?:autonomous-intel-agent|otonom-ajan|spike-scanner|spike scanner|internal-collector|internal collector|toplama-ajan)$/i.test(
    compact
  );
}

const MUGLA_QUAKE_BOUNDS = Object.freeze({ minLat: 35.0, maxLat: 38.2, minLon: 26.0, maxLon: 30.5 });

const FOREIGN_QUAKE_PLACE_PATTERNS = Object.freeze([
  /\balaska\b/i,
  /\bcalifornia\b/i,
  /\bhope\b/i,
  /\belfin\s+cove\b/i,
  /\brancho\s+palos\s+verdes\b/i,
  /\b(?:oregon|washington|nevada|arizona|utah|idaho|montana|wyoming|colorado|new\s+mexico|texas|florida|hawaii|usa|united\s+states|u\.s\.|america)\b/i,
  /(?:^|[\s,;])\bca(?:\s|$)/i,
]);

const QUAKE_COORDINATE_PATTERNS = Object.freeze([
  // USGS/AFAD ham metni: "Location:6.1818degS;151.540degE"
  /location\s*[:=]\s*(-?\d+(?:[.,]\d+)?)\s*(?:deg|°)?\s*([ns])\s*[;,\s]\s*(-?\d+(?:[.,]\d+)?)\s*(?:deg|°)?\s*([ew])\s*/i,
  /latitude\s*[:=]\s*(-?\d+(?:[.,]\d+)?)[^,\n]{0,40}longitude\s*[:=]\s*(-?\d+(?:[.,]\d+)?)/i,
  /lat(?:itude)?\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)\s*(?:n|s)?\s*[,;]?\s*lon(?:gitude)?\s*[:=]?\s*(-?\d+(?:[.,]\d+)?)\s*(?:e|w)?/i,
  /(-?\d+(?:[.,]\d+)?)\s*n\s*(?:[,;\s]\s*)?(-?\d+(?:[.,]\d+)?)\s*e/i,
]);

/** Deprem metninden koordinatları çıkarır; yoksa null döner. */
export function extractQuakeCoordinates(text = "") {
  const raw = cleanMediaText(text);
  for (const pattern of QUAKE_COORDINATE_PATTERNS) {
    const match = raw.match(pattern);
    if (!match) continue;
    let lat;
    let lon;
    if (match.length >= 4) {
      // Location kalıbı: grup 1=lat, 2=NS, 3=lon, 4=EW
      lat = Number(String(match[1]).replace(",", "."));
      lon = Number(String(match[3]).replace(",", "."));
      if (/^[ns]$/i.test(match[2] || "")) {
        lat = String(match[2]).toLowerCase() === "s" ? -Math.abs(lat) : Math.abs(lat);
      }
      if (/^[ew]$/i.test(match[4] || "")) {
        lon = String(match[4]).toLowerCase() === "w" ? -Math.abs(lon) : Math.abs(lon);
      }
    } else {
      lat = Number(String(match[1]).replace(",", "."));
      lon = Number(String(match[2]).replace(",", "."));
    }
    if (Number.isFinite(lat) && Number.isFinite(lon)) return { lat, lon };
  }
  return null;
}

/**
 * Muğla/Güney Ege deprem coğrafyasının açık liste. Koordinat yoksa bu adlar
 * metinde birebir (Türkçe normalizasyon sonrası) bulunmalıdır; aksi halde
 * deprem küresel/hatalı bir kayıt kabul edilip bültenlenmez.
 */
const MUQUILA_QUAKE_PLACE_KEYS = Object.freeze(
  [
    "Muğla",
    "Menteşe",
    "Bodrum",
    "Datça",
    "Dalaman",
    "Fethiye",
    "Kavaklıdere",
    "Köyceğiz",
    "Marmaris",
    "Milas",
    "Ortaca",
    "Seydikemer",
    "Ula",
    "Yatağan",
    "Astypálaia",
    "Astypaláia",
    "Astypalaya",
    "Rodos",
    "İstanköy",
    "Kos",
    "Gökova",
    "Hisarönü",
  ]
    .map((place) => normalizeMediaText(place))
    .filter(Boolean)
);

/** Metin Muğla/Güney Ege yer adlarını açıkça içeriyor mu? */
export function hasMuglaSouthAegeanQuakePlace(text = "") {
  const normalized = normalizeMediaText(text);
  return MUQUILA_QUAKE_PLACE_KEYS.some((key) => {
    if (!key) return false;
    return new RegExp(`(^|\\s)${escapeRegExp(key)}(\\s|$)`).test(normalized);
  });
}

/** Yabancı/coğrafi olarak Muğla/Güney Ege dışındaki depremi true yapar. */
export function isForeignOrOutOfRangeQuake(text = "") {
  const raw = cleanMediaText(text);
  if (FOREIGN_QUAKE_PLACE_PATTERNS.some((pattern) => pattern.test(raw))) return true;
  const coordinates = extractQuakeCoordinates(raw);
  if (coordinates) {
    const { minLat, maxLat, minLon, maxLon } = MUGLA_QUAKE_BOUNDS;
    return (
      coordinates.lat < minLat ||
      coordinates.lat > maxLat ||
      coordinates.lon < minLon ||
      coordinates.lon > maxLon
    );
  }
  // Koordinat yoksa yalnızca açıkça Muğla/Güney Ege yer adı geçen kayıtları
  // kabul et; "Kimbe, Papua New Guinea" gibi koordinatsız yabancı kayıtları ele.
  return !hasMuglaSouthAegeanQuakePlace(raw);
}

/** Deprem metni mi? (büyüklük veya deprem/earthquake/sars nitelemesi) */
export function isQuakeText(text = "") {
  const raw = cleanMediaText(text);
  if (extractMagnitudes(raw).length > 0) return true;
  return /\b(?:deprem|earthquake|tsunami|sarsi|arsinti|sars)\b/i.test(raw);
}

/** Deprem için Muğla/ Güney Ege bölgesi kanıtı var mı? Yoksa "Muğla açıklarında" yazılmaz. */
export function hasQuakeRegionEvidence(districts = [], eventRegions = []) {
  const values = [...(Array.isArray(districts) ? districts : []), ...(Array.isArray(eventRegions) ? eventRegions : [])].map(
    String
  );
  if (values.some((value) => /(mugla|datça|datca|menteşe|mentese|marmaris|fethiye|dalaman|ula|milas|ortaca|köyceğiz|koycegez|seydikemer|yatağan|yatagan|kavaklıdere|kavaklidere|bodrum)/i.test(value))) {
    return true;
  }
  if (values.some((value) => /(datça-astypalaya|datca-astypalaya|gökova|gokova)/i.test(value))) return true;
  return false;
}

/**
 * Meme/tek-teşhis tarzı "bodrum katı" / "dip nokta" ifadeleri coğrafi bir
 * olay değildir. Yalnızca Muğla kurumu veya somut bir ilçe (Bodrum'dan
 * bağımsız) geçiliyorsa bağlamlı kabul edilir; aksi halde bültenlenmez.
 */
export function isNonGeographicDeepLevelNoise(text = "") {
  const raw = cleanMediaText(text);
  const normalized = normalizeMediaText(raw);
  const isDeepLevel = /\bbodrum\s+kati\b/.test(normalized) || /\bdip\s+nokta\b/.test(normalized);
  if (!isDeepLevel) return false;
  if (extractInstitutions(raw).length > 0) return false;

  const geographicDistrict = extractDistricts(raw).find((district) => {
    if (district === "Muğla (il geneli)") return true;
    if (district === "Bodrum") {
      // "bodrum katı" ifadesindeki Bodrum yer adı değildir; "Bodrum'da/Bodrumlu"
      // gibi coğrafi kullanım varsa kabul et.
      return /\bbodrum(?:'|i|lu| merkez|aşağı|yukarı)\b/i.test(raw);
    }
    return true;
  });
  return !geographicDistrict;
}

/** Vatandaşlık kapsamı dışı teknoloji/meme spam'i: Muğla kurumu veya somut ilçe yoksa ele. */
export function isUnrelatedMemeOrTechNoise(text = "") {
  const raw = cleanMediaText(text);
  const normalized = normalizeMediaText(raw);
  const hasBrand =
    /\bhuawei\s+pura\b/.test(normalized) ||
    /\biphone\b/.test(normalized) ||
    /\bsamsung\b/.test(normalized);
  if (!hasBrand) return false;

  if (extractInstitutions(raw).length > 0) return false;
  if (extractDistricts(raw).some((district) => district !== "Muğla (il geneli)")) return false;

  // "Muğla" il geneli + somut bir etkinlik/haber bağlamı varsa yerel içerik say.
  const hasGenericMuglia = /\bmugla\b/.test(normalized);
  const hasEventContext =
    /etkinlik|festival|açılış|acilis|program|kurulum|haber|deprem|yangin|kazi|otobus|su kesintisi|elektrik kesintisi|mağaza|magaza/i.test(
      normalized
    );
  return !(hasGenericMuglia && hasEventContext);
}

/** Özet yalnızca başlığı tekrarlıyorsa (veya yayıncı adı iki kez yazıyorsa) true. */
export function isRedundantSummary(title = "", summary = "", source = "") {
  const normalizedTitle = normalizeMediaText(title);
  const normalizedSummary = normalizeMediaText(summary);
  if (!normalizedSummary) return true;
  if (!normalizedTitle) return false;
  if (normalizedSummary === normalizedTitle) return true;

  const stripPublisher = (value) => {
    const publisher = normalizeMediaText(source);
    if (!publisher || publisher.length < 4) return value;
    return value.replace(new RegExp(escapeRegExp(publisher), "g"), " ");
  };

  const titleWithoutPublisher = stripPublisher(normalizedTitle);
  const summaryWithoutPublisher = stripPublisher(normalizedSummary);
  if (titleWithoutPublisher && titleWithoutPublisher === summaryWithoutPublisher) return true;

  // Özet başlığı içeriyorsa ve ek bilgi çok kısaysa tekrar say.
  if (
    normalizedTitle.length >= 20 &&
    normalizedSummary.length >= normalizedTitle.length &&
    normalizedSummary.includes(normalizedTitle) &&
    normalizedSummary.length - normalizedTitle.length <= 140
  ) {
    return true;
  }
  if (
    normalizedSummary.length >= 20 &&
    normalizedTitle.length >= normalizedSummary.length &&
    normalizedTitle.includes(normalizedSummary) &&
    normalizedTitle.length - normalizedSummary.length <= 140
  ) {
    return true;
  }

  // Yayıncı adı iki kez geçiyor ve geriye yalnızca kısa bir metin kalıyorsa tekrar.
  const publisher = normalizeMediaText(source);
  if (publisher && publisher.length >= 4) {
    const occurrences = (normalizedSummary.match(new RegExp(escapeRegExp(publisher), "g")) || []).length;
    if (occurrences >= 2) {
      const remainder = normalizeMediaText(
        normalizedSummary.replace(new RegExp(escapeRegExp(publisher), "g"), " ")
      );
      if (remainder.length <= 140 && remainder.includes(titleWithoutPublisher.slice(0, 60))) return true;
    }
  }
  return false;
}

/** Türkçe-bilinçli metin normalizasyonu: HTML entitelerini çözer, küçük harfe indirger, tek boşlukları birleştirir. */
export function normalizeMediaText(raw) {
  return cleanMediaText(raw)
    .toLocaleLowerCase("tr-TR")
    .replace(/ı/g, "i")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ş/g, "s")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function extractDistricts(text = "") {
  const normalized = normalizeMediaText(text);
  const found = new Set();
  for (const district of DISTRICTS) {
    const key = normalizeMediaText(district);
    if (new RegExp(`(^|\\s)${escapeRegExp(key)}(\\s|$)`).test(normalized)) {
      found.add(district);
    }
  }
  // "Muğla" tek başına il geneli olarak Menteşe'ye yazılmaz; ayrı olarak tutulur.
  if (/(^|\s)mugla(\s|$)/.test(normalized) && found.size === 0) found.add("Muğla (il geneli)");
  return [...found];
}

export function extractInstitutions(text = "") {
  const normalized = normalizeMediaText(text);
  const found = new Set();
  for (const institution of INSTITUTIONS) {
    const aliases = [institution.label, ...(institution.aliases || [])];
    if (aliases.some((alias) => {
      const key = normalizeMediaText(alias);
      if (!key) return false;
      if (key.includes(" ")) return normalized.includes(key);
      return new RegExp(`(^|\\s)${escapeRegExp(key)}(\\s|$)`).test(normalized);
    })) {
      found.add(institution.label);
    }
  }
  return [...found];
}

export function extractEventRegions(text = "") {
  const normalized = normalizeMediaText(text);
  const found = new Set();
  for (const [alias, region] of Object.entries(EVENT_REGION_ALIASES)) {
    const key = normalizeMediaText(alias);
    if (key.includes(" ")) {
      if (normalized.includes(key)) found.add(region);
    } else if (new RegExp(`(^|\\s)${escapeRegExp(key)}(\\s|$)`).test(normalized)) {
      found.add(region);
    }
  }
  return [...found];
}

/**
 * Büyüklük ayrıştırmadan önce koordinatları ve "6 kaynak" gibi kaynak
 * sayılarını temizler. Aksi halde USGS ham metindeki 6.1818/151.540
 * koordinatları sahte bir M6.2 olarak okunup kümeleme bozulur.
 */
function stripQuakeCoordinateNoise(raw) {
  let text = String(raw || "");
  text = text.replace(/\blocation\s*[:=][^;\n]{0,200}/gi, " ");
  text = text.replace(/\b(?:latitude|longitude|lat|lon)\b\s*[:=]?\s*-?\d+(?:[.,]\d+)?[^,\n]{0,60}/gi, " ");
  text = text.replace(/\d+(?:[.,]\d+)?\s*(?:deg|°)?\s*[NS]\b[^;,\n]{0,60}/gi, " ");
  text = text.replace(/\d+(?:[.,]\d+)?\s*(?:deg|°)?\s*[EW]\b[^;,\n]{0,60}/gi, " ");
  text = text.replace(
    /\d+(?:[.,]\d+)?\s*(?:kuzey|guzey|güney|dogu|doğu|batis|batı)\b[^;,\n]{0,60}/gi,
    " "
  );
  text = text.replace(/\b\d+(?:[.,]\d+)?\s+(?:kaynak(?:lar|ı|i)?|kaynaklar)\b/gi, " ");
  return text;
}

export function extractMagnitudes(text = "") {
  const raw = cleanMediaText(String(text || ""));
  if (!raw) return [];
  const normalized = raw.toLocaleLowerCase("tr-TR");
  const isQuakeContext = /(deprem|earthquake|tsunami|sarsıntı|sarsinti|büyüklük|büyüklüğü|buyukluk|buyuklugu|\bm\s*\d|\bmag\b|magnitude)/i.test(normalized);
  if (!isQuakeContext) return [];
  const parseRaw = stripQuakeCoordinateNoise(raw);

  const magnitudes = new Set();
  const add = (value) => {
    const n = Number(String(value).replace(",", "."));
    if (Number.isFinite(n) && n >= 1 && n <= 9.9) magnitudes.add(Math.round(n * 10) / 10);
  };

  // Yalnızca açıkça büyüklüğe bağlı sayılar kabul edilir:
  //   "M4.8", "mag 4.2", "magnitude 4.2", "4.2 büyüklüğünde", "4.2'lik",
  //   "4.2–4.6 büyüklüğünde" (aralık).
  // "3,5 saat", "1 saat 25 dakika", "3 sarsıntı" gibi sayılar KABUL EDİLMEZ.

  // M 4.2 / mag 4,2 / magnitude 4.2 / 4.2'lik
  const prefixed = parseRaw.match(/\b(?:m|mag|magnitude)\s*(\d+[.,]\d+)/gi);
  prefixed?.forEach((match) => {
    const value = match.match(/(\d+[.,]\d+)/i);
    if (value) add(value[1]);
  });

  // 4.2'lik deprem
  const lik = parseRaw.match(/(\d+[.,]\d+)\s*['’]?\s*lik/gi);
  lik?.forEach((match) => {
    const value = match.match(/(\d+[.,]\d+)/);
    if (value) add(value[0]);
  });

  // "4,2 büyüklüğünde" / "4.2 büyüklük" / "4.2 magnitude" (ondalık veya tam sayı)
  const plain = parseRaw.match(/(\d+[.,]\d+|\b[3-9]\b)\s*(?:büyüklüğünde|büyüklük|magnitude|shaking|sarsıntısı|sarsintisi)/gi);
  plain?.forEach((match) => {
    const value = match.match(/(\d+[.,]\d+|\b[3-9]\b)/);
    if (value) add(value[0]);
  });

  // "büyüklüğü 4,2 olarak ölçüldü" / "büyüklüğü 4.2 olan deprem"
  const buyuklugu = parseRaw.match(/büyüklüğü\s*(\d+[.,]\d+)/gi);
  buyuklugu?.forEach((match) => {
    const value = match.match(/(\d+[.,]\d+)/);
    if (value) add(value[0]);
  });

  // "büyüklüğünde 4.2" ters sıra
  const reversed = parseRaw.match(/(?:büyüklüğünde|büyüklük|magnitude|shaking)\s*(\d+[.,]\d+|\b[3-9]\b)/gi);
  reversed?.forEach((match) => {
    const value = match.match(/(\d+[.,]\d+|\b[3-9]\b)/);
    if (value) add(value[0]);
  });

  // Aralıklar yalnızca büyüklük bağlamında: "4.2–4.6 büyüklüğünde"
  const ranges = parseRaw.match(/(\d+[.,]\d+)\s*(?:[-–—])\s*(\d+[.,]\d+)\s*(?:büyüklüğünde|büyüklük|magnitude)/gi);
  ranges?.forEach((range) => {
    const parts = range.match(/\d+[.,]\d+/g) || [];
    parts.forEach(add);
  });

  // "4.2 deprem" / "deprem 4.2" gibi büyüklük-deprem bitişik ifadeleri
  // (saat/dakika/sarsıntı sayısı gibi zaman ifadeleri HARİÇ).
  const quakeAdjacent = parseRaw.match(/(\d+[.,]\d+)\s*(?:deprem|earthquake|tsunami)/gi);
  quakeAdjacent?.forEach((match) => {
    const value = match.match(/(\d+[.,]\d+)/);
    if (value) add(value[0]);
  });
  const quakeAdjacent2 = parseRaw.match(/(?:deprem|earthquake|tsunami)\s*(\d+[.,]\d+)/gi);
  quakeAdjacent2?.forEach((match) => {
    const value = match.match(/(\d+[.,]\d+)/);
    if (value) add(value[0]);
  });

  return [...magnitudes].sort((a, b) => a - b);
}

/** Türksel ondalık biçimi: 4.2 -> "4,2". */
export function formatTurkishDecimal(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value ?? "");
  return n.toFixed(1).replace(".", ",");
}

/** Birden fazla büyüklük varsa min–max aralığını Türkçe biçimde döndürür. */
export function formatMagnitudeRange(magnitudes = []) {
  const values = [...new Set(magnitudes.map(Number).filter((n) => Number.isFinite(n)))].sort(
    (a, b) => a - b
  );
  if (values.length === 0) return "";
  if (values.length === 1) return formatTurkishDecimal(values[0]);
  return `${formatTurkishDecimal(values[0])}–${formatTurkishDecimal(values[values.length - 1])}`;
}

/** İlk/temiz coğrafyayı seçer; Datça–Astypalaya birlikte geçerse birleşik kullanır. */
export function pickQuakePlace(districts = [], eventRegions = []) {
  const normalizedDistricts = (Array.isArray(districts) ? districts : []).map(String);
  const hasAstypalaya = normalizedDistricts.some((d) =>
    /(astypalaya|astypalaia|astypara)/i.test(d)
  );
  const hasDatca = normalizedDistricts.some((d) => /(datça|datca)/i.test(d));
  if (hasDatca && hasAstypalaya) return "Datça/Astypalaya";
  if (hasDatca) return "Datça";
  const specific = normalizedDistricts.filter(
    (d) => d && d !== "Muğla (il geneli)" && !/^mugla/i.test(d)
  );
  if (specific.length > 0) return specific[0];
  if (eventRegions.includes("datça-astypalaya")) return "Datça/Astypalaya";
  return "Muğla";
}

/**
 * Kümelenmiş olay için başlık üretir. Deprem kümelerinde büyüklük aralığı ve
 * kaynak sayısı zorunlu olarak başlığa yazılır: ör. "Datça açıklarında
 * 4,2–4,6 büyüklüğünde deprem (3 kaynak)".
 */
export function buildClusterTitle(cluster = {}) {
  const sources = Array.isArray(cluster.sources) ? cluster.sources : [];
  const sourceCount = Math.max(
    1,
    sources.length || cluster.sourceCount || 1
  );
  const magnitudes = cluster.magnitudes || [];
  const isQuake = cluster.emergency === true || /(deprem|earthquake|tsunami)/i.test(
    `${cluster.title} ${cluster.summary || ""}`
  );

  if (isQuake && magnitudes.length > 0) {
    const hasRegion = hasQuakeRegionEvidence(cluster.districts || [], cluster.eventRegions || []);
    const place = hasRegion ? pickQuakePlace(cluster.districts || [], cluster.eventRegions || []) : null;
    const mag = formatMagnitudeRange(magnitudes);
    const suffix = sourceCount > 1 ? ` (${sourceCount} kaynak)` : "";
    if (place) return `${place} açıklarında ${mag} büyüklüğünde deprem${suffix}`;
    // Coğrafi kanıt yoksa uydurma bir "Muğla açıklarında" etiketi kullanma.
    return `${mag} büyüklüğünde deprem${suffix}`;
  }

  const titles = sources
    .map((s) => String(s.title || "").trim())
    .filter(Boolean);
  const base =
    titles.sort((a, b) => b.length - a.length)[0] ||
    String(cluster.title || "").trim() ||
    "Doğrulanmış gelişme";
  const suffix = sourceCount > 1 ? ` (${sourceCount} kaynak)` : "";
  return `${base}${suffix}`;
}

export const MEDIA_WATCHLIST = Object.freeze({
  districts: DISTRICTS,
  districtAliases: DISTRICT_ALIASES,
  eventRegionAliases: EVENT_REGION_ALIASES,
  institutions: INSTITUTIONS,
  publicProtocolRoles: PUBLIC_PROTOCOL_ROLES,
  verifiedProtocolOfficials: VERIFIED_PROTOCOL_OFFICIALS,
  topics: HIGH_SIGNAL_TOPICS,
  channels: MEDIA_CHANNELS,
  tones: MEDIA_TONES,
  officialSourcePatterns: OFFICIAL_SOURCE_PATTERNS,
});
