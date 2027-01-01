# Muğla Monitör v2 — Engineering & Agent Rules

## Core Mission & Budget
- Civic intelligence & living town square ("pazar") covering all 13 districts of Muğla.
- Strict **$0/month** free-tier ceiling by default: no paid APIs, SaaS, or aggressive client polling. Prefer SHA-256 hash-skipping, off-hour crons, and caching.

## Growth & Funding Proposals (Approval Required)
- Innovative ideas that can support sustainable growth, partnerships, or funding (e.g., B2B/institutional reports, local producer/event highlights, reusable multi-city `city.config.ts` architecture, or optional sponsor/grant paths) are encouraged as **proposals** in PR notes or separate planning docs.
- Never implement paid services, monetization UI, sponsor placements, tracking, or cost-increasing changes **without explicit written owner approval** first. The citizen-facing civic core must remain clean, trustworthy, and free.

## Git & Security Hygiene
- Always work on a dedicated feature branch and open a PR targeting `main`. Never push or merge directly to `main`.
- Keep PRs small and single-topic. Never run polling/wait loops against Supabase SQL.
- Keep `.env` gitignored. Never print, commit, or expose plaintext API keys, tokens, or passwords.
- Never overwrite or weaken `admin`-only `"İçerik Stüdyosu"` (`?tab=diyagram&view=studio`), Supabase RLS, or `vercel.json` CSP (`https://tiles.openfreemap.org`).

## Data Honesty & Domain Rules
- Canonical district name is **`Menteşe`** (never `"Muğla Merkez"`). Cover all 13 districts including `Datça`.
- Never show fake `0` for stale/broken sources; display honest freshness (`status`, `fetched_at`, `reason`).
- Exclude single-source micro-earthquakes below `M 3.0`.
- Keep `Meclis Protokol` and `Canlı İlişki Ağı` gated by the approval queue (`Onay Kuyruğu`); never auto-publish noisy entities or subjective ratings.
- Daily email/Telegram digests follow flat Google Alerts style without `"Kurum & Protokol"` or `"Vatandaş Sesi & Şikâyetler"` headings.

## Protected Architecture
- Map engine: keyless `MapLibre GL JS` + `OpenFreeMap` Dark (build markers with safe DOM APIs, never raw `innerHTML` strings; check WebGL once and release probe context).
- Transit: preserve verified `MUTTAŞ` legs and daily `04:15` sync workflow.
- Gemini API: use active free-tier model (`gemini-3.5-flash-lite`), never deprecated `gemini-2.5-*`.

## Safety Rails & Live Verification
- **Green tests ≠ live ready:** For UI, map, CSP, or auth PRs, explicitly note required post-merge incognito/mobile live verification.
- **Privacy (KVKK):** Never expose phone numbers, home addresses, license plates, IDs, or private emails in UI, logs, or client API payloads (critical for pseudonymous/anonymous community posts).
- **No destructive DB ops:** Never run `DROP`, bulk `DELETE`, or irreversible schema edits on live Supabase without explicit approval and a tracked migration file/backup.
- **PR size guardrail:** If a fix unexpectedly grows beyond a small focused scope (e.g., 15+ unrelated files or broad refactor), stop and ask before proceeding.

## Required Verification Before PR
- Run and report exact results: `npm run typecheck`, `npm run lint`, `npm test -- --run`, and `npm run build` (note clearly if env vars prevent local build).
- Compare test count against latest `main` to catch stale branches.
- If any file under `supabase/functions/` changes, explicitly state that `supabase functions deploy` is required after merge.
