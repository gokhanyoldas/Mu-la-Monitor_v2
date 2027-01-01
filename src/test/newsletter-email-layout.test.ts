import { describe, expect, it } from "vitest";
import {
  buildMediaDigest,
  buildMediaMonitoringEmail,
  renderMediaDigestHtml,
  renderMediaDigestText,
} from "../../scripts/mediaDigestEngine.mjs";
import { buildNewsletterEmailContent } from "../../api/_lib/newsletterMailer.mjs";

const NOW = new Date("2026-12-27T10:00:00Z");
const SITE = "https://muglamonitor.example.com";
const UNSUBSCRIBE = "https://example.com/unsubscribe?token=abc123";

const stripHtml = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const clusteredNewsItems = () => [
  {
    title: "Muğla'da deprem — Hürriyet",
    summary: "Muğla'da deprem — Hürriyet",
    url: "https://www.hurriyet.com.tr/quake-1",
    source: "Hürriyet",
    platform: "rss_fallback",
    published_at: "2026-12-27T09:00:00Z",
  },
  {
    title: "Muğla'da deprem — Milliyet",
    summary: "Deprem hissedildi.",
    url: "https://www.milliyet.com.tr/quake-2",
    source: "Milliyet",
    platform: "rss_fallback",
    published_at: "2026-12-27T09:01:00Z",
  },
  {
    title: "Muğla'da deprem — Anadolu Ajansı",
    summary: "AA derlemesi.",
    url: "https://www.aa.com.tr/quake-3",
    source: "Anadolu Ajansı",
    platform: "rss_fallback",
    published_at: "2026-12-27T09:02:00Z",
  },
];

const socialPost = (index: number, title: string, source = `kullanici${index}`) => ({
  title,
  summary: `${title} ayrıntılı açıklaması`,
  url: `https://example.com/social/${index}`,
  source,
  platform: index % 2 ? "bluesky" : "mastodon",
  published_at: `2026-12-27T0${(index % 9) + 1}:00:00Z`,
});

describe("Newsletter e-posta düzeni: bağlantılı başlıklar ve yayıncı adları", () => {
  it("tek öğe başlığının article URL'sine giden <a> olduğunu ve ham URL basılmadığını doğrar", () => {
    const item = {
      title: "Bodrum'da su boru patlaması",
      summary: "Evler suya karıştı.",
      url: "https://example.com/boru",
      source: "Yerel Basın",
      platform: "web_grounding",
      publishedAt: "2026-12-27T09:00:00Z",
      sourceCount: 1,
      sources: [{ source: "Yerel Basın", platform: "web_grounding", url: "https://example.com/boru" }],
    };

    const html = renderMediaDigestHtml({ items: [item] }, {
      now: NOW,
      siteUrl: SITE,
      unsubscribeUrl: UNSUBSCRIBE,
    });

    expect(html).toContain('<a href="https://example.com/boru"');
    expect(html).toContain("Bodrum'da su boru patlaması</a>");
    expect(stripHtml(html)).not.toContain("https://example.com/boru");
  });

  it("kümeleşmiş Google News başlığında yayıncı eki kalmaz ve en fazla 3 yayıncı adı linklenir", () => {
    const digest = buildMediaDigest({ items: clusteredNewsItems(), now: NOW });
    expect(digest.items).toHaveLength(1);
    // İngestte " - Hürriyet" / " - Milliyet" / " - Anadolu Ajansı" kalktı;
    // "(3 kaynak)" soneki bilgilendirme olarak korunur.
    expect(digest.items[0].title).toBe("Muğla'da deprem (3 kaynak)");

    const email = buildMediaMonitoringEmail({
      items: clusteredNewsItems(),
      now: NOW,
      siteUrl: SITE,
      unsubscribeUrl: UNSUBSCRIBE,
    });

    // HTML başlığı ham URL'ye linklenir, "(N kaynak)" sonekisi gizlenir.
    expect(email.html).toContain(">Muğla'da deprem</a>");
    expect(email.text).toContain("• Muğla'da deprem (3 kaynak)");
    expect(email.text).not.toContain("— Hürriyet");

    // Üç yayıncı adı link olarak görünür; ham URL metni basılmaz.
    for (const publisher of ["Hürriyet", "Milliyet", "Anadolu Ajansı"]) {
      expect(email.html).toContain(`>${publisher}</a>`);
    }
    for (const url of [
      "https://www.hurriyet.com.tr/quake-1",
      "https://www.milliyet.com.tr/quake-2",
      "https://www.aa.com.tr/quake-3",
    ]) {
      expect(email.html).toContain(`href="${url}"`);
      expect(stripHtml(email.html)).not.toContain(url);
    }
    expect(email.text).not.toContain("https://www.");
  });

  it("dört ve daha fazla yayıncıda yalnızca üç adı linkler, kalanı '+N' ile belirtir", () => {
    const item = {
      title: "Muğla'da yol kapalı",
      summary: "Yol bakımı çalışması trafiği kesiyor.",
      url: "https://example.com/main",
      source: "Kaynak A",
      platform: "web_grounding",
      publishedAt: "2026-12-27T09:00:00Z",
      sourceCount: 4,
      sources: [
        { source: "Kaynak A", platform: "web_grounding", url: "https://example.com/a" },
        { source: "Kaynak B", platform: "web_grounding", url: "https://example.com/b" },
        { source: "Kaynak C", platform: "web_grounding", url: "https://example.com/c" },
        { source: "Kaynak D", platform: "web_grounding", url: "https://example.com/d" },
      ],
    };

    const text = renderMediaDigestText({ items: [item] }, { now: NOW });
    expect(text).toContain("Kaynak A · Kaynak B · Kaynak C +1 daha");
    expect(text).not.toContain("Kaynak D");

    const html = renderMediaDigestHtml({ items: [item] }, {
      now: NOW,
      siteUrl: SITE,
      unsubscribeUrl: UNSUBSCRIBE,
    });
    expect(html).toContain(">Kaynak A</a>");
    expect(html).toContain(">Kaynak B</a>");
    expect(html).toContain(">Kaynak C</a>");
    expect(html).not.toContain("Kaynak D");
    expect(html).toContain("+1 daha");
  });
});

describe("Newsletter e-posta düzeni: özet filtresi ve sosyal medya bölümü", () => {
  const textItem = (
    title: string,
    summary: string,
    source: string,
    url: string,
    index: number,
  ) => ({
    title,
    summary,
    url,
    source,
    platform: "web_grounding",
    publishedAt: `2026-12-27T0${index}:00:00Z`,
    district: "Muğla",
    sourceCount: 1,
    sources: [{ source, platform: "web_grounding", url }],
  });

  it("başlığı veya yayıncıyı tekrarlayan özetler gizlenir; gerçek özet kalır", () => {
    const items = [
      textItem("Bodrum'da su boru patlaması", "Bodrum'da su boru patlaması", "Yerel Basın", "https://example.com/boru", 1),
      textItem("Marmaris'te trafo arızası", "Marmaris'te trafo arızası - Örnek Gazete", "Örnek Gazete", "https://example.com/trafo", 2),
      textItem("Fethiyede yol kapanması", "Örnek Gazete", "Örnek Gazete", "https://example.com/yol", 3),
      textItem(
        "Datçada otobüs ücreti tartışması",
        "Sefer ücretleri artırılması tartışılıyor; vatandaşlar alacağı ön açığı soruyor.",
        "Twitter",
        "https://example.com/bus",
        4,
      ),
    ];

    const text = renderMediaDigestText({ items }, { now: NOW, siteUrl: SITE });
    const blocks = text.split("\n\n");
    const linesFor = (title: string) => {
      const block = blocks.find((candidate) => candidate.startsWith(`• ${title}`));
      return block ? block.split("\n") : [];
    };

    // Başlık tekrarı, yayıncı ekli başlık ve yalnızca yayıncı özetler gizli:
    // her blokta yalnızca başlık + meta satırı kalır.
    expect(linesFor("Bodrum'da su boru patlaması")).toHaveLength(2);
    expect(linesFor("Marmaris'te trafo arızası")).toHaveLength(2);
    expect(linesFor("Fethiyede yol kapanması")).toHaveLength(2);

    // Gerçek ayrıntı içeren özet korunur: başlık, özet, meta.
    const shown = linesFor("Datçada otobüs ücreti tartışması");
    expect(shown).toHaveLength(3);
    expect(shown[1]).toContain("Sefer ücretleri artırılması");
  });

  it("Bluesky/Mastodon gönderileri ayrı 'Sosyal Medya' bölümünde, en fazla 5 ve sade site/bölüm adları düşer", () => {
    const items = [
      socialPost(1, "Bodrum'da yol bakımı hakkında şikayet"),
      socialPost(2, "Marmaris'te trafo arızası haberleri"),
      socialPost(3, "Fethiye'de festival programı"),
      socialPost(4, "Datça'da balık fiyatları"),
      socialPost(5, "Milas'ta kaldırım onarımı"),
      socialPost(6, "Ortaca'da otobüs seferi sorunu"),
      socialPost(7, "Dalaman'da su kesintisi"),
      socialPost(8, "Ula'da feribot seferi"),
      {
        title: "mastodon.social",
        summary: "sadece site adı",
        url: "https://mastodon.social/@someone/1",
        source: "someone",
        platform: "mastodon",
        published_at: "2026-12-27T05:00:00Z",
      },
      {
        title: "Haber",
        summary: "sadece bölüm adı",
        url: "https://example.com/haber",
        source: "someone",
        platform: "bluesky",
        published_at: "2026-12-27T04:00:00Z",
      },
    ];

    const email = buildMediaMonitoringEmail({ items, now: NOW, siteUrl: SITE });
    const text = email.text;

    expect(text).toContain("Sosyal Medya");
    const validTitles = [
      "Bodrum'da yol bakımı hakkında şikayet",
      "Marmaris'te trafo arızası haberleri",
      "Fethiye'de festival programı",
      "Datça'da balık fiyatları",
      "Milas'ta kaldırım onarımı",
      "Ortaca'da otobüs seferi sorunu",
      "Dalaman'da su kesintisi",
      "Ula'da feribot seferi",
    ];
    const shown = validTitles.filter((title) => text.includes(title));
    expect(shown).toHaveLength(5);
    expect(text).toContain("ve 3 daha sosyal gönderi");
    expect(text).not.toContain("• mastodon.social");
    expect(text).not.toContain("• Haber");

    expect(email.html).toContain("Sosyal Medya");
    expect(email.html).not.toContain(">mastodon.social<");
    expect(email.html).not.toContain(">Haber<");
  });
});

describe("Newsletter e-posta düzeni: 15 haber sınırı ve çıkış bağlantısı", () => {
  const cappedDigest = () => {
    const news = Array.from({ length: 20 }, (_, index) => ({
      title: `Ilce${index + 1}de benzersiz haber basligi ${index + 1}`,
      summary: `Burada gerçek bir ozet metni var ${index + 1} ve tekrarlama yok.`,
      url: `https://example.com/news/${index + 1}`,
      source: `Kaynak${index + 1}`,
      platform: "web_grounding",
      publishedAt: `2026-12-27T0${(index % 9) + 1}:00:00Z`,
      district: "Muğla",
      sourceCount: 1,
      sources: [{ source: `Kaynak${index + 1}`, platform: "web_grounding", url: `https://example.com/news/${index + 1}` }],
    }));
    const social = Array.from({ length: 8 }, (_, index) => ({
      title: `Sosyal gonderi basligi ${index + 1} ile ilgili detayli anlatim`,
      summary: `Sosyal ozet ${index + 1}`,
      url: `https://example.com/social/${index + 1}`,
      source: `kullanici${index + 1}`,
      platform: index % 2 ? "bluesky" : "mastodon",
      publishedAt: `2026-12-27T0${(index % 9) + 1}:00:00Z`,
      sourceCount: 1,
      sources: [{ source: `kullanici${index + 1}`, platform: index % 2 ? "bluesky" : "mastodon", url: `https://example.com/social/${index + 1}` }],
    }));
    return { generatedAt: NOW.toISOString(), items: [...news, ...social], sections: [] };
  };

  it("HTML ve düz metin yalnızca 15 haber ve 5 sosyal gönderi gösterir; çıkış linki ikisinde de var", () => {
    const digest = cappedDigest();
    const html = renderMediaDigestHtml(digest, {
      now: NOW,
      siteUrl: SITE,
      unsubscribeUrl: UNSUBSCRIBE,
    });
    const text = renderMediaDigestText(digest, {
      now: NOW,
      siteUrl: SITE,
      unsubscribeUrl: UNSUBSCRIBE,
    });

    expect(stripHtml(html)).toContain("Ilce15de");
    expect(stripHtml(html)).not.toContain("Ilce16de");
    expect(text).toContain("• Ilce15de");
    expect(text).not.toContain("• Ilce16de");
    expect(text).toContain("ve 5 daha haber");

    expect(text).toContain("• Sosyal gonderi basligi 5");
    expect(text).not.toContain("• Sosyal gonderi basligi 6");
    expect(text).toContain("ve 3 daha sosyal gönderi");

    expect(html).toContain(UNSUBSCRIBE);
    expect(text).toContain(UNSUBSCRIBE);
    expect(stripHtml(html)).not.toContain("https://example.com/news/16");
  });
});

describe("Newsletter e-posta düzeni: yalnızca content/author/url ile gelen satırlar", () => {
  const contentOnly = (content: string, author: string, url: string) => ({ content, author, url, publishedAt: NOW.toISOString() });

  const textBlock = (text: string, title: string) =>
    text.split("\n\n").find((block) => block.startsWith(`• ${title}`)) || "";

  it("tekrarlayan content içinden başlığı ayırır, özeti ve yayıncı tekrarını gizler", () => {
    const content =
      "Bodrum'da araçlar kafa kafaya çarpıştı: 2 yaralı! - Bodrum Sıcak Haber Bodrum Sıcak Haber Bodrum'da araçlar kafa kafaya çarpıştı: 2 yaralı! - Haber Bodrum";
    const item = contentOnly(
      content,
      "Yerel Basın",
      "https://www.bodrumsicakhaber.com/arabalar-kafa-kafaya"
    );

    const digest = buildMediaDigest({ items: [item], now: NOW });
    expect(digest.items).toHaveLength(1);
    expect(digest.items[0].title).toBe("Bodrum'da araçlar kafa kafaya çarpıştı: 2 yaralı!");
    expect(digest.items[0].summary).toBe("");

    const email = buildMediaMonitoringEmail({
      items: [item],
      now: NOW,
      siteUrl: SITE,
      unsubscribeUrl: UNSUBSCRIBE,
    });

    const expected = "Bodrum'da araçlar kafa kafaya çarpıştı: 2 yaralı!";
    expect(email.text).toContain(`• ${expected}`);
    expect(email.text).not.toContain("Bodrum Sıcak Haber");
    expect(email.text).not.toContain("- Haber Bodrum");
    expect(textBlock(email.text, expected).split("\n")).toHaveLength(2);

    expect(email.html).toContain(`>${expected}</a>`);
    expect(email.html).not.toContain("Bodrum Sıcak Haber");
    expect(stripHtml(email.html)).not.toContain("Bodrum Sıcak Haber");
    expect(stripHtml(email.html)).not.toContain("- Haber Bodrum");
  });

  it("tekrar yoksa tireli meşru başlığı kesmez", () => {
    for (const content of [
      "Muğla - Datça yolu kapanıyor",
      "Muğla-Datça yolu kapanıyor",
    ]) {
      const digest = buildMediaDigest({
        items: [contentOnly(content, "Yerel Basın", "https://example.com/yol")],
        now: NOW,
      });
      expect(digest.items).toHaveLength(1);
      expect(digest.items[0].title).toBe(content);
      expect(digest.items[0].summary).toBe("");
    }
  });

  it("başlığın içindeki tireyi koruyarak yayıncı tekrarını ayırır", () => {
    const content =
      "Muğla - Datça yolu kapanıyor - Anadolu Ajansı Anadolu Ajansı Muğla - Datça yolu kapanıyor - Haber";
    const digest = buildMediaDigest({
      items: [contentOnly(content, "Yerel Basın", "https://example.com/yol")],
      now: NOW,
    });

    expect(digest.items[0].title).toBe("Muğla - Datça yolu kapanıyor");
    expect(digest.items[0].summary).toBe("");
  });

  it("yalnızca yayıncı eki içeren content'i temizler", () => {
    const content = "Bodrum'da trafo arızası - Anadolu Ajansı";
    const digest = buildMediaDigest({
      items: [contentOnly(content, "Yerel Basın", "https://example.com/trafo")],
      now: NOW,
    });

    expect(digest.items[0].title).toBe("Bodrum'da trafo arızası");
    expect(digest.items[0].summary).toBe("");
  });

  it("tekrarlanan başlıktan sonra gerçek bir özet varsa korur", () => {
    const content =
      "Bodrum'da trafo arızası - Anadolu Ajansı Anadolu Ajansı Bodrum'da trafo arızası Bu bir özet metni.";
    const digest = buildMediaDigest({
      items: [contentOnly(content, "Yerel Basın", "https://example.com/trafo")],
      now: NOW,
    });

    expect(digest.items[0].title).toBe("Bodrum'da trafo arızası");
    expect(digest.items[0].summary).toBe("Bu bir özet metni.");
  });
});

describe("Newsletter e-posta düzeni: mailer aynı renderer'ı kullanıyor", () => {
  it("buildNewsletterEmailContent medya modunda aynı temizliği ve bölümleri üretir", () => {
    const email = buildNewsletterEmailContent({
      now: NOW,
      mediaItems: clusteredNewsItems(),
      siteUrl: SITE,
      unsubscribeToken: "tok",
    });

    expect(email.html).toContain(">Muğla'da deprem</a>");
    expect(email.html).toContain(">Hürriyet</a>");
    expect(email.text).toContain("• Muğla'da deprem (3 kaynak)");
    expect(email.text).not.toContain("— Hürriyet");
    expect(email.text).toContain("newsletter_unsubscribe=tok");
    expect(email.html).toContain("newsletter_unsubscribe=tok");
    expect(email.text).not.toContain("https://www.");
  });
});