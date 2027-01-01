import {
  Activity,
  BarChart3,
  Database,
  FileText,
  KeyRound,
  LayoutDashboard,
  Lock,
  Megaphone,
  Menu,
  Settings,
  Shield,
  ShieldCheck,
  Table2,
  Target,
  Trophy,
  X,
} from 'lucide-react';
import {useCallback, useState} from 'react';
import {
  ApiClientError,
  adminAuthVerify,
  adminEnrollChallenge,
  adminEnrollVerify,
  adminGetOverview,
  adminGetProviders,
  adminLogin,
  adminLogout,
  adminRecoveryChallenge,
  type AdminLoginResult,
  type AdminOverviewResponse,
  type AdminProvidersResponse,
} from './adminApiClient';
import {
  AdvertisingSection,
  LicensesSection,
  PlansSection,
} from './sections/CommerceAndAdsSections';
import {
  CompetitionsSection,
  FixturesOddsSection,
  OverviewSection,
  PredictionsSection,
  ProvidersSection,
  TeamsStandingsSection,
} from './sections/DataAndProvidersSections';
import {
  LogsMonitoringSection,
  SecurityDevicesSection,
  SystemSettingsSection,
} from './sections/SecurityLogsSettingsSections';
import {assertDevicePasskey, createDevicePasskey, isWebAuthnSupported} from './webauthnClient';

type AdminSectionId =
  | 'overview'
  | 'providers'
  | 'competitions'
  | 'teams'
  | 'fixtures'
  | 'predictions'
  | 'plans'
  | 'licenses'
  | 'advertising'
  | 'security'
  | 'logs'
  | 'settings';

const NAV_ITEMS: Array<{id: AdminSectionId; label: string; icon: typeof LayoutDashboard}> = [
  {id: 'overview', label: 'Overview', icon: LayoutDashboard},
  {id: 'providers', label: 'API Providers', icon: Database},
  {id: 'competitions', label: 'Competitions', icon: Trophy},
  {id: 'teams', label: 'Teams & Standings', icon: Table2},
  {id: 'fixtures', label: 'Fixtures & Odds', icon: BarChart3},
  {id: 'predictions', label: 'Predictions', icon: Target},
  {id: 'plans', label: 'Subscriptions & Plans', icon: Activity},
  {id: 'licenses', label: 'Licence Codes', icon: KeyRound},
  {id: 'advertising', label: 'Advertising', icon: Megaphone},
  {id: 'security', label: 'Devices & Security', icon: Shield},
  {id: 'logs', label: 'Monitoring & Logs', icon: FileText},
  {id: 'settings', label: 'System Settings', icon: Settings},
];

type AuthPhase =
  | {kind: 'password'}
  | {kind: 'enroll'; enrollmentToken: string; username: string; codeConfigured: boolean}
  | {
      kind: 'verify-device';
      loginPayload: Extract<AdminLoginResult, {requiresDeviceVerification: true}>;
      showRecovery: boolean;
    };

export function AdminApp() {
  // Admin bearer token is stored STRICTLY in React memory (never localStorage or sessionStorage).
  const [token, setToken] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [deviceLabel, setDeviceLabel] = useState('');
  const [section, setSection] = useState<AdminSectionId>('overview');
  const [mobileOpen, setMobileOpen] = useState(false);

  // Auth state
  const [authPhase, setAuthPhase] = useState<AuthPhase>({kind: 'password'});
  const [formUser, setFormUser] = useState('');
  const [formPass, setFormPass] = useState('');
  const [formDeviceName, setFormDeviceName] = useState('Primary Admin Device');
  const [formSecretCode, setFormSecretCode] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  // Live data
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [providers, setProviders] = useState<AdminProvidersResponse | null>(null);
  const [dataLoading, setDataLoading] = useState(false);

  const loadCore = useCallback(async (activeToken: string) => {
    setDataLoading(true);
    try {
      const [o, p] = await Promise.all([
        adminGetOverview(activeToken),
        adminGetProviders(activeToken),
      ]);
      setOverview(o);
      setProviders(p);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        setToken(null);
        setAuthPhase({kind: 'password'});
        setAuthError('Your session expired or this device was revoked. Please sign in again.');
      }
    } finally {
      setDataLoading(false);
    }
  }, []);

  const enterSession = useCallback(
    async (sessionToken: string, adminUser: string, devLabel: string) => {
      setToken(sessionToken);
      setUsername(adminUser);
      setDeviceLabel(devLabel);
      setAuthError(null);
      setFormPass('');
      setFormSecretCode('');
      await loadCore(sessionToken);
    },
    [loadCore]
  );

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await adminLogin(formUser.trim(), formPass);
      if ('requiresDeviceEnrollment' in res) {
        setAuthPhase({
          kind: 'enroll',
          enrollmentToken: res.enrollmentToken,
          username: res.username,
          codeConfigured: res.enrollmentCodeConfigured,
        });
      } else {
        setAuthPhase({
          kind: 'verify-device',
          loginPayload: res,
          showRecovery: false,
        });
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleFirstDeviceEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authPhase.kind !== 'enroll') return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const label = formDeviceName.trim() || 'Primary Admin Device';
      const challenge = await adminEnrollChallenge(authPhase.enrollmentToken, {
        enrollmentCode: formSecretCode.trim(),
        label,
      });
      const credential = await createDevicePasskey(challenge);
      const verified = await adminEnrollVerify(authPhase.enrollmentToken, {
        challengeId: challenge.challengeId,
        label,
        credential,
      });
      if (verified.token) {
        await enterSession(verified.token, verified.username ?? authPhase.username, verified.device.label);
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Device enrollment failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handlePasskeySignIn = async () => {
    if (authPhase.kind !== 'verify-device') return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const lp = authPhase.loginPayload;
      const assertion = await assertDevicePasskey({
        challengeId: lp.challengeId,
        challenge: lp.challenge,
        rpId: lp.rpId,
        timeout: lp.timeout,
        allowCredentials: lp.allowCredentials,
      });
      const verified = await adminAuthVerify({challengeId: lp.challengeId, credential: assertion});
      await enterSession(verified.token, verified.username, verified.device.label);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Trusted device verification failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleRecoveryEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authPhase.kind !== 'verify-device') return;
    setAuthBusy(true);
    setAuthError(null);
    try {
      const label = formDeviceName.trim() || 'Replacement Admin Device';
      const challenge = await adminRecoveryChallenge(authPhase.loginPayload.recoveryToken, {
        recoveryCode: formSecretCode.trim(),
        label,
      });
      const credential = await createDevicePasskey(challenge);
      const verified = await adminEnrollVerify(authPhase.loginPayload.recoveryToken, {
        challengeId: challenge.challengeId,
        label,
        credential,
      });
      if (verified.token) {
        await enterSession(
          verified.token,
          verified.username ?? authPhase.loginPayload.username,
          verified.device.label
        );
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Recovery registration failed.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleLogout = async () => {
    if (token) {
      await adminLogout(token).catch(() => undefined);
    }
    setToken(null);
    setOverview(null);
    setProviders(null);
    setAuthPhase({kind: 'password'});
    setAuthError(null);
  };

  if (!token) {
    return (
      <div className="min-h-screen bg-[#05091B] text-[#F5F7FF] flex items-center justify-center p-4">
        <div className="gp-panel w-full max-w-md rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex items-center gap-3">
            <img
              src="/brand/good-predictor-logo.png"
              alt="Good Predictor"
              className="h-9 w-auto object-contain"
            />
          </div>
          <div>
            <h1 className="font-display text-xl font-bold tracking-tight text-white">
              GOOD PREDICTOR ADMIN
            </h1>
            <p className="mt-1 text-xs text-slate-400">
              Private control centre · Protected by trusted device verification (WebAuthn/Passkey).
            </p>
          </div>

          {!isWebAuthnSupported() && (
            <div className="rounded-lg border border-amber-500/35 bg-amber-950/30 p-3 text-xs text-amber-200">
              Your browser does not advertise Passkey / WebAuthn support. Use a modern HTTPS browser to register or verify a trusted device.
            </div>
          )}

          {authError && (
            <div className="rounded-lg border border-red-500/35 bg-red-950/30 p-3 text-xs text-red-200">
              {authError}
            </div>
          )}

          {authPhase.kind === 'password' && (
            <form onSubmit={handlePasswordSubmit} className="space-y-4">
              <label className="block text-xs text-slate-300">
                <span>Administrator Username</span>
                <input
                  required
                  autoComplete="username"
                  value={formUser}
                  onChange={(e) => setFormUser(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#060C22] px-3.5 py-2.5 text-sm text-white focus:border-[#00D9FF] focus:outline-none"
                />
              </label>
              <label className="block text-xs text-slate-300">
                <span>Password</span>
                <input
                  required
                  type="password"
                  autoComplete="current-password"
                  value={formPass}
                  onChange={(e) => setFormPass(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#060C22] px-3.5 py-2.5 text-sm text-white focus:border-[#00D9FF] focus:outline-none"
                />
              </label>
              <button
                type="submit"
                disabled={authBusy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#087BFF] px-4 py-2.5 text-sm font-medium text-white hover:bg-blue-500 cursor-pointer disabled:opacity-60"
              >
                <Lock className="h-4 w-4" aria-hidden="true" />
                <span>{authBusy ? 'Checking credentials…' : 'Continue'}</span>
              </button>
            </form>
          )}

          {authPhase.kind === 'enroll' && (
            <form onSubmit={handleFirstDeviceEnroll} className="space-y-4">
              <div className="rounded-lg border border-[#00D9FF]/30 bg-[#0A1533] p-3 text-xs text-slate-200">
                First-time setup for <strong>{authPhase.username}</strong>. Register your trusted phone or computer passkey using your server enrollment code.
              </div>
              {!authPhase.codeConfigured && (
                <div className="rounded-lg border border-amber-500/35 bg-amber-950/30 p-3 text-xs text-amber-200">
                  <span className="font-mono">ADMIN_DEVICE_ENROLLMENT_CODE</span> is not set in Cloudflare Worker secrets yet. Configure it before completing enrollment.
                </div>
              )}
              <label className="block text-xs text-slate-300">
                <span>Device Name</span>
                <input
                  required
                  value={formDeviceName}
                  onChange={(e) => setFormDeviceName(e.target.value)}
                  placeholder="e.g. Owner iPhone"
                  className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#060C22] px-3.5 py-2.5 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-300">
                <span>Enrollment Code</span>
                <input
                  required
                  type="password"
                  value={formSecretCode}
                  onChange={(e) => setFormSecretCode(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#060C22] px-3.5 py-2.5 text-sm text-white"
                />
              </label>
              <button
                type="submit"
                disabled={authBusy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#852BFF] px-4 py-2.5 text-sm font-medium text-white hover:bg-violet-600 cursor-pointer disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>{authBusy ? 'Waiting for device passkey…' : 'Register Trusted Device'}</span>
              </button>
              <button
                type="button"
                onClick={() => setAuthPhase({kind: 'password'})}
                className="w-full text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Back to sign in
              </button>
            </form>
          )}

          {authPhase.kind === 'verify-device' && !authPhase.showRecovery && (
            <div className="space-y-4">
              <div className="rounded-lg border border-emerald-500/30 bg-emerald-950/25 p-3 text-xs text-emerald-200">
                Password verified for <strong>{authPhase.loginPayload.username}</strong>. Confirm with your registered trusted device passkey to unlock the console.
              </div>
              <button
                type="button"
                onClick={() => void handlePasskeySignIn()}
                disabled={authBusy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-emerald-500 cursor-pointer disabled:opacity-60"
              >
                <ShieldCheck className="h-4 w-4" aria-hidden="true" />
                <span>{authBusy ? 'Verifying device…' : 'Verify with Trusted Device'}</span>
              </button>
              <button
                type="button"
                onClick={() => setAuthPhase({...authPhase, showRecovery: true})}
                className="w-full text-xs text-[#00D9FF] hover:text-white cursor-pointer"
              >
                Lost your device? Register a replacement using recovery code
              </button>
              <button
                type="button"
                onClick={() => setAuthPhase({kind: 'password'})}
                className="w-full text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Back
              </button>
            </div>
          )}

          {authPhase.kind === 'verify-device' && authPhase.showRecovery && (
            <form onSubmit={handleRecoveryEnroll} className="space-y-4">
              <div className="rounded-lg border border-amber-500/30 bg-amber-950/25 p-3 text-xs text-amber-200">
                Enter your server-configured <span className="font-mono">ADMIN_RECOVERY_CODE</span> (or <span className="font-mono">ADMIN_DEVICE_ENROLLMENT_CODE</span>) to register a replacement passkey device. Remember to revoke your lost device immediately afterward.
              </div>
              <label className="block text-xs text-slate-300">
                <span>Replacement Device Name</span>
                <input
                  required
                  value={formDeviceName}
                  onChange={(e) => setFormDeviceName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#060C22] px-3.5 py-2.5 text-sm text-white"
                />
              </label>
              <label className="block text-xs text-slate-300">
                <span>Recovery Code</span>
                <input
                  required
                  type="password"
                  value={formSecretCode}
                  onChange={(e) => setFormSecretCode(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#087BFF]/25 bg-[#060C22] px-3.5 py-2.5 text-sm text-white"
                />
              </label>
              <button
                type="submit"
                disabled={authBusy}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#852BFF] px-4 py-2.5 text-sm font-medium text-white cursor-pointer disabled:opacity-60"
              >
                <span>{authBusy ? 'Registering replacement…' : 'Register Replacement Device'}</span>
              </button>
              <button
                type="button"
                onClick={() => setAuthPhase({...authPhase, showRecovery: false})}
                className="w-full text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Back to passkey prompt
              </button>
            </form>
          )}
        </div>
      </div>
    );
  }

  const sidebar = (
    <div className="flex h-full flex-col bg-[#060C22] border-r border-[#087BFF]/15">
      <div className="flex items-center justify-between gap-2 border-b border-[#087BFF]/15 px-4 py-4">
        <div className="min-w-0">
          <img
            src="/brand/good-predictor-logo.png"
            alt="Good Predictor"
            className="h-7 w-auto object-contain"
          />
          <p className="mt-1.5 font-display text-xs font-bold tracking-wider text-[#00D9FF]">
            GOOD PREDICTOR ADMIN
          </p>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="lg:hidden rounded-lg p-1.5 text-slate-400 hover:text-white cursor-pointer"
          aria-label="Close admin menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-0.5">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setSection(item.id);
                setMobileOpen(false);
              }}
              className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors cursor-pointer ${
                active
                  ? 'bg-gradient-to-r from-[#087BFF]/22 to-[#852BFF]/20 text-white border border-[#00D9FF]/35'
                  : 'border border-transparent text-slate-400 hover:bg-[#0A1533] hover:text-white'
              }`}
            >
              <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-[#00D9FF]' : 'text-slate-500'}`} aria-hidden="true" />
              <span className="truncate">{item.label}</span>
            </button>
          );
        })}
      </nav>
      <div className="border-t border-[#087BFF]/15 p-3 text-[11px] text-slate-400">
        <p className="truncate text-slate-200 font-medium">{username}</p>
        <p className="truncate">Trusted device: {deviceLabel}</p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#05091B] text-[#F5F7FF] flex">
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:block lg:w-[256px] z-20">
        {sidebar}
      </aside>
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-[#05091B]/80 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
          <aside className="relative z-10 w-[268px] max-w-[84vw]">{sidebar}</aside>
        </div>
      )}
      <div className="flex-1 min-w-0 lg:pl-[256px] flex flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-[#087BFF]/15 bg-[#05091B]/90 backdrop-blur-md px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="lg:hidden rounded-lg border border-[#087BFF]/25 bg-[#0A1533] p-2 text-slate-200 cursor-pointer"
              aria-label="Open admin menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <h1 className="font-display text-sm sm:text-base font-bold tracking-wide text-white truncate">
              GOOD PREDICTOR ADMIN
            </h1>
          </div>
          <span className="text-[11px] text-emerald-400 hidden sm:inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Device-locked session</span>
          </span>
        </header>

        <main className="mx-auto w-full max-w-7xl flex-1 p-4 sm:p-6 lg:p-8">
          {section === 'overview' && (
            <OverviewSection
              overview={overview}
              providers={providers}
              loading={dataLoading}
              onRefresh={() => void loadCore(token)}
              onJump={(id) => setSection(id as AdminSectionId)}
            />
          )}
          {section === 'providers' && (
            <ProvidersSection token={token} providers={providers} onReload={() => loadCore(token)} />
          )}
          {section === 'competitions' && <CompetitionsSection token={token} />}
          {section === 'teams' && <TeamsStandingsSection />}
          {section === 'fixtures' && <FixturesOddsSection token={token} />}
          {section === 'predictions' && (
            <PredictionsSection token={token} overview={overview} onReload={() => loadCore(token)} />
          )}
          {section === 'plans' && <PlansSection token={token} />}
          {section === 'licenses' && <LicensesSection token={token} />}
          {section === 'advertising' && <AdvertisingSection token={token} />}
          {section === 'security' && <SecurityDevicesSection token={token} />}
          {section === 'logs' && <LogsMonitoringSection token={token} />}
          {section === 'settings' && (
            <SystemSettingsSection
              token={token}
              secretPresence={overview?.secretPresence ?? {}}
              onLogout={() => void handleLogout()}
            />
          )}
        </main>
      </div>
    </div>
  );
}
