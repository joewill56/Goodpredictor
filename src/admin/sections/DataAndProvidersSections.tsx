import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {
  ApiClientError,
  adminFetchPublicData,
  adminGetCompetitions,
  adminGetOddsSnapshots,
  adminGetOddsSports,
  adminRemoveProvider,
  adminRunSync,
  adminSaveProvider,
  adminTestProvider,
  adminUpdateCompetition,
  adminUpdateProvider,
  type AdminOverviewResponse,
  type AdminProvidersResponse,
  type AdminSyncAction,
  type AdminSyncResponse,
  type FootballProviderId,
} from '../adminApiClient';
import {ConfirmDialog, StatusDot, formatAdminDate} from '../adminUtils';

// ---------- 1. OVERVIEW ----------

export function OverviewSection({
  overview,
  providers,
  onJump,
  onRefresh,
  loading,
}: {
  overview: AdminOverviewResponse | null;
  providers: AdminProvidersResponse | null;
  onJump: (section: string) => void;
  onRefresh: () => void;
  loading: boolean;
}) {
  const counts = overview?.counts ?? {
    competitions: 0,
    teams: 0,
    fixtures: 0,
    predictions: 0,
    evaluations: 0,
    results: 0,
    oddsSnapshots: 0,
  };

  const metrics = [
    {label: 'Competitions', value: counts.competitions, target: 'competitions'},
    {label: 'Teams', value: counts.teams, target: 'teams'},
    {label: 'Fixtures', value: counts.fixtures, target: 'fixtures'},
    {label: 'Bookmaker Odds Rows', value: counts.oddsSnapshots, target: 'fixtures'},
    {label: 'Predictions', value: counts.predictions, target: 'predictions'},
    {label: 'Settled Results', value: counts.results, target: 'predictions'},
    {label: 'Active Trusted Devices', value: overview?.activeDevices ?? 0, target: 'security'},
    {label: 'Published Plans', value: overview?.publishedPlans ?? 0, target: 'plans'},
    {label: 'Active Licences', value: overview?.activeLicenses ?? 0, target: 'licenses'},
    {label: 'Ad Error Events', value: overview?.adErrors ?? 0, target: 'advertising'},
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">Overview</h2>
          <p className="mt-1 text-sm text-slate-400">
            Live database counts, provider readiness, and security posture.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg border border-[#087BFF]/30 bg-[#0A1533] px-3.5 py-2 text-xs font-medium text-slate-100 hover:border-[#00D9FF]/50 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh data</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {metrics.map((m) => (
          <button
            key={m.label}
            type="button"
            onClick={() => onJump(m.target)}
            className="gp-panel rounded-xl p-4 text-left transition-colors hover:border-[#00D9FF]/40 cursor-pointer"
          >
            <p className="text-[11px] font-medium text-slate-400">{m.label}</p>
            <p className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
              {m.value}
            </p>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="gp-panel rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Database className="h-4 w-4 text-[#00D9FF]" aria-hidden="true" />
              <span>API-Football v3 (Primary Data)</span>
            </h3>
            <StatusDot
              ok={Boolean(providers?.apiFootballStatus?.enabled && providers?.apiKeyConfigured)}
              label={
                !providers?.apiKeyConfigured
                  ? 'Secret missing'
                  : providers?.apiFootballStatus?.enabled
                    ? 'Active'
                    : 'Disabled'
              }
            />
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Used today: <span className="font-mono text-slate-200">{providers?.apiFootballStatus?.requestsUsedToday ?? 0}</span> /{' '}
            <span className="font-mono text-slate-200">{providers?.apiFootballStatus?.dailyLimit ?? 100}</span>
            {' · '}Last sync: {formatAdminDate(providers?.apiFootballStatus?.lastSuccessSyncAt)}
          </p>
        </section>

        <section className="gp-panel rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
              <Activity className="h-4 w-4 text-[#852BFF]" aria-hidden="true" />
              <span>The Odds API v4 (Odds &amp; Events)</span>
            </h3>
            <StatusDot
              ok={Boolean(providers?.theOddsApiStatus?.enabled && providers?.theOddsApiKeyConfigured)}
              label={
                !providers?.theOddsApiKeyConfigured
                  ? 'Secret missing'
                  : providers?.theOddsApiStatus?.enabled
                    ? 'Active'
                    : 'Disabled'
              }
            />
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Used today: <span className="font-mono text-slate-200">{providers?.theOddsApiStatus?.requestsUsedToday ?? 0}</span> /{' '}
            <span className="font-mono text-slate-200">{providers?.theOddsApiStatus?.dailyLimit ?? 16}</span>
            {' · '}Discovered sports: <span className="font-mono text-slate-200">{providers?.discoveredOddsSportsCount ?? 0}</span>
          </p>
        </section>
      </div>
    </div>
  );
}

// ---------- 2. API PROVIDERS (API-Football + The Odds API + SSRF-safe Add/Remove) ----------

function SyncResultBanner({report}: {report: AdminSyncResponse | null}) {
  if (!report) return null;
  return (
    <div
      className={`rounded-xl border p-4 text-xs ${
        report.ok
          ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-200'
          : 'border-amber-500/35 bg-amber-950/30 text-amber-200'
      }`}
    >
      <div className="flex items-center gap-2 font-semibold">
        {report.ok ? (
          <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" />
        ) : (
          <AlertTriangle className="h-4 w-4 text-amber-400" aria-hidden="true" />
        )}
        <span>
          {report.providerId} · {report.action} — saved {report.recordsSaved ?? 0} / received{' '}
          {report.recordsReceived ?? 0} (requests: {report.requestsMade ?? 0})
        </span>
      </div>
      {report.details?.map((d, i) => (
        <p key={i} className="mt-1 text-slate-200">{d}</p>
      ))}
      {report.errors?.map((e, i) => (
        <p key={`e-${i}`} className="mt-1 text-amber-300">{e}</p>
      ))}
    </div>
  );
}

export function ProvidersSection({
  token,
  providers,
  onReload,
}: {
  token: string;
  providers: AdminProvidersResponse | null;
  onReload: () => Promise<void>;
}) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [report, setReport] = useState<AdminSyncResponse | null>(null);
  const [testMsg, setTestMsg] = useState<Record<string, string>>({});
  const [leagueIdsInput, setLeagueIdsInput] = useState('39, 140');
  const [sportKeysInput, setSportKeysInput] = useState('');
  const [seasonInput, setSeasonInput] = useState('');
  const [regionsInput, setRegionsInput] = useState('eu,uk');
  const [marketsInput, setMarketsInput] = useState('h2h,totals,spreads');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newProvider, setNewProvider] = useState<{
    id: string;
    name: string;
    adapterKey: FootballProviderId;
    endpointBase: string;
    secretName: string;
    freeTierDailyLimit: number;
  }>({
    id: '',
    name: '',
    adapterKey: 'the-odds-api',
    endpointBase: 'https://api.the-odds-api.com',
    secretName: 'THE_ODDS_API_KEY',
    freeTierDailyLimit: 16,
  });
  const [removeTarget, setRemoveTarget] = useState<{id: string; name: string} | null>(null);
  const [formMsg, setFormMsg] = useState<string | null>(null);
  const [oddsSports, setOddsSports] = useState<Array<{sport_key: string; title: string; active: number}>>([]);

  useEffect(() => {
    void adminGetOddsSports(token)
      .then((res) => setOddsSports(res.sports))
      .catch(() => undefined);
  }, [token, providers?.discoveredOddsSportsCount]);

  const runSync = async (provider: FootballProviderId, action: AdminSyncAction) => {
    setBusyAction(`${provider}:${action}`);
    setReport(null);
    try {
      const leagueIds = leagueIdsInput
        .split(/[\s,;]+/)
        .map((s) => Number.parseInt(s.trim(), 10))
        .filter((n) => Number.isInteger(n) && n > 0);
      const sportKeys = sportKeysInput
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const season = seasonInput.trim() ? Number.parseInt(seasonInput.trim(), 10) : undefined;
      const res = await adminRunSync(token, {
        provider,
        action,
        leagueIds: provider === 'api-football' ? leagueIds : undefined,
        sportKeys: provider === 'the-odds-api' ? sportKeys : undefined,
        season: provider === 'api-football' && season ? season : undefined,
        regions: provider === 'the-odds-api' ? regionsInput : undefined,
        markets: provider === 'the-odds-api' ? marketsInput : undefined,
      });
      setReport(res);
      await onReload();
    } catch (err) {
      if (err instanceof ApiClientError && err.payload && typeof err.payload === 'object') {
        setReport(err.payload as AdminSyncResponse);
      } else {
        setReport({
          action,
          providerId: provider,
          ok: false,
          errors: [err instanceof Error ? err.message : 'Sync failed.'],
        });
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleTest = async (providerId: string) => {
    setBusyAction(`test:${providerId}`);
    try {
      const res = await adminTestProvider(token, providerId);
      setTestMsg((prev) => ({
        ...prev,
        [providerId]: res.ok
          ? res.sportsCount !== undefined
            ? `OK · ${res.sportsCount} sports returned · credits remaining: ${res.requestsRemaining ?? 'n/a'}`
            : `OK · ${res.accountName ?? 'Account'} (${res.planName ?? 'plan'}) · ${res.requestsCurrent ?? 0}/${res.requestsLimitDay ?? '?'} used`
          : `Failed: ${res.errorMessage ?? 'Unable to connect.'}`,
      }));
    } catch (err) {
      setTestMsg((prev) => ({
        ...prev,
        [providerId]: err instanceof Error ? err.message : 'Test failed.',
      }));
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggle = async (providerId: string, enabled: boolean) => {
    setBusyAction(`toggle:${providerId}`);
    try {
      await adminUpdateProvider(token, providerId, {enabled});
      await onReload();
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveProvider = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormMsg(null);
    setBusyAction('save-provider');
    try {
      await adminSaveProvider(token, {...newProvider, enabled: false});
      setShowAddForm(false);
      setFormMsg('Provider saved cleanly (disabled until you test and enable it).');
      await onReload();
    } catch (err) {
      setFormMsg(err instanceof Error ? err.message : 'Unable to save provider.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    setBusyAction(`rm:${removeTarget.id}`);
    try {
      await adminRemoveProvider(token, removeTarget.id);
      setRemoveTarget(null);
      await onReload();
    } finally {
      setBusyAction(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">API Providers</h2>
          <p className="mt-1 text-sm text-slate-400">
            Manage API-Football v3 and The Odds API v4 separately. Keys live strictly in Cloudflare Worker secrets.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowAddForm((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#087BFF] px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Add provider</span>
        </button>
      </div>

      {formMsg && (
        <div className="rounded-lg border border-[#087BFF]/25 bg-[#0A1533] px-4 py-2.5 text-xs text-slate-200">
          {formMsg}
        </div>
      )}

      {showAddForm && (
        <form onSubmit={handleSaveProvider} className="gp-panel rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white">Register Approved Provider Adapter (SSRF-Safe)</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs text-slate-300">
              <span>Adapter Type</span>
              <select
                value={newProvider.adapterKey}
                onChange={(e) => {
                  const k = e.target.value as FootballProviderId;
                  const adapter = providers?.allowedAdapters.find((a) => a.key === k);
                  setNewProvider((p) => ({
                    ...p,
                    adapterKey: k,
                    endpointBase: adapter?.allowedBaseUrl ?? '',
                    secretName: adapter?.defaultSecretName ?? '',
                    freeTierDailyLimit: adapter?.defaultDailyLimit ?? 100,
                  }));
                }}
                className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
              >
                <option value="api-football">API-Football v3</option>
                <option value="the-odds-api">The Odds API v4</option>
              </select>
            </label>
            <label className="text-xs text-slate-300">
              <span>Display Name</span>
              <input
                required
                value={newProvider.name}
                onChange={(e) => setNewProvider((p) => ({...p, name: e.target.value}))}
                placeholder="e.g. The Odds API (EU)"
                className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300">
              <span>Provider ID (slug)</span>
              <input
                value={newProvider.id}
                onChange={(e) => setNewProvider((p) => ({...p, id: e.target.value}))}
                placeholder="optional-custom-id"
                className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300 sm:col-span-2">
              <span>HTTPS Endpoint Base (validated against allowlist)</span>
              <input
                required
                value={newProvider.endpointBase}
                onChange={(e) => setNewProvider((p) => ({...p, endpointBase: e.target.value}))}
                className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300">
              <span>Daily Request Cap</span>
              <input
                type="number"
                min={1}
                max={100000}
                value={newProvider.freeTierDailyLimit}
                onChange={(e) =>
                  setNewProvider((p) => ({...p, freeTierDailyLimit: Number(e.target.value) || 10}))
                }
                className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
          </div>
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="text-slate-400">
              Cloudflare Secret Reference: <span className="font-mono text-slate-200">{newProvider.secretName}</span>
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setShowAddForm(false)}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction === 'save-provider'}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 font-medium text-white cursor-pointer disabled:opacity-50"
              >
                Save Provider
              </button>
            </div>
          </div>
        </form>
      )}

      <SyncResultBanner report={report} />

      {/* Active Provider Cards */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {(providers?.providers ?? []).map((p) => {
          const adapter = (p.adapterKey || p.id) as FootballProviderId;
          const isOdds = adapter === 'the-odds-api';
          return (
            <div key={p.id} className="gp-panel rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-semibold text-white">{p.name}</h3>
                  <p className="mt-0.5 font-mono text-[11px] text-slate-400">{p.endpoint_base}</p>
                </div>
                <StatusDot ok={p.enabled === 1 && Boolean(p.secretConfigured)} label={p.secretConfigured ? (p.enabled === 1 ? 'Enabled' : 'Disabled') : 'Secret missing'} />
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                <div className="rounded-lg border border-[#087BFF]/15 bg-[#05091B]/70 p-2.5">
                  <p className="text-slate-400">Secret Name</p>
                  <p className="mt-1 font-mono text-[11px] text-white break-all">
                    {p.secretName ?? (isOdds ? 'THE_ODDS_API_KEY' : 'DATA_PROVIDER_API_KEY')}
                  </p>
                </div>
                <div className="rounded-lg border border-[#087BFF]/15 bg-[#05091B]/70 p-2.5">
                  <p className="text-slate-400">Daily Quota</p>
                  <p className="mt-1 font-mono text-white">
                    {p.requestsUsedToday ?? 0} / {p.dailyLimit ?? 100}
                  </p>
                </div>
                <div className="rounded-lg border border-[#087BFF]/15 bg-[#05091B]/70 p-2.5 col-span-2 sm:col-span-1">
                  <p className="text-slate-400">Last Success</p>
                  <p className="mt-1 text-slate-200">{formatAdminDate(p.lastSuccessSyncAt)}</p>
                </div>
              </div>

              {testMsg[p.id] && (
                <p className="rounded-lg border border-[#00D9FF]/20 bg-[#05091B] px-3 py-2 font-mono text-[11px] text-[#00D9FF]">
                  {testMsg[p.id]}
                </p>
              )}

              {p.lastError && (
                <p className="rounded-lg border border-amber-500/25 bg-amber-950/30 px-3 py-2 text-[11px] text-amber-200">
                  Last error: {p.lastError}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleTest(p.id)}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#00D9FF]/35 bg-[#0A1533] px-3 py-1.5 text-xs font-medium text-[#00D9FF] hover:bg-[#0F204D] cursor-pointer disabled:opacity-50"
                >
                  <Zap className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{busyAction === `test:${p.id}` ? 'Testing…' : 'Test connection'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleToggle(p.id, p.enabled !== 1)}
                  disabled={busyAction !== null}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  {p.enabled === 1 ? 'Disable' : 'Enable'}
                </button>
                <button
                  type="button"
                  onClick={() => setRemoveTarget({id: p.id, name: p.name})}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Separate Controlled Sync Panels */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section className="gp-panel rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">API-Football v3 Sync Controls</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className="text-xs text-slate-400">
              <span>League IDs (comma-separated)</span>
              <input
                value={leagueIdsInput}
                onChange={(e) => setLeagueIdsInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-400">
              <span>Season override (optional)</span>
              <input
                value={seasonInput}
                onChange={(e) => setSeasonInput(e.target.value)}
                placeholder="Auto from D1"
                className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            {(['competitions', 'standings', 'teams', 'fixtures', 'full'] as AdminSyncAction[]).map(
              (act) => (
                <button
                  key={act}
                  type="button"
                  onClick={() => void runSync('api-football', act)}
                  disabled={busyAction !== null}
                  className="rounded-lg border border-[#087BFF]/30 bg-[#0A1533] px-3 py-1.5 text-xs font-medium text-white capitalize hover:border-[#00D9FF]/60 cursor-pointer disabled:opacity-50"
                >
                  {busyAction === `api-football:${act}` ? 'Running…' : act === 'full' ? 'Run Full Sync' : `Sync ${act}`}
                </button>
              )
            )}
          </div>
        </section>

        <section className="gp-panel-purple rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">The Odds API v4 Sync Controls</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-xs text-slate-300 sm:col-span-3">
              <span>Sport keys (blank = top discovered soccer keys)</span>
              <input
                value={sportKeysInput}
                onChange={(e) => setSportKeysInput(e.target.value)}
                placeholder={oddsSports.slice(0, 2).map((s) => s.sport_key).join(', ') || 'Run Discover Sports first'}
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300">
              <span>Regions</span>
              <input
                value={regionsInput}
                onChange={(e) => setRegionsInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300 sm:col-span-2">
              <span>Markets</span>
              <input
                value={marketsInput}
                onChange={(e) => setMarketsInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-2">
            {(['sports', 'events', 'odds', 'scores'] as AdminSyncAction[]).map((act) => (
              <button
                key={act}
                type="button"
                onClick={() => void runSync('the-odds-api', act)}
                disabled={busyAction !== null}
                className="rounded-lg border border-[#852BFF]/40 bg-[#1B123A] px-3 py-1.5 text-xs font-medium text-white capitalize hover:border-[#D52CFF]/60 cursor-pointer disabled:opacity-50"
              >
                {busyAction === `the-odds-api:${act}` ? 'Running…' : act === 'sports' ? 'Discover Sports' : `Sync ${act}`}
              </button>
            ))}
          </div>
          {oddsSports.length > 0 && (
            <p className="text-[11px] text-slate-400">
              Discovered keys: {oddsSports.slice(0, 6).map((s) => s.sport_key).join(', ')}
              {oddsSports.length > 6 ? ` (+${oddsSports.length - 6} more)` : ''}
            </p>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title={`Remove provider "${removeTarget?.name ?? ''}"?`}
        description="This disables and hides the provider from active syncs. Historical fixtures, predictions, and odds snapshots remain safely preserved."
        confirmLabel="Remove provider"
        destructive
        busy={busyAction !== null}
        onCancel={() => setRemoveTarget(null)}
        onConfirm={() => void handleConfirmRemove()}
      />
    </div>
  );
}

// ---------- 3. COMPETITIONS ----------

export function CompetitionsSection({token}: {token: string}) {
  const [comps, setComps] = useState<Array<{id: string; name: string; country: string; season: string; active: number; external_provider: string | null; external_id: string | null}>>([]);
  const [sports, setSports] = useState<Array<{sport_key: string; title: string; sport_group: string; active: number}>>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [cRes, sRes] = await Promise.all([
        adminGetCompetitions(token),
        adminGetOddsSports(token),
      ]);
      setComps(cRes.competitions);
      setSports(sRes.sports);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggle = async (id: string, active: boolean) => {
    await adminUpdateCompetition(token, id, {active});
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold text-white">Competitions</h2>
          <p className="mt-1 text-sm text-slate-400">
            Active API-Football leagues and dynamically discovered The Odds API sport keys.
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer">
          Refresh
        </button>
      </div>

      <div className="gp-panel overflow-x-auto rounded-xl">
        <table className="w-full min-w-[600px] text-left text-xs">
          <thead className="border-b border-[#087BFF]/15 text-slate-400">
            <tr>
              <th className="px-4 py-3 font-medium">Competition</th>
              <th className="px-4 py-3 font-medium">Country</th>
              <th className="px-4 py-3 font-medium">Season</th>
              <th className="px-4 py-3 font-medium">Provider / ID</th>
              <th className="px-4 py-3 font-medium text-right">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#087BFF]/10">
            {loading ? (
              <tr><td colSpan={5} className="px-4 py-6 text-slate-400">Loading competitions…</td></tr>
            ) : comps.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-6 text-slate-400">No competitions synced yet. Use API Providers to sync competitions.</td></tr>
            ) : comps.map((c) => (
              <tr key={c.id} className="hover:bg-[#0A1533]/50">
                <td className="px-4 py-3 font-medium text-white">{c.name}</td>
                <td className="px-4 py-3 text-slate-300">{c.country}</td>
                <td className="px-4 py-3 font-mono text-slate-200">{c.season}</td>
                <td className="px-4 py-3 font-mono text-slate-400">{c.external_provider ?? '—'} #{c.external_id ?? '—'}</td>
                <td className="px-4 py-3 text-right">
                  <button
                    type="button"
                    onClick={() => void toggle(c.id, c.active !== 1)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                      c.active === 1 ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {c.active === 1 ? 'Active' : 'Paused'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {sports.length > 0 && (
        <div className="gp-panel rounded-xl p-5">
          <h3 className="text-sm font-semibold text-white">The Odds API Discovered Sports ({sports.length})</h3>
          <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {sports.map((s) => (
              <div key={s.sport_key} className="rounded-lg border border-[#852BFF]/20 bg-[#05091B]/80 p-3 text-xs">
                <p className="font-medium text-white">{s.title}</p>
                <p className="mt-0.5 font-mono text-[11px] text-violet-300">{s.sport_key}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------- 4. TEAMS AND STANDINGS ----------

export function TeamsStandingsSection() {
  const [standings, setStandings] = useState<Array<{id: string; name: string; competition_name: string; matches_played: number; points: number; goal_diff: number; elo_rating: number}>>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminFetchPublicData<{standings: typeof standings}>('/api/standings');
      setStandings(res.standings ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold text-white">Teams and Standings</h2>
          <p className="mt-1 text-sm text-slate-400">Stored team strength ratings and league tables from API-Football.</p>
        </div>
        <button type="button" onClick={() => void load()} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer">
          Refresh
        </button>
      </div>

      <div className="gp-panel overflow-x-auto rounded-xl">
        <table className="w-full min-w-[600px] text-left text-xs">
          <thead className="border-b border-[#087BFF]/15 text-slate-400">
            <tr>
              <th className="px-4 py-3">Team</th>
              <th className="px-4 py-3">Competition</th>
              <th className="px-4 py-3">MP</th>
              <th className="px-4 py-3">GD</th>
              <th className="px-4 py-3">Pts</th>
              <th className="px-4 py-3">Elo</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#087BFF]/10">
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-6 text-slate-400">Loading standings…</td></tr>
            ) : standings.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-6 text-slate-400">No standings records available yet.</td></tr>
            ) : standings.map((t) => (
              <tr key={t.id}>
                <td className="px-4 py-2.5 font-medium text-white">{t.name}</td>
                <td className="px-4 py-2.5 text-slate-300">{t.competition_name}</td>
                <td className="px-4 py-2.5 font-mono text-slate-200">{t.matches_played}</td>
                <td className="px-4 py-2.5 font-mono text-slate-200">{t.goal_diff}</td>
                <td className="px-4 py-2.5 font-mono text-white font-semibold">{t.points}</td>
                <td className="px-4 py-2.5 font-mono text-[#00D9FF]">{Math.round(t.elo_rating)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- 5. FIXTURES AND ODDS ----------

export function FixturesOddsSection({token}: {token: string}) {
  const [fixtures, setFixtures] = useState<Array<{id: string; home_team: string; away_team: string; competition_name: string; kickoff_utc: string; status: string; market_odds_home: number | null; market_odds_draw: number | null; market_odds_away: number | null; prob_home: number | null}>>([]);
  const [snapshots, setSnapshots] = useState<Array<{id: string; fixture_id: string | null; home_team: string; away_team: string; bookmaker_title: string; market_key: string; home_odds: number | null; draw_odds: number | null; away_odds: number | null; over25_odds: number | null; fetched_at: string}>>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [fRes, sRes] = await Promise.all([
        adminFetchPublicData<{fixtures: typeof fixtures}>('/api/fixtures?status=SCHEDULED&limit=50'),
        adminGetOddsSnapshots(token),
      ]);
      setFixtures(fRes.fixtures ?? []);
      setSnapshots(sRes.snapshots ?? []);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold text-white">Fixtures and Bookmaker Odds</h2>
          <p className="mt-1 text-sm text-slate-400">
            Bookmaker odds from The Odds API are stored strictly separately from deterministic model probabilities.
          </p>
        </div>
        <button type="button" onClick={() => void load()} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer">
          Refresh
        </button>
      </div>

      <div className="gp-panel overflow-x-auto rounded-xl">
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="border-b border-[#087BFF]/15 text-slate-400">
            <tr>
              <th className="px-4 py-3">Match</th>
              <th className="px-4 py-3">Kickoff</th>
              <th className="px-4 py-3">Model Home %</th>
              <th className="px-4 py-3">Bookmaker 1 / X / 2</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#087BFF]/10">
            {loading ? (
              <tr><td colSpan={4} className="px-4 py-6 text-slate-400">Loading fixtures…</td></tr>
            ) : fixtures.length === 0 ? (
              <tr><td colSpan={4} className="px-4 py-6 text-slate-400">No scheduled fixtures yet.</td></tr>
            ) : fixtures.map((f) => (
              <tr key={f.id}>
                <td className="px-4 py-2.5 text-white font-medium">
                  {f.home_team} vs {f.away_team}
                  <p className="text-[11px] text-slate-400 font-normal">{f.competition_name}</p>
                </td>
                <td className="px-4 py-2.5 text-slate-300">{formatAdminDate(f.kickoff_utc)}</td>
                <td className="px-4 py-2.5 font-mono text-[#00D9FF]">
                  {typeof f.prob_home === 'number' ? `${(f.prob_home * 100).toFixed(1)}%` : '—'}
                </td>
                <td className="px-4 py-2.5 font-mono text-slate-200">
                  {f.market_odds_home ?? '—'} / {f.market_odds_draw ?? '—'} / {f.market_odds_away ?? '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="gp-panel overflow-x-auto rounded-xl">
        <div className="border-b border-[#087BFF]/15 px-4 py-3">
          <h3 className="text-sm font-semibold text-white">The Odds API Market Snapshots ({snapshots.length})</h3>
        </div>
        <table className="w-full min-w-[640px] text-left text-xs">
          <thead className="border-b border-[#087BFF]/15 text-slate-400">
            <tr>
              <th className="px-4 py-2.5">Event</th>
              <th className="px-4 py-2.5">Bookmaker</th>
              <th className="px-4 py-2.5">Market</th>
              <th className="px-4 py-2.5">Prices</th>
              <th className="px-4 py-2.5">Matched</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#087BFF]/10">
            {snapshots.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-5 text-slate-400">No bookmaker odds snapshots stored yet.</td></tr>
            ) : snapshots.slice(0, 40).map((s) => (
              <tr key={s.id}>
                <td className="px-4 py-2 text-white">{s.home_team} vs {s.away_team}</td>
                <td className="px-4 py-2 text-slate-300">{s.bookmaker_title}</td>
                <td className="px-4 py-2 font-mono text-violet-300">{s.market_key}</td>
                <td className="px-4 py-2 font-mono text-slate-200">
                  {s.market_key === 'h2h'
                    ? `${s.home_odds ?? '—'} / ${s.draw_odds ?? '—'} / ${s.away_odds ?? '—'}`
                    : s.over25_odds
                      ? `O2.5 ${s.over25_odds}`
                      : 'Stored'}
                </td>
                <td className="px-4 py-2">
                  <StatusDot ok={Boolean(s.fixture_id)} label={s.fixture_id ? 'Matched' : 'Unmatched'} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------- 6. PREDICTIONS ----------

export function PredictionsSection({
  token,
  overview,
  onReload,
}: {
  token: string;
  overview: AdminOverviewResponse | null;
  onReload: () => Promise<void>;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [report, setReport] = useState<AdminSyncResponse | null>(null);

  const run = async (action: 'predictions' | 'settle') => {
    setBusy(action);
    try {
      const res = await adminRunSync(token, {provider: 'api-football', action});
      setReport(res);
      await onReload();
    } catch (err) {
      setReport({action, ok: false, errors: [err instanceof Error ? err.message : 'Operation failed.']});
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-xl font-semibold text-white">Predictions Engine</h2>
        <p className="mt-1 text-sm text-slate-400">
          Deterministic Elo + Poisson + Dixon-Coles generation and finished-match settlement.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="gp-panel rounded-xl p-4">
          <p className="text-xs text-slate-400">Stored Predictions</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-white">{overview?.counts.predictions ?? 0}</p>
        </div>
        <div className="gp-panel rounded-xl p-4">
          <p className="text-xs text-slate-400">Evaluated Predictions</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-emerald-400">{overview?.counts.evaluations ?? 0}</p>
        </div>
        <div className="gp-panel rounded-xl p-4">
          <p className="text-xs text-slate-400">Finished Matches</p>
          <p className="mt-1 font-mono text-2xl font-semibold text-[#00D9FF]">{overview?.counts.results ?? 0}</p>
        </div>
      </div>

      <div className="gp-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void run('predictions')}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-[#087BFF] px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            <span>{busy === 'predictions' ? 'Generating…' : 'Generate Predictions'}</span>
          </button>
          <button
            type="button"
            onClick={() => void run('settle')}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 rounded-lg border border-[#852BFF]/40 bg-[#1B123A] px-4 py-2 text-xs font-medium text-white hover:bg-[#25184F] cursor-pointer disabled:opacity-50"
          >
            <span>{busy === 'settle' ? 'Settling…' : 'Settle Finished Matches'}</span>
          </button>
        </div>
        <SyncResultBanner report={report} />
      </div>
    </div>
  );
}
