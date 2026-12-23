import {
  CheckCircle2,
  KeyRound,
  Lock,
  PlayCircle,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import {useState} from 'react';
import {PWAInstallButton} from '../components/PWAControls';
import {isValidLicenseCode} from '../engine/statistics';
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
        <section className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-6">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Sliders className="h-4 w-4 text-blue-400" aria-hidden="true" />
            <span>Experience Mode</span>
          </h2>
          <p className="mt-2 text-sm text-slate-400">
            Switch between beginner-friendly plain English summaries and full statistical telemetry
            at any time.
          </p>
          <div className="mt-4 inline-flex rounded-lg border border-slate-800 bg-[#060B18] p-1">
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
                mode === 'advanced' ? 'bg-violet-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              Advanced Mode
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-6">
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

        <section className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-6">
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

        <section className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-6">
          <h2 className="text-base font-semibold text-white">Install PWA</h2>
          <p className="mt-2 text-sm text-slate-400">
            Install WILL CUT on Android, iPhone, tablet, or desktop for standalone launch and offline
            asset caching.
          </p>
          <div className="mt-4 max-w-xs">
            <PWAInstallButton />
          </div>
        </section>
      </div>

      <section className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-6 text-xs text-slate-400">
        <p className="font-medium text-slate-200">Data Source &amp; Architecture Transparency</p>
        <p className="mt-1.5 leading-relaxed">
          Prediction Engine: deterministic Elo + Poisson + Dixon-Coles math (zero AI/Gemini API).
          Hosting target: Cloudflare Workers + Cloudflare D1 + Cron Triggers (₦0 free tier).
          Current dataset: clearly labelled Phase 1 preview fixtures until the original Python
          engine repository is connected in Phase 2.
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
        msg: 'Code format must be WILL-XXXX-XXXX-XXXX (letters/numbers).',
      });
      return;
    }

    setStatus({kind: 'checking', msg: 'Checking server verification endpoint…'});
    try {
      const res = await fetch('/api/license/verify', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({code: cleaned}),
      });
      if (res.ok) {
        const data = (await res.json()) as {valid?: boolean; plan?: string; error?: string};
        if (data.valid) {
          onActivatePreviewLicense(`${cleaned.slice(0, 9)}••••${cleaned.slice(-4)}`);
          setStatus({
            kind: 'ok',
            msg: `Verified server-side (${data.plan ?? 'Premium'}). Advertising disabled.`,
          });
          return;
        }
        setStatus({kind: 'err', msg: data.error ?? 'License code could not be verified.'});
        return;
      }
      setStatus({
        kind: 'err',
        msg: 'Server verification endpoint returned an error. Deploy Cloudflare Worker + D1 in Phase 2 to validate live codes.',
      });
    } catch {
      setStatus({
        kind: 'err',
        msg: 'Format valid, but the Cloudflare Worker verification API (/api/license/verify) is not attached in this Phase 1 frontend preview. No unverified client-side Premium bypass is allowed.',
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
        <div className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-6">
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

        <div className="rounded-xl border border-violet-500/40 bg-[#0B1224] p-6">
          <p className="text-xs font-medium text-violet-300">For ad-free focused analysts</p>
          <h2 className="mt-1 text-xl font-semibold text-white">Premium (WILL- License)</h2>
          <p className="mt-2 text-sm text-slate-300">
            Payments disabled until Phase 2 checkout activation.
          </p>
          <ul className="mt-5 space-y-2.5 text-sm text-slate-200">
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>Completely advertisement-free experience</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>No mandatory login — activate via unique <span className="font-mono">WILL-</span> code</span>
            </li>
            <li className="flex items-start gap-2">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>Entitlement verified strictly server-side via Cloudflare D1</span>
            </li>
          </ul>
          <p className="mt-6 rounded-lg border border-slate-800 bg-[#060B18] px-3.5 py-2.5 text-xs text-slate-400">
            Billing gateway activation is intentionally paused in Phase 1.
          </p>
        </div>
      </div>

      {/* License Code Activation Form */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-6">
        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
          <KeyRound className="h-4 w-4 text-blue-400" aria-hidden="true" />
          <span>Activate License Code</span>
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Enter your unique license code beginning with <span className="font-mono">WILL-</span>.
          Verification is sent strictly to <span className="font-mono">POST /api/license/verify</span>.
        </p>

        <form onSubmit={handleVerify} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="WILL-XXXX-XXXX-XXXX"
            className="flex-1 rounded-lg border border-slate-700 bg-[#060B18] px-4 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            aria-label="WILL- license code"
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

export function AdminConsolePage() {
  const [adminToken, setAdminToken] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [tab, setTab] = useState<'plans' | 'ads' | 'entitlements' | 'providers' | 'ai' | 'monitor'>('plans');
  const [loading, setLoading] = useState(false);

  // Admin AI config state (default DISABLED; never accepts or stores raw API keys in frontend)
  const [aiCfg, setAiCfg] = useState<{
    enabled: boolean;
    provider: 'disabled' | 'cloudflare-workers-ai' | 'gemini' | 'openrouter';
    model: string;
    dailyLimit: number;
    perClientMinuteLimit: number;
    secretsConfigured?: {
      cloudflareWorkersAI: boolean;
      gemini: boolean;
      openrouter: boolean;
    };
  }>({
    enabled: false,
    provider: 'disabled',
    model: 'gemini-helium',
    dailyLimit: 250,
    perClientMinuteLimit: 10,
  });
  const [aiUsage, setAiUsage] = useState<{
    dateUtc: string;
    totalRequests: number;
    aiCallsSucceeded: number;
    cacheHits: number;
    fallbackCount: number;
    safeguardRejections: number;
    rateLimitedCount: number;
    dailyLimit: number;
  } | null>(null);
  const [aiSaveMsg, setAiSaveMsg] = useState('');

  const loadAdminAI = async (token: string) => {
    try {
      const [cfgRes, usageRes] = await Promise.all([
        fetch('/api/admin/ai-config', {headers: {authorization: `Bearer ${token}`}}),
        fetch('/api/admin/ai-usage', {headers: {authorization: `Bearer ${token}`}}),
      ]);
      if (cfgRes.ok) {
        setAiCfg(await cfgRes.json());
      }
      if (usageRes.ok) {
        setAiUsage(await usageRes.json());
      }
    } catch {
      // Leave defaults visible cleanly when backend isn't reachable
    }
  };

  const handleSaveAI = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!adminToken) return;
    setAiSaveMsg('');
    try {
      const res = await fetch('/api/admin/ai-config', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify(aiCfg),
      });
      if (res.ok) {
        setAiCfg(await res.json());
        setAiSaveMsg('AI settings saved server-side.');
      } else {
        setAiSaveMsg('Failed to update AI settings.');
      }
    } catch {
      setAiSaveMsg('Cannot reach /api/admin/ai-config.');
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setLoading(true);
    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({username, password}),
      });
      if (res.ok) {
        const data = (await res.json()) as {token: string};
        setAdminToken(data.token);
        void loadAdminAI(data.token);
      } else {
        const data = (await res.json().catch(() => ({}))) as {error?: string};
        setAuthError(
          data.error ??
            'Authentication failed. Admin login requires the deployed Cloudflare Worker + D1 admin_credentials table.'
        );
      }
    } catch {
      setAuthError(
        'Cannot reach /api/admin/login in this frontend-only Phase 1 preview. Deploy `workers/index.ts` with D1 to enable server-verified admin access.'
      );
    } finally {
      setLoading(false);
    }
  };

  if (!adminToken) {
    return (
      <div className="mx-auto max-w-lg space-y-6 py-4">
        <div className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-6 sm:p-8">
          <Lock className="h-6 w-6 text-violet-400" aria-hidden="true" />
          <h1 className="mt-3 text-2xl font-semibold text-white">Protected Admin Console</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            All administrator routes verify short-lived HMAC-signed bearer tokens backed by PBKDF2
            credentials in Cloudflare D1. No default or hardcoded admin password exists.
          </p>

          <form onSubmit={handleLogin} className="mt-6 space-y-4">
            <label className="block text-xs text-slate-300">
              <span>Admin username</span>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060B18] px-3.5 py-2.5 text-sm text-white focus:border-violet-500 focus:outline-none"
              />
            </label>
            <label className="block text-xs text-slate-300">
              <span>Password</span>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060B18] px-3.5 py-2.5 text-sm text-white focus:border-violet-500 focus:outline-none"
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
            <p className="font-medium text-slate-300">Phase 2 first-run setup</p>
            <p className="mt-1">
              Once deployed to Cloudflare Workers + D1, initialize your administrator account via{' '}
              <span className="font-mono text-slate-300">POST /api/admin/bootstrap</span> using your{' '}
              <span className="font-mono text-slate-300">ADMIN_BOOTSTRAP_SECRET</span>.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-white">Administration</h1>
          <p className="mt-1 text-xs text-emerald-400">Server-authenticated session active</p>
        </div>
        <button
          type="button"
          onClick={() => setAdminToken(null)}
          className="rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
        >
          Sign out
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        {[
          {id: 'plans', label: 'Subscription Plans'},
          {id: 'ads', label: 'Advertising'},
          {id: 'entitlements', label: 'Entitlements & Devices'},
          {id: 'providers', label: 'Data Providers'},
          {id: 'ai', label: 'AI Assistant'},
          {id: 'monitor', label: 'Predictions & Errors'},
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id as typeof tab)}
            className={`rounded-lg px-3.5 py-2 text-xs font-medium cursor-pointer ${
              tab === t.id
                ? 'bg-violet-600 text-white'
                : 'border border-slate-800 bg-[#0B1224] text-slate-300 hover:bg-[#101933]'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'ai' ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <form
            onSubmit={handleSaveAI}
            className="space-y-4 rounded-xl border border-slate-800/90 bg-[#0B1224] p-6"
          >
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
                  const provider = e.target.value as typeof aiCfg.provider;
                  const defaultModel =
                    provider === 'cloudflare-workers-ai'
                      ? '@cf/meta/llama-3.1-8b-instruct'
                      : provider === 'openrouter'
                        ? 'meta-llama/llama-3.1-8b-instruct:free'
                        : 'gemini-helium';
                  setAiCfg((prev) => ({...prev, provider, model: defaultModel}));
                }}
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060B18] px-3 py-2 text-sm text-white"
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
                className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060B18] px-3 py-2 font-mono text-xs text-white"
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
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060B18] px-3 py-2 font-mono text-xs text-white"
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
                  className="mt-1.5 w-full rounded-lg border border-slate-700 bg-[#060B18] px-3 py-2 font-mono text-xs text-white"
                />
              </label>
            </div>

            <div className="rounded-lg border border-slate-800 bg-[#060B18] p-3.5 text-xs text-slate-400">
              <p className="font-medium text-slate-200">Credentials are managed via Cloudflare Worker secrets only:</p>
              <ul className="mt-2 space-y-1 font-mono text-[11px]">
                <li>
                  • Workers AI binding (env.AI):{' '}
                  {aiCfg.secretsConfigured?.cloudflareWorkersAI ? 'configured' : 'not bound'}
                </li>
                <li>
                  • GEMINI_API_KEY:{' '}
                  {aiCfg.secretsConfigured?.gemini ? 'configured' : 'not set'}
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

          <div className="space-y-4 rounded-xl border border-slate-800/90 bg-[#0B1224] p-6">
            <h2 className="text-base font-semibold text-white">Daily Usage &amp; Safeguards</h2>
            {aiUsage ? (
              <dl className="grid grid-cols-2 gap-3 text-xs font-mono tabular-nums">
                <div className="rounded-lg border border-slate-800 bg-[#060B18] p-3">
                  <dt className="font-sans text-slate-400">Total requests ({aiUsage.dateUtc})</dt>
                  <dd className="mt-1 text-lg text-white">{aiUsage.totalRequests}</dd>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#060B18] p-3">
                  <dt className="font-sans text-slate-400">AI responses succeeded</dt>
                  <dd className="mt-1 text-lg text-emerald-400">{aiUsage.aiCallsSucceeded}</dd>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#060B18] p-3">
                  <dt className="font-sans text-slate-400">Cache hits</dt>
                  <dd className="mt-1 text-lg text-blue-300">{aiUsage.cacheHits}</dd>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#060B18] p-3">
                  <dt className="font-sans text-slate-400">Deterministic fallbacks</dt>
                  <dd className="mt-1 text-lg text-slate-200">{aiUsage.fallbackCount}</dd>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#060B18] p-3">
                  <dt className="font-sans text-slate-400">Safeguard rejections</dt>
                  <dd className="mt-1 text-lg text-amber-300">{aiUsage.safeguardRejections}</dd>
                </div>
                <div className="rounded-lg border border-slate-800 bg-[#060B18] p-3">
                  <dt className="font-sans text-slate-400">Rate limited</dt>
                  <dd className="mt-1 text-lg text-red-400">{aiUsage.rateLimitedCount}</dd>
                </div>
              </dl>
            ) : (
              <p className="text-xs text-slate-400">
                Daily usage metrics load from <span className="font-mono">/api/admin/ai-usage</span> once connected to Cloudflare D1.
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-6 text-sm text-slate-300">
          Connected to <span className="font-mono text-white">/api/admin/overview</span> for{' '}
          <strong className="text-white">{tab}</strong> management.
        </div>
      )}
    </div>
  );
}
