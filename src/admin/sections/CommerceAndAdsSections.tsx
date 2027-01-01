import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {
  DEFAULT_FREE_PERMISSIONS,
  DEFAULT_PAID_PERMISSIONS,
  PREMIUM_FEATURE_CATALOG,
  normalizePermissionsMap,
} from '../../types/marketsAndFeatures';
import {
  adminArchivePlan,
  adminCreatePlan,
  adminGetAds,
  adminGetFreePermissions,
  adminGetLicenses,
  adminGetPlans,
  adminIssueLicense,
  adminLogAdEvent,
  adminRegenerateLicense,
  adminRevokeLicense,
  adminUpdateAds,
  adminUpdateFreePermissions,
  adminUpdatePlan,
  type AdAuditEvent,
  type AdminLicenseRow,
  type AdminPlan,
} from '../adminApiClient';
import {ConfirmDialog, CopyButton, StatusDot, formatAdminDate} from '../adminUtils';

const DURATION_LABELS: Record<number, string> = {
  14: '2 Weeks (14d)',
  30: '1 Month (30d)',
  90: '3 Months (90d)',
  180: '6 Months (180d)',
  300: 'Full Season (300d)',
  365: '1 Year (365d)',
};

// ---------- 7. SUBSCRIPTIONS & PLANS (SELECTIVE PUBLISHING) ----------

export function PlansSection({token}: {token: string}) {
  const [plans, setPlans] = useState<AdminPlan[]>([]);
  const [freePerms, setFreePerms] = useState<Record<string, boolean>>(DEFAULT_FREE_PERMISSIONS);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<Partial<AdminPlan> | null>(null);
  const [featuresText, setFeaturesText] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  const [freeMsg, setFreeMsg] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<AdminPlan | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [res, freeRes] = await Promise.all([
        adminGetPlans(token),
        adminGetFreePermissions(token).catch(() => null),
      ]);
      setPlans(res.plans);
      if (freeRes?.freePermissions) {
        setFreePerms(normalizePermissionsMap(freeRes.freePermissions, DEFAULT_FREE_PERMISSIONS));
      }
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveFreePerms = async () => {
    setBusy(true);
    setFreeMsg(null);
    try {
      await adminUpdateFreePermissions(token, freePerms);
      setFreeMsg('Free-tier market & feature permissions updated (no redeploy required).');
    } catch (err) {
      setFreeMsg(err instanceof Error ? err.message : 'Unable to save free-tier permissions.');
    } finally {
      setBusy(false);
    }
  };

  const openNew = () => {
    setEditing({
      name: '',
      description: '',
      durationDays: 30,
      priceNgn: 2500,
      priceDisplay: '₦2,500',
      currency: 'NGN',
      promoText: '',
      displayOrder: 50,
      adsFree: true,
      advancedMetricsEnabled: true,
      marketPermissions: {...DEFAULT_PAID_PERMISSIONS},
      active: true,
      isPublished: false,
    });
    setFeaturesText('Ad-free browsing\nFull match breakdowns');
    setMsg(null);
  };

  const openEdit = (p: AdminPlan) => {
    setEditing({
      ...p,
      marketPermissions: normalizePermissionsMap(
        p.marketPermissions,
        p.advancedMetricsEnabled ? DEFAULT_PAID_PERMISSIONS : DEFAULT_FREE_PERMISSIONS
      ),
    });
    setFeaturesText(p.features.join('\n'));
    setMsg(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setBusy(true);
    setMsg(null);
    const payload = {
      ...editing,
      features: featuresText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
    };
    try {
      if (editing.id) {
        await adminUpdatePlan(token, editing.id, payload);
        setMsg('Plan updated successfully.');
      } else {
        await adminCreatePlan(token, payload);
        setMsg('Plan created.');
      }
      setEditing(null);
      await load();
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Unable to save plan.');
    } finally {
      setBusy(false);
    }
  };

  const togglePublish = async (p: AdminPlan) => {
    setBusy(true);
    try {
      await adminUpdatePlan(token, p.id, {
        active: p.active || !p.isPublished,
        isPublished: !p.isPublished,
      });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const confirmArchive = async () => {
    if (!archiveTarget) return;
    setBusy(true);
    try {
      await adminArchivePlan(token, archiveTarget.id);
      setArchiveTarget(null);
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-white">Subscriptions and Plans</h2>
          <p className="mt-1 text-sm text-slate-400">
            Create 2-week, 1-month, 6-month, or 1-year plans. Only plans marked <strong>Published</strong> appear on the public website.
          </p>
        </div>
        <button
          type="button"
          onClick={openNew}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#087BFF] px-3.5 py-2 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          <span>New plan</span>
        </button>
      </div>

      {msg && (
        <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-200">
          {msg}
        </div>
      )}

      {/* Free-Tier Market & Feature Permissions (no redeploy needed) */}
      <section className="gp-panel rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">Free-Tier Market &amp; Feature Permissions</h3>
            <p className="text-xs text-slate-400">
              Control which markets and analytical features remain visible to unpaid visitors.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSaveFreePerms()}
            disabled={busy}
            className="rounded-lg bg-[#087BFF] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer disabled:opacity-50"
          >
            Save Free-Tier Rules
          </button>
        </div>
        {freeMsg && <p className="text-xs text-[#00D9FF]">{freeMsg}</p>}
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
          {PREMIUM_FEATURE_CATALOG.map((feat) => (
            <label
              key={feat.key}
              className="flex items-start gap-2 rounded-lg border border-[#087BFF]/15 bg-[#05091B]/80 p-2.5 cursor-pointer"
            >
              <input
                type="checkbox"
                checked={Boolean(freePerms[feat.key])}
                onChange={(e) =>
                  setFreePerms((prev) => ({...prev, [feat.key]: e.target.checked}))
                }
                className="mt-0.5"
              />
              <span>
                <span className="font-medium text-white block">{feat.label}</span>
                <span className="text-[11px] text-slate-400">{feat.description}</span>
              </span>
            </label>
          ))}
        </div>
      </section>

      {editing && (
        <form onSubmit={handleSave} className="gp-panel-purple rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white">
            {editing.id ? `Edit Plan: ${editing.name}` : 'Create Subscription Plan'}
          </h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label className="text-xs text-slate-300">
              <span>Plan Name</span>
              <input
                required
                value={editing.name ?? ''}
                onChange={(e) => setEditing((p) => ({...p, name: e.target.value}))}
                placeholder="e.g. Monthly Pro"
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300">
              <span>Duration</span>
              <select
                value={editing.durationDays ?? 30}
                onChange={(e) => setEditing((p) => ({...p, durationDays: Number(e.target.value)}))}
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 text-xs text-white"
              >
                {Object.entries(DURATION_LABELS).map(([days, label]) => (
                  <option key={days} value={days}>{label}</option>
                ))}
              </select>
            </label>
            <label className="text-xs text-slate-300">
              <span>Price (numeric)</span>
              <input
                type="number"
                min={0}
                value={editing.priceNgn ?? 0}
                onChange={(e) => {
                  const val = Number(e.target.value) || 0;
                  setEditing((p) => ({...p, priceNgn: val, priceDisplay: `₦${val.toLocaleString('en-US')}`}));
                }}
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300">
              <span>Display Price Label</span>
              <input
                value={editing.priceDisplay ?? ''}
                onChange={(e) => setEditing((p) => ({...p, priceDisplay: e.target.value}))}
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300">
              <span>Promo Badge (optional)</span>
              <input
                value={editing.promoText ?? ''}
                onChange={(e) => setEditing((p) => ({...p, promoText: e.target.value}))}
                placeholder="e.g. Best Value"
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300">
              <span>Display Order</span>
              <input
                type="number"
                min={0}
                value={editing.displayOrder ?? 50}
                onChange={(e) => setEditing((p) => ({...p, displayOrder: Number(e.target.value) || 50}))}
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300 sm:col-span-2 lg:col-span-3">
              <span>Description</span>
              <input
                value={editing.description ?? ''}
                onChange={(e) => setEditing((p) => ({...p, description: e.target.value}))}
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 text-xs text-white"
              />
            </label>
            <label className="text-xs text-slate-300 sm:col-span-2 lg:col-span-3">
              <span>Features (one per line)</span>
              <textarea
                rows={3}
                value={featuresText}
                onChange={(e) => setFeaturesText(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#852BFF]/30 bg-[#05091B] px-3 py-2 text-xs text-white"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-4 text-xs text-slate-200">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editing.active !== false}
                onChange={(e) => setEditing((p) => ({...p, active: e.target.checked}))}
              />
              <span>Active</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(editing.isPublished)}
                onChange={(e) => setEditing((p) => ({...p, isPublished: e.target.checked}))}
              />
              <span className="font-medium text-[#00D9FF]">Published &amp; visible on public website</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editing.adsFree !== false}
                onChange={(e) => setEditing((p) => ({...p, adsFree: e.target.checked}))}
              />
              <span>Ads-Free</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={editing.advancedMetricsEnabled !== false}
                onChange={(e) => setEditing((p) => ({...p, advancedMetricsEnabled: e.target.checked}))}
              />
              <span>Advanced Metrics</span>
            </label>
          </div>

          <div className="space-y-2 border-t border-[#852BFF]/20 pt-3">
            <p className="text-xs font-semibold text-white">Plan Market &amp; Feature Permissions</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
              {PREMIUM_FEATURE_CATALOG.map((feat) => (
                <label
                  key={feat.key}
                  className="flex items-start gap-2 rounded-lg border border-[#852BFF]/20 bg-[#05091B]/70 p-2 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={Boolean(editing.marketPermissions?.[feat.key])}
                    onChange={(e) =>
                      setEditing((p) => ({
                        ...p,
                        marketPermissions: {
                          ...(p?.marketPermissions ?? DEFAULT_PAID_PERMISSIONS),
                          [feat.key]: e.target.checked,
                        },
                      }))
                    }
                    className="mt-0.5"
                  />
                  <span className="text-slate-200">{feat.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditing(null)} className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer">
              Cancel
            </button>
            <button type="submit" disabled={busy} className="rounded-lg bg-emerald-600 px-4 py-1.5 text-xs font-medium text-white cursor-pointer disabled:opacity-50">
              {busy ? 'Saving…' : 'Save plan'}
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {loading ? (
          <p className="text-xs text-slate-400">Loading plans…</p>
        ) : plans.map((p) => (
          <div key={p.id} className={`gp-panel rounded-xl p-5 space-y-3 ${p.archived ? 'opacity-60' : ''}`}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] text-violet-300">{DURATION_LABELS[p.durationDays] ?? `${p.durationDays}d`}</p>
                <h3 className="text-base font-semibold text-white">{p.name}</h3>
              </div>
              <StatusDot
                ok={p.active && p.isPublished && !p.archived}
                label={p.archived ? 'Archived' : p.isPublished && p.active ? 'Published' : 'Hidden'}
              />
            </div>
            <p className="font-mono text-2xl font-semibold text-white">{p.priceDisplay}</p>
            {p.description && <p className="text-xs text-slate-400">{p.description}</p>}
            {p.promoText && (
              <p className="inline-block rounded bg-[#852BFF]/20 px-2 py-0.5 text-[11px] text-[#E9D5FF]">
                {p.promoText}
              </p>
            )}
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => openEdit(p)}
                disabled={busy}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800 cursor-pointer"
              >
                Edit
              </button>
              {!p.archived && (
                <>
                  <button
                    type="button"
                    onClick={() => void togglePublish(p)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#00D9FF]/30 px-3 py-1.5 text-xs text-[#00D9FF] hover:bg-[#0F204D] cursor-pointer"
                  >
                    {p.isPublished ? <EyeOff className="h-3.5 w-3.5" aria-hidden="true" /> : <Eye className="h-3.5 w-3.5" aria-hidden="true" />}
                    <span>{p.isPublished ? 'Unpublish' : 'Publish'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setArchiveTarget(p)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-500/30 px-3 py-1.5 text-xs text-red-300 hover:bg-red-950/40 cursor-pointer"
                  >
                    <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Archive</span>
                  </button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={Boolean(archiveTarget)}
        title={`Archive plan "${archiveTarget?.name ?? ''}"?`}
        description="This immediately hides the plan from the public website while keeping existing customer licences linked to it intact."
        confirmLabel="Archive plan"
        destructive
        busy={busy}
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => void confirmArchive()}
      />
    </div>
  );
}

// ---------- 8. LICENCE CODES ----------

export function LicensesSection({token}: {token: string}) {
  const [licenses, setLicenses] = useState<AdminLicenseRow[]>([]);
  const [plans, setPlans] = useState<AdminPlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState('');
  const [maxDevices, setMaxDevices] = useState(2);
  const [notes, setNotes] = useState('');
  const [issuedCode, setIssuedCode] = useState<{code: string; hint: string; label: string} | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<AdminLicenseRow | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [lRes, pRes] = await Promise.all([adminGetLicenses(token), adminGetPlans(token)]);
    setLicenses(lRes.licenses);
    setPlans(pRes.plans.filter((p) => !p.archived));
    setSelectedPlanId((prev) => prev || pRes.plans.find((p) => !p.archived)?.id || '');
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlanId) return;
    setBusy(true);
    try {
      const res = await adminIssueLicense(token, {planId: selectedPlanId, maxDevices, notes});
      setIssuedCode({code: res.code, hint: res.hint, label: 'New licence code (copy now — shown once)'});
      setNotes('');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleRegenerate = async (lic: AdminLicenseRow) => {
    setBusy(true);
    try {
      const res = await adminRegenerateLicense(token, lic.id);
      setIssuedCode({
        code: res.code,
        hint: res.hint,
        label: `Replacement code (previous code invalidated; expiry preserved)`,
      });
      await load();
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!revokeTarget) return;
    setBusy(true);
    try {
      await adminRevokeLicense(token, revokeTarget.id, 'Revoked via Admin Control Centre');
      setRevokeTarget(null);
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-white">Licence Codes</h2>
        <p className="mt-1 text-sm text-slate-400">
          Issue hashed <span className="font-mono">GP-</span> codes, revoke access, or regenerate replacement codes without extending expiry. Ready for future optional email accounts.
        </p>
      </div>

      <form onSubmit={handleIssue} className="gp-panel rounded-xl p-5 grid grid-cols-1 gap-3 sm:grid-cols-4 items-end">
        <label className="text-xs text-slate-300">
          <span>Plan</span>
          <select
            value={selectedPlanId}
            onChange={(e) => setSelectedPlanId(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
          >
            {plans.map((p) => (
              <option key={p.id} value={p.id}>{p.name} ({p.durationDays}d)</option>
            ))}
          </select>
        </label>
        <label className="text-xs text-slate-300">
          <span>Max Devices</span>
          <input
            type="number"
            min={1}
            max={10}
            value={maxDevices}
            onChange={(e) => setMaxDevices(Number(e.target.value) || 2)}
            className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
          />
        </label>
        <label className="text-xs text-slate-300">
          <span>Internal Note (optional)</span>
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Customer ref"
            className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
          />
        </label>
        <button
          type="submit"
          disabled={busy || !selectedPlanId}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#087BFF] px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer disabled:opacity-50"
        >
          <KeyRound className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Issue Licence</span>
        </button>
      </form>

      {issuedCode && (
        <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs text-emerald-300 font-medium">{issuedCode.label}</p>
            <p className="mt-1 font-mono text-lg font-semibold text-white">{issuedCode.code}</p>
          </div>
          <CopyButton text={issuedCode.code} label="Copy licence code" />
        </div>
      )}

      <div className="gp-panel overflow-x-auto rounded-xl">
        <table className="w-full min-w-[680px] text-left text-xs">
          <thead className="border-b border-[#087BFF]/15 text-slate-400">
            <tr>
              <th className="px-4 py-3">Hint</th>
              <th className="px-4 py-3">Plan</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Devices</th>
              <th className="px-4 py-3">Expires</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#087BFF]/10">
            {licenses.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-6 text-slate-400">No licences issued yet.</td></tr>
            ) : licenses.map((l) => (
              <tr key={l.id}>
                <td className="px-4 py-2.5 font-mono text-white">
                  {l.code_hint}
                  {l.notes && <p className="font-sans text-[11px] text-slate-400">{l.notes}</p>}
                </td>
                <td className="px-4 py-2.5 text-slate-300">{l.plan_name}</td>
                <td className="px-4 py-2.5">
                  <StatusDot ok={l.status === 'ACTIVE'} label={l.status} />
                </td>
                <td className="px-4 py-2.5 font-mono text-slate-200">{l.active_device_count}/{l.max_devices}</td>
                <td className="px-4 py-2.5 text-slate-300">{formatAdminDate(l.expires_at)}</td>
                <td className="px-4 py-2.5 text-right space-x-2 whitespace-nowrap">
                  {l.status === 'ACTIVE' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleRegenerate(l)}
                        disabled={busy || l.regeneration_count >= l.max_regenerations}
                        className="inline-flex items-center gap-1 rounded border border-[#00D9FF]/30 px-2.5 py-1 text-[11px] text-[#00D9FF] cursor-pointer disabled:opacity-40"
                      >
                        <RotateCcw className="h-3 w-3" aria-hidden="true" />
                        <span>Regenerate ({l.regeneration_count}/{l.max_regenerations})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setRevokeTarget(l)}
                        disabled={busy}
                        className="rounded border border-red-500/30 px-2.5 py-1 text-[11px] text-red-300 cursor-pointer"
                      >
                        Revoke
                      </button>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <ConfirmDialog
        open={Boolean(revokeTarget)}
        title={`Revoke licence ${revokeTarget?.code_hint ?? ''}?`}
        description="Customers using this code will immediately lose premium ad-free access on their next verification."
        confirmLabel="Revoke licence"
        destructive
        busy={busy}
        onCancel={() => setRevokeTarget(null)}
        onConfirm={() => void handleConfirmRevoke()}
      />
    </div>
  );
}

// ---------- 9. ADVERTISING & ERROR AUDITING ----------

export function AdvertisingSection({token}: {token: string}) {
  const [cfg, setCfg] = useState({
    adsEnabled: true,
    rewardedEnabled: true,
    rewardedUnlockMinutes: 30,
    bannerPlacementHome: true,
    bannerPlacementMatches: true,
    bannerPlacementAnalysis: true,
    bannerPlacementStandings: true,
    providerName: 'none-configured',
    notes: '',
  });
  const [events, setEvents] = useState<AdAuditEvent[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await adminGetAds(token);
    if (res.config) {
      setCfg({
        adsEnabled: Number(res.config.ads_enabled ?? 1) === 1,
        rewardedEnabled: Number(res.config.rewarded_enabled ?? 1) === 1,
        rewardedUnlockMinutes: Number(res.config.rewarded_unlock_minutes ?? 30),
        bannerPlacementHome: Number(res.config.banner_placement_home ?? 1) === 1,
        bannerPlacementMatches: Number(res.config.banner_placement_matches ?? 1) === 1,
        bannerPlacementAnalysis: Number(res.config.banner_placement_analysis ?? 1) === 1,
        bannerPlacementStandings: Number(res.config.banner_placement_standings ?? 1) === 1,
        providerName: String(res.config.provider_name ?? 'none-configured'),
        notes: String(res.config.notes ?? ''),
      });
    }
    setEvents(res.events ?? []);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await adminUpdateAds(token, cfg);
      setMsg('Advertising placements updated.');
      await load();
    } finally {
      setBusy(false);
    }
  };

  const logTestError = async () => {
    setBusy(true);
    try {
      await adminLogAdEvent(token, {
        placement: 'home-banner',
        eventType: 'diagnostic-check',
        status: 'WARNING',
        errorCode: 'AD_PROVIDER_UNSET',
        message: 'Diagnostic check: advertising provider adapter not configured yet.',
        providerName: cfg.providerName,
      });
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold text-white">Advertising Controls</h2>
          <p className="mt-1 text-sm text-slate-400">
            Configure ad placements and audit any rendering or provider errors with one-click copy reports.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {msg && (
        <p className="rounded-lg border border-emerald-500/30 bg-emerald-950/30 px-4 py-2 text-xs text-emerald-200">
          {msg}
        </p>
      )}

      <form onSubmit={handleSave} className="gp-panel rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="text-xs text-slate-300">
            <span>Ad Network Label</span>
            <input
              value={cfg.providerName}
              onChange={(e) => setCfg((c) => ({...c, providerName: e.target.value}))}
              className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
            />
          </label>
          <label className="text-xs text-slate-300">
            <span>Rewarded Unlock Duration (min)</span>
            <input
              type="number"
              min={5}
              max={240}
              value={cfg.rewardedUnlockMinutes}
              onChange={(e) => setCfg((c) => ({...c, rewardedUnlockMinutes: Number(e.target.value) || 30}))}
              className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 font-mono text-xs text-white"
            />
          </label>
          <label className="text-xs text-slate-300">
            <span>Notes</span>
            <input
              value={cfg.notes}
              onChange={(e) => setCfg((c) => ({...c, notes: e.target.value}))}
              className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B] px-3 py-2 text-xs text-white"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3 text-xs text-slate-200 sm:grid-cols-3">
          {[
            ['adsEnabled', 'Global Ads Enabled'],
            ['rewardedEnabled', 'Rewarded Unlock Enabled'],
            ['bannerPlacementHome', 'Placement: Home'],
            ['bannerPlacementMatches', 'Placement: Matches'],
            ['bannerPlacementAnalysis', 'Placement: Analysis'],
            ['bannerPlacementStandings', 'Placement: Standings'],
          ].map(([key, label]) => (
            <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(cfg[key as keyof typeof cfg])}
                onChange={(e) => setCfg((c) => ({...c, [key]: e.target.checked}))}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-[#087BFF] px-4 py-2 text-xs font-medium text-white hover:bg-blue-500 cursor-pointer disabled:opacity-50"
          >
            Save Ad Settings
          </button>
          <button
            type="button"
            onClick={() => void logTestError()}
            disabled={busy}
            className="rounded-lg border border-amber-500/35 px-3.5 py-2 text-xs font-medium text-amber-200 cursor-pointer disabled:opacity-50"
          >
            Record Diagnostic Check
          </button>
        </div>
      </form>

      <div className="gp-panel rounded-xl overflow-hidden">
        <div className="border-b border-[#087BFF]/15 px-4 py-3 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">Advertising Audit &amp; Error Events</h3>
        </div>
        <div className="divide-y divide-[#087BFF]/10">
          {events.length === 0 ? (
            <p className="px-4 py-6 text-xs text-slate-400">No advertising audit events recorded yet.</p>
          ) : events.map((ev) => {
            const fullReport = JSON.stringify(
              {
                id: ev.id,
                timestamp: ev.created_at,
                placement: ev.placement,
                eventType: ev.event_type,
                status: ev.status,
                errorCode: ev.error_code,
                provider: ev.provider_name,
                message: ev.message,
              },
              null,
              2
            );
            return (
              <div key={ev.id} className="px-4 py-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    {ev.status === 'SUCCESS' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                    )}
                    <span className="font-medium text-white">{ev.placement}</span>
                    <span className="font-mono text-[11px] text-slate-400">{ev.error_code ?? ev.event_type}</span>
                  </div>
                  <span className="text-[11px] text-slate-400">{formatAdminDate(ev.created_at)}</span>
                </div>
                <p className="text-slate-300">{ev.message}</p>
                <div className="flex flex-wrap gap-2">
                  {ev.error_code && <CopyButton text={ev.error_code} label="Copy code" />}
                  <CopyButton text={ev.message} label="Copy message" />
                  <CopyButton text={fullReport} label="Copy report" />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
