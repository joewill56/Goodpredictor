import {
  Activity,
  BarChart3,
  BookOpen,
  Calendar,
  CalendarClock,
  CheckSquare,
  History,
  Home,
  Lock,
  Menu,
  RefreshCw,
  Settings,
  Sparkles,
  Table2,
  Target,
  TrendingUp,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import {useEffect, useState} from 'react';
import {GlossaryModal} from './components/GlossaryModal';
import {OnboardingModal} from './components/OnboardingModal';
import {OfflineIndicator, PWAInstallButton} from './components/PWAControls';
import {RewardedAdModal} from './components/RewardedAdModal';
import {StudioBackground} from './components/StudioBackground';
import {useFootballData} from './hooks/useFootballData';
import {AdminConsolePage, AdsFreePage, SettingsPage} from './pages/AccountAndAdminPages';
import {AdvancedAnalyticsPage, HistoryResultsPage} from './pages/AnalyticsAndHistoryPage';
import {HomePage} from './pages/HomePage';
import {MatchAnalysisPage} from './pages/MatchAnalysisPage';
import {MatchesPage} from './pages/MatchesPage';
import {LeagueStandingsPage, TeamAnalyticsPage} from './pages/TeamsAndStandingsPage';
import type {EntitlementState, ExperienceMode, NavRoute} from './types/football';

// Official supplied horizontal Good Predictor logo (transparent PNG, preserved aspect ratio ~2.66:1)
const OFFICIAL_LOGO_PATH = '/brand/good-predictor-logo.png';

interface NavGroup {
  label: string;
  items: Array<{id: NavRoute; label: string; icon: typeof Home}>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      {id: 'home', label: 'Home', icon: Home},
      {id: 'today', label: "Today's Matches", icon: Calendar},
      {id: 'upcoming', label: 'Upcoming Matches', icon: CalendarClock},
      {id: 'predictions', label: 'Predictions', icon: Target},
      {id: 'opportunities', label: 'Best Opportunities', icon: TrendingUp},
    ],
  },
  {
    label: 'Analysis',
    items: [
      {id: 'analysis', label: 'Match Analysis', icon: Activity},
      {id: 'teams', label: 'Team Analytics', icon: Users},
      {id: 'standings', label: 'League Standings', icon: Table2},
      {id: 'advanced', label: 'Advanced Analytics', icon: BarChart3},
    ],
  },
  {
    label: 'History & Account',
    items: [
      {id: 'history', label: 'Prediction History', icon: History},
      {id: 'results', label: 'Results', icon: CheckSquare},
      {id: 'settings', label: 'Settings', icon: Settings},
      {id: 'ads-free', label: 'Get Ads Free', icon: Trophy},
    ],
  },
];

const ROUTE_TITLES: Record<NavRoute, string> = {
  home: 'Home',
  today: "Today's Matches",
  upcoming: 'Upcoming Matches',
  predictions: 'Predictions',
  opportunities: 'Best Statistical Opportunities',
  analysis: 'Match Analysis',
  teams: 'Team Analytics',
  standings: 'League Standings',
  advanced: 'Advanced Analytics',
  history: 'Prediction History',
  results: 'Results',
  settings: 'Settings',
  'ads-free': 'Get Ads Free',
  admin: 'Administration',
};

const STORAGE_MODE_KEY = 'gp:mode';
const STORAGE_ONBOARDING_KEY = 'gp:onboarding-seen';

export default function App() {
  const {
    fixtures,
    competitions,
    teams,
    standings,
    results,
    calibration,
    loading,
    refreshing,
    errors,
    health,
    apiBaseUrl,
    status: dataStatus,
    refresh,
    retrySection,
  } = useFootballData();
  const [route, setRoute] = useState<NavRoute>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedFixtureId, setSelectedFixtureId] = useState('');
  const [mode, setMode] = useState<ExperienceMode>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_MODE_KEY);
      return saved === 'advanced' ? 'advanced' : 'simple';
    } catch {
      return 'simple';
    }
  });
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [glossaryState, setGlossaryState] = useState<{open: boolean; termId: string | null}>({
    open: false,
    termId: null,
  });
  const [rewardModalOpen, setRewardModalOpen] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [entitlement, setEntitlement] = useState<EntitlementState>({
    tier: 'free',
    licenseHint: null,
    planName: null,
    adsFree: false,
    rewardedUnlockUntil: null,
  });

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_MODE_KEY, mode);
    } catch {
      // Ignore storage quota errors
    }
  }, [mode]);

  useEffect(() => {
    if (fixtures.length > 0 && !fixtures.some((f) => f.fixture.id === selectedFixtureId)) {
      setSelectedFixtureId(fixtures[0].fixture.id);
    }
  }, [fixtures, selectedFixtureId]);

  const navigateTo = (next: NavRoute) => {
    setRoute(next);
    setMobileMenuOpen(false);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };

  const openAnalyzeFixture = (fixtureId: string) => {
    setSelectedFixtureId(fixtureId);
    navigateTo('analysis');
  };

  const openGlossary = (termId?: string) => {
    setGlossaryState({open: true, termId: termId ?? null});
  };

  const handleRewardUnlocked = (minutes: number) => {
    setEntitlement((prev) => ({
      ...prev,
      rewardedUnlockUntil: Date.now() + minutes * 60 * 1000,
    }));
  };

  const handleActivateLicense = (hint: string) => {
    setEntitlement({
      tier: 'premium',
      licenseHint: hint,
      planName: 'Premium License',
      adsFree: true,
      rewardedUnlockUntil: null,
    });
  };

  const renderPage = () => {
    switch (route) {
      case 'home':
        return (
          <HomePage
            fixtures={fixtures}
            competitions={competitions}
            results={results}
            mode={mode}
            entitlement={entitlement}
            loading={loading}
            refreshing={refreshing}
            error={errors.fixtures}
            onRetry={() => retrySection('fixtures')}
            onModeChange={setMode}
            onNavigate={navigateTo}
            onAnalyzeFixture={openAnalyzeFixture}
            onOpenOnboarding={() => setOnboardingOpen(true)}
            onOpenGlossary={openGlossary}
            onOpenRewardModal={() => setRewardModalOpen(true)}
          />
        );
      case 'today':
      case 'upcoming':
      case 'predictions':
      case 'opportunities':
        return (
          <MatchesPage
            variant={route}
            fixtures={fixtures}
            competitions={competitions}
            mode={mode}
            loading={loading}
            refreshing={refreshing}
            error={errors.fixtures}
            onRetry={() => retrySection('fixtures')}
            onAnalyzeFixture={openAnalyzeFixture}
            onOpenGlossary={openGlossary}
          />
        );
      case 'analysis':
        return (
          <MatchAnalysisPage
            fixtures={fixtures}
            selectedFixtureId={selectedFixtureId}
            mode={mode}
            loading={loading}
            refreshing={refreshing}
            error={errors.fixtures}
            onRetry={() => retrySection('fixtures')}
            onSelectFixture={setSelectedFixtureId}
            onOpenGlossary={openGlossary}
          />
        );
      case 'teams':
        return (
          <TeamAnalyticsPage
            teams={teams}
            loading={loading}
            refreshing={refreshing}
            error={errors.teams}
            onRetry={() => retrySection('teams')}
            onOpenGlossary={openGlossary}
          />
        );
      case 'standings':
        return (
          <LeagueStandingsPage
            competitions={competitions}
            standings={standings}
            loading={loading}
            refreshing={refreshing}
            error={errors.standings}
            onRetry={() => retrySection('standings')}
            onOpenGlossary={openGlossary}
          />
        );
      case 'advanced':
        return (
          <AdvancedAnalyticsPage
            fixtures={fixtures}
            calibration={calibration}
            loading={loading}
            onOpenGlossary={openGlossary}
          />
        );
      case 'history':
        return (
          <HistoryResultsPage
            variant="history"
            results={results}
            loading={loading}
            refreshing={refreshing}
            error={errors.results}
            onRetry={() => retrySection('results')}
          />
        );
      case 'results':
        return (
          <HistoryResultsPage
            variant="results"
            results={results}
            loading={loading}
            refreshing={refreshing}
            error={errors.results}
            onRetry={() => retrySection('results')}
          />
        );
      case 'settings':
        return (
          <SettingsPage
            mode={mode}
            entitlement={entitlement}
            onModeChange={setMode}
            onOpenOnboarding={() => setOnboardingOpen(true)}
            onOpenGlossary={() => openGlossary()}
            onResetEntitlement={() =>
              setEntitlement({
                tier: 'free',
                licenseHint: null,
                planName: null,
                adsFree: false,
                rewardedUnlockUntil: null,
              })
            }
          />
        );
      case 'ads-free':
        return (
          <AdsFreePage
            entitlement={entitlement}
            onActivatePreviewLicense={handleActivateLicense}
            onOpenRewardModal={() => setRewardModalOpen(true)}
          />
        );
      case 'admin':
        return <AdminConsolePage />;
      default:
        return null;
    }
  };

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#060C22]/86 backdrop-blur-md">
      {/* Official horizontal supplied logo linking back to Home */}
      <div className="flex items-center justify-between gap-2 border-b border-[#087BFF]/15 px-4 py-4">
        <button
          type="button"
          onClick={() => navigateTo('home')}
          className="group flex min-w-0 flex-1 flex-col items-start text-left focus-visible:outline-2 focus-visible:outline-[#00D9FF] rounded-lg cursor-pointer"
          aria-label="Go to Good Predictor Home dashboard"
        >
          {logoFailed ? (
            <span className="font-display text-lg font-bold tracking-tight text-[#F5F7FF]">
              GOOD PREDICTOR
            </span>
          ) : (
            <img
              src={OFFICIAL_LOGO_PATH}
              alt="Good Predictor — Predict • Analyse • Win Smarter"
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
              className="h-auto w-full max-w-[208px] object-contain object-left transition-transform duration-200 group-hover:scale-[1.015]"
            />
          )}
          <span className="mt-1.5 pl-0.5 text-[10px] font-medium tracking-wide text-[#00D9FF]/80 whitespace-nowrap">
            Predict • Analyse • Win Smarter
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-[#0D1B3F] hover:text-[#F5F7FF] lg:hidden cursor-pointer"
          aria-label="Close navigation menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation groups (all 13 required views) */}
      <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4" aria-label="Main navigation">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="mb-1.5 px-3 text-[11px] font-medium text-slate-500">{group.label}</p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = route === item.id;
                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => navigateTo(item.id)}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-all duration-150 whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-gradient-to-r from-[#087BFF]/22 to-[#852BFF]/18 text-[#F5F7FF] border border-[#00D9FF]/35 shadow-[inset_0_1px_0_rgba(245,247,255,0.06)]'
                          : 'border border-transparent text-slate-400 hover:bg-[#0A1533]/80 hover:text-[#F5F7FF]'
                      }`}
                      aria-current={active ? 'page' : undefined}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 transition-colors ${
                          active ? 'text-[#00D9FF]' : 'text-slate-500'
                        }`}
                        aria-hidden="true"
                      />
                      <span className="truncate">{item.label}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}

        {/* Protected Admin Console entry */}
        <div className="border-t border-[#087BFF]/15 pt-3">
          <button
            type="button"
            onClick={() => navigateTo('admin')}
            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-all duration-150 cursor-pointer ${
              route === 'admin'
                ? 'bg-[#852BFF]/20 text-[#E9D5FF] border border-[#852BFF]/40'
                : 'border border-transparent text-slate-400 hover:bg-[#0A1533]/80 hover:text-[#F5F7FF]'
            }`}
          >
            <Lock
              className={`h-4 w-4 shrink-0 ${route === 'admin' ? 'text-[#D52CFF]' : 'text-slate-500'}`}
              aria-hidden="true"
            />
            <span>Admin Console</span>
          </button>
        </div>
      </nav>

      {/* Bottom utility actions */}
      <div className="space-y-2 border-t border-[#087BFF]/15 p-3">
        <button
          type="button"
          onClick={() => openGlossary()}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-[#087BFF]/25 bg-[#0A1533] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#00D9FF]/45 hover:text-[#F5F7FF] cursor-pointer"
        >
          <BookOpen className="h-3.5 w-3.5 text-[#00D9FF]" aria-hidden="true" />
          <span>Terminology Glossary</span>
        </button>
        <PWAInstallButton />
      </div>
    </div>
  );

  return (
    <div className="relative flex min-h-screen bg-transparent text-[#F5F7FF]">
      {/* Fixed full-page video + animated cinematic studio background behind all routes */}
      <StudioBackground />

      {/* Desktop persistent sidebar */}
      <aside className="relative z-20 hidden w-[256px] shrink-0 border-r border-[#087BFF]/15 lg:fixed lg:inset-y-0 lg:left-0 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#05091B]/80 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-[272px] max-w-[84vw] border-r border-[#087BFF]/25 shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="relative z-10 flex min-w-0 flex-1 flex-col lg:pl-[256px]">
        {/* Top bar (clean, single-line, compact mobile logo, ≤ 15% mobile height) */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-[#087BFF]/15 bg-[#05091B]/78 px-3.5 py-2.5 backdrop-blur-md sm:px-6 lg:px-8 lg:py-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#087BFF]/25 bg-[#0A1533]/80 text-slate-200 transition-colors hover:border-[#00D9FF]/50 hover:text-[#F5F7FF] lg:hidden cursor-pointer shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>

            {/* Compact official horizontal logo on mobile/tablet linking to Home */}
            <button
              type="button"
              onClick={() => navigateTo('home')}
              className="inline-flex shrink-0 items-center rounded-md focus-visible:outline-2 focus-visible:outline-[#00D9FF] lg:hidden cursor-pointer"
              aria-label="Good Predictor home"
            >
              {logoFailed ? (
                <span className="font-display text-sm font-bold text-[#F5F7FF] whitespace-nowrap">
                  GOOD PREDICTOR
                </span>
              ) : (
                <img
                  src={OFFICIAL_LOGO_PATH}
                  alt="Good Predictor"
                  referrerPolicy="no-referrer"
                  onError={() => setLogoFailed(true)}
                  className="h-8 w-auto max-w-[126px] object-contain sm:h-9 sm:max-w-[148px]"
                />
              )}
            </button>

            {/* Desktop contextual breadcrumb */}
            <div className="hidden min-w-0 items-center gap-2 text-sm lg:flex">
              <button
                type="button"
                onClick={() => navigateTo('home')}
                className="text-slate-400 transition-colors hover:text-[#00D9FF] whitespace-nowrap cursor-pointer"
              >
                Good Predictor
              </button>
              <span className="text-slate-600" aria-hidden="true">
                /
              </span>
              <span className="truncate font-medium text-[#F5F7FF]">{ROUTE_TITLES[route]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className="inline-flex rounded-lg border border-[#087BFF]/25 bg-[#0A1533]/90 p-0.5"
              role="group"
              aria-label="Experience mode"
            >
              <button
                type="button"
                onClick={() => setMode('simple')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'simple'
                    ? 'bg-[#087BFF] text-[#F5F7FF]'
                    : 'text-slate-400 hover:text-[#F5F7FF]'
                }`}
              >
                Simple
              </button>
              <button
                type="button"
                onClick={() => setMode('advanced')}
                className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'advanced'
                    ? 'bg-[#852BFF] text-[#F5F7FF]'
                    : 'text-slate-400 hover:text-[#F5F7FF]'
                }`}
              >
                Advanced
              </button>
            </div>

            {route !== 'ads-free' && entitlement.tier === 'free' && (
              <button
                type="button"
                onClick={() => navigateTo('ads-free')}
                className="gp-btn-primary hidden items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium sm:inline-flex whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Go Ads Free</span>
              </button>
            )}
          </div>
        </header>

        {/* Backend data status ribbon (truthful state, compact refresh control) */}
        <div className="border-b border-[#087BFF]/12 bg-[#071029]/80 px-4 py-2 text-xs text-slate-300 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
            <span>
              {dataStatus === 'loading' && (
                <>
                  <strong className="font-medium text-[#00D9FF]">Connecting:</strong> Checking
                  backend health and loading football data…
                </>
              )}
              {dataStatus === 'connected' && (
                <>
                  <strong className="font-medium text-emerald-400">Live Backend Data:</strong>{' '}
                  {fixtures.length} fixture{fixtures.length === 1 ? '' : 's'} ·{' '}
                  {competitions.length} competition{competitions.length === 1 ? '' : 's'} ·{' '}
                  {teams.length} team{teams.length === 1 ? '' : 's'} ·{' '}
                  {results.length} result{results.length === 1 ? '' : 's'}. Deterministic Elo +
                  Poisson engine active.
                </>
              )}
              {dataStatus === 'empty' && (
                <>
                  <strong className="font-medium text-[#00D9FF]">
                    Backend Reachable · No Data Yet:
                  </strong>{' '}
                  {health?.dbOk
                    ? 'Worker API and D1 database responded cleanly, but football tables are currently empty.'
                    : 'API endpoints responded with empty tables.'}{' '}
                  <button
                    type="button"
                    onClick={() => navigateTo('admin')}
                    className="underline decoration-[#00D9FF]/60 underline-offset-2 hover:text-[#F5F7FF] cursor-pointer"
                  >
                    Open Admin Console
                  </button>{' '}
                  to run a sync.
                </>
              )}
              {dataStatus === 'partial' && (
                <>
                  <strong className="font-medium text-amber-400">Partial API Response:</strong>{' '}
                  Some football data endpoints returned an error. Use Retry on affected views or
                  refresh all data.
                </>
              )}
              {dataStatus === 'error' && (
                <>
                  <strong className="font-medium text-red-400">API Unavailable:</strong> Could not
                  reach the Worker backend at{' '}
                  <span className="font-mono">{apiBaseUrl || 'same-origin /api/*'}</span>. Check
                  CORS settings, Worker deployment, or network access.
                </>
              )}
            </span>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={refresh}
                disabled={loading || refreshing}
                className="inline-flex items-center gap-1 font-medium text-slate-300 transition-colors hover:text-[#F5F7FF] disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <RefreshCw
                  className={`h-3 w-3 ${refreshing ? 'animate-spin text-[#00D9FF]' : ''}`}
                  aria-hidden="true"
                />
                <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
              </button>
              <button
                type="button"
                onClick={() => setOnboardingOpen(true)}
                className="font-medium text-[#00D9FF] transition-colors hover:text-[#F5F7FF] cursor-pointer whitespace-nowrap"
              >
                How to read predictions
              </button>
            </div>
          </div>
        </div>

        {/* Page body with smooth transition key */}
        <main
          key={route}
          className="gp-section-enter mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
        >
          {renderPage()}
        </main>

        {/* Quiet studio footer */}
        <footer className="border-t border-[#087BFF]/15 bg-[#05091B]/65 px-4 py-5 text-xs text-slate-400 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p>
              <span className="font-medium text-[#F5F7FF]">Good Predictor</span> — Predict • Analyse • Win Smarter.
            </p>
            <p>
              Statistical estimates never guarantee match outcomes. Built for informed analysis.
            </p>
          </div>
        </footer>
      </div>

      {/* Modals & Offline Banner */}
      <OnboardingModal
        open={onboardingOpen}
        onClose={() => setOnboardingOpen(false)}
        onComplete={() => {
          try {
            window.localStorage.setItem(STORAGE_ONBOARDING_KEY, '1');
          } catch {
            // ignore
          }
          setOnboardingOpen(false);
        }}
        onOpenGlossary={() => openGlossary()}
      />
      <GlossaryModal
        open={glossaryState.open}
        initialTermId={glossaryState.termId}
        onClose={() => setGlossaryState({open: false, termId: null})}
      />
      <RewardedAdModal
        open={rewardModalOpen}
        onClose={() => setRewardModalOpen(false)}
        onUnlocked={handleRewardUnlocked}
      />
      <OfflineIndicator />
    </div>
  );
}
