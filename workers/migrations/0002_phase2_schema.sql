-- GOOD PREDICTOR — Phase 2 Database Schema Migration
-- File: workers/migrations/0002_phase2_schema.sql
-- Engine: Cloudflare D1 (SQLite)
--
-- Pre-flight check (run before applying to any populated remote D1 database):
--   SELECT fixture_id, model_version, COUNT(*) AS dup_count
--   FROM predictions
--   GROUP BY fixture_id, model_version
--   HAVING COUNT(*) > 1;
-- Expected result: 0 rows. If duplicates exist, resolve them manually before
-- applying this migration (no rows are deleted automatically).
--
-- Notes on Cloudflare D1 SQLite compatibility:
-- - Wrangler tracks applied migrations in `d1_migrations`, so this file runs once.
-- - SQLite does not support `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`; all
--   `CREATE TABLE`, `CREATE INDEX`, and seed statements are idempotent.
-- - Uses `PRAGMA defer_foreign_keys = ON;` (never `PRAGMA foreign_keys = OFF;`).
-- - Backs up and restores `prediction_evaluations` around the `predictions`
--   table rebuild so `ON DELETE CASCADE` cannot remove existing evaluation rows.

PRAGMA defer_foreign_keys = ON;

-- 1. Competitions: external provider identity & optional logo URL
ALTER TABLE competitions ADD COLUMN logo_url TEXT;
ALTER TABLE competitions ADD COLUMN external_provider TEXT;
ALTER TABLE competitions ADD COLUMN external_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_competitions_external_identity
  ON competitions(external_provider, external_id)
  WHERE external_provider IS NOT NULL AND external_id IS NOT NULL;

-- 2. Teams: standings breakdown, model data completeness, logo & external identity
ALTER TABLE teams ADD COLUMN won INTEGER NOT NULL DEFAULT 0;
ALTER TABLE teams ADD COLUMN drawn INTEGER NOT NULL DEFAULT 0;
ALTER TABLE teams ADD COLUMN lost INTEGER NOT NULL DEFAULT 0;
ALTER TABLE teams ADD COLUMN sample_completeness REAL NOT NULL DEFAULT 0.0;
ALTER TABLE teams ADD COLUMN logo_url TEXT;
ALTER TABLE teams ADD COLUMN external_provider TEXT;
ALTER TABLE teams ADD COLUMN external_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_teams_external_identity
  ON teams(external_provider, external_id)
  WHERE external_provider IS NOT NULL AND external_id IS NOT NULL;

-- 3. Fixtures: venue, additional market odds, odds freshness & external identity
ALTER TABLE fixtures ADD COLUMN venue TEXT;
ALTER TABLE fixtures ADD COLUMN market_odds_over25 REAL;
ALTER TABLE fixtures ADD COLUMN market_odds_btts_yes REAL;
ALTER TABLE fixtures ADD COLUMN odds_updated_at TEXT;
ALTER TABLE fixtures ADD COLUMN external_provider TEXT;
ALTER TABLE fixtures ADD COLUMN external_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_fixtures_external_identity
  ON fixtures(external_provider, external_id)
  WHERE external_provider IS NOT NULL AND external_id IS NOT NULL;

-- 4. Predictions: rebuild safely to align confidence_level CHECK constraint
--    ('LOW', 'MODERATE', 'STRONG') with TypeScript ConfidenceLevel, add Elo &
--    Poisson snapshot fields, primary_code, selections_json, confidence_provisional,
--    and enforce UNIQUE(fixture_id, model_version) via a unique index.
DROP TABLE IF EXISTS _backup_prediction_evaluations;
CREATE TABLE _backup_prediction_evaluations (
  id TEXT PRIMARY KEY,
  prediction_id TEXT NOT NULL,
  fixture_id TEXT NOT NULL,
  brier_score REAL,
  log_loss REAL,
  primary_pick_hit INTEGER,
  evaluated_at TEXT NOT NULL
);

INSERT INTO _backup_prediction_evaluations (
  id, prediction_id, fixture_id, brier_score, log_loss, primary_pick_hit, evaluated_at
)
SELECT
  id, prediction_id, fixture_id, brier_score, log_loss, primary_pick_hit, evaluated_at
FROM prediction_evaluations;

DROP TABLE prediction_evaluations;

DROP TABLE IF EXISTS predictions_new;
CREATE TABLE predictions_new (
  id TEXT PRIMARY KEY,
  fixture_id TEXT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  model_version TEXT NOT NULL,
  lambda_home REAL NOT NULL,
  lambda_away REAL NOT NULL,
  elo_home REAL NOT NULL,
  elo_away REAL NOT NULL,
  prob_home REAL NOT NULL,
  prob_draw REAL NOT NULL,
  prob_away REAL NOT NULL,
  prob_over_15 REAL NOT NULL,
  prob_over_25 REAL NOT NULL,
  prob_under_25 REAL NOT NULL,
  prob_btts_yes REAL NOT NULL,
  confidence_level TEXT NOT NULL CHECK (confidence_level IN ('LOW', 'MODERATE', 'STRONG')),
  confidence_score REAL NOT NULL,
  primary_pick TEXT NOT NULL,
  primary_probability REAL NOT NULL,
  explanation_simple TEXT NOT NULL,
  scoreline_matrix_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  elo_home_win REAL,
  elo_draw REAL,
  elo_away_win REAL,
  poisson_home_win REAL,
  poisson_draw REAL,
  poisson_away_win REAL,
  primary_code TEXT CHECK (primary_code IS NULL OR primary_code IN ('1', 'X', '2')),
  selections_json TEXT,
  confidence_provisional INTEGER NOT NULL DEFAULT 1
);

INSERT INTO predictions_new (
  id, fixture_id, model_version, lambda_home, lambda_away, elo_home, elo_away,
  prob_home, prob_draw, prob_away, prob_over_15, prob_over_25, prob_under_25,
  prob_btts_yes, confidence_level, confidence_score, primary_pick,
  primary_probability, explanation_simple, scoreline_matrix_json, created_at,
  elo_home_win, elo_draw, elo_away_win,
  poisson_home_win, poisson_draw, poisson_away_win,
  primary_code, selections_json, confidence_provisional
)
SELECT
  id, fixture_id, model_version, lambda_home, lambda_away, elo_home, elo_away,
  prob_home, prob_draw, prob_away, prob_over_15, prob_over_25, prob_under_25,
  prob_btts_yes,
  CASE
    WHEN UPPER(confidence_level) = 'HIGH' THEN 'STRONG'
    WHEN UPPER(confidence_level) IN ('LOW', 'MODERATE', 'STRONG') THEN UPPER(confidence_level)
    ELSE 'LOW'
  END,
  confidence_score, primary_pick,
  primary_probability, explanation_simple, scoreline_matrix_json, created_at,
  NULL, NULL, NULL,
  NULL, NULL, NULL,
  NULL, NULL, 1
FROM predictions;

DROP TABLE predictions;
ALTER TABLE predictions_new RENAME TO predictions;

CREATE INDEX IF NOT EXISTS idx_predictions_fixture
  ON predictions(fixture_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_predictions_fixture_model
  ON predictions(fixture_id, model_version);

-- Recreate prediction_evaluations with exact original schema & foreign keys
CREATE TABLE prediction_evaluations (
  id TEXT PRIMARY KEY,
  prediction_id TEXT NOT NULL UNIQUE REFERENCES predictions(id) ON DELETE CASCADE,
  fixture_id TEXT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  brier_score REAL,
  log_loss REAL,
  primary_pick_hit INTEGER,
  evaluated_at TEXT NOT NULL
);

INSERT INTO prediction_evaluations (
  id, prediction_id, fixture_id, brier_score, log_loss, primary_pick_hit, evaluated_at
)
SELECT
  id, prediction_id, fixture_id, brier_score, log_loss, primary_pick_hit, evaluated_at
FROM _backup_prediction_evaluations;

DROP TABLE _backup_prediction_evaluations;

-- 5. Daily API Provider Quota Tracking (supports strict free-tier daily budget)
CREATE TABLE IF NOT EXISTS provider_usage_daily (
  provider_id TEXT NOT NULL REFERENCES data_providers(id) ON DELETE CASCADE,
  date_utc TEXT NOT NULL,
  requests_used INTEGER NOT NULL DEFAULT 0,
  daily_limit_snapshot INTEGER NOT NULL DEFAULT 100,
  last_endpoint TEXT,
  last_status_code INTEGER,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (provider_id, date_utc)
);

CREATE INDEX IF NOT EXISTS idx_provider_usage_date
  ON provider_usage_daily(date_utc);

-- 6. Seed API-Football provider record (disabled by default; NO API key stored)
INSERT OR IGNORE INTO data_providers (
  id, name, endpoint_base, free_tier_daily_limit, enabled, last_sync_at, last_status
)
VALUES (
  'api-football',
  'API-Football',
  'https://v3.football.api-sports.io',
  100,
  0,
  NULL,
  'disabled-awaiting-key'
);
