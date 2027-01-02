// scripts/protocol-mention-rollup.ts
// Muğla Protokol kişi, kurum ve ünvanlarının günlük/haftalık/aylık/yıllık
// basın & sosyal medya istatistiklerini hesaplayıp Supabase'e yazar ($0/ay).
//
// Kullanım:
//   npx tsx scripts/protocol-mention-rollup.ts [--days=7] [--dry-run]
//   npx tsx scripts/protocol-mention-rollup.ts --days=365   # İlk 1 yıllık backfill

import { createClient } from "@supabase/supabase-js";
import { normalizeSupabaseUrl, sanitizeSupabaseKey } from "../src/config/supabase-env-utils";
import {
  buildProtocolEntityDictionary,
  aggregateProtocolRollups,
  type ProtocolMemberInput,
  type RollupSocialPostInput,
} from "../src/lib/protocolStatsMatcher";

function parseArgs(argv: string[]): { days: number; dryRun: boolean; rebuildPersons: boolean } {
  let days = 7;
  let dryRun = false;
  let rebuildPersons = false;
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--dry-run") dryRun = true;
    else if (a === "--rebuild-persons") rebuildPersons = true;
    else if (a.startsWith("--days=")) {
      const n = Number(a.split("=")[1]);
      if (Number.isFinite(n) && n >= 1 && n <= 1095) days = Math.floor(n);
    } else if (a === "--days" && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 1 && n <= 1095) days = Math.floor(n);
    }
  }
  return { days, dryRun, rebuildPersons };
}

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var: ${name}`);
  return v;
}

async function main() {
  const { days, dryRun, rebuildPersons } = parseArgs(process.argv);
  const supabaseUrl = normalizeSupabaseUrl(requireEnv("SUPABASE_URL"));
  if (!supabaseUrl) throw new Error("Invalid SUPABASE_URL after normalization");
  const serviceKey = sanitizeSupabaseKey(requireEnv("SUPABASE_SERVICE_ROLE_KEY"));
  const supabase = createClient(supabaseUrl, serviceKey);

  const sinceIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
  console.log(
    `[protocol-rollup] Başlatıldı (days=${days}, since=${sinceIso}, dryRun=${dryRun}, rebuildPersons=${rebuildPersons})`
  );

  // 1. Protokol üyelerini yükle (yalnızca isim, unvan, kategori, district — KVKK uyumlu)
  const { data: memberRows, error: memberErr } = await supabase
    .from("protocol_members")
    .select("isim, unvan, kategori, district")
    .order("id", { ascending: true });
  if (memberErr) throw new Error(`protocol_members read failed: ${memberErr.message}`);

  const entities = buildProtocolEntityDictionary((memberRows ?? []) as ProtocolMemberInput[]);
  console.log(`[protocol-rollup] Toplam taranacak varlık: ${entities.length} (kurum + ünvan + kişi)`);

  // 2. Son N günün social_posts kayıtlarını sayfalayarak çek
  const posts: RollupSocialPostInput[] = [];
  const PAGE = 1000;
  for (let from = 0; from < 50000; from += PAGE) {
    const { data, error } = await supabase
      .from("social_posts")
      .select("id, platform, content, author, url, sentiment, district, published_at, collected_at")
      .gte("collected_at", sinceIso)
      .order("collected_at", { ascending: false })
      .range(from, from + PAGE - 1);

    if (error) throw new Error(`social_posts read failed at offset ${from}: ${error.message}`);
    const batch = (data ?? []) as RollupSocialPostInput[];
    posts.push(...batch);
    if (batch.length < PAGE) break;
  }

  console.log(`[protocol-rollup] İncelenen social_posts: ${posts.length}`);

  // 3. Eşleştir ve özetle
  const { rollups, evidence } = aggregateProtocolRollups(posts, entities);
  console.log(
    `[protocol-rollup] Üretilen günlük özet: ${rollups.length} satır · Kaynak kanıt: ${evidence.length} satır`
  );

  if (dryRun) {
    console.log("[protocol-rollup] dry-run aktif — DB yazımı atlandı.");
    return;
  }

  if (rebuildPersons) {
    const { error: delEvErr } = await supabase
      .from("protocol_mention_evidence")
      .delete()
      .eq("entity_kind", "person");
    if (delEvErr) throw new Error(`person evidence cleanup failed: ${delEvErr.message}`);

    const { error: delRollErr } = await supabase
      .from("protocol_mention_daily_rollup")
      .delete()
      .eq("entity_kind", "person");
    if (delRollErr) throw new Error(`person rollup cleanup failed: ${delRollErr.message}`);
    console.log("[protocol-rollup] Eski 'person' özet/kanıt satırları temizlendi.");
  }

  // 4. Chunked upsert (idempotent)
  const CHUNK = 500;
  for (let i = 0; i < rollups.length; i += CHUNK) {
    const slice = rollups.slice(i, i + CHUNK).map((r) => ({
      ...r,
      updated_at: new Date().toISOString(),
    }));
    const { error } = await supabase
      .from("protocol_mention_daily_rollup")
      .upsert(slice, { onConflict: "day,entity_kind,entity_key,platform" });
    if (error) {
      throw new Error(`rollup upsert failed at ${i}: [${error.code}] ${error.message}`);
    }
  }

  for (let i = 0; i < evidence.length; i += CHUNK) {
    const slice = evidence.slice(i, i + CHUNK);
    const { error } = await supabase
      .from("protocol_mention_evidence")
      .upsert(slice, { onConflict: "entity_key,post_id" });
    if (error) {
      throw new Error(`evidence upsert failed at ${i}: [${error.code}] ${error.message}`);
    }
  }

  console.log("[protocol-rollup] Tamamlandı — tüm satırlar başarıyla yazıldı.");
}

main().catch((err) => {
  console.error("[protocol-rollup] HATA:", err);
  process.exitCode = 1;
});
