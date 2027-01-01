-- GOOD PREDICTOR — Phase 3: Admin Control Centre, Device-Locked WebAuthn,
-- The Odds API v4, Publishable Subscription Plans, Advertising & Audit Trails
-- File: workers/migrations/0003_admin_control_centre.sql
-- Engine: Cloudflare D1 (SQLite)
-- Safe & additive: preserves all existing records, admin accounts, and migrations 0001/0002.

PRAGMA defer_foreign_keys = ON;

-- 1. Extend data_providers registry for dynamic adapter management (SSRF-safe allowlisted adapters)
ALTER TABLE data_providers ADD COLUMN adapter_key TEXT NOT NULL DEFAULT 'api-football';
ALTER TABLE data_providers ADD COLUMN secret_name TEXT NOT NULL DEFAULT 'DATA_PROVIDER_API_KEY';
ALTER TABLE data_providers ADD COLUMN metadata_json TEXT;
ALTER TABLE data_providers ADD COLUMN is_custom INTEGER NOT NULL DEFAULT 0;
ALTER TABLE data_providers ADD COLUMN removed_at TEXT;

UPDATE data_providers
SET adapter_key = 'api-football', secret_name = 'DATA_PROVIDER_API_KEY'
WHERE id = 'api-football';

-- Soft-archive any legacy Sportmonks registry row without deleting historical records
UPDATE data_providers
SET enabled = 0, removed_at = COALESCE(removed_at, datetime('now')), last_status = 'removed-replaced-by-the-odds-api'
WHERE id = 'sportmonks';

-- Seed The Odds API v4 provider record (disabled until THE_ODDS_API_KEY is configured & enabled)
INSERT OR IGNORE INTO data_providers (
  id, name, endpoint_base, free_tier_daily_limit, enabled, last_sync_at, last_status,
  adapter_key, secret_name, metadata_json, is_custom
) VALUES (
  'the-odds-api',
  'The Odds API v4',
  'https://api.the-odds-api.com',
  16,
  0,
  NULL,
  'disabled-awaiting-key',
  'the-odds-api',
  'THE_ODDS_API_KEY',
  '{"regions":"eu,uk","markets":"h2h,totals,spreads","note":"Free plan: ~500 credits/month. Use x-requests-remaining header to monitor quota."}',
  0
);

-- 2. Dynamically discovered sports/competitions catalog from The Odds API
CREATE TABLE IF NOT EXISTS provider_sports_catalog (
  provider_id TEXT NOT NULL REFERENCES data_providers(id) ON DELETE CASCADE,
  sport_key TEXT NOT NULL,
  sport_group TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  has_outrights INTEGER NOT NULL DEFAULT 0,
  discovered_at TEXT NOT NULL,
  PRIMARY KEY (provider_id, sport_key)
);

CREATE INDEX IF NOT EXISTS idx_provider_sports_group
  ON provider_sports_catalog(provider_id, sport_group, active);

-- 3. Bookmaker odds snapshots (separate from model probabilities; preserves source & timestamp)
CREATE TABLE IF NOT EXISTS provider_odds_snapshots (
  id TEXT PRIMARY KEY,
  fixture_id TEXT REFERENCES fixtures(id) ON DELETE SET NULL,
  provider_id TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  sport_key TEXT,
  home_team TEXT NOT NULL,
  away_team TEXT NOT NULL,
  kickoff_utc TEXT NOT NULL,
  bookmaker_key TEXT NOT NULL,
  bookmaker_title TEXT NOT NULL,
  market_key TEXT NOT NULL,
  home_odds REAL,
  draw_odds REAL,
  away_odds REAL,
  over25_odds REAL,
  under25_odds REAL,
  handicap_line REAL,
  handicap_home_odds REAL,
  handicap_away_odds REAL,
  outcomes_json TEXT,
  source_updated_at TEXT,
  fetched_at TEXT NOT NULL,
  UNIQUE(provider_id, provider_event_id, bookmaker_key, market_key)
);

CREATE INDEX IF NOT EXISTS idx_odds_snapshots_fixture
  ON provider_odds_snapshots(fixture_id, fetched_at DESC);
CREATE INDEX IF NOT EXISTS idx_odds_snapshots_event
  ON provider_odds_snapshots(provider_id, provider_event_id);

-- 4. Trusted Admin Device Registration (WebAuthn/Passkeys, multiple devices, instant revocation)
CREATE TABLE IF NOT EXISTS admin_devices (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES admin_credentials(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  public_key_spki TEXT NOT NULL,
  algorithm INTEGER NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0,
  transports_json TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'REVOKED')),
  registered_via TEXT NOT NULL DEFAULT 'enrollment-code',
  registered_at TEXT NOT NULL,
  last_active_at TEXT,
  revoked_at TEXT,
  revoked_by TEXT,
  revoke_reason TEXT
);

CREATE INDEX IF NOT EXISTS idx_admin_devices_admin_status
  ON admin_devices(admin_id, status);

-- 5. Single-use WebAuthn Challenges (enrollment, login, add-device, recovery)
CREATE TABLE IF NOT EXISTS admin_device_challenges (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL CHECK (purpose IN ('enroll', 'login', 'add-device', 'recovery')),
  challenge_b64url TEXT NOT NULL UNIQUE,
  admin_id TEXT REFERENCES admin_credentials(id) ON DELETE CASCADE,
  device_label TEXT,
  origin TEXT,
  rp_id TEXT,
  expires_at INTEGER NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_challenges_expiry
  ON admin_device_challenges(expires_at);

-- 6. Server-side Revocable Admin Sessions (bound to a specific trusted device)
CREATE TABLE IF NOT EXISTS admin_device_sessions (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES admin_credentials(id) ON DELETE CASCADE,
  device_id TEXT NOT NULL REFERENCES admin_devices(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at INTEGER NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_sessions_device
  ON admin_device_sessions(device_id, revoked_at);

-- 7. Protected Administrative Audit Trail (never stores secrets, passwords, or raw codes)
CREATE TABLE IF NOT EXISTS admin_audit_logs (
  id TEXT PRIMARY KEY,
  actor_admin_id TEXT,
  actor_username TEXT,
  device_id TEXT,
  category TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT,
  target_id TEXT,
  previous_value_json TEXT,
  new_value_json TEXT,
  result TEXT NOT NULL CHECK (result IN ('SUCCESS', 'DENIED', 'ERROR')),
  message TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_admin_audit_created
  ON admin_audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_audit_category
  ON admin_audit_logs(category, result);

-- 8. Extend subscription_plans for full Admin publishing control (2w, 1m, 6m, 1y durations)
ALTER TABLE subscription_plans ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE subscription_plans ADD COLUMN price_display TEXT NOT NULL DEFAULT '₦0';
ALTER TABLE subscription_plans ADD COLUMN currency TEXT NOT NULL DEFAULT 'NGN';
ALTER TABLE subscription_plans ADD COLUMN features_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE subscription_plans ADD COLUMN benefits_json TEXT NOT NULL DEFAULT '[]';
ALTER TABLE subscription_plans ADD COLUMN limits_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE subscription_plans ADD COLUMN promo_text TEXT;
ALTER TABLE subscription_plans ADD COLUMN display_order INTEGER NOT NULL DEFAULT 100;
ALTER TABLE subscription_plans ADD COLUMN is_published INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscription_plans ADD COLUMN archived INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscription_plans ADD COLUMN updated_at TEXT;

UPDATE subscription_plans
SET updated_at = COALESCE(updated_at, created_at)
WHERE updated_at IS NULL;

-- Publish existing default Monthly plan if none are published yet so existing sites stay tidy
UPDATE subscription_plans
SET is_published = 1,
    description = CASE id
      WHEN 'plan-monthly' THEN 'Full ad-free analytics and Advanced Mode metrics for 1 month.'
      WHEN 'plan-quarterly' THEN 'Ad-free access for 3 months.'
      WHEN 'plan-season' THEN 'Long-term ad-free statistical access.'
      ELSE description
    END,
    display_order = CASE id
      WHEN 'plan-monthly' THEN 20
      WHEN 'plan-quarterly' THEN 30
      WHEN 'plan-season' THEN 40
      ELSE display_order
    END,
    features_json = '["Advertisement-free browsing","Full Advanced Mode metrics","Verified server-side license access"]'
WHERE id IN ('plan-monthly', 'plan-quarterly', 'plan-season')
  AND (features_json = '[]' OR features_json IS NULL);

-- 9. Future Email-Account Subscription Foundation (Phase 4 ready; backward-compatible)
CREATE TABLE IF NOT EXISTS customer_accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'SUSPENDED')),
  email_verified_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE license_codes ADD COLUMN customer_account_id TEXT;
ALTER TABLE license_codes ADD COLUMN regeneration_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE license_codes ADD COLUMN max_regenerations INTEGER NOT NULL DEFAULT 2;
ALTER TABLE license_codes ADD COLUMN notes TEXT;
ALTER TABLE license_codes ADD COLUMN revoked_at TEXT;
ALTER TABLE license_codes ADD COLUMN revoked_by TEXT;
ALTER TABLE license_codes ADD COLUMN revoke_reason TEXT;

-- 10. Advertising Placements & Diagnostic Error Audit Log
ALTER TABLE ad_config ADD COLUMN banner_placement_analysis INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ad_config ADD COLUMN banner_placement_standings INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ad_config ADD COLUMN rewarded_enabled INTEGER NOT NULL DEFAULT 1;
ALTER TABLE ad_config ADD COLUMN notes TEXT;
ALTER TABLE ad_config ADD COLUMN last_error_code TEXT;
ALTER TABLE ad_config ADD COLUMN last_error_message TEXT;
ALTER TABLE ad_config ADD COLUMN last_error_at TEXT;

CREATE TABLE IF NOT EXISTS ad_audit_events (
  id TEXT PRIMARY KEY,
  placement TEXT NOT NULL,
  event_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SUCCESS', 'WARNING', 'ERROR')),
  error_code TEXT,
  message TEXT NOT NULL,
  provider_name TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ad_audit_created
  ON ad_audit_events(created_at DESC);

-- 11. Extend system_logs for structured filtering, copying & CSV/JSON export
ALTER TABLE system_logs ADD COLUMN category TEXT NOT NULL DEFAULT 'general';
ALTER TABLE system_logs ADD COLUMN provider_id TEXT;
ALTER TABLE system_logs ADD COLUMN error_code TEXT;
ALTER TABLE system_logs ADD COLUMN operation_status TEXT NOT NULL DEFAULT 'OK';

CREATE INDEX IF NOT EXISTS idx_system_logs_created
  ON system_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_system_logs_level_cat
  ON system_logs(level, category);
