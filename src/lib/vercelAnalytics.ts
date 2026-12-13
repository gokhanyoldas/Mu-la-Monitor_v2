// src/lib/vercelAnalytics.ts

/**
 * Vercel Web Analytics yalnızca Vercel deployment'ında çalışır.
 * inject() /_vercel/insights/script.js endpoint'ini kullanır; bu path
 * Vercel platformunun sunucusunda bulunur. Vercel dışı host'lar
 * (localhost, preview) bu isteği tetiklememelidir; aksi halde istek
 * 404/HTML yanıt alır ve runtime ağ bütünlüğü testlerini bozar.
 */
export function isVercelHostname(hostname: string): boolean {
  return hostname === "vercel.app" || hostname.endsWith(".vercel.app");
}
