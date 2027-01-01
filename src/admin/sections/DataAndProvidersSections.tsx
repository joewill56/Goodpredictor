import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Database,
  Download,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Zap,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {
  ApiClientError,
  adminApproveModelVersion,
  adminExportCalibrationRun,
  adminFetchPublicData,
  adminGetCompetitions,
  adminGetModelStatus,
  adminGetOddsBookmakers,
  adminGetOddsSnapshots,
  adminGetOddsSports,
  adminRecalibrateModel,
  adminRejectModelVersion,
  adminRemoveProvider,
  adminRollbackModelVersion,
  adminRunSync,
  adminSaveProvider,
  adminTestProvider,
  adminToggleOddsSport,
  adminUpdateCompetition,
  adminUpdateOddsBookmakers,
  adminUpdateProvider,
  type AdminBookmakerRow,
  type AdminModelStatusResponse,
  type AdminOddsSport,
  type AdminOddsSportsSummary,
  type AdminOverviewResponse,
  type AdminProvidersResponse,
  type AdminSyncAction,
  type AdminSyncResponse,
  type CalibrationMetrics,
  type FootballProviderId,
} from '../adminApiClient';
import {ConfirmDialog, CopyButton, StatusDot, formatAdminDate} from '../adminUtils';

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
  const [selectedRegions, setSelectedRegions] = useState<string[]>(['eu', 'uk']);
  const [bookmakersInput, setBookmakersInput] = useState('');
  const [marketsInput, setMarketsInput] = useState('h2h,totals,spreads');
  const [bookmakers, setBookmakers] = useState<AdminBookmakerRow[]>([]);
  const [allowedRegions, setAllowedRegions] = useState<string[]>(['uk', 'eu', 'us', 'us2', 'au']);
  const [sportsFilter, setSportsFilter] = useState<'all' | 'football' | 'active' | 'inactive'>('all');
  const [sportsSearch, setSportsSearch] = useState('');
  const [sportsSummary, setSportsSummary] = useState<AdminOddsSportsSummary | null>(null);
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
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
  const [oddsSports, setOddsSports] = useState<AdminOddsSport[]>([]);

  const loadOddsCatalogue = useCallback(async () => {
    try {
      const [sRes, bRes] = await Promise.all([
        adminGetOddsSports(token),
        adminGetOddsBookmakers(token),
      ]);
      setOddsSports(sRes.sports ?? []);
      setSportsSummary(sRes.summary ?? null);
      setBookmakers(bRes.bookmakers ?? []);
      if (Array.isArray(bRes.availableRegions) && bRes.availableRegions.length > 0) {
        setAllowedRegions(bRes.availableRegions.map((r) => r.code));
      }
      if (bRes.settings) {
        if (bRes.settings.selectedRegions?.length) setSelectedRegions(bRes.settings.selectedRegions);
        if (bRes.settings.selectedBookmakers?.length) {
          setBookmakersInput(bRes.settings.selectedBookmakers.join(','));
        }
        if (bRes.settings.selectedMarkets?.length) setMarketsInput(bRes.settings.selectedMarkets.join(','));
      }
    } catch {
      // Keep UI usable if catalogue tables are not migrated yet
    }
  }, [token]);

  useEffect(() => {
    void loadOddsCatalogue();
  }, [loadOddsCatalogue, providers?.discoveredOddsSportsCount]);

  const toggleRegion = (region: string) => {
    setSelectedRegions((prev) =>
      prev.includes(region) ? (prev.length > 1 ? prev.filter((r) => r !== region) : prev) : [...prev, region]
    );
  };

  const handleSaveOddsSettings = async () => {
    setBusyAction('save-odds-settings');
    setSettingsMsg(null);
    try {
      const filterList = bookmakersInput
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      const marketsList = marketsInput
        .split(/[\s,;]+/)
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      await adminUpdateOddsBookmakers(token, {
        selectedRegions,
        selectedBookmakers: filterList,
        selectedMarkets: marketsList.length ? marketsList : ['h2h', 'totals', 'spreads'],
      });
      setSettingsMsg('The Odds API regions, markets, and bookmaker filter saved.');
      await loadOddsCatalogue();
    } catch (err) {
      setSettingsMsg(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleSport = async (
    sportKey: string,
    patch: {enabled?: boolean; publicVisible?: boolean}
  ) => {
    setBusyAction(`sport:${sportKey}`);
    try {
      await adminToggleOddsSport(token, sportKey, patch);
      await loadOddsCatalogue();
    } finally {
      setBusyAction(null);
    }
  };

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
        regions: provider === 'the-odds-api' ? selectedRegions.join(',') : undefined,
        markets: provider === 'the-odds-api' ? marketsInput : undefined,
        bookmakers: provider === 'the-odds-api' && bookmakersInput.trim() ? bookmakersInput.trim() : undefined,
      });
      setReport(res);
      await onReload();
      await loadOddsCatalogue();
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
          <h3 className="text-sm font-semibold text-white">The Odds API v4 Sync &amp; Region Controls</h3>
          <div className="space-y-2.5">
            <label className="block text-xs text-slate-300">
              <span>Sport keys (blank = enabled in-season football leagues)</span>
              <input
                value={sportKeysInput}
                onChange={(e) => setSportKeysInput(e.target.value)}
                placeholder={oddsSports.filter((s) => s.active === 1 && s.is_football === 1).slice(0, 2).map((s) => s.sport_key).join(', ') || 'Run Refresh All Sports first'}
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            <div className="text-xs text-slate-300">
              <span className="block mb-1">Regions (select any combination)</span>
              <div className="flex flex-wrap gap-2">
                {allowedRegions.map((reg) => {
                  const active = selectedRegions.includes(reg);
                  return (
                    <button
                      key={reg}
                      type="button"
                      onClick={() => toggleRegion(reg)}
                      className={`rounded-md border px-2.5 py-1 font-mono text-[11px] uppercase cursor-pointer ${
                        active
                          ? 'border-[#00D9FF]/60 bg-[#087BFF]/25 text-[#00D9FF]'
                          : 'border-slate-700 bg-[#05091B] text-slate-400 hover:text-white'
                      }`}
                    >
                      {reg}
                    </button>
                  );
                })}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <label className="text-xs text-slate-300">
                <span>Markets</span>
                <input
                  value={marketsInput}
                  onChange={(e) => setMarketsInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
                />
              </label>
              <label className="text-xs text-slate-300">
                <span>Bookmaker filter (optional CSV keys)</span>
                <input
                  value={bookmakersInput}
                  onChange={(e) => setBookmakersInput(e.target.value)}
                  placeholder="All returned in selected regions"
                  className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
                />
              </label>
            </div>
          </div>
          {settingsMsg && <p className="text-[11px] text-[#00D9FF]">{settingsMsg}</p>}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void runSync('the-odds-api', 'sports')}
              disabled={busyAction !== null}
              className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-900/40 cursor-pointer disabled:opacity-50"
            >
              {busyAction === 'the-odds-api:sports'
                ? 'Refreshing…'
                : 'Refresh All Sports (all=true, 0 odds quota)'}
            </button>
            {(['events', 'odds', 'scores'] as AdminSyncAction[]).map((act) => (
              <button
                key={act}
                type="button"
                onClick={() => void runSync('the-odds-api', act)}
                disabled={busyAction !== null}
                className="rounded-lg border border-[#852BFF]/40 bg-[#1B123A] px-3 py-1.5 text-xs font-medium text-white capitalize hover:border-[#D52CFF]/60 cursor-pointer disabled:opacity-50"
              >
                {busyAction === `the-odds-api:${act}` ? 'Running…' : `Sync ${act}`}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void handleSaveOddsSettings()}
              disabled={busyAction !== null}
              className="rounded-lg border border-[#00D9FF]/40 bg-[#0A1533] px-3 py-1.5 text-xs font-medium text-[#00D9FF] hover:bg-[#0F204D] cursor-pointer disabled:opacity-50"
            >
              Save Settings
            </button>
          </div>
        </section>
      </div>

      {/* Discovered Bookmakers Availability (honestly reflects API responses only) */}
      <section className="gp-panel rounded-xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Discovered Bookmakers (Returned by API)</h3>
            <p className="text-xs text-slate-400">
              Only bookmakers actually returned by The Odds API for your selected regions and plan appear here. Unavailable bookmakers are never simulated.
            </p>
          </div>
          <span className="font-mono text-xs text-slate-300">{bookmakers.length} discovered</span>
        </div>
        {bookmakers.length === 0 ? (
          <p className="rounded-lg border border-[#087BFF]/15 bg-[#05091B]/70 px-4 py-3 text-xs text-slate-400">
            No bookmakers have been returned yet. Run <strong>Sync odds</strong> with your chosen regions ({selectedRegions.join(', ')}) to discover available bookmakers.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {bookmakers.map((bm) => (
              <div
                key={`${bm.bookmakerKey}:${bm.region}`}
                className="rounded-lg border border-[#087BFF]/15 bg-[#05091B]/80 p-3 text-xs flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <p className="font-medium text-white truncate">{bm.title}</p>
                  <p className="font-mono text-[10px] text-slate-400 truncate">
                    {bm.bookmakerKey} · {bm.region}
                  </p>
                </div>
                <span className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-medium ${bm.enabled ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-800 text-slate-400'}`}>
                  {bm.enabled ? 'On' : 'Off'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Full Sports & Competitions Catalogue (in-season + out-of-season from /v4/sports?all=true) */}
      <section className="gp-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-white">
              The Odds API Sports Catalogue ({sportsSummary?.total ?? oddsSports.length})
            </h3>
            <p className="text-xs text-slate-400">
              In-season: {sportsSummary?.active ?? 0} · Out-of-season: {sportsSummary?.inactive ?? 0} · Football: {sportsSummary?.football ?? 0} · Enabled: {sportsSummary?.enabled ?? 0} · Public: {sportsSummary?.publicVisible ?? 0}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              value={sportsSearch}
              onChange={(e) => setSportsSearch(e.target.value)}
              placeholder="Search sport or league…"
              className="rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-1.5 text-xs text-white"
            />
            <select
              value={sportsFilter}
              onChange={(e) => setSportsFilter(e.target.value as typeof sportsFilter)}
              className="rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-2.5 py-1.5 text-xs text-slate-200"
            >
              <option value="all">All Sports</option>
              <option value="football">Football Only</option>
              <option value="active">In-Season</option>
              <option value="inactive">Out-of-Season</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto max-h-96 overflow-y-auto rounded-lg border border-[#087BFF]/15">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="sticky top-0 bg-[#0A1533] text-slate-400">
              <tr>
                <th className="px-3 py-2.5 font-medium">Sport / Competition</th>
                <th className="px-3 py-2.5 font-medium">Group</th>
                <th className="px-3 py-2.5 font-medium">Season Status</th>
                <th className="px-3 py-2.5 font-medium text-right">Sync Enabled</th>
                <th className="px-3 py-2.5 font-medium text-right">Public Visible</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#087BFF]/10">
              {(() => {
                const q = sportsSearch.trim().toLowerCase();
                const filtered = oddsSports.filter((s) => {
                  if (sportsFilter === 'football' && s.is_football !== 1) return false;
                  if (sportsFilter === 'active' && s.active !== 1) return false;
                  if (sportsFilter === 'inactive' && s.active === 1) return false;
                  if (q) {
                    return (
                      s.title.toLowerCase().includes(q) ||
                      s.sport_key.toLowerCase().includes(q) ||
                      s.sport_group.toLowerCase().includes(q)
                    );
                  }
                  return true;
                });
                if (filtered.length === 0) {
                  return (
                    <tr>
                      <td colSpan={5} className="px-3 py-6 text-slate-400">
                        No sports match this filter yet. Click <strong>Refresh All Sports (all=true, 0 odds quota)</strong> above to populate D1.
                      </td>
                    </tr>
                  );
                }
                return filtered.slice(0, 120).map((s) => (
                  <tr key={s.sport_key} className="hover:bg-[#0A1533]/40">
                    <td className="px-3 py-2">
                      <p className="font-medium text-white">{s.title}</p>
                      <p className="font-mono text-[10px] text-slate-400">{s.sport_key}</p>
                    </td>
                    <td className="px-3 py-2 text-slate-300">{s.sport_group}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                          s.active === 1
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {s.active === 1 ? 'In-Season' : 'Out-of-Season'}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => void handleToggleSport(s.sport_key, {enabled: s.enabled !== 1})}
                        className={`rounded px-2.5 py-1 text-[10px] font-medium cursor-pointer ${
                          s.enabled === 1
                            ? 'bg-[#087BFF]/25 text-[#00D9FF] border border-[#00D9FF]/30'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {s.enabled === 1 ? 'Enabled' : 'Disabled'}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void handleToggleSport(s.sport_key, {publicVisible: s.public_visible !== 1})
                        }
                        className={`rounded px-2.5 py-1 text-[10px] font-medium cursor-pointer ${
                          s.public_visible === 1
                            ? 'bg-violet-500/25 text-violet-200 border border-violet-400/30'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {s.public_visible === 1 ? 'Visible' : 'Hidden'}
                      </button>
                    </td>
                  </tr>
                ));
              })()}
            </tbody>
          </table>
        </div>
      </section>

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

// ---------- 6. PREDICTIONS & CONTROLLED MODEL RECALIBRATION (ADMIN ONLY) ----------

function safeParseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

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
  const [modelStatus, setModelStatus] = useState<AdminModelStatusResponse | null>(null);
  const [modelMsg, setModelMsg] = useState<{kind: 'ok' | 'warn' | 'err'; text: string} | null>(null);

  const loadModelStatus = useCallback(async () => {
    try {
      const res = await adminGetModelStatus(token);
      setModelStatus(res);
    } catch {
      // Migration 0004 may not yet be applied on a fresh instance
    }
  }, [token]);

  useEffect(() => {
    void loadModelStatus();
  }, [loadModelStatus]);

  const run = async (action: 'predictions' | 'settle') => {
    setBusy(action);
    try {
      const res = await adminRunSync(token, {provider: 'api-football', action});
      setReport(res);
      await onReload();
      await loadModelStatus();
    } catch (err) {
      setReport({action, ok: false, errors: [err instanceof Error ? err.message : 'Operation failed.']});
    } finally {
      setBusy(null);
    }
  };

  const handleRecalibrate = async () => {
    setBusy('recalibrate');
    setModelMsg(null);
    try {
      const res = await adminRecalibrateModel(token);
      setModelMsg({
        kind: res.status === 'PROPOSED_READY' ? 'ok' : 'warn',
        text: `Calibration ${res.status}: evaluated ${res.datasetValidEvaluated} local matches (${res.trainSampleCount} train / ${res.validationSampleCount} validation, external API calls: ${res.externalApiCalls}).${res.findings?.[0] ? ` ${res.findings[0]}` : ''}`,
      });
      await loadModelStatus();
    } catch (err) {
      setModelMsg({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Model recalibration failed.',
      });
    } finally {
      setBusy(null);
    }
  };

  const handleApprove = async (versionId: string) => {
    setBusy(`approve:${versionId}`);
    setModelMsg(null);
    try {
      await adminApproveModelVersion(token, versionId);
      setModelMsg({kind: 'ok', text: 'Proposed model version approved and activated.'});
      await loadModelStatus();
    } catch (err) {
      setModelMsg({kind: 'err', text: err instanceof Error ? err.message : 'Approval failed.'});
    } finally {
      setBusy(null);
    }
  };

  const handleReject = async (versionId: string) => {
    setBusy(`reject:${versionId}`);
    setModelMsg(null);
    try {
      await adminRejectModelVersion(token, versionId, 'Rejected by admin after validation review');
      setModelMsg({kind: 'warn', text: 'Proposed model version rejected. Active version unchanged.'});
      await loadModelStatus();
    } catch (err) {
      setModelMsg({kind: 'err', text: err instanceof Error ? err.message : 'Rejection failed.'});
    } finally {
      setBusy(null);
    }
  };

  const handleRollback = async (versionId: string) => {
    setBusy(`rollback:${versionId}`);
    setModelMsg(null);
    try {
      await adminRollbackModelVersion(token, versionId);
      setModelMsg({kind: 'ok', text: 'Active model rolled back to selected historical version.'});
      await loadModelStatus();
    } catch (err) {
      setModelMsg({kind: 'err', text: err instanceof Error ? err.message : 'Rollback failed.'});
    } finally {
      setBusy(null);
    }
  };

  const handleExportRun = async (runId: string) => {
    try {
      const raw = await adminExportCalibrationRun(token, runId);
      const blob = new Blob([raw], {type: 'application/json'});
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = `goodpredictor-calibration-${runId}.json`;
      a.click();
      URL.revokeObjectURL(href);
    } catch (err) {
      setModelMsg({kind: 'err', text: err instanceof Error ? err.message : 'Export failed.'});
    }
  };

  const latestRun = modelStatus?.runs?.[0] ?? null;
  const proposedVersion = modelStatus?.versions?.find((v) => v.status === 'PROPOSED') ?? null;
  const activeVersion = modelStatus?.activeVersion ?? null;
  const latestCurrent = latestRun?.currentMetrics ?? null;
  const latestProposed = latestRun?.proposedMetrics ?? null;
  const latestFindings = latestRun?.findings ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-white">Predictions Engine &amp; Model Calibration</h2>
        <p className="mt-1 text-sm text-slate-400">
          Deterministic Elo + Poisson + Dixon-Coles generation, match settlement, and strictly local D1 model recalibration (zero external API calls).
        </p>
      </div>

      {/* Prominent Admin-Only Controlled Model Recalibration Panel */}
      <section className="gp-panel-purple rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h3 className="flex items-center gap-2 text-base font-semibold text-white">
              <SlidersHorizontal className="h-4 w-4 text-[#00D9FF]" aria-hidden="true" />
              <span>Controlled Prediction Model Recalibration</span>
            </h3>
            <p className="text-xs text-slate-300 max-w-2xl">
              Evaluates historical settled records chronologically (70% train / 30% out-of-sample validation). Proposed parameters are <strong>never</strong> activated automatically without explicit administrator approval.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleRecalibrate()}
            disabled={busy !== null}
            className="inline-flex items-center gap-2 rounded-lg bg-[#852BFF] px-5 py-2.5 text-xs font-bold tracking-wide text-white shadow-lg shadow-[#852BFF]/25 hover:bg-[#9747FF] cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${busy === 'recalibrate' ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{busy === 'recalibrate' ? 'RECALIBRATING…' : 'RECALIBRATE PREDICTION MODEL'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 text-xs">
          <div className="rounded-lg border border-[#852BFF]/25 bg-[#05091B]/80 p-3">
            <p className="text-slate-400">Active Version</p>
            <p className="mt-1 font-mono font-semibold text-[#00D9FF]">
              {activeVersion?.versionLabel ?? 'v1.0-baseline'}
            </p>
          </div>
          <div className="rounded-lg border border-[#852BFF]/25 bg-[#05091B]/80 p-3">
            <p className="text-slate-400">Local Settled Dataset</p>
            <p className="mt-1 font-mono font-semibold text-white">
              {modelStatus?.datasetSummary.matchedPredictions ?? 0} matched / {modelStatus?.datasetSummary.finishedFixtures ?? 0} finished
            </p>
          </div>
          <div className="rounded-lg border border-[#852BFF]/25 bg-[#05091B]/80 p-3">
            <p className="text-slate-400">Active Brier / Log Loss</p>
            <p className="mt-1 font-mono text-white">
              {activeVersion?.brierScore != null && activeVersion?.logLoss != null
                ? `${activeVersion.brierScore.toFixed(4)} / ${activeVersion.logLoss.toFixed(4)}`
                : 'Baseline'}
            </p>
          </div>
          <div className="rounded-lg border border-[#852BFF]/25 bg-[#05091B]/80 p-3">
            <p className="text-slate-400">Last Approved</p>
            <p className="mt-1 text-slate-200">{formatAdminDate(activeVersion?.approvedAt)}</p>
          </div>
        </div>

        {modelMsg && (
          <div
            className={`rounded-lg border px-4 py-2.5 text-xs ${
              modelMsg.kind === 'ok'
                ? 'border-emerald-500/30 bg-emerald-950/30 text-emerald-200'
                : modelMsg.kind === 'warn'
                  ? 'border-amber-500/30 bg-amber-950/30 text-amber-200'
                  : 'border-red-500/30 bg-red-950/30 text-red-200'
            }`}
          >
            {modelMsg.text}
          </div>
        )}

        {latestRun && (
          <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-white">Latest Run: {latestRun.id.slice(0, 8)}</span>
                <span className="rounded bg-[#0A1533] px-2 py-0.5 font-mono text-[10px] text-[#00D9FF]">
                  {latestRun.status}
                </span>
                <span className="text-slate-400">
                  {latestRun.trainSampleCount} train / {latestRun.validationSampleCount} val · {latestRun.externalApiCalls} API calls
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                <CopyButton
                  text={JSON.stringify(
                    {
                      runId: latestRun.id,
                      status: latestRun.status,
                      current: latestCurrent,
                      proposed: latestProposed,
                      findings: latestFindings,
                    },
                    null,
                    2
                  )}
                  label="Copy Report"
                />
                <button
                  type="button"
                  onClick={() => void handleExportRun(latestRun.id)}
                  className="inline-flex items-center gap-1 rounded border border-[#00D9FF]/30 px-2.5 py-1 text-[11px] text-[#00D9FF] hover:bg-[#0F204D] cursor-pointer"
                >
                  <Download className="h-3 w-3" aria-hidden="true" />
                  <span>Export JSON</span>
                </button>
              </div>
            </div>

            {latestCurrent && latestProposed && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[460px] text-left text-xs">
                  <thead className="border-b border-[#087BFF]/15 text-slate-400">
                    <tr>
                      <th className="py-1.5">Metric (Out-of-Sample)</th>
                      <th className="py-1.5">Current</th>
                      <th className="py-1.5">Proposed</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#087BFF]/10 font-mono">
                    <tr>
                      <td className="py-1.5 font-sans text-slate-300">Accuracy</td>
                      <td className="py-1.5 text-slate-200">{(latestCurrent.accuracy * 100).toFixed(1)}%</td>
                      <td className="py-1.5 text-[#00D9FF]">{(latestProposed.accuracy * 100).toFixed(1)}%</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-slate-300">Brier Score (lower is better)</td>
                      <td className="py-1.5 text-slate-200">{latestCurrent.brierScore.toFixed(4)}</td>
                      <td className="py-1.5 text-[#00D9FF]">{latestProposed.brierScore.toFixed(4)}</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-slate-300">Log Loss (lower is better)</td>
                      <td className="py-1.5 text-slate-200">{latestCurrent.logLoss.toFixed(4)}</td>
                      <td className="py-1.5 text-[#00D9FF]">{latestProposed.logLoss.toFixed(4)}</td>
                    </tr>
                    <tr>
                      <td className="py-1.5 font-sans text-slate-300">Calibration Gap / ECE</td>
                      <td className="py-1.5 text-slate-200">{((latestCurrent.eceGap ?? 0) * 100).toFixed(1)}%</td>
                      <td className="py-1.5 text-[#00D9FF]">{((latestProposed.eceGap ?? 0) * 100).toFixed(1)}%</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}

            {latestFindings.length > 0 && (
              <ul className="space-y-1 text-amber-200">
                {latestFindings.map((w, i) => (
                  <li key={i}>• {w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {proposedVersion && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/35 bg-amber-950/25 p-4 text-xs">
            <div>
              <p className="font-semibold text-amber-200">
                Awaiting Admin Approval: {proposedVersion.versionLabel}
              </p>
              <p className="font-mono text-[11px] text-slate-300 mt-0.5">
                Elo blend {proposedVersion.parameters.eloBlendWeight} · HA {proposedVersion.parameters.homeAdvantageElo} · ρ {proposedVersion.parameters.dixonColesRho}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleApprove(proposedVersion.id)}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 font-medium text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-50"
              >
                Approve &amp; Activate
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleReject(proposedVersion.id)}
                className="rounded-lg border border-red-500/40 px-3.5 py-1.5 font-medium text-red-200 hover:bg-red-950/40 cursor-pointer disabled:opacity-50"
              >
                Reject
              </button>
            </div>
          </div>
        )}

        {(modelStatus?.versions?.length ?? 0) > 0 && (
          <div className="overflow-x-auto rounded-lg border border-[#087BFF]/15">
            <table className="w-full min-w-[540px] text-left text-xs">
              <thead className="bg-[#0A1533] text-slate-400">
                <tr>
                  <th className="px-3 py-2">Model Version</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2">Created</th>
                  <th className="px-3 py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#087BFF]/10">
                {modelStatus!.versions.slice(0, 8).map((v) => (
                  <tr key={v.id}>
                    <td className="px-3 py-2 font-mono text-white">{v.versionLabel}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                          v.status === 'ACTIVE'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : v.status === 'PROPOSED'
                              ? 'bg-amber-500/20 text-amber-200'
                              : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {v.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-300">{formatAdminDate(v.createdAt)}</td>
                    <td className="px-3 py-2 text-right">
                      {v.status === 'ARCHIVED' && (
                        <button
                          type="button"
                          disabled={busy !== null}
                          onClick={() => void handleRollback(v.id)}
                          className="inline-flex items-center gap-1 rounded border border-[#00D9FF]/30 px-2.5 py-1 text-[10px] text-[#00D9FF] hover:bg-[#0F204D] cursor-pointer disabled:opacity-50"
                        >
                          <RotateCcw className="h-3 w-3" aria-hidden="true" />
                          <span>Rollback</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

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
