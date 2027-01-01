import {
  Download,
  LogOut,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {
  adminEnrollChallenge,
  adminEnrollVerify,
  adminExportLogs,
  adminGetAiConfig,
  adminGetAiUsage,
  adminGetAuditLogs,
  adminGetDevices,
  adminGetLogs,
  adminRenameDevice,
  adminRevokeDevice,
  adminSaveAiConfig,
  type AdminAIConfig,
  type AdminDeviceSummary,
  type AuditLogRow,
  type SystemLogRow,
} from '../adminApiClient';
import {
  ConfirmDialog,
  CopyButton,
  StatusDot,
  formatAdminDate,
  triggerFileDownload,
} from '../adminUtils';
import {createDevicePasskey} from '../webauthnClient';

// ---------- 10. DEVICES AND SECURITY ----------

export function SecurityDevicesSection({token}: {token: string}) {
  const [devices, setDevices] = useState<AdminDeviceSummary[]>([]);
  const [currentDeviceId, setCurrentDeviceId] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameVal, setRenameVal] = useState('');
  const [revokeTarget, setRevokeTarget] = useState<AdminDeviceSummary | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [dRes, aRes] = await Promise.all([
      adminGetDevices(token),
      adminGetAuditLogs(token, 'device-security'),
    ]);
    setDevices(dRes.devices);
    setCurrentDeviceId(dRes.currentDeviceId);
    setAuditLogs(aRes.auditLogs);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRegisterNew = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newLabel.trim() || 'Additional Trusted Device';
    setBusy(true);
    setMsg(null);
    try {
      const challenge = await adminEnrollChallenge(token, {label});
      const credential = await createDevicePasskey(challenge);
      await adminEnrollVerify(token, {challengeId: challenge.challengeId, label, credential});
      setNewLabel('');
      setMsg(`Registered trusted device "${label}".`);
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Device registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRename = async (id: string) => {
    if (!renameVal.trim()) return;
    setBusy(true);
    try {
      await adminRenameDevice(token, id, renameVal.trim());
      setRenameId(null);
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    if (!revokeTarget) return;
    setBusy(true);
    try {
      await adminRevokeDevice(token, revokeTarget.id, 'Revoked via Devices & Security console');
      setRevokeTarget(null);
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-white">Devices and Security</h2>
        <p className="mt-1 text-sm text-slate-400">
          Only registered passkey / WebAuthn devices may sign in and access Admin APIs. Revoking a device immediately invalidates all its sessions.
        </p>
      </div>

      {msg && (
        <div className="rounded-lg border border-[#00D9FF]/30 bg-[#0A1533] px-4 py-2.5 text-xs text-slate-100">
          {msg}
        </div>
      )}

      <form onSubmit={handleRegisterNew} className="gp-panel rounded-xl p-5 flex flex-col gap-3 sm:flex-row sm:items-end">
        <label className="flex-1 text-xs text-slate-300">
          <span>New Trusted Device Name</span>
          <input
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder="e.g. Work Laptop or Backup Phone"
            className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
          />
        </label>
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#087BFF] px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer disabled:opacity-50 whitespace-nowrap"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{busy ? 'Registering…' : 'Register this browser/device'}</span>
        </button>
      </form>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        {devices.map((d) => (
          <div key={d.id} className="gp-panel rounded-xl p-5 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-[#00D9FF]" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    {d.label}
                    {d.id === currentDeviceId && (
                      <span className="ml-2 text-[10px] font-medium text-[#00D9FF]">(Current)</span>
                    )}
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Registered {formatAdminDate(d.registered_at)} · Last active {formatAdminDate(d.last_active_at)}
                  </p>
                </div>
              </div>
              <StatusDot ok={d.status === 'ACTIVE'} label={d.status} />
            </div>

            {renameId === d.id ? (
              <div className="flex gap-2">
                <input
                  value={renameVal}
                  onChange={(e) => setRenameVal(e.target.value)}
                  className="flex-1 rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-1.5 text-xs text-white"
                />
                <button type="button" onClick={() => void handleRename(d.id)} className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs text-white cursor-pointer">
                  Save
                </button>
                <button type="button" onClick={() => setRenameId(null)} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-300 cursor-pointer">
                  Cancel
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setRenameId(d.id);
                    setRenameVal(d.label);
                  }}
                  className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
                >
                  Rename
                </button>
                {d.status === 'ACTIVE' && (
                  <button
                    type="button"
                    onClick={() => setRevokeTarget(d)}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 px-3 py-1.5 text-xs text-red-300 hover:bg-red-950/40 cursor-pointer"
                  >
                    <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Revoke device</span>
                  </button>
                )}
              </div>
            )}
          </div>
        ))}
      </div>

      <div className="gp-panel rounded-xl overflow-hidden">
        <div className="border-b border-[#087BFF]/15 px-4 py-3">
          <h3 className="text-sm font-semibold text-white">Security &amp; Device Audit Events</h3>
        </div>
        <div className="divide-y divide-[#087BFF]/10 max-h-80 overflow-y-auto">
          {auditLogs.length === 0 ? (
            <p className="px-4 py-5 text-xs text-slate-400">No security events logged yet.</p>
          ) : auditLogs.map((a) => (
            <div key={a.id} className="px-4 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className={`font-mono mr-2 ${a.result === 'SUCCESS' ? 'text-emerald-400' : 'text-amber-400'}`}>
                  [{a.result}]
                </span>
                <span className="text-white">{a.message}</span>
              </div>
              <span className="text-[11px] text-slate-400">{formatAdminDate(a.created_at)}</span>
            </div>
          ))}
        </div>
      </div>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title={`Revoke device "${revokeTarget?.label ?? ''}"?`}
        description="This immediately blocks future sign-ins and terminates any active sessions issued to this device."
        confirmLabel="Revoke device"
        destructive
        busy={busy}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => void handleRevoke()}
      />
    </div>
  );
}

// ---------- 11. MONITORING AND LOGS (FILTER, COPY, MULTI-SELECT, EXPORT) ----------

export function LogsMonitoringSection({token}: {token: string}) {
  const [logs, setLogs] = useState<SystemLogRow[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filters, setFilters] = useState({
    severity: '',
    provider: '',
    search: '',
    from: '',
    to: '',
  });
  const [viewTab, setViewTab] = useState<'system' | 'audit'>('system');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [lRes, aRes] = await Promise.all([
        adminGetLogs(token, {...filters, limit: 150}),
        adminGetAuditLogs(token),
      ]);
      setLogs(lRes.logs);
      setTotal(lRes.total);
      setAuditLogs(aRes.auditLogs);
      setSelectedIds(new Set());
    } finally {
      setLoading(false);
    }
  }, [token, filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectedLogsText = logs
    .filter((l) => selectedIds.has(l.id))
    .map((l) => `[${l.created_at}] ${l.level} ${l.source}: ${l.message}`)
    .join('\n');

  const handleExport = async (format: 'csv' | 'json') => {
    const content = await adminExportLogs(token, format, filters);
    triggerFileDownload(
      content,
      `good-predictor-logs.${format}`,
      format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json;charset=utf-8'
    );
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">Monitoring and Logs</h2>
          <p className="mt-1 text-sm text-slate-400">
            Searchable, redacted server logs and administrator audit history.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleExport('csv')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0A1533] px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export CSV</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExport('json')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-[#0A1533] px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Export JSON</span>
          </button>
        </div>
      </div>

      <div className="inline-flex rounded-lg border border-[#087BFF]/20 bg-[#05091B] p-1 text-xs">
        <button
          type="button"
          onClick={() => setViewTab('system')}
          className={`rounded-md px-3 py-1.5 font-medium cursor-pointer ${viewTab === 'system' ? 'bg-[#087BFF] text-white' : 'text-slate-400'}`}
        >
          System Logs ({total})
        </button>
        <button
          type="button"
          onClick={() => setViewTab('audit')}
          className={`rounded-md px-3 py-1.5 font-medium cursor-pointer ${viewTab === 'audit' ? 'bg-[#852BFF] text-white' : 'text-slate-400'}`}
        >
          Admin Audit Trail ({auditLogs.length})
        </button>
      </div>

      {viewTab === 'system' ? (
        <>
          <div className="gp-panel rounded-xl p-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
            <select
              value={filters.severity}
              onChange={(e) => setFilters((f) => ({...f, severity: e.target.value}))}
              className="rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
            >
              <option value="">All severities</option>
              <option value="INFO">INFO</option>
              <option value="WARN">WARN</option>
              <option value="ERROR">ERROR</option>
            </select>
            <select
              value={filters.provider}
              onChange={(e) => setFilters((f) => ({...f, provider: e.target.value}))}
              className="rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
            >
              <option value="">All providers/sources</option>
              <option value="api-football">API-Football</option>
              <option value="the-odds-api">The Odds API</option>
              <option value="cron">Cron</option>
            </select>
            <input
              value={filters.search}
              onChange={(e) => setFilters((f) => ({...f, search: e.target.value}))}
              placeholder="Search message or code…"
              className="rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
            />
            <input
              type="date"
              value={filters.from}
              onChange={(e) => setFilters((f) => ({...f, from: e.target.value}))}
              className="rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
            />
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#087BFF] px-3 py-2 text-xs font-medium text-white cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Apply</span>
            </button>
          </div>

          {selectedIds.size > 0 && (
            <div className="flex items-center justify-between rounded-lg border border-[#00D9FF]/30 bg-[#0A1533] px-4 py-2 text-xs">
              <span className="text-slate-200">{selectedIds.size} log(s) selected</span>
              <CopyButton text={selectedLogsText} label="Copy selected logs" />
            </div>
          )}

          <div className="gp-panel rounded-xl divide-y divide-[#087BFF]/10 max-h-[540px] overflow-y-auto">
            {logs.length === 0 ? (
              <p className="px-4 py-6 text-xs text-slate-400">No matching logs found.</p>
            ) : logs.map((l) => (
              <div key={l.id} className="px-4 py-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(l.id)}
                      onChange={() => toggleSelect(l.id)}
                    />
                    <span className={`font-mono font-semibold ${l.level === 'ERROR' ? 'text-red-400' : l.level === 'WARN' ? 'text-amber-400' : 'text-emerald-400'}`}>
                      {l.level}
                    </span>
                    <span className="font-mono text-slate-400">{l.source}</span>
                  </label>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-slate-400">{formatAdminDate(l.created_at)}</span>
                    <CopyButton text={`[${l.created_at}] ${l.level} ${l.source}: ${l.message}`} label="Copy" />
                  </div>
                </div>
                <p className="text-slate-200 break-words pl-6">{l.message}</p>
              </div>
            ))}
          </div>
        </>
      ) : (
        <div className="gp-panel rounded-xl divide-y divide-[#087BFF]/10 max-h-[540px] overflow-y-auto">
          {auditLogs.length === 0 ? (
            <p className="px-4 py-6 text-xs text-slate-400">No admin audit entries yet.</p>
          ) : auditLogs.map((a) => (
            <div key={a.id} className="px-4 py-3 text-xs space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono text-violet-300 mr-2">{a.category}/{a.action}</span>
                  <span className={a.result === 'SUCCESS' ? 'text-emerald-400' : 'text-amber-400'}>{a.result}</span>
                </div>
                <span className="text-[11px] text-slate-400">{formatAdminDate(a.created_at)}</span>
              </div>
              <p className="text-slate-200">{a.message}</p>
              <p className="text-[11px] text-slate-500">Actor: {a.actor_username ?? 'system'}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ---------- 12. SYSTEM SETTINGS ----------

export function SystemSettingsSection({
  token,
  secretPresence,
  onLogout,
}: {
  token: string;
  secretPresence: Record<string, boolean>;
  onLogout: () => void;
}) {
  const [aiCfg, setAiCfg] = useState<AdminAIConfig>({
    enabled: false,
    provider: 'disabled',
    model: 'gemini-helium',
    dailyLimit: 250,
    perClientMinuteLimit: 10,
  });
  const [usage, setUsage] = useState<{totalRequests: number; dailyLimit: number} | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    void Promise.all([adminGetAiConfig(token), adminGetAiUsage(token)])
      .then(([c, u]) => {
        setAiCfg(c);
        setUsage(u);
      })
      .catch(() => undefined);
  }, [token]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await adminSaveAiConfig(token, aiCfg);
    setMsg('Assistant settings updated.');
  };

  const secretList = [
    'DATA_PROVIDER_API_KEY',
    'THE_ODDS_API_KEY',
    'TOKEN_SIGNING_SECRET',
    'ADMIN_BOOTSTRAP_SECRET',
    'ADMIN_DEVICE_ENROLLMENT_CODE',
    'ADMIN_RECOVERY_CODE',
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold text-white">System Settings</h2>
          <p className="mt-1 text-sm text-slate-400">
            Secret presence checklist (names only), optional explanation assistant settings, and session control.
          </p>
        </div>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 px-3.5 py-2 text-xs font-medium text-red-200 hover:bg-red-950/40 cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Sign out</span>
        </button>
      </div>

      <section className="gp-panel rounded-xl p-5 space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
          <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          <span>Cloudflare Worker Secrets Checklist</span>
        </h3>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {secretList.map((name) => (
            <div key={name} className="rounded-lg border border-[#087BFF]/15 bg-[#05091B]/80 px-3 py-2.5 flex items-center justify-between gap-2">
              <span className="font-mono text-[11px] text-slate-200 truncate">{name}</span>
              <StatusDot ok={Boolean(secretPresence[name])} label={secretPresence[name] ? 'Set' : 'Missing'} />
            </div>
          ))}
        </div>
      </section>

      <form onSubmit={handleSave} className="gp-panel rounded-xl p-5 space-y-4">
        <h3 className="text-sm font-semibold text-white">Optional Match Explanation Assistant</h3>
        {msg && <p className="text-xs text-emerald-400">{msg}</p>}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-xs text-slate-300">
            <span>Provider</span>
            <select
              value={aiCfg.provider}
              onChange={(e) => setAiCfg((c) => ({...c, provider: e.target.value as AdminAIConfig['provider']}))}
              className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
            >
              <option value="disabled">Disabled</option>
              <option value="cloudflare-workers-ai">Cloudflare Workers AI</option>
              <option value="gemini">Gemini</option>
              <option value="openrouter">OpenRouter</option>
            </select>
          </label>
          <label className="text-xs text-slate-300">
            <span>Daily Limit</span>
            <input
              type="number"
              min={0}
              value={aiCfg.dailyLimit}
              onChange={(e) => setAiCfg((c) => ({...c, dailyLimit: Number(e.target.value) || 0}))}
              className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
            />
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-slate-200 pt-5 cursor-pointer">
            <input
              type="checkbox"
              checked={aiCfg.enabled}
              onChange={(e) => setAiCfg((c) => ({...c, enabled: e.target.checked}))}
            />
            <span>Enable explanations</span>
          </label>
        </div>
        {usage && (
          <p className="text-xs text-slate-400">
            Today&apos;s usage: <span className="font-mono text-slate-200">{usage.totalRequests} / {usage.dailyLimit}</span>
          </p>
        )}
        <button type="submit" className="rounded-lg bg-[#087BFF] px-4 py-2 text-xs font-medium text-white cursor-pointer">
          Save Assistant Settings
        </button>
      </form>
    </div>
  );
}
