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
import {OfflineIndicator,PWAInstallButton} from './components/PWAControls';
import {RewardedAdModal} from './components/RewardedAdModal';
import {ENRICHED_PREVIEW_FIXTURES} from './data/previewFixtures';
import {AdminConsolePage, AdsFreePage, SettingsPage} from './pages/AccountAndAdminPages';
import {AdvancedAnalyticsPage, HistoryResultsPage} from './pages/AnalyticsAndHistoryPage';
import {HomePage} from './pages/HomePage';
import {MatchAnalysisPage} from './pages/MatchAnalysisPage';
import {MatchesPage} from './pages/MatchesPage';
import {LeagueStandingsPage, TeamAnalyticsPage} from './pages/TeamsAndStandingsPage';
import type {EntitlementState, ExperienceMode, NavRoute} from './types/football';

const LOGO_ICON_PATH = '/src/assets/images/willcut_logo_icon_1797973087741.jpg';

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

const STORAGE_MODE_KEY = 'willcut:mode';
const STORAGE_ONBOARDING_KEY = 'willcut:onboarding-seen';

export default function App() {
  const [route, setRoute] = useState<NavRoute>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [selectedFixtureId, setSelectedFixtureId] = useState(
    ENRICHED_PREVIEW_FIXTURES[0].fixture.id
  );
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
            fixtures={ENRICHED_PREVIEW_FIXTURES}
            mode={mode}
            entitlement={entitlement}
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
            fixtures={ENRICHED_PREVIEW_FIXTURES}
            mode={mode}
            onAnalyzeFixture={openAnalyzeFixture}
            onOpenGlossary={openGlossary}
          />
        );
      case 'analysis':
        return (
          <MatchAnalysisPage
            fixtures={ENRICHED_PREVIEW_FIXTURES}
            selectedFixtureId={selectedFixtureId}
            mode={mode}
            onSelectFixture={setSelectedFixtureId}
            onOpenGlossary={openGlossary}
          />
        );
      case 'teams':
        return <TeamAnalyticsPage onOpenGlossary={openGlossary} />;
      case 'standings':
        return <LeagueStandingsPage onOpenGlossary={openGlossary} />;
      case 'advanced':
        return (
          <AdvancedAnalyticsPage
            fixtures={ENRICHED_PREVIEW_FIXTURES}
            onOpenGlossary={openGlossary}
          />
        );
      case 'history':
        return <HistoryResultsPage variant="history" />;
      case 'results':
        return <HistoryResultsPage variant="results" />;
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
    <div className="flex h-full flex-col bg-[#080E1E]">
      {/* Brand header */}
      <div className="flex items-center justify-between border-b border-slate-800/80 px-5 py-4">
        <button
          type="button"
          onClick={() => navigateTo('home')}
          className="flex items-center gap-3 text-left cursor-pointer"
        >
          {logoFailed ? (
            <img src="/icon.svg" alt="WILL CUT logo" className="h-9 w-9 rounded-lg" />
          ) : (
            <img
              src={LOGO_ICON_PATH}
              alt="WILL CUT logo"
              referrerPolicy="no-referrer"
              onError={() => setLogoFailed(true)}
              className="h-9 w-9 rounded-lg object-cover ring-1 ring-slate-700/70"
            />
          )}
          <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap">
            WILL CUT
          </span>
        </button>

        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white lg:hidden cursor-pointer"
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
                      className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-gradient-to-r from-blue-600/20 to-violet-600/15 text-white ring-1 ring-blue-500/30'
                          : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
                      }`}
                      aria-current={active ? 'page' : undefined}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${active ? 'text-blue-400' : 'text-slate-500'}`}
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
        <div className="border-t border-slate-800/80 pt-3">
          <button
            type="button"
            onClick={() => navigateTo('admin')}
            className={`flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-[13px] font-medium transition-colors cursor-pointer ${
              route === 'admin'
                ? 'bg-violet-600/20 text-violet-200 ring-1 ring-violet-500/30'
                : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-100'
            }`}
          >
            <Lock className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
            <span>Admin Console</span>
          </button>
        </div>
      </nav>

      {/* Bottom utility actions */}
      <div className="space-y-2 border-t border-slate-800/80 p-3">
        <button
          type="button"
          onClick={() => openGlossary()}
          className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-800 bg-[#0B1224] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-slate-700 hover:text-white cursor-pointer"
        >
          <BookOpen className="h-3.5 w-3.5 text-blue-300" aria-hidden="true" />
          <span>Terminology Glossary</span>
        </button>
        <PWAInstallButton />
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#060B18] text-[#F8FAFC]">
      {/* Desktop persistent sidebar */}
      <aside className="hidden w-[252px] shrink-0 border-r border-slate-800/80 lg:fixed lg:inset-y-0 lg:left-0 lg:block">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative z-10 w-[264px] max-w-[82vw] border-r border-slate-800 shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[252px]">
        {/* Top bar (clean, single-line, ≤ 15% mobile height) */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-800/80 bg-[#060B18]/90 px-4 py-3 backdrop-blur-md sm:px-6 lg:px-8">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-800 text-slate-300 hover:bg-slate-800 hover:text-white lg:hidden cursor-pointer shrink-0"
              aria-label="Open navigation menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <span className="hidden text-slate-500 sm:inline">WILL CUT</span>
              <span className="hidden text-slate-600 sm:inline" aria-hidden="true">
                /
              </span>
              <span className="truncate font-medium text-white">{ROUTE_TITLES[route]}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div
              className="inline-flex rounded-lg border border-slate-800 bg-[#0B1224] p-0.5"
              role="group"
              aria-label="Experience mode"
            >
              <button
                type="button"
                onClick={() => setMode('simple')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'simple'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Simple
              </button>
              <button
                type="button"
                onClick={() => setMode('advanced')}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'advanced'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Advanced
              </button>
            </div>

            {route !== 'ads-free' && entitlement.tier === 'free' && (
              <button
                type="button"
                onClick={() => navigateTo('ads-free')}
                className="hidden items-center gap-1.5 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-3 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-95 sm:inline-flex whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Go Ads Free</span>
              </button>
            )}
          </div>
        </header>

        {/* Preview transparency ribbon (concise, non-alarmist) */}
        <div className="border-b border-slate-800/70 bg-[#0A1123] px-4 py-2 text-xs text-slate-400 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2">
            <span>
              <strong className="font-medium text-amber-300">Phase 1 Preview:</strong> Fixture inputs
              are clearly labelled preview samples. All probabilities are computed live by
              mathematical Elo + Poisson formulas (zero AI inference).
            </span>
            <button
              type="button"
              onClick={() => setOnboardingOpen(true)}
              className="font-medium text-blue-300 hover:text-blue-200 cursor-pointer whitespace-nowrap"
            >
              How to read predictions
            </button>
          </div>
        </div>

        {/* Page body */}
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {renderPage()}
        </main>

        {/* Quiet responsible footer */}
        <footer className="border-t border-slate-800/80 px-4 py-5 text-xs text-slate-500 sm:px-6 lg:px-8">
          <div className="mx-auto flex max-w-7xl flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <p>
              WILL CUT — Understand the game. Analyse the numbers. Make informed decisions.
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
