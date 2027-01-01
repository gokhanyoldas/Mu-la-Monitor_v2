// Muğla Monitor v2 — TomTom Tile Proxy (Vercel Serverless Function)
// TomTom API anahtarı sadece sunucu tarafında (process.env.TOMTOM_API_KEY) tutulur,
// istemci bundle'ına asla sızmaz. Frontend bu proxy üzerinden trafik/harita
// tile'larını ister; proxy key'i ekleyip TomTom'a yönlendirir.
//
// Kullanım (frontend):
//   GET /api/tomtom-proxy?layer=traffic-flow&z=10&x=100&y=200
//   GET /api/tomtom-proxy?layer=traffic-incidents&z=10&x=100&y=200
//   GET /api/tomtom-proxy?layer=basic-night&z=10&x=100&y=200
//
// Desteklenen layer'lar: traffic-flow, traffic-incidents, basic-night
// Rate limit: IP başına 60 istek/dakika.
// Bu uç açık proxy değildir: yalnızca TomTom tile/trafik yollarına istek atar.

import type { IncomingMessage, ServerResponse } from "node:http";

type VercelRequest = IncomingMessage & { method?: string; url?: string };
type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

const TOMTOM_BASE = "https://api.tomtom.com";

const DEFAULT_ALLOWED_ORIGINS = [
  "https://muglamonitor.vercel.app",
  "https://www.muglamonitor.vercel.app",
];
const LOCAL_ORIGIN_PATTERN = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;
const VERCEL_PREVIEW_PATTERN = /^https:\/\/muglamonitor-[a-z0-9-]+\.vercel\.app$/i;

// Muğla + Ege kıyı güvenlik tamponu (tile sınır kontrolü)
const MUGLA_TILE_BOUNDS = {
  minLat: 35.8,
  maxLat: 38.2,
  minLng: 26.8,
  maxLng: 30.2,
};

// layer -> TomTom tile path (sadece bu yollara izin verilir; açık proxy yok)
function tilePath(layer: string, z: number, x: number, y: number): string | null {
  switch (layer) {
    case "traffic-flow":
      return `/traffic/map/4/tile/flow/relative/${z}/${x}/${y}.png`;
    case "traffic-incidents":
      return `/traffic/map/4/tile/incidents/s3/${z}/${x}/${y}.png`;
    case "basic-night":
      return `/map/1/tile/basic/night/${z}/${x}/${y}.png`;
    default:
      return null;
  }
}

function parseIntParam(value: string | null, fallback: number): number {
  if (!value) return fallback;
  if (!/^-?\d+$/.test(value.trim())) return Number.NaN;
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : Number.NaN;
}

function tile2lng(x: number, z: number): number {
  return (x / Math.pow(2, z)) * 360 - 180;
}

function tile2lat(y: number, z: number): number {
  const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, z);
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

/** Web Mercator (z, x, y) karosunun Muğla bölgesiyle kesişip kesişmediğini doğrular. */
export function isTileInMuglaBounds(z: number, x: number, y: number): boolean {
  if (!Number.isInteger(z) || !Number.isInteger(x) || !Number.isInteger(y)) return false;
  if (z < 0 || z > 18) return false;
  const maxIndex = Math.pow(2, z) - 1;
  if (x < 0 || y < 0 || x > maxIndex || y > maxIndex) return false;
  // Dünya/bölge genel görünüm yakınlaştırmalarında (z <= 5) Muğla tek karodadır.
  if (z <= 5) return true;

  const west = tile2lng(x, z);
  const east = tile2lng(x + 1, z);
  const north = tile2lat(y, z);
  const south = tile2lat(y + 1, z);

  return (
    east >= MUGLA_TILE_BOUNDS.minLng &&
    west <= MUGLA_TILE_BOUNDS.maxLng &&
    north >= MUGLA_TILE_BOUNDS.minLat &&
    south <= MUGLA_TILE_BOUNDS.maxLat
  );
}

function resolveAllowedOrigin(
  req: VercelRequest,
  env: NodeJS.ProcessEnv = process.env
): { origin: string | null; allowed: boolean } {
  const rawOrigin = Array.isArray(req.headers.origin)
    ? req.headers.origin[0]
    : req.headers.origin;
  const rawReferer = Array.isArray(req.headers.referer)
    ? req.headers.referer[0]
    : req.headers.referer;

  let origin = typeof rawOrigin === "string" && rawOrigin !== "null" ? rawOrigin.trim() : "";
  if (!origin && typeof rawReferer === "string" && rawReferer.trim()) {
    try {
      origin = new URL(rawReferer).origin;
    } catch {
      origin = "";
    }
  }

  // Same-origin / sunucu içi çağrılar (Origin başlığı olmadan) kabul edilir.
  if (!origin) return { origin: null, allowed: true };

  const normalized = origin.toLowerCase().replace(/\/+$/, "");
  const isProd = env.VERCEL_ENV === "production" || env.NODE_ENV === "production";
  if (!isProd && LOCAL_ORIGIN_PATTERN.test(normalized)) {
    return { origin: normalized, allowed: true };
  }
  if (VERCEL_PREVIEW_PATTERN.test(normalized)) {
    return { origin: normalized, allowed: true };
  }

  const extra = String(env.ALLOWED_ORIGINS || "")
    .split(/[,\s]+/)
    .map((item) => item.trim().toLowerCase().replace(/\/+$/, ""))
    .filter(Boolean);
  const allowlist = new Set([...DEFAULT_ALLOWED_ORIGINS, ...extra]);

  return { origin: normalized, allowed: allowlist.has(normalized) };
}

function buildCorsHeaders(allowedOrigin: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
    Vary: "Origin",
  };
  if (allowedOrigin) {
    headers["Access-Control-Allow-Origin"] = allowedOrigin;
  }
  return headers;
}

const CACHE_CONTROL = "public, max-age=300"; // 5 dk önbellekle

const requestCounts = new Map<string, { count: number; reset: number }>();
const RATE_LIMIT = 60; // req/min per IP

export function resetTomTomProxyRateLimitForTest(): void {
  requestCounts.clear();
}

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  if (requestCounts.size > 2000) {
    for (const [k, v] of requestCounts) {
      if (now > v.reset) requestCounts.delete(k);
    }
  }
  const entry = requestCounts.get(ip);
  if (!entry || now > entry.reset) {
    requestCounts.set(ip, { count: 1, reset: now + 60_000 });
    return false;
  }
  entry.count++;
  return entry.count > RATE_LIMIT;
}

function clientIp(req: VercelRequest): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (Array.isArray(forwarded)) return forwarded[0]?.trim() || "unknown";
  if (typeof forwarded === "string") return forwarded.split(",")[0]?.trim() || "unknown";
  return "unknown";
}

function jsonResponse(
  res: VercelResponse,
  status: number,
  body: unknown,
  corsHeaders: Record<string, string>
): void {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  for (const [key, value] of Object.entries(corsHeaders)) {
    res.setHeader(key, value);
  }
  if (typeof res.status === "function") {
    res.status(status).json(body);
  } else {
    res.statusCode = status;
    res.end(JSON.stringify(body));
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const originCheck = resolveAllowedOrigin(req);
  const corsHeaders = buildCorsHeaders(originCheck.allowed ? originCheck.origin : null);

  for (const [key, value] of Object.entries(corsHeaders)) {
    res.setHeader(key, value);
  }
  res.setHeader("Cache-Control", CACHE_CONTROL);

  if (!originCheck.allowed) {
    jsonResponse(res, 403, { error: "İzin verilmeyen kaynak (Origin)." }, corsHeaders);
    return;
  }

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== "GET") {
    jsonResponse(res, 405, { error: "Method not allowed" }, corsHeaders);
    return;
  }

  // Rate limit (IP bazlı)
  if (isRateLimited(clientIp(req))) {
    jsonResponse(
      res,
      429,
      { error: "İstek sınırı aşıldı. Lütfen 60 saniye sonra tekrar deneyin." },
      corsHeaders
    );
    return;
  }

  const tomTomApiKey = process.env.TOMTOM_API_KEY ?? "";
  if (!tomTomApiKey) {
    jsonResponse(res, 500, { error: "TOMTOM_API_KEY secret tanımlı değil" }, corsHeaders);
    return;
  }

  // Vercel Node runtime'ında req.url göreceli yol (/api/tomtom-proxy?...) gelir; base zorunludur.
  let url: URL;
  try {
    url = new URL(req.url ?? "/api/tomtom-proxy", "http://localhost");
  } catch {
    jsonResponse(res, 400, { error: "Geçersiz istek URL'si." }, corsHeaders);
    return;
  }

  const layer = url.searchParams.get("layer") ?? "";
  const z = parseIntParam(url.searchParams.get("z"), 0);
  const x = parseIntParam(url.searchParams.get("x"), 0);
  const y = parseIntParam(url.searchParams.get("y"), 0);

  if (!isTileInMuglaBounds(z, x, y)) {
    jsonResponse(res, 400, { error: "Karo koordinatları Muğla kapsamı dışında." }, corsHeaders);
    return;
  }

  const path = tilePath(layer, z, x, y);
  if (!path) {
    jsonResponse(res, 400, { error: `Geçersiz layer: "${layer}"` }, corsHeaders);
    return;
  }

  const tomTomUrl = `${TOMTOM_BASE}${path}?key=${encodeURIComponent(tomTomApiKey)}&tileSize=256`;

  try {
    const tomRes = await fetch(tomTomUrl, {
      signal: AbortSignal.timeout(15000),
      headers: {
        "User-Agent": "MuglaMonitor/1.0",
      },
    });

    if (!tomRes.ok) {
      jsonResponse(res, 502, { error: `TomTom ${tomRes.status}` }, corsHeaders);
      return;
    }

    const contentType = tomRes.headers.get("content-type") ?? "image/png";
    const body = await tomRes.arrayBuffer();

    res.setHeader("Content-Type", contentType);
    res.setHeader("Cache-Control", CACHE_CONTROL);
    if (typeof res.status === "function") {
      res.status(200);
    } else {
      res.statusCode = 200;
    }
    res.end(Buffer.from(body));
  } catch (e) {
    jsonResponse(
      res,
      502,
      { error: e instanceof Error ? e.message : String(e) },
      corsHeaders
    );
  }
}
