# GOOD PREDICTOR — Prediction Selection Engine & Optional AI Layer

## 1. Summary of Changes

### Changed & Added Files
- `src/types/football.ts`: Added explicit selection code types (`1`, `X`, `2`, `1X`, `X2`, `12`, `GG`, `NG`), `MarketSelection`, `SelectionSummary`, `ConfidenceBreakdown`, `HistoricalCalibrationMetrics`, `ReliabilityBin`, and `EvaluatedPredictionSample`.
- `src/types/ai.ts`: Added modular AI provider contracts (`disabled`, `cloudflare-workers-ai`, `gemini`, `openrouter`), `VerifiedMatchContext`, `AIExplanationRequest`/`Response`, `AIAdminConfig`, and `AIUsageSummary`.
- `src/engine/statistics.ts`:
  - Added configurable `SelectionThresholds` and `buildSelections()`.
  - Added `classifyConfidence()` supporting `STRONG`, `MODERATE`, and `LOW` confidence with explicit **provisional** labelling whenever historical calibration samples `< 30`.
  - Added `computeBrierScore()` (normalized 3-way multi-class Brier score) and `computeReliabilityBins()`.
  - Ensured `GG`/`NG` selections derive strictly from the Poisson/Dixon-Coles goal matrix (never Elo alone).
- `src/engine/aiSafeguards.ts`: Shared deterministic non-AI fallback generator, PII-stripping context sanitizer, strict system prompt, and output validator (`validateAIResponse`) blocking guaranteed-win language, selection overrides, invented probabilities, invented Elo ratings, and invented odds.
- `workers/ai/providers.ts`: Edge-native adapters for Cloudflare Workers AI (`env.AI` binding), Google Gemini Interactions API (`gemini-helium`, `store: false`, `env.GEMINI_API_KEY`), and OpenRouter (`env.OPENROUTER_API_KEY`) with `AbortController` timeouts.
- `workers/ai/service.ts`: Request orchestrator handling disabled default, credential checks, rate limiting, SHA-256 response caching, provider timeout, safeguard validation, and automatic fallback to deterministic explanations.
- `workers/schema.sql`, `workers/env.d.ts`, `workers/index.ts`, `wrangler.toml`: Added `ai_config` (default `enabled = 0, provider = 'disabled'`), `ai_usage_daily`, `ai_rate_limits`, `ai_response_cache`, `POST /api/ai/explain`, and protected admin routes `GET/PATCH /api/admin/ai-config` and `GET /api/admin/ai-usage`.
- `src/components/MatchCard.tsx`: Updated cards to show main prediction code (`1`/`X`/`2`), description, 1X2 percentages, `STRONG`/`MODERATE`/`LOW` confidence (with `Provisional` note when uncalibrated), short explanation, Double Chance (`1X`/`X2`/`12`), and BTTS (`GG`/`NG`).
- `src/components/AIAssistantPanel.tsx` & `src/pages/MatchAnalysisPage.tsx`: Embedded real working explanation assistant and full selection/confidence breakdown.
- `src/pages/AccountAndAdminPages.tsx`: Added protected **AI Assistant** tab in Admin Console (provider selection, model identifier, enable/disable toggle, daily & per-minute limits, secret presence flags only — **zero API key inputs in the browser**).
- `src/data/glossary.ts`: Clarified `GG` and `NG` definitions in the BTTS entry.
- `src/__tests__/selections_and_ai.test.ts`: Added 12 new unit tests alongside all 9 preserved Phase 1 tests.

## 2. Mathematical Assumptions & Configurable Thresholds

| Parameter | Default | Purpose |
| --- | --- | --- |
| `homeAdvantageElo` | `65` | Home-field adjustment in Elo logistic expectancy |
| `dixonColesRho` | `-0.06` | Low-score dependence factor (0–0, 1–0, 0–1, 1–1) |
| `eloBlendWeight` | `0.25` | Weight given to Elo vs Poisson (0.75) for 1X2 blend |
| `min1X2Prob` | `0.45` | Minimum single-outcome probability to mark pick actionable |
| `minDoubleChanceProb` | `0.68` | Minimum probability for `1X`, `X2`, or `12` |
| `minBttsProb` | `0.56` | Minimum goal-matrix probability for `GG` or `NG` |
| `minCalibrationSamples` | `30` | Required historical matches before `STRONG` confidence unlocks |
| `strongMinSeparation` | `0.18` | Minimum `top1 - top2` probability gap for `STRONG` |
| `strongMaxBrierScore` | `0.22` | Max mean per-outcome 1X2 Brier error for `STRONG` |

### Key Integrity Guarantees
- `GG` and `NG` come **exclusively** from summing normalized Poisson/Dixon-Coles scoreline matrix cells.
- Without verified historical calibration (`sampleSize >= 30` and `Brier <= 0.22`), confidence is **never** upgraded to `STRONG` and is always labelled **Provisional**.
- Every match card avoids claiming guaranteed or certain outcomes.

## 3. Optional AI Provider Configuration (Default: DISABLED)

The application operates identically with **no AI provider configured**. To enable optional explanations after deploying the Cloudflare Worker:

1. **Cloudflare Workers AI**: Uncomment `[ai]\nbinding = "AI"` in `wrangler.toml`, then select `cloudflare-workers-ai` inside Admin Console → AI Assistant.
2. **Google Gemini API**: Run `wrangler secret put GEMINI_API_KEY`, select `gemini` and model `gemini-helium` (default) inside Admin Console.
3. **OpenRouter**: Run `wrangler secret put OPENROUTER_API_KEY`, select `openrouter` and desired model inside Admin Console.

External keys are **never** stored in D1, frontend bundles, or GitHub.

## 4. Remaining Limitations
- Historical calibration data is still empty (0 evaluated matches) until the legacy Python engine archive is imported in Phase 2; therefore preview fixtures correctly report **Provisional** confidence.
- In this frontend-only preview environment, `/api/ai/explain` and `/api/admin/*` routes are not mounted yet, so the UI transparently displays non-AI deterministic explanations (`ai-disabled`).
- Payments and rewarded-ad SDK integration remain intentionally deferred.
