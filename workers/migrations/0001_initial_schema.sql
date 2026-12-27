-- GOOD PREDICTOR — Cloudflare D1 (SQLite) Relational Schema
-- Zero-AI mathematical football prediction & freemium entitlement platform.
-- All queries MUST use parameterized prepared statements via env.DB.prepare().bind().

PRAGMA foreign_keys = ON;

-- 1. Competitions / Leagues
CREATE TABLE IF NOT EXISTS competitions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  country TEXT NOT NULL,
  code TEXT NOT NULL,
  season TEXT NOT NULL,
  avg_home_goals REAL NOT NULL DEFAULT 1.52,
  avg_away_goals REAL NOT NULL DEFAULT 1.18,
  active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

-- 2. Teams & Baseline Strength Parameters (Source of truth fed from existing Python engine)
CREATE TABLE IF NOT EXISTS teams (
  id TEXT PRIMARY KEY,
  competition_id TEXT NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  elo_rating REAL NOT NULL DEFAULT 1500.0,
  attack_strength REAL NOT NULL DEFAULT 1.0,
  defense_strength REAL NOT NULL DEFAULT 1.0,
  home_xg_avg REAL NOT NULL DEFAULT 1.35,
  away_xg_avg REAL NOT NULL DEFAULT 1.05,
  home_xga_avg REAL NOT NULL DEFAULT 1.10,
  away_xga_avg REAL NOT NULL DEFAULT 1.30,
  recent_form TEXT NOT NULL DEFAULT '',
  matches_played INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 0,
  goals_for INTEGER NOT NULL DEFAULT 0,
  goals_against INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);

-- 3. Fixtures & Match Status
CREATE TABLE IF NOT EXISTS fixtures (
  id TEXT PRIMARY KEY,
  competition_id TEXT NOT NULL REFERENCES competitions(id) ON DELETE CASCADE,
  home_team_id TEXT NOT NULL REFERENCES teams(id),
  away_team_id TEXT NOT NULL REFERENCES teams(id),
  kickoff_utc TEXT NOT NULL,
  matchday INTEGER,
  status TEXT NOT NULL CHECK (status IN ('SCHEDULED', 'LIVE', 'FINISHED', 'POSTPONED', 'CANCELLED')),
  home_score INTEGER,
  away_score INTEGER,
  market_odds_home REAL,
  market_odds_draw REAL,
  market_odds_away REAL,
  source_provider TEXT NOT NULL,
  is_preview INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_fixtures_kickoff ON fixtures(kickoff_utc);
CREATE INDEX IF NOT EXISTS idx_fixtures_status ON fixtures(status);

-- 4. Mathematical Prediction Snapshots (immutable outputs from Python/statistical engine)
CREATE TABLE IF NOT EXISTS predictions (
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
  confidence_level TEXT NOT NULL CHECK (confidence_level IN ('LOW', 'MODERATE', 'HIGH')),
  confidence_score REAL NOT NULL,
  primary_pick TEXT NOT NULL,
  primary_probability REAL NOT NULL,
  explanation_simple TEXT NOT NULL,
  scoreline_matrix_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_predictions_fixture ON predictions(fixture_id);

-- 5. Prediction Outcomes & Calibration Log
CREATE TABLE IF NOT EXISTS prediction_evaluations (
  id TEXT PRIMARY KEY,
  prediction_id TEXT NOT NULL UNIQUE REFERENCES predictions(id) ON DELETE CASCADE,
  fixture_id TEXT NOT NULL REFERENCES fixtures(id) ON DELETE CASCADE,
  brier_score REAL,
  log_loss REAL,
  primary_pick_hit INTEGER,
  evaluated_at TEXT NOT NULL
);

-- 6. Subscription Plans (Payments disabled in Phase 1)
CREATE TABLE IF NOT EXISTS subscription_plans (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  duration_days INTEGER NOT NULL,
  price_ngn INTEGER NOT NULL DEFAULT 0,
  ads_free INTEGER NOT NULL DEFAULT 1,
  advanced_metrics_enabled INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- 7. License Codes (GP- prefix; legacy WILL- accepted; stored as SHA-256 hash only)
CREATE TABLE IF NOT EXISTS license_codes (
  id TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL UNIQUE,
  code_hint TEXT NOT NULL,
  plan_id TEXT NOT NULL REFERENCES subscription_plans(id),
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED', 'EXPIRED')),
  max_devices INTEGER NOT NULL DEFAULT 2,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  last_verified_at TEXT
);

-- 8. Device Activations (No mandatory Pro-member registration)
CREATE TABLE IF NOT EXISTS license_devices (
  id TEXT PRIMARY KEY,
  license_id TEXT NOT NULL REFERENCES license_codes(id) ON DELETE CASCADE,
  device_hash TEXT NOT NULL,
  label TEXT,
  activated_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  UNIQUE(license_id, device_hash)
);

-- 9. Advertising & Rewarded Unlock Configuration
CREATE TABLE IF NOT EXISTS ad_config (
  id TEXT PRIMARY KEY,
  ads_enabled INTEGER NOT NULL DEFAULT 1,
  rewarded_unlock_minutes INTEGER NOT NULL DEFAULT 30,
  banner_placement_home INTEGER NOT NULL DEFAULT 1,
  banner_placement_matches INTEGER NOT NULL DEFAULT 1,
  provider_name TEXT NOT NULL DEFAULT 'none-configured',
  updated_at TEXT NOT NULL
);

-- 10. Data Providers Registry
CREATE TABLE IF NOT EXISTS data_providers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  endpoint_base TEXT NOT NULL,
  free_tier_daily_limit INTEGER NOT NULL DEFAULT 100,
  enabled INTEGER NOT NULL DEFAULT 0,
  last_sync_at TEXT,
  last_status TEXT
);

-- 11. System Error & Cron Execution Logs
CREATE TABLE IF NOT EXISTS system_logs (
  id TEXT PRIMARY KEY,
  level TEXT NOT NULL CHECK (level IN ('INFO', 'WARN', 'ERROR')),
  source TEXT NOT NULL,
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

-- 12. Admin Credentials (PBKDF2 salted hash — zero plaintext passwords)
CREATE TABLE IF NOT EXISTS admin_credentials (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  iterations INTEGER NOT NULL DEFAULT 100000,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- Seed default non-sensitive config rows (no secret codes, no fake fixtures)
INSERT OR IGNORE INTO ad_config (id, ads_enabled, rewarded_unlock_minutes, banner_placement_home, banner_placement_matches, provider_name, updated_at)
VALUES ('default', 1, 30, 1, 1, 'unconfigured-phase-1', datetime('now'));

INSERT OR IGNORE INTO subscription_plans (id, name, duration_days, price_ngn, ads_free, advanced_metrics_enabled, active, created_at)
VALUES
  ('plan-monthly', 'Monthly Ads-Free', 30, 0, 1, 1, 1, datetime('now')),
  ('plan-quarterly', 'Quarterly Ads-Free', 90, 0, 1, 1, 1, datetime('now')),
  ('plan-season', 'Season Pass', 300, 0, 1, 1, 1, datetime('now'));

-- 13. Optional AI Explanation Assistant Configuration (DEFAULT: DISABLED)
-- External API keys are NEVER stored in D1; only Cloudflare Worker secrets are used.
CREATE TABLE IF NOT EXISTS ai_config (
  id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  provider TEXT NOT NULL DEFAULT 'disabled' CHECK (provider IN ('disabled', 'cloudflare-workers-ai', 'gemini', 'openrouter')),
  model TEXT NOT NULL DEFAULT 'gemini-helium',
  daily_limit INTEGER NOT NULL DEFAULT 250,
  per_client_minute_limit INTEGER NOT NULL DEFAULT 10,
  timeout_ms INTEGER NOT NULL DEFAULT 10000,
  cache_ttl_seconds INTEGER NOT NULL DEFAULT 3600,
  updated_at TEXT NOT NULL
);

-- 14. Daily AI Usage Monitoring & Safeguard Telemetry
CREATE TABLE IF NOT EXISTS ai_usage_daily (
  date_utc TEXT PRIMARY KEY,
  total_requests INTEGER NOT NULL DEFAULT 0,
  ai_calls_succeeded INTEGER NOT NULL DEFAULT 0,
  cache_hits INTEGER NOT NULL DEFAULT 0,
  fallback_count INTEGER NOT NULL DEFAULT 0,
  safeguard_rejections INTEGER NOT NULL DEFAULT 0,
  rate_limited_count INTEGER NOT NULL DEFAULT 0
);

-- 15. Per-Client Minute Rate Limit Buckets (hashed client key, no raw IP retention)
CREATE TABLE IF NOT EXISTS ai_rate_limits (
  bucket_key TEXT PRIMARY KEY,
  request_count INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL
);

-- 16. AI Response Cache (stateless verified-payload explanations)
CREATE TABLE IF NOT EXISTS ai_response_cache (
  cache_key TEXT PRIMARY KEY,
  response_text TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at TEXT NOT NULL
);

INSERT OR IGNORE INTO ai_config (id, enabled, provider, model, daily_limit, per_client_minute_limit, timeout_ms, cache_ttl_seconds, updated_at)
VALUES ('default', 0, 'disabled', 'gemini-helium', 250, 10, 10000, 3600, datetime('now'));
