-- GOOD PREDICTOR — Phase 4: Full Sports Catalogue, Bookmaker Availability,
-- Controlled Statistical Model Recalibration & Configurable Plan Permissions
-- File: workers/migrations/0004_sports_calibration_markets.sql
-- Engine: Cloudflare D1 (SQLite)
-- Strictly additive & backward-compatible. Never deletes or overwrites historical records.

PRAGMA defer_foreign_keys = ON;

-- 1. Extend provider_sports_catalog for full /v4/sports?all=true discovery & admin toggles
ALTER TABLE provider_sports_catalog ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE provider_sports_catalog ADD COLUMN public_visible INTEGER NOT NULL DEFAULT 0;
ALTER TABLE provider_sports_catalog ADD COLUMN is_football INTEGER NOT NULL DEFAULT 0;
ALTER TABLE provider_sports_catalog ADD COLUMN supported_markets_json TEXT;
ALTER TABLE provider_sports_catalog ADD COLUMN available_bookmakers_json TEXT;
ALTER TABLE provider_sports_catalog ADD COLUMN last_odds_sync_at TEXT;

UPDATE provider_sports_catalog
SET is_football = 1
WHERE lower(sport_group) = 'soccer';

-- 2. Track bookmakers and regions genuinely returned by The Odds API
CREATE TABLE IF NOT EXISTS provider_bookmakers_catalog (
  provider_id TEXT NOT NULL REFERENCES data_providers(id) ON DELETE CASCADE,
  bookmaker_key TEXT NOT NULL,
  title TEXT NOT NULL,
  region TEXT NOT NULL DEFAULT 'eu',
  enabled INTEGER NOT NULL DEFAULT 1,
  available INTEGER NOT NULL DEFAULT 1,
  markets_json TEXT NOT NULL DEFAULT '[]',
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (provider_id, bookmaker_key, region)
);

CREATE INDEX IF NOT EXISTS idx_provider_bookmakers_region
  ON provider_bookmakers_catalog(provider_id, region, available);

-- 3. Extend subscription_plans for admin-configurable market & feature permissions
ALTER TABLE subscription_plans ADD COLUMN market_permissions_json TEXT NOT NULL DEFAULT '{}';

-- Default sensible permissions on existing seeded plans without overwriting custom configs
UPDATE subscription_plans
SET market_permissions_json = '{"advanced_mode":true,"elo_poisson_breakdown":true,"handicap_markets":true,"halftime_markets":true,"ht_ft_markets":true,"correct_score_full":true,"extended_goal_lines":true,"team_totals_and_margin":true,"bookmaker_comparison":true,"expected_value":true,"expanded_explanations":true,"historical_calibration":true}'
WHERE (market_permissions_json = '{}' OR market_permissions_json IS NULL)
  AND advanced_metrics_enabled = 1;

-- 4. Store versioned deterministic statistical model parameters & rollback history
CREATE TABLE IF NOT EXISTS model_versions (
  id TEXT PRIMARY KEY,
  version_label TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'PROPOSED', 'ARCHIVED', 'REJECTED', 'ROLLED_BACK')),
  parent_version_id TEXT,
  home_advantage_elo REAL NOT NULL DEFAULT 65.0,
  dixon_coles_rho REAL NOT NULL DEFAULT -0.06,
  elo_blend_weight REAL NOT NULL DEFAULT 0.25,
  half_time_share REAL NOT NULL DEFAULT 0.45,
  min_1x2_prob REAL NOT NULL DEFAULT 0.45,
  min_double_chance_prob REAL NOT NULL DEFAULT 0.68,
  min_btts_prob REAL NOT NULL DEFAULT 0.56,
  samples_evaluated INTEGER NOT NULL DEFAULT 0,
  accuracy REAL,
  brier_score REAL,
  log_loss REAL,
  ece_gap REAL,
  improves_performance INTEGER NOT NULL DEFAULT 0,
  comparison_json TEXT,
  report_json TEXT,
  initiated_by TEXT,
  approved_by TEXT,
  notes TEXT,
  created_at TEXT NOT NULL,
  approved_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_model_versions_status
  ON model_versions(status, created_at DESC);

INSERT OR IGNORE INTO model_versions (
  id, version_label, status, parent_version_id,
  home_advantage_elo, dixon_coles_rho, elo_blend_weight, half_time_share,
  min_1x2_prob, min_double_chance_prob, min_btts_prob,
  samples_evaluated, improves_performance, initiated_by, approved_by, notes,
  created_at, approved_at
) VALUES (
  'model-v1-baseline',
  'v1.0-baseline',
  'ACTIVE',
  NULL,
  65.0,
  -0.06,
  0.25,
  0.45,
  0.45,
  0.68,
  0.56,
  0,
  0,
  'system',
  'system',
  'Initial deterministic Elo + Poisson + Dixon-Coles baseline parameters.',
  datetime('now'),
  datetime('now')
);

-- 5. Audit & report table for every controlled recalibration run
CREATE TABLE IF NOT EXISTS model_calibration_runs (
  id TEXT PRIMARY KEY,
  base_version_id TEXT NOT NULL,
  proposed_version_id TEXT,
  status TEXT NOT NULL CHECK (status IN ('INSUFFICIENT_DATA', 'NO_IMPROVEMENT', 'PROPOSED_READY', 'APPROVED', 'REJECTED', 'ROLLED_BACK')),
  dataset_total_finished INTEGER NOT NULL DEFAULT 0,
  dataset_valid_evaluated INTEGER NOT NULL DEFAULT 0,
  dataset_excluded_invalid INTEGER NOT NULL DEFAULT 0,
  train_sample_count INTEGER NOT NULL DEFAULT 0,
  validation_sample_count INTEGER NOT NULL DEFAULT 0,
  missing_data_summary TEXT,
  current_metrics_json TEXT NOT NULL,
  proposed_metrics_json TEXT,
  per_competition_json TEXT,
  per_market_json TEXT,
  findings_json TEXT,
  external_api_calls INTEGER NOT NULL DEFAULT 0,
  initiated_by TEXT NOT NULL,
  device_id TEXT,
  decided_by TEXT,
  decision_note TEXT,
  created_at TEXT NOT NULL,
  decided_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_calibration_runs_created
  ON model_calibration_runs(created_at DESC);

-- 6. App-level configurable free-tier permissions & provider preferences
CREATE TABLE IF NOT EXISTS platform_config (
  config_key TEXT PRIMARY KEY,
  config_value_json TEXT NOT NULL,
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO platform_config (config_key, config_value_json, updated_by, updated_at)
VALUES (
  'free_tier_permissions',
  '{"advanced_mode":false,"elo_poisson_breakdown":false,"handicap_markets":false,"halftime_markets":false,"ht_ft_markets":false,"correct_score_full":false,"extended_goal_lines":false,"team_totals_and_margin":false,"bookmaker_comparison":false,"expected_value":false,"expanded_explanations":false,"historical_calibration":false}',
  'system',
  datetime('now')
);

INSERT OR IGNORE INTO platform_config (config_key, config_value_json, updated_by, updated_at)
VALUES (
  'the_odds_api_settings',
  '{"selectedRegions":["eu","uk"],"selectedBookmakers":[],"selectedMarkets":["h2h","totals","spreads"],"autoRefreshHours":24}',
  'system',
  datetime('now')
);
