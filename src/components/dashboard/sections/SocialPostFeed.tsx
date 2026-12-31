import { useMemo } from "react";
import { MessageCircle, MapPin } from "lucide-react";
import { useTranslation } from "@/hooks/useTranslation";
import { DISTRICTS } from "@/data/districts";
import { useMonitorStore, selectActiveDistrict, selectSocialFeed } from "@/store/useMonitorStore";
import type { MonitorSocialItem } from "@/store/useMonitorStore";
import { DashboardPanel } from "../DashboardPanel";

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

function redactPersonalIdentifiers(value: string, author?: string): string {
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
    .replace(/\+?\d[\d\s()./-]{7,}\d/gu, (match) =>
      (match.match(/\d/g)?.length ?? 0) >= 9 ? "[telefon numarası gizlendi]" : match,
    )
    .replace(/\s+/g, " ")
    .trim();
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
  const locale = lang === "en" ? "en-US" : lang === "de" ? "de-DE" : "tr-TR";

  const posts = useMemo(() => {
    const recentFirst = [...feed.items].sort(
      (a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime(),
    );
    return recentFirst
      .filter((item) => !activeDistrict || resolveSocialPostDistrict(item)?.slug === activeDistrict)
      .map((item) => ({
        item,
        district: resolveSocialPostDistrict(item),
        content: redactPersonalIdentifiers(item.content, item.author).slice(0, 320),
        publishedAt: formatPublishedAt(item.publishedAt, locale),
      }))
      .filter(({ content }) => content.length > 0);
  }, [activeDistrict, feed.items, locale]);

  return (
    <div data-testid="social-post-feed">
      <DashboardPanel
        title={lang === "en" ? "Social stream" : "Sosyal akış"}
        icon={<MessageCircle size={14} aria-hidden="true" />}
        badge={String(posts.length)}
        badgeVariant="info"
      >
        {posts.length ? (
          <ol className="space-y-3" aria-label={lang === "en" ? "Social posts" : "Sosyal içerik kartları"}>
            {posts.map(({ item, district, content, publishedAt }, index) => (
              <li
                key={item.id || `${item.platform}-${item.publishedAt}-${index}`}
                data-testid="social-post-card"
                className="rounded-lg border border-border/60 bg-card/70 p-3 sm:p-4"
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
                <p className="break-words text-sm leading-relaxed text-foreground/90">{content}</p>
              </li>
            ))}
          </ol>
        ) : (
          <p data-testid="social-feed-empty" className="rounded-lg border border-dashed border-border/60 px-4 py-6 text-center text-sm text-muted-foreground">
            {lang === "en" ? "No social posts to show for this filter." : "Bu filtrede gösterilecek sosyal içerik yok."}
          </p>
        )}
      </DashboardPanel>
    </div>
  );
}
