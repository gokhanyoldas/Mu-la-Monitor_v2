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

const TOMTOM_API_KEY = process.env.TOMTOM_API_KEY ?? "";
const TOMTOM_BASE = "https://api.tomtom.com";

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

function parseIntParam(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
};
const CACHE_CONTROL = "public, max-age=300"; // 5 dk önbellekle

const requestCounts = new Map<string, { count: number; reset: number }>();
const RATE_LIMIT = 60; // req/min per IP

function isRateLimited(ip: string): boolean {
  const now = Date.now();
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
  body: unknown
): void {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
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
  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    res.setHeader(key, value);
  }
  res.setHeader("Cache-Control", CACHE_CONTROL);

  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== "GET") {
    jsonResponse(res, 405, { error: "Method not allowed" });
    return;
  }

  // Rate limit (IP bazlı)
  if (isRateLimited(clientIp(req))) {
    jsonResponse(res, 429, {
      error: "İstek sınırı aşıldı. Lütfen 60 saniye sonra tekrar deneyin.",
    });
    return;
  }

  if (!TOMTOM_API_KEY) {
    jsonResponse(res, 500, { error: "TOMTOM_API_KEY secret tanımlı değil" });
    return;
  }

  const url = new URL(req.url ?? "http://localhost/api/tomtom-proxy");
  const layer = url.searchParams.get("layer") ?? "";
  const z = parseIntParam(url.searchParams.get("z"), 0);
  const x = parseIntParam(url.searchParams.get("x"), 0);
  const y = parseIntParam(url.searchParams.get("y"), 0);

  const path = tilePath(layer, z, x, y);
  if (!path) {
    jsonResponse(res, 400, { error: `Geçersiz layer: "${layer}"` });
    return;
  }

  const tomTomUrl = `${TOMTOM_BASE}${path}?key=${encodeURIComponent(TOMTOM_API_KEY)}&tileSize=256`;

  try {
    const tomRes = await fetch(tomTomUrl, {
      signal: AbortSignal.timeout(15000),
      headers: {
        "User-Agent": "MuglaMonitor/1.0",
      },
    });

    if (!tomRes.ok) {
      jsonResponse(res, 502, { error: `TomTom ${tomRes.status}` });
      return;
    }

    const contentType =
      tomRes.headers.get("content-type") ?? "image/png";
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
    jsonResponse(res, 502, {
      error: e instanceof Error ? e.message : String(e),
    });
  }
}
