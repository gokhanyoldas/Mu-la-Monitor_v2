// Muğla Monitor v2 — TomTom Tile Proxy Edge Function
// TomTom API anahtarı sunucu tarafında (TOMTOM_API_KEY secret) tutulur,
// istemci bundle'ına sızmaz. Frontend bu proxy üzerinden trafik/harita
// tile'larını ister; proxy key'i ekleyip TomTom'a yönlendirir.
//
// Kullanım (frontend):
//   GET /functions/v1/tomtom-proxy?layer=traffic-flow&z=10&x=100&y=200
//   GET /functions/v1/tomtom-proxy?layer=traffic-incidents&z=10&x=100&y=200
//   GET /functions/v1/tomtom-proxy?layer=basic-night&z=10&x=100&y=200
//
// Desteklenen layer'lar: traffic-flow, traffic-incidents, basic-night
// Rate limit: IP başına 60 istek/dakika.

import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts';
import { authorizeRequest, checkRateLimit, buildRateLimitResponse } from '../_shared/auth.ts';

const TOMTOM_API_KEY = Deno.env.get('TOMTOM_API_KEY') ?? '';

const TOMTOM_BASE = 'https://api.tomtom.com';

// layer -> TomTom tile path şablonu
function tilePath(layer: string, z: number, x: number, y: number): string | null {
  switch (layer) {
    case 'traffic-flow':
      return `/traffic/map/4/tile/flow/relative/${z}/${x}/${y}.png`;
    case 'traffic-incidents':
      return `/traffic/map/4/tile/incidents/s3/${z}/${x}/${y}.png`;
    case 'basic-night':
      return `/map/1/tile/basic/night/${z}/${x}/${y}.png`;
    default:
      return null;
  }
}

function parseIntParam(value: string | null, fallback: number): number {
  if (!value) return fallback;
  const n = parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
}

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

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req, true);
  if (preflight) return preflight;

  // Sadece GET'e izin ver
  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
    });
  }

  // Yetkilendirme: iç servis veya tarayıcı CORS isteği
  const authCheck = await authorizeRequest(req, {
    allowInternal: true,
    allowUser: true,
    allowCors: true,
  });
  if (!authCheck.ok) return authCheck.response;

  const cors = getCorsHeaders(req);

  // Rate limit (IP bazlı)
  const forwardedFor = req.headers.get('x-forwarded-for');
  const clientIp = forwardedFor?.split(',')[0]?.trim() || 'unknown';
  if (isRateLimited(clientIp)) {
    return buildRateLimitResponse(req, 60, true);
  }

  if (!TOMTOM_API_KEY) {
    return new Response(
      JSON.stringify({ error: 'TOMTOM_API_KEY secret tanımlı değil' }),
      { status: 500, headers: { ...cors, 'Content-Type': 'application/json' } }
    );
  }

  const url = new URL(req.url);
  const layer = url.searchParams.get('layer') ?? '';
  const z = parseIntParam(url.searchParams.get('z'), 0);
  const x = parseIntParam(url.searchParams.get('x'), 0);
  const y = parseIntParam(url.searchParams.get('y'), 0);

  const path = tilePath(layer, z, x, y);
  if (!path) {
    return new Response(
      JSON.stringify({ error: `Geçersiz layer: "${layer}"` }),
      { status: 400, headers: { ...cors, 'Content-Type': 'application/json' } }
    );
  }

  const tomTomUrl = `${TOMTOM_BASE}${path}?key=${encodeURIComponent(TOMTOM_API_KEY)}&tileSize=256`;

  try {
    const res = await fetch(tomTomUrl, {
      signal: AbortSignal.timeout(15000),
      headers: {
        'User-Agent': 'MuglaMonitor/1.0',
      },
    });

    if (!res.ok) {
      return new Response(
        JSON.stringify({ error: `TomTom ${res.status}` }),
        { status: 502, headers: { ...cors, 'Content-Type': 'application/json' } }
      );
    }

    const contentType = res.headers.get('content-type') ?? 'image/png';
    const body = await res.arrayBuffer();

    return new Response(body, {
      status: 200,
      headers: {
        ...cors,
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=300', // 5 dk önbellekle
      },
    });
  } catch (e) {
    return new Response(
      JSON.stringify({ error: e instanceof Error ? e.message : String(e) }),
      { status: 502, headers: { ...cors, 'Content-Type': 'application/json' } }
    );
  }
});
