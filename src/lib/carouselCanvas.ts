// src/lib/carouselCanvas.ts
// Instagram/Facebook carousel kartlarını tamamen client-side HTML canvas ile
// 1080×1350 PNG olarak çizer. Ücretli API / dış image generation yok.
//
// Canvas API jsdom/Node ortamında yoktur; bu modül yalnızca tarayıcıda çağrılmalı.
// Saf veri kuralları (kart sayısı, metin sınırları) lib/contentStudio.ts'tedir.

import type { CarouselCard } from "@/lib/contentStudio";

export const CAROUSEL_CANVAS_WIDTH = 1080;
export const CAROUSEL_CANVAS_HEIGHT = 1350;

const BG_FROM = "#0b0c14";
const BG_TO = "#111827";
const EMERALD = "#34d399";
const EMERALD_DEEP = "#059669";
const TEXT = "#f8fafc";
const MUTED = "#94a3b8";
const LINE = "rgba(52, 211, 153, 0.35)";

function roundRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const lines: string[] = [];
  for (const paragraph of String(text ?? "").split("\n")) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${line} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        lines.push(line);
        line = words[i];
      }
    }
    lines.push(line);
  }
  return lines;
}

function drawWrapped(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines?: number
): number {
  const lines = wrapText(ctx, text, maxWidth);
  const visible = maxLines ? lines.slice(0, maxLines) : lines;
  let cursor = y;
  for (const line of visible) {
    ctx.fillText(line, x, cursor);
    cursor += lineHeight;
  }
  return cursor;
}

function drawBackground(ctx: CanvasRenderingContext2D): void {
  const gradient = ctx.createLinearGradient(0, 0, CAROUSEL_CANVAS_WIDTH, CAROUSEL_CANVAS_HEIGHT);
  gradient.addColorStop(0, BG_FROM);
  gradient.addColorStop(1, BG_TO);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, CAROUSEL_CANVAS_WIDTH, CAROUSEL_CANVAS_HEIGHT);

  // Emerald halo / grid detayı (okunabilirliği bozmayacak kadar subtle)
  ctx.save();
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = EMERALD;
  ctx.lineWidth = 2;
  for (let x = 0; x < CAROUSEL_CANVAS_WIDTH; x += 90) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, CAROUSEL_CANVAS_HEIGHT);
    ctx.stroke();
  }
  for (let y = 0; y < CAROUSEL_CANVAS_HEIGHT; y += 90) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(CAROUSEL_CANVAS_WIDTH, y);
    ctx.stroke();
  }
  ctx.restore();
}

export function renderCarouselCard(
  card: CarouselCard,
  index: number,
  total: number
): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = CAROUSEL_CANVAS_WIDTH;
  canvas.height = CAROUSEL_CANVAS_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  drawBackground(ctx);

  // Üst emerald çizgi
  ctx.fillStyle = EMERALD;
  ctx.fillRect(0, 0, CAROUSEL_CANVAS_WIDTH, 14);

  // Header
  ctx.fillStyle = MUTED;
  ctx.font = "700 28px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
  ctx.fillText("MÜĞLA MONİTÖR", 90, 108);
  ctx.textAlign = "right";
  ctx.fillStyle = "rgba(148, 163, 184, 0.9)";
  ctx.fillText(`${String(index).padStart(2, "0")} / ${String(total).padStart(2, "0")}`, 990, 108);
  ctx.textAlign = "left";

  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(90, 148);
  ctx.lineTo(990, 148);
  ctx.stroke();

  // Kicker
  ctx.fillStyle = EMERALD;
  ctx.font = "800 30px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText(String(card.kicker ?? "").slice(0, 40), 90, 230);

  // Başlık
  ctx.fillStyle = TEXT;
  ctx.font = "800 74px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
  let cursor = drawWrapped(ctx, card.title, 90, 330, 900, 92, 5);

  // Gövde
  if (card.body) {
    ctx.fillStyle = "#cbd5e1";
    ctx.font = "400 40px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
    cursor = drawWrapped(ctx, card.body, 90, cursor + 54, 900, 56, 11);
  }

  // Alt bilgi
  ctx.strokeStyle = LINE;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(90, 1130);
  ctx.lineTo(990, 1130);
  ctx.stroke();

  ctx.fillStyle = MUTED;
  ctx.font = "500 28px system-ui, -apple-system, Segoe UI, Roboto, sans-serif";
  drawWrapped(ctx, card.footer, 90, 1190, 900, 40, 2);

  // Alt durum
  ctx.fillStyle = "rgba(148, 163, 184, 0.75)";
  ctx.font = "500 24px ui-monospace, SFMono-Regular, Menlo, monospace";
  ctx.fillText("Muğla Monitör · Doğrulanmış kaynaklar · Manuel yayın", 90, 1270);

  return canvas;
}

function triggerDownload(href: string, filename: string): void {
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.download = filename;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

/**
 * Tek bir karusel kartını PNG olarak indirir. `toBlob` yoksa data URL'e düşer.
 * Başarılı indirme başlatıldığında true döner.
 */
export async function downloadCarouselCard(
  card: CarouselCard,
  index: number,
  total: number
): Promise<boolean> {
  if (typeof document === "undefined") return false;
  const canvas = renderCarouselCard(card, index, total);
  if (!canvas) return false;

  const filename = `mugla-monitor-carousel-${String(index).padStart(2, "0")}-of-${String(total).padStart(2, "0")}.png`;

  try {
    if (typeof canvas.toBlob === "function") {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
      if (blob) {
        const url = URL.createObjectURL(blob);
        triggerDownload(url, filename);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
        return true;
      }
    }
    const dataUrl = canvas.toDataURL("image/png");
    triggerDownload(dataUrl, filename);
    return true;
  } catch {
    return false;
  }
}