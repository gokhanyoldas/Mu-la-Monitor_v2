// scripts/muttas-transit-scrape.ts
// MUTTAŞ (ulasim.muttas.com.tr) yapılandırılmış otobüs sefer tarayıcısı.
//
// Kullanım:
//   npx tsx scripts/muttas-transit-scrape.ts [--districts slug1,slug2] [--dry-run]
//
// --dry-run: veriyi parse eder, diff yazdırır, Supabase'e yazmaz.
// DB yazımı için SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY gerekir (.env, git'ten hariç).

import { createClient } from "@supabase/supabase-js";
import { normalizeSupabaseUrl, sanitizeSupabaseKey } from "../src/config/supabase-env-utils";
import {
  runMuttasScrape,
  type BusScheduleRow,
  type ParsedLine,
  computeContentHash,
} from "../src/lib/muttasScrape";

// Node 22'da global DOMParser yok; jsDOM ile doldur (devDependency zaten mevcut).
import { JSDOM } from "jsdom";
if (!globalThis.DOMParser) {
  const dom = new JSDOM("");
  globalThis.DOMParser = dom.window.DOMParser.bind(dom.window);
}

const BASE_URL = "https://ulasim.muttas.com.tr";
const DEFAULT_DISTRICTS = [
  "mentese",
  "bodrum",
  "fethiye",
  "marmaris",
  "milas",
  "seydikemer",
  "ortaca",
  "dalaman",
  "koycegiz",
  "ula",
  "datca",
  "yatagan",
  "kavaklidere",
];

function parseArgs(argv: string[]): {
  districts: string[];
  dryRun: boolean;
} {
  let districts = DEFAULT_DISTRICTS;
  let dryRun = false;
  for (let i = 2; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") dryRun = true;
    else if (arg === "--districts" && argv[i + 1]) {
      districts = argv[i + 1].split(",").map((s) => s.trim()).filter(Boolean);
      i += 1;
    }
  }
  return { districts, dryRun };
}

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

function buildDb(dryRun: boolean) {
  if (dryRun) return null;
  const supabaseUrl = normalizeSupabaseUrl(requireEnv("SUPABASE_URL"));
  if (!supabaseUrl) {
    throw new Error("Invalid SUPABASE_URL after normalization (expected https://<ref>.supabase.co)");
  }
  const serviceKey = sanitizeSupabaseKey(requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
  const supabase = createClient(supabaseUrl, serviceKey);

  return {
    async getContentHash(sourceUrl: string): Promise<string | null> {
      const { data } = await supabase
        .from("bus_schedule")
        .select("content_hash")
        .eq("source_url", sourceUrl)
        .limit(1)
        .maybeSingle();
      return (data as { content_hash?: string } | null)?.content_hash ?? null;
    },
    async getPreviousLine(sourceUrl: string): Promise<ParsedLine | null> {
      const { data } = await supabase
        .from("bus_schedule")
        .select("line_code, route_name, operator, direction, day_type, departures, stops, source_url")
        .eq("source_url", sourceUrl)
        .order("direction", { ascending: true })
        .order("day_type", { ascending: true });
      const rows = data as Array<Record<string, unknown>> | null;
      if (!rows?.length) return null;
      const first = rows[0];
      const byDirection = new Map<number, Array<Record<string, unknown>>>();
      for (const row of rows) {
        const dir = Number(row.direction);
        const arr = byDirection.get(dir) ?? [];
        arr.push(row);
        byDirection.set(dir, arr);
      }
      const directions = Array.from(byDirection.entries()).map(([direction, dirRows]) => {
        const byDay = new Map<string, Array<Record<string, unknown>>>();
        for (const row of dirRows) {
          const arr = byDay.get(String(row.day_type)) ?? [];
          arr.push(row);
          byDay.set(String(row.day_type), arr);
        }
        return {
          direction: direction as 0 | 1,
          label: "",
          dayType: byDay.keys().next().value as "weekday" | "weekend",
          departures: Array.from(byDay.entries()).flatMap(([, dayRows]) =>
            (dayRows[0].departures as string[] ?? []).map((t: string) => ({ time: t, operatorBadge: null }))
          ),
        };
      });
      const stops: Record<number, { stopOrder: number; name: string }[]> = {};
      for (const [direction, dirRows] of byDirection.entries()) {
        const row = dirRows.find((r) => Array.isArray(r.stops));
        stops[direction] = (row?.stops as Array<{ stopOrder: number; name: string }> ?? []).map(
          (s) => ({ stopOrder: s.stopOrder, name: s.name })
        );
      }
      return {
        lineCode: String(first.line_code),
        routeName: String(first.route_name),
        operator: (first.operator as "MUTTAŞ" | "ÖTT") ?? "MUTTAŞ",
        district: undefined,
        sourceUrl: String(first.source_url),
        directions,
        stops,
      } as ParsedLine;
    },
    async upsert(rows: BusScheduleRow[]): Promise<void> {
      if (!rows.length) return;
      const { error } = await supabase
        .from("bus_schedule")
        .upsert(
          rows.map((r) => ({
            line_code: r.line_code,
            route_name: r.route_name,
            operator: r.operator,
            direction: r.direction,
            day_type: r.day_type,
            departures: r.departures,
            stops: r.stops,
            source_url: r.source_url,
            content_hash: r.content_hash,
            fetched_at: r.fetched_at,
          })),
          { onConflict: "line_code,direction,day_type" }
        );
      if (error) {
        throw new Error(
          `${error.code ? `[${error.code}] ` : ""}${error.message ?? JSON.stringify(error)}`
        );
      }
    },
  };
}

async function main() {
  const { districts, dryRun } = parseArgs(process.argv);
  const db = buildDb(dryRun);

  const log = (msg: string) => {
    const ts = new Date().toLocaleString("tr-TR", { hour12: false });
    console.log(`${ts} ${msg}`);
  };

  log(`MUTTAŞ tarayıcı başlatıldı (dry-run=${dryRun}, iller=${districts.join(",")})`);

  const summary = await runMuttasScrape({
    baseUrl: BASE_URL,
    districts,
    concurrency: 3,
    delayMs: 1000,
    timeoutMs: 15000,
    maxRetries: 3,
    log,
    db,
  });

  console.log("\n--- Özet ---");
  console.log(`Keşfedilen ilçe: ${summary.districts}`);
  console.log(`Keşfedilen hat: ${summary.linesDiscovered}`);
  console.log(`Çekilen sayfa: ${summary.linesFetched}`);
  console.log(`Yazılan: ${summary.linesWritten}`);
  console.log(`Değişmeyen (atlandı): ${summary.linesUnchanged}`);
  console.log(`Atlanan/başarısız: ${summary.linesSkipped}`);
  if (summary.failures.length) {
    console.log("Başarısız/atlanan URL'ler:");
    for (const f of summary.failures) console.log(`  - ${f.url} (${f.reason})`);
  }
  if (dryRun) console.log("[dry-run] Veritabanına yazım yapılmadı.");

  const dbErrors = summary.failures.filter((f) => f.reason.startsWith("db error:")).length;

  if (districts.length > 0 && summary.linesDiscovered === 0) {
    console.error(
      "muttas-transit-scrape: Hiçbir ilçeden hat keşfedilemedi (IP engeli, kaynak değişikliği veya boş yanıt)."
    );
    process.exitCode = 1;
  } else if (!dryRun && dbErrors > 0 && dbErrors > summary.linesWritten) {
    console.error(
      `muttas-transit-scrape: DB yazım hataları baskın (${dbErrors} hata, ${summary.linesWritten} yazıldı).`
    );
    process.exitCode = 1;
  } else if (summary.failures.length === summary.linesFetched && summary.linesFetched > 0) {
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error("muttas-transit-scrape hata:", err);
  process.exitCode = 1;
});
