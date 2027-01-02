import { useMemo, useState, useEffect } from "react";
import { Users, TrendingUp, ChevronDown, ChevronUp, ExternalLink } from "lucide-react";
import { PROTOCOL_DATA, type ProtocolMember } from "@/data/protocol-data";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useTranslation } from "@/hooks/useTranslation";

// ── Types ──────────────────────────────────────────────────────────────────
interface AnalysisItem {
  platform: string;
  content: string;
  sentiment: string;
  sentiment_score: number;
  source_author: string;
  engagement_count: number;
  summary?: string;
  source_url?: string;
  region?: string;
  collected_at?: string;
}

interface MentionResult {
  member: ProtocolMember;
  mentions: AnalysisItem[];
  positive: number;
  negative: number;
  neutral: number;
}

interface Props {
  analyses: AnalysisItem[];
  /** When set, parent feed will be filtered to this member's name */
  onMemberFilter?: (nameQuery: string | null) => void;
}

// ── Helpers ────────────────────────────────────────────────────────────────
const TITLE_PREFIXES = [
  "dr.", "doç.dr.", "doç.", "prof.dr.", "prof.", "op.dr.", "op.",
  "uzm.dr.", "uzm.", "yrd.doç.dr.", "yrd.doç.", "avukat", "av.",
  "mühendis", "müh.", "flt.kom.", "tüm.", "tuğ.", "org.", "kor.",
  "j.general", "j.tuğg.", "j.kor.", "j.tüm.",
];

/**
 * Strip Turkish academic/military titles and return searchable name.
 * "Dr. İdris AKBIYIK" → "idris akbıyık"
 */
function extractSearchName(rawName: string): string {
  let name = rawName.toLowerCase().trim();
  for (const t of TITLE_PREFIXES) {
    // Remove title at word boundary start
    if (name.startsWith(t + " ")) name = name.slice(t.length).trim();
    if (name.startsWith(t)) name = name.slice(t.length).trim();
  }
  return name;
}

/**
 * Turkish-safe case fold: handles İ/I/ı/i
 */
export function turkishLower(s: string): string {
  return s.replace(/İ/g, "i").replace(/I/g, "ı").toLowerCase();
}

/**
 * Turkish word-boundary safe phrase check.
 * Prevents "cumhuriyet" matching "cumhur", or "uzunluk" matching "uzun".
 */
export function containsExactPhrase(haystack: string, phrase: string): boolean {
  if (!haystack || !phrase) return false;
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`(^|[^a-z0-9çğıöşü])${escaped}([^a-z0-9çğıöşü]|$)`, "i");
  return regex.test(haystack);
}

// Common Turkish vocabulary words, Muğla district names, and frequent given names
// that MUST NEVER be matched as standalone tokens without full name or official title.
const AMBIGUOUS_SURNAMES = new Set([
  "uzun", "kaya", "demir", "genc", "genç", "gul", "gül", "aydin", "aydın",
  "kurt", "sahin", "şahin", "koc", "koç", "aslan", "arslan", "yilmaz", "yılmaz",
  "mutlu", "cetin", "çetin", "yildiz", "yıldız", "gunes", "güneş", "deniz",
  "celik", "çelik", "yavuz", "kartal", "polat", "simsek", "şimşek", "dogan", "doğan",
  "akar", "ak", "şen", "sen", "oz", "öz", "avci", "avcı", "turan", "topuz",
  "buyuk", "büyük", "kucuk", "küçük", "acar", "ozkan", "özkan", "unlu", "ünlü",
  "dalaman", "bodrum", "fethiye", "marmaris", "datca", "datça", "milas", "ortaca",
  "koycegiz", "köyceğiz", "mentese", "menteşe", "yatagan", "yatağan", "seydikemer",
  "kavaklidere", "kavaklıdere", "ula", "mugla", "muğla",
]);

/**
 * Returns true if any part of the post content reliably mentions the protocol member.
 * Strategy:
 * 1. Full name match (e.g. "Cumhur Uzun", "Seddar Yavuz") with word boundary.
 * 2. If multi-word name, both first and last name present in content.
 * 3. Title + surname match (e.g. "Milletvekili Uzun", "Vali Yavuz", "Başkan Ünlü").
 * Standalone surnames (such as "Dalaman", "Büyük", "Acar", "Özkan") are REJECTED
 * for multi-word names to prevent false positives from district names, adjectives,
 * or another official's first name.
 */
export function mentionsMember(content: string, searchName: string): boolean {
  const haystack = turkishLower(content);
  const needle = turkishLower(searchName).trim();
  if (!needle || !haystack) return false;

  // 1. Direct full name match with word boundary
  if (containsExactPhrase(haystack, needle)) return true;

  const parts = needle.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    const firstName = parts[0];
    const lastName = parts[parts.length - 1];

    // 2. Both first name and last name appear in the text
    if (containsExactPhrase(haystack, firstName) && containsExactPhrase(haystack, lastName)) {
      return true;
    }

    // 3. Official title + surname match (e.g. "Milletvekili Uzun", "Vali Yavuz", "Başkan Ünlü").
    //    Exclude cases where the token after the title is followed by another capitalized word
    //    (e.g. "Belediye Başkanı Acar Ünlü" has "Acar" as a given name, not surname "Murat ACAR").
    const escapedLast = lastName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const titleRegex = new RegExp(
      `(?:^|[^a-z0-9çğıöşü])(?:milletvekili|vekil|vali|kaymakam|baskan|başkan|bşk|belediye başkanı|başsavcı|savcı|müdür|müdürü|komutan|komutanı|rektör|rektörü|müftü|müftüsü)\\s+${escapedLast}(?=[^a-z0-9çğıöşü]|$)`,
      "gi"
    );
    let m: RegExpExecArray | null;
    while ((m = titleRegex.exec(haystack)) !== null) {
      const afterIdx = m.index + m[0].length;
      const tailOriginal = content.slice(afterIdx);
      if (!/^\s+[A-ZÇĞİÖŞÜ]/.test(tailOriginal)) {
        return true;
      }
    }

    return false;
  }

  // Single-word name (must be exact and not ambiguous)
  if (needle.length >= 4 && !AMBIGUOUS_SURNAMES.has(needle)) {
    return containsExactPhrase(haystack, needle);
  }

  return false;
}

// ── Component ──────────────────────────────────────────────────────────────
export const ProtocolMentionPanel = ({ analyses, onMemberFilter }: Props) => {
  const { isAuthenticated } = useAuth();
  const { lang } = useTranslation();
  const isEn = lang === "en";
  const [members, setMembers] = useState<ProtocolMember[]>(PROTOCOL_DATA);
  const [expanded, setExpanded] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  // Canlı protokol listesini doğrudan public protocol_members tablosundan oku
  // (protocol-scrape Edge Function oturum/CORS kapılı olduğundan misafirde hata üretir).
  useEffect(() => {
    let cancelled = false;
    const loadMembers = async () => {
      try {
        const query = supabase.from("protocol_members");
        if (typeof query?.select !== "function") return;
        const { data, error } = await query
          .select("isim, unvan, kategori")
          .order("id", { ascending: true });
        if (!cancelled && !error && Array.isArray(data) && data.length > 0) {
          setMembers(
            data.map((row: Record<string, unknown>) => ({
              sira: "",
              isim: typeof row.isim === "string" ? row.isim : "",
              unvan: typeof row.unvan === "string" ? row.unvan : "",
              kategori: typeof row.kategori === "string" ? row.kategori : "",
              telefon: "",
              faks: "",
            }))
          );
        }
      } catch {
        /* fallback to PROTOCOL_DATA */
      }
    };
    void loadMembers();
    return () => {
      cancelled = true;
    };
  }, []);

  // ── Sync protocol member names into social_keywords (top officials only)
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      if (members.length === 0) return;
      try {
        const { data: { session } } = await supabase.auth.getSession();
        if (!session?.access_token) return;
        if (cancelled) return;

        const priorityCategories = new Set([
          "",                            // Vali (no kategori)
          "T.B.M.M ÜYELERİ",
          "BÜYÜKŞEHİR BELEDİYE BAŞKANI, BAKAN YARDIMCISI, İL BELEDİYE BAŞKANI",
          "VALİ YARDIMCILARI, KAYMAKAMLAR, İL GENEL KOLLUĞUN EN ÜST AMİRLERİ İLE İLÇE BELEDİYE BAŞKANLARI",
        ]);
        const priorityNames = members
          .filter((m) => priorityCategories.has(m.kategori ?? ""))
          .map((m) => {
            const clean = extractSearchName(m.isim);
            // Normalise: capitalise each word
            return clean
              .split(" ")
              .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
              .join(" ");
          })
          .filter((n) => n.length >= 4);

        // Upsert into social_keywords (ignore conflicts)
        if (priorityNames.length > 0) {
          const rows = priorityNames.map((k) => ({
            keyword: k,
            category: "protocol",
            is_active: true,
          }));
          const { error } = await supabase
            .from("social_keywords")
            .upsert(rows, { onConflict: "keyword", ignoreDuplicates: true });
          if (error) console.debug("Protocol keyword sync:", error.message);
        }
      } catch {
        // Graceful no-op when unauthenticated or offline
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [members]);

  // ── Compute mentions per member ──────────────────────────────────────────
  const results = useMemo((): MentionResult[] => {
    if (!analyses.length || !members.length) return [];

    const seenNames = new Set<string>();
    return members
      .map((member) => {
        const searchName = extractSearchName(member.isim);
        if (searchName.length < 4) return null;
        const nameKey = turkishLower(searchName);
        if (seenNames.has(nameKey)) return null;
        seenNames.add(nameKey);
        const mentions = analyses.filter((a) => mentionsMember(a.content, searchName));
        if (mentions.length === 0) return null;
        return {
          member,
          mentions,
          positive: mentions.filter((m) => m.sentiment === "positive").length,
          negative: mentions.filter((m) => m.sentiment === "negative").length,
          neutral:  mentions.filter((m) => m.sentiment === "neutral").length,
        };
      })
      .filter((r): r is MentionResult => r !== null)
      .sort((a, b) => b.mentions.length - a.mentions.length);
  }, [analyses, members]);

  const totalMentionedMembers = results.length;
  const totalMentions = results.reduce((s, r) => s + r.mentions.length, 0);
  const displayList = expanded ? results : results.slice(0, 8);

  const displayCategory = (raw: string) => {
    const first = raw.split(",")[0].trim();
    if (first === "T.B.M.M ÜYELERİ") return "TBMM Üyeleri";
    return first;
  };

  const handleSelect = (member: ProtocolMember) => {
    const searchName = extractSearchName(member.isim);
    if (selected === member.isim) {
      setSelected(null);
      onMemberFilter?.(null);
    } else {
      setSelected(member.isim);
      onMemberFilter?.(searchName);
    }
  };

  if (!results.length) {
    return (
      <div className="text-center py-6 text-[10px] font-mono text-muted-foreground/50">
        {analyses.length === 0
          ? "Gönderi yükleniyor…"
          : `${members.length} protokol üyesi tarıyorum — henüz eşleşme bulunamadı`}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Summary strip */}
      <div className="flex items-center justify-between text-[9px] font-mono text-muted-foreground px-0.5">
        <span>
          <span className="text-foreground font-bold">{totalMentionedMembers}</span> üye basında anılıyor <span className="opacity-60">({members.length} protokol üyesi tarandı)</span> ·{" "}
          <span className="text-foreground font-bold">{totalMentions}</span> {isEn ? "mentions" : "anılma"}
        </span>
        {selected && (
          <button
            onClick={() => { setSelected(null); onMemberFilter?.(null); }}
            className="text-primary hover:text-primary/80 underline"
          >
            Filtreyi temizle
          </button>
        )}
      </div>

      {/* Member rows */}
      {displayList.map((r) => {
        const posRatio = r.mentions.length ? (r.positive / r.mentions.length) : 0;
        const negRatio = r.mentions.length ? (r.negative / r.mentions.length) : 0;
        const neuRatio = r.mentions.length ? (r.neutral  / r.mentions.length) : 0;
        const isActive = selected === r.member.isim;

        return (
          <div
            key={r.member.isim}
            onClick={() => handleSelect(r.member)}
            className={`p-2 rounded-lg border cursor-pointer transition-colors ${
              isActive
                ? "border-primary/50 bg-primary/5"
                : "border-border/30 bg-muted/5 hover:bg-muted/10"
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex-1 min-w-0">
                {/* Name */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] font-mono font-bold text-foreground truncate">
                    {r.member.isim}
                  </span>
                  <span className="text-[9px] font-mono text-primary font-bold shrink-0">
                    {r.mentions.length}
                  </span>
                </div>
                {/* Title + Category */}
                <div className="text-[9px] font-mono text-muted-foreground truncate mt-0.5">
                  {r.member.unvan}
                  {r.member.kategori ? ` · ${displayCategory(r.member.kategori)}` : ""}
                </div>
                {/* Sentiment bar */}
                <div className="flex h-1 rounded-full overflow-hidden mt-1.5 gap-px">
                  {posRatio > 0 && (
                    <div className="bg-green-500" style={{ width: `${posRatio * 100}%` }} />
                  )}
                  {neuRatio > 0 && (
                    <div className="bg-yellow-500/60" style={{ width: `${neuRatio * 100}%` }} />
                  )}
                  {negRatio > 0 && (
                    <div className="bg-red-500" style={{ width: `${negRatio * 100}%` }} />
                  )}
                </div>
                {/* Sentiment counts */}
                <div className="flex gap-2 mt-1 text-[8px] font-mono text-muted-foreground">
                  {r.positive > 0 && (
                    <span className="text-green-500">+{r.positive}</span>
                  )}
                  {r.neutral > 0 && (
                    <span className="text-yellow-500">{r.neutral}≈</span>
                  )}
                  {r.negative > 0 && (
                    <span className="text-red-500">−{r.negative}</span>
                  )}
                </div>
              </div>

              {/* Latest post source link */}
              {r.mentions[0]?.source_url && (
                <a
                  href={r.mentions[0].source_url}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="text-muted-foreground/40 hover:text-primary shrink-0 mt-1"
                >
                  <ExternalLink size={10} />
                </a>
              )}
            </div>
          </div>
        );
      })}

      {/* Show more / less */}
      {results.length > 8 && (
        <button
          onClick={() => setExpanded((e) => !e)}
          className="w-full flex items-center justify-center gap-1 text-[9px] font-mono text-muted-foreground hover:text-primary py-1"
        >
          {expanded ? (
            <><ChevronUp size={10} /> Daha az göster</>
          ) : (
            <><ChevronDown size={10} /> Tümünü gör ({results.length})</>
          )}
        </button>
      )}

      {/* Info footer */}
      <div className="pt-2 border-t border-border/20 flex items-center justify-between text-[8px] font-mono text-muted-foreground/70 px-0.5">
        <span>Sistem {members.length} protokol üyesini tarar (yalnızca basında anılanlar listelenir)</span>
        {isAuthenticated && (
          <a href="/?tab=protokol" className="text-primary hover:underline font-semibold">
            {members.length} Üyenin Tamamı →
          </a>
        )}
      </div>
    </div>
  );
};
