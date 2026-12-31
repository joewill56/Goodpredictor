import {
  AlertTriangle,
  CheckCircle2,
  Database,
  KeyRound,
  Lock,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import {useCallback, useState} from 'react';
import {PWAInstallButton} from '../components/PWAControls';
import {isValidLicenseCode} from '../engine/statistics';
import {
  ApiClientError,
  adminGetAiConfig,
  adminGetAiUsage,
  adminGetOverview,
  adminGetProviders,
  adminIssueLicense,
  adminLogin,
  adminRunSync,
  adminSaveAiConfig,
  adminUpdateApiFootball,
  resolveApiBaseUrl,
  verifyLicenseCode,
  type AdminAIConfig,
  type AdminAIUsage,
  type AdminOverviewResponse,
  type AdminProvidersResponse,
  type AdminSyncAction,
  type AdminSyncResponse,
} from '../services/apiClient';
import type {EntitlementState, ExperienceMode} from '../types/football';

interface SettingsPageProps {
  mode: ExperienceMode;
  entitlement: EntitlementState;
  onModeChange: (m: ExperienceMode) => void;
  onOpenOnboarding: () => void;
  onOpenGlossary: () => void;
  onResetEntitlement: () => void;
}

export function SettingsPage({
  mode,
  entitlement,
  onModeChange,
  onOpenOnboarding,
  onOpenGlossary,
  onResetEntitlement,
}: SettingsPageProps) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">Settings</h1>
        <p className="mt-1 text-sm text-slate-400">
          Experience preferences, learning tools, offline PWA setup, and entitlement status.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="gp-panel rounded-xl p-6">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Sliders className="h-4 w-4 text-blue-400" aria-hidden="true" />
            <span>Experience Mode</span>
          </h2>
          <p className="mt-2 text-sm text-slate-400">
            Switch between beginner-friendly plain English summaries and full statistical telemetry
            at any time.
          </p>
          <div className="mt-4 inline-flex rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-1">
            <button
              type="button"
              onClick={() => onModeChange('simple')}
              className={`rounded-md px-4 py-2 text-xs font-medium transition-colors cursor-pointer ${
                mode === 'simple' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Simple Mode
            </button>
            <button
              type="button"
              onClick={() => onModeChange('advanced')}
              className={`rounded-md px-4 py-2 text-xs font-medium transition-colors cursor-pointer ${
                mode === 'advanced' ? 'bg-[#852BFF] text-[#F5F7FF]' : 'text-slate-400 hover:text-white'
              }`}
            >
              Advanced Mode
            </button>
          </div>
        </section>

        <section className="gp-panel rounded-xl p-6">
          <h2 className="text-base font-semibold text-white">Access Level</h2>
          <p className="mt-2 text-sm text-slate-300">
            Current tier:{' '}
            <strong className="text-white">
              {entitlement.tier === 'premium' ? 'Premium (License Verified)' : 'Free Tier'}
            </strong>
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {entitlement.licenseHint
              ? `Active code: ${entitlement.licenseHint}`
              : entitlement.rewardedUnlockUntil && entitlement.rewardedUnlockUntil > Date.now()
                ? 'Temporary 30-minute voluntary unlock active.'
                : 'Advertising placeholders enabled. No mandatory account registration required.'}
          </p>
          {(entitlement.tier === 'premium' || entitlement.rewardedUnlockUntil) && (
            <button
              type="button"
              onClick={onResetEntitlement}
              className="mt-4 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              Revert to Free preview
            </button>
          )}
        </section>

        <section className="gp-panel rounded-xl p-6">
          <h2 className="text-base font-semibold text-white">Learning &amp; Guidance</h2>
          <p className="mt-2 text-sm text-slate-400">
            Revisit the beginner onboarding walkthrough or search the betting terminology glossary.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700 cursor-pointer"
            >
              Open Beginner Guide
            </button>
            <button
              type="button"
              onClick={onOpenGlossary}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              Open Glossary
            </button>
          </div>
        </section>

        <section className="gp-panel rounded-xl p-6">
          <h2 className="text-base font-semibold text-white">Install PWA</h2>
          <p className="mt-2 text-sm text-slate-400">
            Install Good Predictor on Android, iPhone, tablet, or desktop for standalone launch and offline
            asset caching.
          </p>
          <div className="mt-4 max-w-xs">
            <PWAInstallButton />
          </div>
        </section>
      </div>

      <section className="gp-panel rounded-xl p-6 text-xs text-slate-400">
        <p className="font-medium text-slate-200">Data Source &amp; Architecture Transparency</p>
        <p className="mt-1.5 leading-relaxed">
          Prediction Engine: deterministic Elo + Poisson + Dixon-Coles math (zero AI required).
          Hosting: Cloudflare Pages frontend connected to Cloudflare Workers + Cloudflare D1 + Cron
          Triggers with API-Football server-side synchronization.
        </p>
      </section>
    </div>
  );
}

interface AdsFreePageProps {
  entitlement: EntitlementState;
  onActivatePreviewLicense: (hint: string) => void;
  onOpenRewardModal: () => void;
}

export function AdsFreePage({
  entitlement,
  onActivatePreviewLicense,
  onOpenRewardModal,
}: AdsFreePageProps) {
  const [code, setCode] = useState('');
  const [status, setStatus] = useState<{kind: 'idle' | 'checking' | 'ok' | 'err'; msg: string}>({
    kind: 'idle',
    msg: '',
  });

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.trim().toUpperCase();
    if (!isValidLicenseCode(cleaned)) {
      setStatus({
        kind: 'err',
        msg: 'Code format must be GP-XXXX-XXXX-XXXX (letters/numbers). Existing legacy license codes remain supported.',
      });
      return;
    }

    setStatus({kind: 'checking', msg: 'Checking server verification endpoint…'});
    try {
      const data = await verifyLicenseCode(cleaned);
      if (data.valid) {
        onActivatePreviewLicense(`${cleaned.slice(0, 9)}••••${cleaned.slice(-4)}`);
        setStatus({
          kind: 'ok',
          msg: `Verified server-side (${data.plan ?? 'Premium'}). Advertising disabled.`,
        });
        return;
      }
      setStatus({kind: 'err', msg: data.error ?? 'License code could not be verified.'});
    } catch (err) {
      setStatus({
        kind: 'err',
        msg:
          err instanceof ApiClientError
            ? err.message
            : 'Could not reach the license verification API.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">Get Ads Free</h1>
        <p className="mt-1 text-sm text-slate-400">
          Simple freemium access with no mandatory Pro-member account registration.
        </p>
      </div>

      {/* Plan comparison */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="gp-panel rounded-xl p-6">
          <p className="text-xs font-medium text-slate-400">For everyday match followers</p>
          <h2 className="mt-1 text-xl font-semibold text-white">Free Tier</h2>
          <p className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">₦0</p>
          <ul className="mt-5 space-y-2.5 text-sm text-slate-300">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>Basic predictions &amp; Simple Mode explanations</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>Interactive terminology glossary &amp; onboarding</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>Advertising supported + voluntary rewarded unlocks</span>
            </li>
          </ul>
          <button
            type="button"
            onClick={onOpenRewardModal}
            className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#101933] px-4 py-2.5 text-xs font-medium text-slate-100 hover:bg-[#152140] cursor-pointer"
          >
            <PlayCircle className="h-4 w-4 text-violet-300" aria-hidden="true" />
            <span>Preview voluntary rewarded unlock (30 min)</span>
          </button>
        </div>

        <div className="gp-panel-purple rounded-xl p-6">
          <p className="text-xs font-medium text-violet-300">For ad-free focused analysts</p>
          <h2 className="mt-1 text-xl font-semibold text-white">Premium (License Code)</h2>
          <p className="mt-2 text-sm text-slate-300">
            Online checkout remains paused until billing integration is enabled.
          </p>
          <ul className="mt-5 space-y-2.5 text-sm text-slate-200">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>Completely advertisement-free experience</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>No mandatory login — activate via unique <span className="font-mono">GP-</span> license code</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>Entitlement verified strictly server-side via Cloudflare D1</span>
            </li>
          </ul>
          <p className="mt-6 rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 px-3.5 py-2.5 text-xs text-slate-400">
            Administrators can issue active license codes inside the protected Admin Console.
          </p>
        </div>
      </div>

      {/* License Code Activation Form */}
      <section className="gp-panel rounded-xl p-6">
        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
          <KeyRound className="h-4 w-4 text-blue-400" aria-hidden="true" />
          <span>Activate License Code</span>
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Enter your unique Good Predictor license code beginning with <span className="font-mono">GP-</span>.
          Verification is sent strictly to <span className="font-mono">POST /api/license/verify</span>.
        </p>

        <form onSubmit={handleVerify} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="GP-XXXX-XXXX-XXXX"
            className="flex-1 rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-4 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            aria-label="Good Predictor license code"
          />
          <button
            type="submit"
            disabled={status.kind === 'checking'}
            className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-60 cursor-pointer whitespace-nowrap"
          >
            {status.kind === 'checking' ? 'Verifying…' : 'Verify Code'}
          </button>
        </form>

        {status.msg && (
          <p
            className={`mt-3 text-xs ${
              status.kind === 'ok'
                ? 'text-emerald-400'
                : status.kind === 'err'
                  ? 'text-amber-300'
                  : 'text-slate-400'
            }`}
          >
            {status.msg}
          </p>
        )}

        {entitlement.tier === 'premium' && (
          <p className="mt-3 flex items-center gap-1.5 text-xs text-emerald-400">
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>Active license: {entitlement.licenseHint}</span>
          </p>
        )}
      </section>
    </div>
  );
}

type AdminTab = 'providers' | 'monitor' | 'plans' | 'ads' | 'entitlements' | 'ai';

function parseLeagueIdsInput(raw: string): number[] {
  return raw
    .split(/[\s,;]+/)
    .map((s) => Number.parseInt(s.trim(), 10))
    .filter((n) => Number.isInteger(n) && n > 0)
    .slice(0, 10);
}

function formatSyncSummary(res: AdminSyncResponse): string {
  if (res.skipped) {
    return `Sync skipped (${res.reason ?? 'disabled'}). No external requests were sent.`;
  }
  if (res.action === 'predictions') {
    const skipped = res.skippedInsufficientData ?? 0;
    return `Generated ${res.predictionsGenerated ?? 0} predictions${
      skipped > 0 ? ` (${skipped} skipped — teams need synced standings/match stats first)` : ''
    }.`;
  }
  if (res.action === 'settle') {
    return `Settled ${res.fixturesSettled ?? 0} finished fixtures (pruned ${res.prunedCacheRows ?? 0} cache rows).`;
  }
  const count =
    res.competitionsSynced ?? res.teamsSynced ?? res.fixturesSynced ?? res.oddsSynced ?? 0;
  if (res.empty && res.ok) {
    return `Provider responded with HTTP 200, but 0 matching records were returned for this query.`;
  }
  return `Completed ${res.action}: ${count} record${count === 1 ? '' : 's'} processed.`;
}

export function AdminConsolePage() {
  // Bearer token kept strictly in React memory — never stored in localStorage/sessionStorage or logged.
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [adminUsername, setAdminUsername] = useState<string>('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [tab, setTab] = useState<AdminTab>('providers');
  const [loading, setLoading] = useState(false);
  const [dashboardLoading, setDashboardLoading] = useState(false);
  const [dashboardError, setDashboardError] = useState('');

  // Overview, Providers & Logs state (loaded read-only from D1 — zero automatic API-Football calls!)
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [providersData, setProvidersData] = useState<AdminProvidersResponse | null>(null);
  const [dailyLimitDraft, setDailyLimitDraft] = useState<string>('100');
  const [providerSaving, setProviderSaving] = useState(false);
  const [providerSaveMsg, setProviderSaveMsg] = useState<{ok: boolean; text: string} | null>(null);

  // Manual sync controls state
  const [leagueIdsInput, setLeagueIdsInput] = useState('39');
  const [seasonInput, setSeasonInput] = useState(String(new Date().getUTCFullYear()));
  const [dateInput, setDateInput] = useState(new Date().toISOString().slice(0, 10));
  const [syncBusy, setSyncBusy] = useState<AdminSyncAction | null>(null);
  const [syncFeedback, setSyncFeedback] = useState<{
    kind: 'ok' | 'empty' | 'warn' | 'err';
    text: string;
    retryAfterUtc?: string | null;
  } | null>(null);

  // License issuer state
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [maxDevices, setMaxDevices] = useState(2);
  const [issuedCode, setIssuedCode] = useState<{code: string; hint: string} | null>(null);
  const [licenseError, setLicenseError] = useState('');
  const [issuingLicense, setIssuingLicense] = useState(false);

  // Optional AI config state (default DISABLED)
  const [aiCfg, setAiCfg] = useState<AdminAIConfig>({
    enabled: false,
    provider: 'disabled',
    model: 'gemini-helium',
    dailyLimit: 250,
    perClientMinuteLimit: 10,
  });
  const [aiUsage, setAiUsage] = useState<AdminAIUsage | null>(null);
  const [aiSaveMsg, setAiSaveMsg] = useState('');

  const apiBaseLabel = resolveApiBaseUrl() || 'same-origin';

  const clearSession = useCallback((message?: string) => {
    setAdminToken(null);
    setAdminUsername('');
    setOverview(null);
    setProvidersData(null);
    setAiUsage(null);
    setIssuedCode(null);
    if (message) setAuthError(message);
  }, []);

  const handleProtectedError = useCallback(
    (err: unknown, fallbackMessage: string): string => {
      if (err instanceof ApiClientError && err.status === 401) {
        clearSession('Your admin session expired or is invalid. Please sign in again.');
        return 'Session expired.';
      }
      if (err instanceof ApiClientError) return err.message;
      return fallbackMessage;
    },
    [clearSession]
  );

  // Loads read-only D1 metadata ONLY — never calls external API-Football endpoints.
  const loadDashboard = useCallback(
    async (token: string) => {
      setDashboardLoading(true);
      setDashboardError('');
      const [overviewRes, providersRes, aiCfgRes, aiUsageRes] = await Promise.allSettled([
        adminGetOverview(token),
        adminGetProviders(token),
        adminGetAiConfig(token),
        adminGetAiUsage(token),
      ]);

      const errors: string[] = [];

      if (overviewRes.status === 'fulfilled') {
        setOverview(overviewRes.value);
        if (overviewRes.value.plans.length > 0) {
          setSelectedPlanId((prev) => prev || overviewRes.value.plans[0].id);
        }
      } else {
        const msg = handleProtectedError(overviewRes.reason, 'Failed to load admin overview.');
        if (msg === 'Session expired.') {
          setDashboardLoading(false);
          return;
        }
        errors.push(msg);
      }

      if (providersRes.status === 'fulfilled') {
        setProvidersData(providersRes.value);
        if (providersRes.value.apiFootballStatus) {
          setDailyLimitDraft(String(providersRes.value.apiFootballStatus.dailyLimit));
        }
      } else {
        const msg = handleProtectedError(providersRes.reason, 'Failed to load provider status.');
        if (msg === 'Session expired.') {
          setDashboardLoading(false);
          return;
        }
        errors.push(msg);
      }

      if (aiCfgRes.status === 'fulfilled') {
        setAiCfg(aiCfgRes.value);
      }
      if (aiUsageRes.status === 'fulfilled') {
        setAiUsage(aiUsageRes.value);
      }

      if (errors.length > 0) {
        setDashboardError(errors.join(' '));
      }
      setDashboardLoading(false);
    },
    [handleProtectedError]
  );

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setLoading(true);
    try {
      const data = await adminLogin(username.trim(), password);
      setAdminToken(data.token);
      setAdminUsername(data.username);
      setPassword('');
      void loadDashboard(data.token);
    } catch (err) {
      if (err instanceof ApiClientError) {
        if (err.code === 'NON_JSON') {
          setAuthError(
            `Received HTML instead of JSON from ${apiBaseLabel}/api/admin/login. Verify the Cloudflare Worker URL and CORS configuration.`
          );
        } else if (err.status === 401) {
          setAuthError('Invalid username or password.');
        } else if (err.status === 503) {
          setAuthError('Server signing secret (TOKEN_SIGNING_SECRET) is not configured in Cloudflare.');
        } else {
          setAuthError(err.message);
        }
      } else {
        setAuthError('Cannot reach the Worker authentication endpoint.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleToggleProvider = async (nextEnabled: boolean) => {
    if (!adminToken) return;
    setProviderSaving(true);
    setProviderSaveMsg(null);
    try {
      await adminUpdateApiFootball(adminToken, {enabled: nextEnabled});
      setProviderSaveMsg({
        ok: true,
        text: `API-Football ${nextEnabled ? 'enabled' : 'disabled'}.`,
      });
      await loadDashboard(adminToken);
    } catch (err) {
      setProviderSaveMsg({
        ok: false,
        text: handleProtectedError(err, 'Failed to update provider status.'),
      });
    } finally {
      setProviderSaving(false);
    }
  };

  const handleSaveDailyLimit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    const parsedLimit = Number.parseInt(dailyLimitDraft, 10);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100_000) {
      setProviderSaveMsg({ok: false, text: 'Enter a valid daily limit between 1 and 100,000.'});
      return;
    }
    setProviderSaving(true);
    setProviderSaveMsg(null);
    try {
      await adminUpdateApiFootball(adminToken, {freeTierDailyLimit: parsedLimit});
      setProviderSaveMsg({ok: true, text: `Daily limit updated to ${parsedLimit} requests/day.`});
      await loadDashboard(adminToken);
    } catch (err) {
      setProviderSaveMsg({
        ok: false,
        text: handleProtectedError(err, 'Failed to update daily limit.'),
      });
    } finally {
      setProviderSaving(false);
    }
  };

  const handleRunSync = async (action: AdminSyncAction) => {
    if (!adminToken) return;
    const leagueIds = parseLeagueIdsInput(leagueIdsInput);
    const season = Number.parseInt(seasonInput, 10);
    const payload: {
      action: AdminSyncAction;
      leagueIds?: number[];
      season?: number;
      date?: string;
    } = {action};

    if (action === 'competitions' || action === 'teams' || action === 'standings' || action === 'fixtures') {
      if (leagueIds.length > 0) payload.leagueIds = leagueIds;
    }
    if (action === 'teams' || action === 'standings') {
      if (Number.isInteger(season) && season >= 2000 && season <= 2100) payload.season = season;
    }
    if (action === 'fixtures' || action === 'odds') {
      if (dateInput.trim()) payload.date = dateInput.trim();
    }

    setSyncBusy(action);
    setSyncFeedback(null);
    try {
      const res = await adminRunSync(adminToken, payload);
      setSyncFeedback({
        kind: res.skipped ? 'warn' : res.empty ? 'empty' : 'ok',
        text: formatSyncSummary(res),
      });
      await loadDashboard(adminToken);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 429) {
        setSyncFeedback({
          kind: 'warn',
          text: err.message || 'API-Football rate limit or daily quota reached. Cooldown active.',
          retryAfterUtc: err.retryAfterUtc,
        });
        await loadDashboard(adminToken);
      } else {
        setSyncFeedback({
          kind: 'err',
          text: handleProtectedError(err, `Sync action '${action}' failed.`),
        });
      }
    } finally {
      setSyncBusy(null);
    }
  };

  const handleIssueLicense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken || !selectedPlanId) return;
    setIssuingLicense(true);
    setLicenseError('');
    setIssuedCode(null);
    try {
      const res = await adminIssueLicense(adminToken, {planId: selectedPlanId, maxDevices});
      setIssuedCode(res);
      await loadDashboard(adminToken);
    } catch (err) {
      setLicenseError(handleProtectedError(err, 'Failed to issue license code.'));
    } finally {
      setIssuingLicense(false);
    }
  };

  const handleSaveAI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setAiSaveMsg('');
    try {
      const updated = await adminSaveAiConfig(adminToken, aiCfg);
      setAiCfg(updated);
      setAiSaveMsg('AI settings saved server-side.');
    } catch (err) {
      setAiSaveMsg(handleProtectedError(err, 'Failed to update AI settings.'));
    }
  };

  if (!adminToken) {
    return (
      <div className="mx-auto max-w-lg space-y-6 py-4">
        <div className="gp-panel rounded-xl p-6 sm:p-8">
          <Lock className="h-6 w-6 text-violet-400" aria-hidden="true" />
          <h1 className="mt-3 text-2xl font-semibold text-white">Protected Admin Console</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            All administrator routes verify short-lived HMAC-signed bearer tokens backed by PBKDF2
            credentials in Cloudflare D1. Tokens are held in memory only for this session.
          </p>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <label className="block text-xs text-slate-300">
              <span>Admin username</span>
              <input
                type="text"
                required
                autoComplete="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3.5 py-2.5 text-sm text-white focus:border-violet-500 focus:outline-none"
              />
            </label>
            <label className="block text-xs text-slate-300">
              <span>Password</span>
              <input
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3.5 py-2.5 text-sm text-white focus:border-violet-500 focus:outline-none"
              />
            </label>

            {authError && (
              <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
                {authError}
              </p>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-violet-500 disabled:opacity-60 cursor-pointer"
            >
              {loading ? 'Signing in…' : 'Sign in via Cloudflare Worker'}
            </button>
          </form>

          <div className="mt-6 border-t border-slate-800 pt-4 text-xs text-slate-400">
            <p className="font-medium text-slate-300">Worker endpoint target</p>
            <p className="mt-1 font-mono text-[11px] text-slate-300 break-all">{apiBaseLabel}</p>
          </div>
        </div>
      </div>
    );
  }

  const afStatus = providersData?.apiFootballStatus ?? null;
  const counts = overview?.counts ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Administration</h1>
          <p className="mt-1 text-xs text-emerald-400">
            Signed in as {adminUsername || 'admin'} · In-memory session active
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={dashboardLoading}
            onClick={() => void loadDashboard(adminToken)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#087BFF]/30 bg-[#0A1533] px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-[#00D9FF]/60 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${dashboardLoading ? 'animate-spin' : ''}`} />
            <span>{dashboardLoading ? 'Refreshing…' : 'Refresh status'}</span>
          </button>
          <button
            type="button"
            onClick={() => clearSession()}
            className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </div>

      {dashboardError && (
        <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-3.5 text-xs text-amber-200">
          {dashboardError}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {(
          [
            {id: 'providers', label: 'Data Providers & Sync'},
            {id: 'monitor', label: 'Monitoring & Logs'},
            {id: 'plans', label: 'Subscription Plans'},
            {id: 'ads', label: 'Advertising'},
            {id: 'entitlements', label: 'Entitlements & Licenses'},
            {id: 'ai', label: 'AI Assistant'},
          ] as Array<{id: AdminTab; label: string}>
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium cursor-pointer ${
              tab === t.id
                ? 'bg-[#852BFF] text-[#F5F7FF]'
                : 'border border-slate-800 bg-[#0B1224] text-slate-300 hover:bg-[#101933]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'providers' && (
        <div className="space-y-4">
          {afStatus?.rateLimited && (
            <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-100">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <div>
                <p className="font-semibold text-amber-200">
                  API-Football {afStatus.rateLimitType === 'daily' ? 'Daily Quota' : 'Per-Minute Rate Limit'} Cooldown Active
                </p>
                <p className="mt-1 text-amber-100/90">
                  Sync calls are paused automatically to protect your free-tier allowance
                  {afStatus.retryAfterUtc ? ` until ${afStatus.retryAfterUtc}` : ''}.
                </p>
                {afStatus.lastError && (
                  <p className="mt-1 font-mono text-[11px] text-amber-200/80">
                    {afStatus.lastError}
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Status summary cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div className="gp-panel rounded-xl p-4">
              <p className="text-xs text-slate-400">API-Football status</p>
              <p
                className={`mt-2 text-lg font-semibold ${
                  afStatus?.enabled ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {afStatus ? (afStatus.enabled ? 'Enabled' : 'Disabled') : 'Loading…'}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Secret key:{' '}
                <span className="font-mono text-slate-200">
                  {providersData?.apiKeyConfigured ? 'configured' : 'missing'}
                </span>
              </p>
            </div>

            <div className="gp-panel rounded-xl p-4">
              <p className="text-xs text-slate-400">Requests used today (UTC)</p>
              <p className="mt-2 font-mono text-lg font-semibold text-white tabular-nums">
                {afStatus ? `${afStatus.requestsUsedToday} / ${afStatus.dailyLimit}` : '—'}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Date: {providersData?.dateUtc ?? '—'}
              </p>
            </div>

            <div className="gp-panel rounded-xl p-4">
              <p className="text-xs text-slate-400">Last successful sync</p>
              <p className="mt-2 font-mono text-xs text-slate-200 break-all">
                {afStatus?.lastSuccessSyncAt ?? 'None recorded yet'}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                Last endpoint: {afStatus?.lastEndpoint ?? '—'} (HTTP {afStatus?.lastStatusCode ?? '—'})
              </p>
            </div>

            <div className="gp-panel rounded-xl p-4">
              <p className="text-xs text-slate-400">Last error / notice</p>
              <p className="mt-2 text-xs text-slate-200 break-words">
                {afStatus?.lastError ?? 'No recent errors'}
              </p>
            </div>
          </div>

          {/* Provider configuration controls */}
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <section className="gp-panel rounded-xl p-5 space-y-4">
              <h2 className="text-base font-semibold text-white">Provider Configuration</h2>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3.5">
                <div>
                  <p className="text-xs font-medium text-white">API-Football v3 Synchronization</p>
                  <p className="text-[11px] text-slate-400">
                    Uses server-side <span className="font-mono">DATA_PROVIDER_API_KEY</span> only.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={providerSaving || !afStatus}
                  onClick={() => void handleToggleProvider(!afStatus?.enabled)}
                  className={`rounded-lg px-3.5 py-1.5 text-xs font-medium cursor-pointer disabled:opacity-50 ${
                    afStatus?.enabled
                      ? 'border border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                      : 'bg-emerald-600 text-white hover:bg-emerald-500'
                  }`}
                >
                  {afStatus?.enabled ? 'Disable Provider' : 'Enable Provider'}
                </button>
              </div>

              <form onSubmit={handleSaveDailyLimit} className="flex flex-col gap-3 sm:flex-row sm:items-end">
                <label className="flex-1 text-xs text-slate-300">
                  <span>Daily request allowance</span>
                  <input
                    type="number"
                    min={1}
                    max={100000}
                    value={dailyLimitDraft}
                    onChange={(e) => setDailyLimitDraft(e.target.value)}
                    className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 font-mono text-xs text-white"
                  />
                </label>
                <button
                  type="submit"
                  disabled={providerSaving}
                  className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                >
                  Save limit
                </button>
              </form>

              {providerSaveMsg && (
                <p
                  className={`text-xs ${
                    providerSaveMsg.ok ? 'text-emerald-400' : 'text-amber-300'
                  }`}
                >
                  {providerSaveMsg.text}
                </p>
              )}
            </section>

            {/* Manual sync controls */}
            <section className="gp-panel rounded-xl p-5 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-white">Manual Sync Controls</h2>
                <p className="mt-1 text-xs text-slate-400">
                  Run one step at a time to stay comfortably inside API-Football free-tier per-minute
                  and daily quotas. Nothing auto-runs when opening this dashboard.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <label className="text-xs text-slate-300">
                  <span>League IDs</span>
                  <input
                    type="text"
                    value={leagueIdsInput}
                    onChange={(e) => setLeagueIdsInput(e.target.value)}
                    placeholder="39, 140"
                    className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 font-mono text-xs text-white"
                  />
                </label>
                <label className="text-xs text-slate-300">
                  <span>Season</span>
                  <input
                    type="number"
                    min={2000}
                    max={2100}
                    value={seasonInput}
                    onChange={(e) => setSeasonInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 font-mono text-xs text-white"
                  />
                </label>
                <label className="text-xs text-slate-300">
                  <span>Date (UTC)</span>
                  <input
                    type="date"
                    value={dateInput}
                    onChange={(e) => setDateInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 font-mono text-xs text-white"
                  />
                </label>
              </div>

              <div className="flex flex-wrap gap-2">
                {(
                  [
                    {action: 'competitions', label: '1. Sync Competitions'},
                    {action: 'standings', label: '2. Sync Standings'},
                    {action: 'teams', label: 'Sync Teams'},
                    {action: 'fixtures', label: '3. Sync Fixtures'},
                    {action: 'odds', label: '4. Sync Odds'},
                    {action: 'predictions', label: '5. Generate Predictions'},
                    {action: 'settle', label: '6. Settle Results'},
                  ] as Array<{action: AdminSyncAction; label: string}>
                ).map((btn) => (
                  <button
                    key={btn.action}
                    type="button"
                    disabled={syncBusy !== null}
                    onClick={() => void handleRunSync(btn.action)}
                    className="rounded-lg border border-[#087BFF]/30 bg-[#0A1533] px-3 py-2 text-xs font-medium text-slate-100 transition-colors hover:border-[#00D9FF]/60 hover:bg-[#0D1B3F] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                  >
                    {syncBusy === btn.action ? 'Running…' : btn.label}
                  </button>
                ))}
              </div>

              {syncFeedback && (
                <div
                  className={`rounded-lg border p-3 text-xs ${
                    syncFeedback.kind === 'ok'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : syncFeedback.kind === 'empty'
                        ? 'border-[#087BFF]/35 bg-[#087BFF]/10 text-sky-200'
                        : syncFeedback.kind === 'warn'
                          ? 'border-amber-500/35 bg-amber-500/10 text-amber-200'
                          : 'border-red-500/35 bg-red-500/10 text-red-200'
                  }`}
                >
                  <p>{syncFeedback.text}</p>
                  {syncFeedback.retryAfterUtc && (
                    <p className="mt-1 font-mono text-[11px]">
                      Retry after: {syncFeedback.retryAfterUtc}
                    </p>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      )}

      {tab === 'monitor' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {[
              {label: 'Competitions', value: counts?.competitions},
              {label: 'Teams', value: counts?.teams},
              {label: 'Fixtures', value: counts?.fixtures},
              {label: 'Predictions', value: counts?.predictions},
              {label: 'Results (FT)', value: counts?.results},
              {label: 'Evaluations', value: counts?.evaluations},
            ].map((item) => (
              <div key={item.label} className="gp-panel rounded-xl p-4">
                <p className="flex items-center gap-1.5 text-[11px] text-slate-400">
                  <Database className="h-3 w-3 text-[#00D9FF]" aria-hidden="true" />
                  <span>{item.label}</span>
                </p>
                <p className="mt-2 font-mono text-xl font-semibold text-white tabular-nums">
                  {item.value ?? '—'}
                </p>
              </div>
            ))}
          </div>

          <section className="gp-panel rounded-xl p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-white">Recent System Logs</h2>
              <span className="text-xs text-slate-400">
                Latest {overview?.logs.length ?? 0} entries from D1
              </span>
            </div>

            {!overview || overview.logs.length === 0 ? (
              <p className="mt-4 text-xs text-slate-400">No system logs recorded yet.</p>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full min-w-[600px] text-left text-xs">
                  <thead className="border-b border-[#087BFF]/20 text-[11px] text-slate-400">
                    <tr>
                      <th className="py-2 pr-3 font-medium">Time (UTC)</th>
                      <th className="py-2 pr-3 font-medium">Level</th>
                      <th className="py-2 pr-3 font-medium">Source</th>
                      <th className="py-2 font-medium">Message</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {overview.logs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 pr-3 font-mono text-[11px] text-slate-400 whitespace-nowrap">
                          {log.created_at}
                        </td>
                        <td
                          className={`py-2 pr-3 font-mono text-[11px] font-medium whitespace-nowrap ${
                            log.level === 'ERROR'
                              ? 'text-red-400'
                              : log.level === 'WARN'
                                ? 'text-amber-300'
                                : 'text-emerald-400'
                          }`}
                        >
                          {log.level}
                        </td>
                        <td className="py-2 pr-3 font-mono text-[11px] text-slate-300 whitespace-nowrap">
                          {log.source}
                        </td>
                        <td className="py-2 text-slate-200 break-words">{log.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {tab === 'plans' && (
        <section className="gp-panel rounded-xl p-6">
          <h2 className="text-base font-semibold text-white">Subscription Plans (D1)</h2>
          {!overview || overview.plans.length === 0 ? (
            <p className="mt-3 text-xs text-slate-400">No subscription plans found in D1.</p>
          ) : (
            <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
              {overview.plans.map((p) => (
                <div
                  key={p.id}
                  className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-4 text-xs"
                >
                  <p className="text-sm font-semibold text-white">{p.name}</p>
                  <p className="mt-1 font-mono text-[11px] text-slate-400">
                    ID: {p.id} · {p.duration_days} days
                  </p>
                  <p className="mt-2 text-slate-300">
                    Ads-free: {p.ads_free === 1 ? 'Yes' : 'No'} · Advanced metrics:{' '}
                    {p.advanced_metrics_enabled === 1 ? 'Yes' : 'No'}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {tab === 'ads' && (
        <section className="gp-panel rounded-xl p-6">
          <h2 className="text-base font-semibold text-white">Advertising Configuration (D1)</h2>
          {overview?.adConfig ? (
            <dl className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
              {Object.entries(overview.adConfig).map(([k, v]) => (
                <div
                  key={k}
                  className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3"
                >
                  <dt className="font-mono text-[11px] text-slate-400">{k}</dt>
                  <dd className="mt-1 text-slate-100">{String(v ?? '—')}</dd>
                </div>
              ))}
            </dl>
          ) : (
            <p className="mt-3 text-xs text-slate-400">
              No <span className="font-mono">ad_config</span> record loaded.
            </p>
          )}
        </section>
      )}

      {tab === 'entitlements' && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="gp-panel rounded-xl p-6">
            <h2 className="text-base font-semibold text-white">Active Licenses</h2>
            <p className="mt-2 font-mono text-3xl font-semibold text-white tabular-nums">
              {overview?.activeLicenses ?? '—'}
            </p>
            <p className="mt-1 text-xs text-slate-400">
              Stored hashed in Cloudflare D1 (<span className="font-mono">license_codes</span>).
            </p>
          </section>

          <form onSubmit={handleIssueLicense} className="gp-panel rounded-xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-white">Issue New License Code</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="text-xs text-slate-300">
                <span>Plan</span>
                <select
                  value={selectedPlanId}
                  onChange={(e) => setSelectedPlanId(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 text-xs text-white"
                >
                  {(overview?.plans ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.duration_days}d)
                    </option>
                  ))}
                </select>
              </label>
              <label className="text-xs text-slate-300">
                <span>Max devices</span>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={maxDevices}
                  onChange={(e) => setMaxDevices(Number(e.target.value))}
                  className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 font-mono text-xs text-white"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={issuingLicense || !selectedPlanId}
              className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 disabled:opacity-50 cursor-pointer"
            >
              {issuingLicense ? 'Generating…' : 'Generate GP- License Code'}
            </button>
            {licenseError && <p className="text-xs text-amber-300">{licenseError}</p>}
            {issuedCode && (
              <div className="rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-3 text-xs text-emerald-100">
                <p className="font-medium">Save this code now — it is only shown once:</p>
                <p className="mt-1.5 font-mono text-sm font-semibold text-white">
                  {issuedCode.code}
                </p>
              </div>
            )}
          </form>
        </div>
      )}

      {tab === 'ai' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <form onSubmit={handleSaveAI} className="space-y-4 gp-panel rounded-xl p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">Optional AI Provider Settings</h2>
              <label className="inline-flex items-center gap-2 text-xs text-slate-200">
                <input
                  type="checkbox"
                  checked={aiCfg.enabled}
                  onChange={(e) => setAiCfg((prev) => ({...prev, enabled: e.target.checked}))}
                  className="accent-violet-500"
                />
                <span>Enabled</span>
              </label>
            </div>

            <label className="block text-xs text-slate-300">
              <span>Provider</span>
              <select
                value={aiCfg.provider}
                onChange={(e) => {
                  const provider = e.target.value as AdminAIConfig['provider'];
                  const defaultModel =
                    provider === 'cloudflare-workers-ai'
                      ? '@cf/meta/llama-3.1-8b-instruct'
                      : provider === 'openrouter'
                        ? 'meta-llama/llama-3.1-8b-instruct:free'
                        : 'gemini-helium';
                  setAiCfg((prev) => ({...prev, provider, model: defaultModel}));
                }}
                className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 text-sm text-white"
              >
                <option value="disabled">Disabled (default)</option>
                <option value="cloudflare-workers-ai">Cloudflare Workers AI (binding)</option>
                <option value="gemini">Google Gemini API</option>
                <option value="openrouter">OpenRouter</option>
              </select>
            </label>

            <label className="block text-xs text-slate-300">
              <span>Model identifier</span>
              <input
                type="text"
                value={aiCfg.model}
                onChange={(e) => setAiCfg((prev) => ({...prev, model: e.target.value}))}
                className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 font-mono text-xs text-white"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs text-slate-300">
                <span>Daily request limit</span>
                <input
                  type="number"
                  min={0}
                  max={50000}
                  value={aiCfg.dailyLimit}
                  onChange={(e) =>
                    setAiCfg((prev) => ({...prev, dailyLimit: Number(e.target.value)}))
                  }
                  className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 font-mono text-xs text-white"
                />
              </label>
              <label className="block text-xs text-slate-300">
                <span>Per-client / minute</span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={aiCfg.perClientMinuteLimit}
                  onChange={(e) =>
                    setAiCfg((prev) => ({
                      ...prev,
                      perClientMinuteLimit: Number(e.target.value),
                    }))
                  }
                  className="mt-1.5 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 font-mono text-xs text-white"
                />
              </label>
            </div>

            <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3.5 text-xs text-slate-400">
              <p className="font-medium text-slate-200">
                Credentials are managed via Cloudflare Worker secrets only:
              </p>
              <ul className="mt-2 space-y-1 font-mono text-[11px]">
                <li>
                  • Workers AI binding (env.AI):{' '}
                  {aiCfg.secretsConfigured?.cloudflareWorkersAI ? 'configured' : 'not bound'}
                </li>
                <li>
                  • GEMINI_API_KEY: {aiCfg.secretsConfigured?.gemini ? 'configured' : 'not set'}
                </li>
                <li>
                  • OPENROUTER_API_KEY:{' '}
                  {aiCfg.secretsConfigured?.openrouter ? 'configured' : 'not set'}
                </li>
              </ul>
            </div>

            {aiSaveMsg && <p className="text-xs text-emerald-400">{aiSaveMsg}</p>}

            <button
              type="submit"
              className="rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white hover:bg-violet-500 cursor-pointer"
            >
              Save AI configuration
            </button>
          </form>

          <div className="space-y-4 gp-panel rounded-xl p-6">
            <h2 className="text-base font-semibold text-white">Daily Usage &amp; Safeguards</h2>
            {aiUsage ? (
              <dl className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
                  <dt className="font-sans text-slate-400">Total requests ({aiUsage.dateUtc})</dt>
                  <dd className="mt-1 text-lg text-white">{aiUsage.totalRequests}</dd>
                </div>
                <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
                  <dt className="font-sans text-slate-400">AI responses succeeded</dt>
                  <dd className="mt-1 text-lg text-emerald-400">{aiUsage.aiCallsSucceeded}</dd>
                </div>
                <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
                  <dt className="font-sans text-slate-400">Cache hits</dt>
                  <dd className="mt-1 text-lg text-blue-300">{aiUsage.cacheHits}</dd>
                </div>
                <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
                  <dt className="font-sans text-slate-400">Deterministic fallbacks</dt>
                  <dd className="mt-1 text-lg text-slate-200">{aiUsage.fallbackCount}</dd>
                </div>
                <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
                  <dt className="font-sans text-slate-400">Safeguard rejections</dt>
                  <dd className="mt-1 text-lg text-amber-300">{aiUsage.safeguardRejections}</dd>
                </div>
                <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
                  <dt className="font-sans text-slate-400">Rate limited</dt>
                  <dd className="mt-1 text-lg text-red-400">{aiUsage.rateLimitedCount}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-xs text-slate-400">
                Daily usage metrics load from <span className="font-mono">/api/admin/ai-usage</span>.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
