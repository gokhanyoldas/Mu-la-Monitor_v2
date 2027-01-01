// supabase/functions/social-cron/index.ts
// Scheduled social data collection (invoked by external cron or Supabase pg_cron)
// Collects data every 15 minutes, persists to DB
// Can be triggered: (1) Supabase pg_cron (2) External scheduler (3) Manual call

import { handleCorsPreflight } from "../_shared/cors.ts";
import { authorizeRequest } from "../_shared/auth.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { saveRowIfChanged } from "../_shared/cache.ts";
import { logCron, logError } from "../_shared/log.ts";

Deno.serve(async (req: Request) => {
  const preflight = handleCorsPreflight(req, false);
  if (preflight) return preflight;

  const authCheck = await authorizeRequest(req, {
    allowInternal: true,
    allowUser: false,
    allowCors: false,
  });
  if (!authCheck.ok) return authCheck.response;

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabaseKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const internalSecret = Deno.env.get("INTERNAL_FUNCTION_SECRET") ?? "";
    const supabase = createClient(supabaseUrl, supabaseKey);

    const internalHeaders: Record<string, string> = {
      Authorization: `Bearer ${supabaseKey}`,
      apikey: supabaseKey,
      ...(internalSecret ? { "x-internal-secret": internalSecret } : {}),
    };

    // 1. Get active keywords from DB
    const { data: keywordsData } = await supabase
      .from("social_keywords")
      .select("keyword")
      .eq("is_active", true);

    const keywords = keywordsData?.map(k => k.keyword) || [
      "Muğla", "Bodrum", "Fethiye", "Marmaris", "Milas", "Datça"
    ];

    // 2. Call social-collect function (internal invocation)
    const { data: collectResult, error: collectError } = await supabase.functions.invoke("social-collect", {
      body: { keywords, platforms: ["news", "reddit", "eksisozluk"] },
      headers: internalHeaders,
    });

    if (collectError) {
      throw new Error(`Collection failed: ${collectError.message}`);
    }

    const posts = collectResult?.data?.posts || [];
    const total = posts.length;

    // 3. If we have posts, run sentiment analysis
    let analyzed = 0;
    let sentimentUpdated = 0;
    let sentimentSkipped = 0;
    let trendsWritten = 0;
    let trendsSkipped = 0;
    let analyzeError: unknown = null;
    if (total > 0) {
      const texts = posts.slice(0, 30).map((p: any) => p.content);

      const { data: analyzeResult, error: analyzeErr } = await supabase.functions.invoke("social-analyze", {
        body: { texts },
        headers: internalHeaders,
      });
      analyzeError = analyzeErr;

      if (!analyzeErr && analyzeResult?.data?.results) {
        analyzed = analyzeResult.data.results.length;
        const results = (analyzeResult.data.results ?? []) as Array<{
          sentiment: string;
          confidence: number;
          method: string;
        }>;

        // Yalnızca duygu değeri değişen postları güncelle; her cron'ta tüm
        // satırları yazmak gereksiz DB/Realtime yükü oluşturur.
        const batch = posts.slice(0, Math.min(posts.length, results.length));
        const { data: existingPosts } = await supabase
          .from("social_posts")
          .select("id, platform, content, sentiment, sentiment_confidence, sentiment_method")
          .in("content", batch.map((p: any) => p.content))
          .limit(batch.length);
        const existingByKey = new Map<
          string,
          {
            id: string;
            platform: string;
            content: string;
            sentiment: string | null;
            sentiment_confidence: number | null;
            sentiment_method: string | null;
          }
        >(
          (existingPosts ?? []).map((p: any) => [
            `${p.platform}\u0000${p.content}`,
            p,
          ]),
        );

        for (let i = 0; i < batch.length; i++) {
          const post = batch[i];
          const sentiment = results[i];
          const existing = existingByKey.get(`${post.platform}\u0000${post.content}`);

          if (
            existing &&
            existing.sentiment === sentiment.sentiment &&
            Number(existing.sentiment_confidence ?? 0) === Number(sentiment.confidence ?? 0) &&
            existing.sentiment_method === sentiment.method
          ) {
            sentimentSkipped++;
            continue;
          }

          const update = supabase
            .from("social_posts")
            .update({
              sentiment: sentiment.sentiment,
              sentiment_confidence: sentiment.confidence,
              sentiment_method: sentiment.method,
              analyzed_at: new Date().toISOString(),
            });
          const { error } = existing
            ? await update.eq("id", existing.id)
            : await update.eq("platform", post.platform).eq("content", post.content);
          if (!error) sentimentUpdated++;
          else logError("social-cron", error, { phase: "sentiment-update", platform: post.platform });
        }

        // 4. Update trend data with sentiment counts (only when metrics change)
        const now = new Date();
        const periodStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), 0, 0);

        const posCount = results.filter((r: any) => r.sentiment === "positive").length;
        const negCount = results.filter((r: any) => r.sentiment === "negative").length;
        const neuCount = results.filter((r: any) => r.sentiment === "neutral").length;

        const trendRow = {
          period_start: periodStart.toISOString(),
          period_end: new Date(periodStart.getTime() + 3600000).toISOString(),
          period_type: "hourly",
          mention_count: total,
          positive_count: posCount,
          negative_count: negCount,
          neutral_count: neuCount,
          top_keywords: keywords.slice(0, 5),
          avg_confidence: analyzeResult.data.summary?.avg_confidence || 0,
        };

        // SHA-256 ile aynı içeriği tekrar yazma; period_start,period_type
        // unique constraint'i olmadığı için select-then-update kullanıyoruz.
        const trend = await saveRowIfChanged({
          table: "social_trends",
          match: { period_start: trendRow.period_start, period_type: "hourly" },
          row: trendRow,
          fields: {
            mention_count: trendRow.mention_count,
            positive_count: trendRow.positive_count,
            negative_count: trendRow.negative_count,
            neutral_count: trendRow.neutral_count,
            top_keywords: trendRow.top_keywords,
            avg_confidence: trendRow.avg_confidence,
          },
          orderBy: "created_at",
          hashInput: (row: any) => ({
            period_start: row.period_start,
            period_end: row.period_end,
            period_type: row.period_type,
            mention_count: row.mention_count,
            positive_count: row.positive_count,
            negative_count: row.negative_count,
            neutral_count: row.neutral_count,
            top_keywords: row.top_keywords,
            avg_confidence: row.avg_confidence,
          }),
        });
        trendsWritten = trend.written ? 1 : 0;
        trendsSkipped = trend.skipped ? 1 : 0;
        if (trend.reason === "error") {
          logError("social-cron", new Error(trend.error ?? "social_trends write failed"), { phase: "trend" });
        }
      }
    }

    logCron("social-cron", analyzeError ? "partial" : "ok", {
      collected: total,
      analyzed,
      sentiment_updated: sentimentUpdated,
      sentiment_skipped: sentimentSkipped,
      trends_written: trendsWritten,
      trends_skipped: trendsSkipped,
    });

    return new Response(
      JSON.stringify({
        success: true,
        collected: total,
        analyzed,
        keywords_used: keywords.length,
        timestamp: new Date().toISOString(),
      }),
      { headers: { "Content-Type": "application/json" } }
    );
  } catch (error) {
    logError("social-cron", error, { phase: "handler" });
    return new Response(
      JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  }
});
