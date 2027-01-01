import {
  CheckCircle2,
  KeyRound,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Sliders,
  Sparkles,
} from 'lucide-react';
import {useCallback, useEffect, useState} from 'react';
import {PWAInstallButton} from '../components/PWAControls';
import {isValidLicenseCode} from '../engine/statistics';
import {
  ApiClientError,
  fetchPublishedPlans,
  verifyLicenseCode,
  type PublishedPlan,
} from '../services/apiClient';
import type {EntitlementState, ExperienceMode} from '../types/football';

function formatPlanDuration(days: number): string {
  if (days === 14) return '2 Weeks';
  if (days === 30) return '1 Month';
  if (days === 90) return '3 Months';
  if (days === 180) return '6 Months';
  if (days === 300) return 'Full Season';
  if (days === 365) return '1 Year';
  return `${days} Days`;
}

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
          Display preferences, learning tools, offline app setup, and access status.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className="gp-panel rounded-xl p-6">
          <h2 className="flex items-center gap-2 text-base font-semibold text-white">
            <Sliders className="h-4 w-4 text-blue-400" aria-hidden="true" />
            <span>Experience Mode</span>
          </h2>
          <p className="mt-2 text-sm text-slate-400">
            Switch between beginner-friendly plain English summaries and full statistical breakdowns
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
              {entitlement.tier === 'premium' ? 'Premium (Active Licence)' : 'Free Tier'}
            </strong>
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {entitlement.licenseHint
              ? `Active code: ${entitlement.licenseHint}`
              : entitlement.rewardedUnlockUntil && entitlement.rewardedUnlockUntil > Date.now()
                ? 'Temporary ad-free unlock is currently active.'
                : 'Free access supported by light advertising. No account registration required.'}
          </p>
          {(entitlement.tier === 'premium' || entitlement.rewardedUnlockUntil) && (
            <button
              type="button"
              onClick={onResetEntitlement}
              className="mt-4 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
            >
              Switch back to Free tier
            </button>
          )}
        </section>

        <section className="gp-panel rounded-xl p-6">
          <h2 className="text-base font-semibold text-white">Learning &amp; Guidance</h2>
          <p className="mt-2 text-sm text-slate-400">
            Revisit the beginner onboarding walkthrough or search the match prediction glossary.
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
          <h2 className="text-base font-semibold text-white">Install App</h2>
          <p className="mt-2 text-sm text-slate-400">
            Install Good Predictor on Android, iPhone, tablet, or desktop for quick home-screen
            launch and smoother browsing.
          </p>
          <div className="mt-4 max-w-xs">
            <PWAInstallButton />
          </div>
        </section>
      </div>

      <section className="gp-panel rounded-xl p-6 text-xs text-slate-400">
        <p className="font-medium text-slate-200">How Predictions Are Calculated</p>
        <p className="mt-1.5 leading-relaxed">
          Every match probability is generated strictly from deterministic statistical modelling
          using team ratings, recent goal performance, and home-advantage adjustments. Predictions
          are informational only and never guarantee match outcomes.
        </p>
      </section>
    </div>
  );
}

interface AdsFreePageProps {
  entitlement: EntitlementState;
  onActivatePreviewLicense: (
    hint: string,
    details?: {
      planName?: string;
      adsFree?: boolean;
      permissions?: Record<string, boolean>;
      token?: string;
    }
  ) => void;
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
  const [plans, setPlans] = useState<PublishedPlan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState<string | null>(null);

  const loadPlans = useCallback(async () => {
    setPlansLoading(true);
    setPlansError(null);
    try {
      const res = await fetchPublishedPlans();
      setPlans(Array.isArray(res.plans) ? res.plans : []);
    } catch (err) {
      setPlansError(
        err instanceof ApiClientError
          ? err.message
          : 'Unable to load available plans right now.'
      );
    } finally {
      setPlansLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = code.trim().toUpperCase();
    if (!isValidLicenseCode(cleaned)) {
      setStatus({
        kind: 'err',
        msg: 'Code format must be GP-XXXX-XXXX-XXXX (letters and numbers).',
      });
      return;
    }

    setStatus({kind: 'checking', msg: 'Verifying your licence code…'});
    try {
      const data = await verifyLicenseCode(cleaned);
      if (data.valid) {
        onActivatePreviewLicense(`${cleaned.slice(0, 9)}••••${cleaned.slice(-4)}`, {
          planName: data.plan,
          adsFree: data.adsFree,
          permissions: data.permissions,
          token: data.token,
        });
        setStatus({
          kind: 'ok',
          msg: `Licence verified (${data.plan ?? 'Premium'}). Advertising is now turned off on this device.`,
        });
        return;
      }
      setStatus({kind: 'err', msg: data.error ?? 'Licence code could not be verified.'});
    } catch (err) {
      setStatus({
        kind: 'err',
        msg:
          err instanceof ApiClientError
            ? err.message
            : 'Unable to verify your licence code right now. Please try again.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">Get Ads Free</h1>
        <p className="mt-1 text-sm text-slate-400">
          Enjoy distraction-free football insights with flexible licence passes — no mandatory account required.
        </p>
      </div>

      {/* Free tier + Voluntary unlock */}
      <div className="gp-panel rounded-xl p-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div>
            <p className="text-xs font-medium text-slate-400">Everyday match followers</p>
            <h2 className="mt-1 text-xl font-semibold text-white">Free Access · ₦0</h2>
            <p className="mt-1.5 text-sm text-slate-300">
              Full access to match predictions, Simple &amp; Advanced modes, team stats, standings, and our learning glossary.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenRewardModal}
            className="inline-flex shrink-0 items-center justify-center gap-2 rounded-lg border border-slate-700 bg-[#101933] px-4 py-2.5 text-xs font-medium text-slate-100 hover:bg-[#152140] cursor-pointer whitespace-nowrap"
          >
            <PlayCircle className="h-4 w-4 text-violet-300" aria-hidden="true" />
            <span>Unlock 30 min ad-free</span>
          </button>
        </div>
      </div>

      {/* Dynamically published Premium Plans (managed externally; NEVER hardcoded) */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-lg font-semibold text-white">Available Premium Plans</h2>
          <button
            type="button"
            onClick={() => void loadPlans()}
            disabled={plansLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-white disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${plansLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>Refresh</span>
          </button>
        </div>

        {plansLoading ? (
          <div className="gp-panel rounded-xl p-6 text-sm text-slate-400">
            Loading available plans…
          </div>
        ) : plansError ? (
          <div className="gp-panel rounded-xl p-6 text-sm text-amber-300">
            {plansError}
          </div>
        ) : plans.length === 0 ? (
          <div className="gp-panel rounded-xl p-6 text-sm text-slate-400">
            No premium passes are currently open for display. You can still enjoy free predictions
            or activate an existing licence code below.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {plans.map((plan) => (
              <div
                key={plan.id}
                className="gp-panel-purple flex flex-col rounded-xl p-5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-medium text-violet-300">
                      {formatPlanDuration(plan.durationDays)}
                    </p>
                    <h3 className="mt-1 text-lg font-semibold text-white">{plan.name}</h3>
                  </div>
                  {plan.promoText && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-[#852BFF]/25 px-2 py-1 text-[10px] font-medium text-[#E9D5FF]">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      {plan.promoText}
                    </span>
                  )}
                </div>

                <p className="mt-3 font-mono text-2xl font-semibold text-white tabular-nums">
                  {plan.priceDisplay}
                </p>

                {plan.description && (
                  <p className="mt-2 text-xs leading-relaxed text-slate-300">
                    {plan.description}
                  </p>
                )}

                <ul className="mt-4 flex-1 space-y-2 text-xs text-slate-200">
                  {plan.adsFree && (
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                      <span>Advertisement-free experience</span>
                    </li>
                  )}
                  {plan.advancedMetricsEnabled && (
                    <li className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                      <span>Full statistical match insights</span>
                    </li>
                  )}
                  {plan.features.map((feat, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                      <span>{feat}</span>
                    </li>
                  ))}
                  {plan.benefits.map((ben, idx) => (
                    <li key={`b-${idx}`} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#00D9FF]" aria-hidden="true" />
                      <span>{ben}</span>
                    </li>
                  ))}
                </ul>

                <p className="mt-4 rounded-lg border border-[#087BFF]/20 bg-[#05091B]/80 px-3 py-2 text-[11px] text-slate-400">
                  Activate using your <span className="font-mono text-slate-200">GP-</span> licence code below.
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Licence Code Activation Form */}
      <section className="gp-panel rounded-xl p-6">
        <h2 className="flex items-center gap-2 text-base font-semibold text-white">
          <KeyRound className="h-4 w-4 text-blue-400" aria-hidden="true" />
          <span>Activate Licence Code</span>
        </h2>
        <p className="mt-1 text-xs text-slate-400">
          Enter your Good Predictor licence code beginning with <span className="font-mono">GP-</span> to unlock ad-free access on this device.
        </p>

        <form onSubmit={handleVerify} className="mt-4 flex flex-col gap-3 sm:flex-row">
          <input
            type="text"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="GP-XXXX-XXXX-XXXX"
            className="flex-1 rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-4 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            aria-label="Good Predictor licence code"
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
            <span>Active licence: {entitlement.licenseHint}</span>
          </p>
        )}
      </section>
    </div>
  );
}
