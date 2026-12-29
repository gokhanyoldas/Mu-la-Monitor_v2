# CORS allowlist redeploy notes

`supabase/functions/_shared/cors.ts` was updated to allow only:
- `https://muglamonitor.vercel.app`
- `https://muglamonitor-<suffix>-gokhanyoldas48-7273s-projects.vercel.app`

All other origins (including other `*.vercel.app` projects) are rejected.

## Edge Functions that import `_shared/cors.ts` (must be redeployed to pick up the change)

ai-summary, anomaly-scan, city-briefing, data-scrape, dispatch-digest,
email-alerts-ingest, executive-report, municipality-feed, news-scrape,
osint-lookup, protocol-scrape, public-api, reference-data, social-analyze,
social-collect, social-cron, spike-scan, telegram-webhook,
tourism-data-checker, transport-scrape, twitter-collect, venue-occupancy
(21 functions; `_shared/auth.ts` also imports it but is not a deployable function).

## Does `.github/workflows/deploy-functions.yml` cover all of them?

No. The workflow only deploys 6 functions:
reference-data, data-scrape, news-scrape, transport-scrape, job-worker,
source-health-alert. Of the 21 cors.ts consumers, only 5 are covered
(reference-data, data-scrape, news-scrape, transport-scrape, source-health-alert);
job-worker does not import cors.ts. The remaining 16 cors.ts consumers are
NOT deployed by this workflow and must be deployed manually (or the workflow
extended) for the new allowlist to take effect.