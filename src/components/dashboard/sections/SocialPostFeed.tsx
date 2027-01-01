import { useMemo, useState } from "react";
import { MessageCircle, MapPin } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { DISTRICTS } from "@/data/districts";
import { useMonitorStore, selectActiveDistrict, selectSocialFeed } from "@/store/useMonitorStore";
import type { MonitorSocialItem } from "@/store/useMonitorStore";
import { DashboardPanel } from "../DashboardPanel";
import { decodeHtmlEntities, hasNonMuğlaCity, isMuğlaRelevant } from "@/lib/muglaRelevance";

const normalizeDistrict = (value: string) =>
  value
    .trim()
    .toLocaleLowerCase("tr-TR")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/ı/g, "i")
    .replace(/[^a-z0-9]+/g, "");

export function resolveSocialPostDistrict(item: MonitorSocialItem) {
  const raw = item.districtSlug || item.districtName;
  if (!raw) return undefined;
  const normalized = normalizeDistrict(raw);
  return DISTRICTS.find((district) =>
    [district.slug, district.name, ...district.aliases].some((candidate) => normalizeDistrict(candidate) === normalized),
  );
}

export function redactPersonalIdentifiers(value: string, author?: string): string {
  let safe = value;
  if (author?.trim()) {
    const escapedAuthor = author.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    safe = safe.replace(new RegExp(escapedAuthor, "giu"), "[kişisel bilgi gizlendi]");
  }

  return safe
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/giu, "[kişisel bilgi gizlendi]")
    .replace(/\bTR\s?\d{2}(?:[\s-]?\d){22}\b/giu, "[IBAN gizlendi]")
    .replace(/\b[1-9]\d{10}\b/g, "[kimlik numarası gizlendi]")
    .replace(/@[\p{L}\p{N}._]{2,}/gu, "[kullanıcı adı gizlendi]")
    .replace(/https?:\/\/\S+/giu, "[bağlantı gizlendi]")
    // Yalnızca telefon biçimleri: "+ülke kodu…" veya Türkiye numarası (tarih/saat eşleşmez).
    .replace(
      /(?<![\d.:/-])(?:\+\d[\d\s().-]{8,}\d|(?:90[\s.-]?|0[\s.-]?)?\(?[2-58]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2})(?![\d:])/g,
      "[telefon numarası gizlendi]",
    )
    .replace(/\s+/g, " ")
    .trim();
}

const NEWS_PLATFORMS = ["news", "google_news", "local_rss", "emergency_feed"];

/** RSS kayıtlarındaki HTML kalıntılarını ve tekrar eden başlığı temizler. */
export function cleanFeedText(value: string): string {
  const text = decodeHtmlEntities(value.replace(/&nbsp;/g, " "))
    .replace(/<[^>]*>/g, " ")
    // Bağlantılar okunacak metin değildir; yer tutucu yerine tamamen çıkarılır.
    .replace(/(?:https?:\/\/\s*|www\.)\S+|(?<![\w@.])(?:[a-z0-9-]+\.)+(?:com|net|org|be|eu|tr)\/\S*/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const repeatAt = text.length > 50 ? text.indexOf(text.slice(0, 25), 25) : -1;
  return repeatAt > 0 ? text.slice(0, repeatAt).trim() : text;
}

/** Aynı haberin tekrarlarını yakalamak için kaynak ekini atan anahtar. */
export function headlineKey(text: string): string {
  return text.replace(/\s[-|]\s[^-|]{2,40}$/u, "").toLocaleLowerCase("tr-TR").replace(/[^\p{L}\p{N}]/gu, "");
}

/** Okunacak metni olmayan (yalnız bağlantı) veya gelecek tarihli kayıtlar gösterilmez. */
function isReadable(item: MonitorSocialItem): boolean {
  if (Date.parse(item.publishedAt ?? "") > Date.now() + 5 * 60_000) return false;
  return cleanFeedText(item.content).replace(/[^\p{L}]/gu, "").length >= 12;
}

/** 5+ etiket yığılmış veya kelimelerinin büyük kısmı hashtag olan spam paylaşımları eler. */
export function isHashtagSpam(value: string): boolean {
  const tags = value.match(/#[\p{L}\p{N}_]+/gu) ?? [];
  if (tags.length >= 5) return true;
  if (tags.length >= 3) {
    const words = value.trim().split(/\s+/).filter(Boolean);
    if (words.length > 0 && tags.length / words.length >= 0.4) return true;
  }
  return false;
}

/** Muğla'yı hiç anmayıp başka bir ili konu alan haberler akışa alınmaz. */
export function isOtherCityStory(text: string): boolean {
  return hasNonMuğlaCity(text) && !isMuğlaRelevant(text);
}

/** İlçesi ve Muğla ile ilgisi olmayan acil durum kayıtları (ör. yurt dışı depremleri). */
function isForeignEmergency(item: MonitorSocialItem): boolean {
  return item.platform.toLowerCase() === "emergency_feed"
    && !resolveSocialPostDistrict(item)
    && !/muğla/i.test(item.content);
}

function formatPublishedAt(value: string, locale: string): string | null {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function SocialPostFeed() {
  const { lang } = useTranslation();
  const feed = useMonitorStore(selectSocialFeed);
  const activeDistrict = useMonitorStore(selectActiveDistrict);
  const [visible, setVisible] = useState(6);
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "tr-TR";

  const posts = useMemo(() => {
    const recentFirst = [...feed.items].sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
    );
    return recentFirst
      .filter((item) => !activeDistrict || resolveSocialPostDistrict(item)?.slug === activeDistrict)
      .filter(
        (item) =>
          !isForeignEmergency(item) &&
          !isHashtagSpam(item.content) &&
          isReadable(item) &&
          !isOtherCityStory(cleanFeedText(item.content))
      )
      .filter((item, i, all) => {
        const key = headlineKey(cleanFeedText(item.content));
        return all.findIndex((other) => headlineKey(cleanFeedText(other.content)) === key) === i;
      })
      .map((item) => ({
        item,
        district: resolveSocialPostDistrict(item),
        content: redactPersonalIdentifiers(
          cleanFeedText(item.content),
          // Haberde "author" yayın kuruluşudur; kişi adı gibi gizlenmez.
          NEWS_PLATFORMS.includes(item.platform.toLowerCase()) ? undefined : item.author,
        ).slice(0, 320),
        publishedAt: formatPublishedAt(item.publishedAt, locale),
      }))
      .filter(({ content }) => content.length > 0);
  }, [activeDistrict, feed.items, locale]);

  return (
    <div data-testid="social-post-feed">
      <DashboardPanel
        title={lang === "en" ? "Highlights" : "Öne çıkanlar"}
        icon={<MessageCircle size={14} aria-hidden="true" />}
        badge={String(posts.length)}
        badgeVariant="info"
      >
        {posts.length ? (
          <ol className="divide-y divide-border/50" aria-label={lang === "en" ? "Social posts" : "Sosyal içerik kartları"}>
            {posts.slice(0, visible).map(({ item, district, content, publishedAt }, index) => (
              <li
                key={item.id || `${item.platform}-${item.publishedAt}-${index}`}
                data-testid="social-post-card"
                className="py-4 first:pt-1"
              >
                <div className="mb-2 flex flex-wrap items-center gap-2 text-[10px] font-mono text-muted-foreground">
                  <span className="rounded-full border border-border/60 px-2 py-0.5">
                    {item.platform.trim().slice(0, 24) || (lang === "en" ? "Social source" : "Sosyal kaynak")}
                  </span>
                  {district && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={10} aria-hidden="true" /> {district.name}
                    </span>
                  )}
                  {publishedAt && <time dateTime={item.publishedAt}>{publishedAt}</time>}
                  <span className="sr-only">
                    {item.sentiment === "positive"
                      ? lang === "en" ? "Positive sentiment" : "Olumlu"
                      : item.sentiment === "negative"
                        ? lang === "en" ? "Negative sentiment" : "Olumsuz"
                        : lang === "en" ? "Neutral sentiment" : "Nötr"}
                  </span>
                </div>
                <p className="break-words text-base font-medium leading-snug text-foreground">
                  {/* Yalnız haber kaynakları bağlanır; kişisel paylaşımlarda yazar gizliliği korunur. */}
                  {NEWS_PLATFORMS.includes(item.platform.toLowerCase()) && /^https?:\/\//i.test(item.url ?? "") ? (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="block text-inherit no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      {content}
                    </a>
                  ) : (
                    content
                  )}
                </p>
              </li>
            ))}
          </ol>
        ) : (
          <p data-testid="social-feed-empty" className="rounded-lg border border-dashed border-border/60 px-4 py-6 text-center text-sm text-muted-foreground">
            {lang === "en" ? "No social posts to show for this filter." : "Bu filtrede gösterilecek sosyal içerik yok."}
          </p>
        )}
        {posts.length > 6 && (
          <button
            type="button"
            onClick={() => setVisible((v) => (v < posts.length ? v + 10 : 6))}
            className="mt-2 min-h-[44px] text-sm text-primary hover:underline"
          >
            {visible < posts.length
              ? lang === "en" ? "Show 10 more" : "10 haber daha"
              : lang === "en" ? "Back to top stories" : "Listeyi kısalt"}
          </button>
        )}
      </DashboardPanel>
    </div>
  );
}
