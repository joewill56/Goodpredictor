# GOOD PREDICTOR — Phase 1 Technical Audit & Architecture Report

> Rebranded from the original working title to **Good Predictor** (`https://goodpredictor.com`). Existing Cloudflare resource names (`will-cut`, `will-cut-db`) and legacy license prefix validation (`WILL-`) are preserved for migration safety until explicitly renamed in production.

## 1. Repository Inspection Findings (Honest Audit)

Upon inspecting the active workspace (`/`), the repository currently contains only the clean React + TypeScript + Vite starter template:

- `/.env.example`, `/.gitignore`, `/index.html`, `/metadata.json`, `/package.json`, `/tsconfig.json`, `/vite.config.ts`
- `/src/App.tsx`, `/src/index.css`, `/src/main.tsx`

**Important finding:** The existing Python prediction engine repository, historical CSV/SQLite datasets, and previous frontend source files are **not yet imported into this workspace**. In strict adherence to the project rules:
- No legacy Python prediction code was deleted, rewritten, or falsely claimed to have been inspected.
- No live fixtures, real results, market odds, or team statistics were fabricated as real data.
- Clearly labelled **preview fixture parameters** are included solely to demonstrate the live dashboard and real mathematical calculations; users can also input custom match parameters in the Match Analysis calculator.

## 2. Current Functionality Documented

Because the legacy repository has not yet been attached/imported in this container, baseline functionality documented here reflects the Phase 1 rebuild delivered in this turn:
- **Statistical Engine (`src/engine/statistics.ts`)**: Pure deterministic TypeScript mathematical calculations (Elo expected outcome with home advantage, Poisson goal matrix 0–7, Dixon-Coles low-score rho adjustment, 1X2, Double Chance, Over/Under 0.5–3.5, BTTS, Correct Score matrix, Fair Odds, Expected Value, and explicit Probability vs. Confidence separation). Ready to be swapped for or fed directly by the imported Python engine outputs in Phase 2.
- **No AI Inference**: Zero Gemini API calls, zero LLM endpoints, `@google/genai` unused.
- **Two User Experiences**: Instant toggle between **Simple Mode** (beginner-friendly explanations, info tooltips on every term, risk notes, no jargon overload) and **Advanced Mode** (xG, Elo, Poisson distributions, Dixon-Coles calibration, odds edge analysis, Brier/log-loss readiness charts).
- **13-Section Navigation Architecture**: Home, Today's Matches, Upcoming Matches, Predictions, Best Statistical Opportunities, Match Analysis, Team Analytics, League Standings, Advanced Analytics, Prediction History, Results, Settings, Get Ads Free — plus protected Admin Console.
- **Beginner Onboarding & Interactive Glossary**: Dismissible first-time onboarding guide + searchable interactive betting terminology glossary.
- **Freemium & License Ready**: Free tier (basic view + voluntary rewarded ad unlock preview + ad slot placeholders) and Premium tier (`GP-XXXX-XXXX-XXXX` license activation architecture with legacy `WILL-` compatibility, zero mandatory Pro registration, payments disabled until Phase 2).
- **Cloudflare Edge Ready**: `wrangler.toml`, `workers/index.ts`, `workers/auth.ts`, `workers/schema.sql` (D1 SQLite), Cron Triggers, and Web Crypto PBKDF2/HMAC auth.
- **Installable PWA**: `vite-plugin-pwa`, Web App Manifest (`standalone`), vector `icon.svg`, PNG icons (`192x192`, `512x512`, `maskable-512x512`, `apple-touch-icon.png`), in-app install button + iOS Safari guide, offline status banner.

## 3. Component Reuse Assessment (For Legacy Import)

When the existing Python repository is connected in Phase 2:
| Legacy Component | Action | Notes |
| --- | --- | --- |
| Python Elo / Poisson / xG prediction modules | **Preserve as Source of Truth** | Run via scheduled GitHub Action or free-tier batch job pushing immutable JSON snapshots into Cloudflare D1 via authenticated Worker ingest route. |
| Historical match & team stats pipeline | **Reuse** | Map into D1 `competitions`, `teams`, `fixtures`, and `prediction_evaluations` tables. |
| Historical odds & results archives | **Reuse** | Backfill into `prediction_evaluations` to power true empirical calibration curves in Advanced Analytics. |
| Legacy UI templates / CSS | **Retire** | Replaced by Good Predictor React + TypeScript + Tailwind v4 PWA dashboard. |

## 4. Database Migration Plan (Cloudflare D1)

1. Provision D1 database on Cloudflare free tier (`₦0`):
   ```bash
   wrangler d1 create will-cut-db
   ```
2. Replace `REPLACE_WITH_D1_DATABASE_ID` in `wrangler.toml`.
3. Apply initial schema:
   ```bash
   wrangler d1 execute will-cut-db --remote --file=workers/schema.sql
   ```
4. Configure Worker secrets (never commit to Git):
   ```bash
   wrangler secret put TOKEN_SIGNING_SECRET
   wrangler secret put ADMIN_BOOTSTRAP_SECRET
   ```
5. Ingest legacy Python historical datasets in idempotent batches (`INSERT OR REPLACE` inside transactions of ≤100 rows to stay well inside D1 free-tier write quotas).
6. Run `prediction_evaluations` backfill so Brier Score, Log Loss, and Reliability Diagrams display verified historical performance instead of "Pending Phase 2 historical backfill".

## 5. What Works vs. What Remains for Phase 2

### Completed in Phase 1
- Complete responsive dark-navy Good Predictor PWA UI with brand icons and logo.
- Full 13-page navigation + protected Admin Console layout.
- Real deterministic Elo + Poisson + Dixon-Coles statistical engine (`src/engine/statistics.ts`).
- Simple Mode & Advanced Mode with live mode switching and interactive info popovers.
- Beginner onboarding tour & interactive betting terminology glossary.
- Freemium UI (`FREE` vs `PREMIUM` via `GP-` code format, legacy `WILL-` supported, voluntary rewarded ad unlock preview, payments off).
- Cloudflare Workers + D1 schema + Cron Triggers + Web Crypto security utilities.
- Automated Vitest suite verifying mathematical invariants, probability normalization, license code validation, and Worker auth helpers.

### Required for Phase 2
1. Import/attach the existing Python prediction repository so its exact formulas and historical datasets serve as the live source of truth.
2. Provision the Cloudflare D1 instance and GitHub Actions deployment pipeline (₦0 free tier).
3. Connect verified free-tier football fixture/results API provider credentials via Admin Data Providers panel + Worker secrets.
4. Backfill real historical evaluations so reliability calibration, Prediction History, and Results reflect verified past matches.
5. Integrate chosen payment provider only during the dedicated payment phase to mint `GP-` license codes server-side.
6. Configure approved advertising network SDK for free-tier rewarded unlocks and banner slots.
