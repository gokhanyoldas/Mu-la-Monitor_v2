/**
 * Paylaşılan metin temizleme yardımcıları (Medya İzleme / bültenler).
 * Tek kaynak: src/lib/muglaRelevance.ts bu dosyayı yeniden dışa aktarır;
 * e-posta ve Telegram renderer'ları bu implementasyonu kullanır.
 */

/**
 * RSS / USGS / haber kaynağı metinlerindeki HTML varlıklarını güvenli çözümler.
 * Çift kodlanmış varlıklar (&amp;nbsp; → &nbsp; → " ") için en fazla 3 tur.
 */
export function decodeHtmlEntities(input) {
  let value = String(input ?? "");
  let prev = "";
  let rounds = 0;
  while (value !== prev && rounds < 3) {
    prev = value;
    value = value
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&apos;/gi, "'")
      .replace(/&#0*39;/g, "'")
      .replace(/&deg;/gi, "°")
      .replace(/&nbsp;/gi, " ")
      .replace(/&#(\d+);/g, (_match, code) => {
        const codePoint = Number(code);
        return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : "";
      });
    rounds++;
  }
  return value.replace(/\s+/g, " ").trim();
}

/**
 * Başlıkta kendi kendini tekrarlayan yarıyı kaldırır:
 * "X - Milliyet X Milliyet" → "X - Milliyet".
 */
export function stripRepeatedTitleHalf(title) {
  const value = String(title ?? "").trim();
  if (!value) return value;

  const separators = [" - ", " | ", " : ", " • ", " · ", " – ", " — "];
  let best = null;

  for (const sep of separators) {
    const idx = value.indexOf(sep);
    if (idx < 0) continue;
    const head = value.slice(0, idx).trim();
    const tail = value.slice(idx + sep.length).trim();
    if (!head || !tail) continue;
    if (tail.startsWith(head)) {
      best = { head, tail };
      break;
    }
    if (tail === head) {
      best = { head, tail };
      break;
    }
    // "X - Milliyet X Milliyet" gibi kaynak etiketi aralıklı tekrar: head,
    // tail içinde en az iki kez geçiyorsa tekrarlı yarıyı at.
    if (head.length >= 6 && tail.split(head).length - 1 >= 2) {
      best = { head, tail };
      break;
    }
    // Kaynak etiketi aralıklı tekrar: "Başlık - Kaynak Başlık" → tail'in sonunda
    // head geçiyorsa (örn. "X - Gazete X") sadece head kalır.
    if (tail.endsWith(head)) {
      best = { head, tail };
      break;
    }
  }

  if (!best) return value;
  return best.head;
}