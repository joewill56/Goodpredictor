import {
  ArrowRight,
  BookOpen,
  Calculator,
  CheckSquare,
  ShieldCheck,
  SlidersHorizontal,
  Trophy,
} from 'lucide-react';
import {EmptyPanel, ErrorPanel, LoadingPanel} from '../components/DataStatePanels';
import {MatchCard} from '../components/MatchCard';
import {formatPct} from '../engine/statistics';
import type {
  Competition,
  EnrichedFixture,
  EntitlementState,
  ExperienceMode,
  MatchResultEntry,
  NavRoute,
} from '../types/football';

interface HomePageProps {
  fixtures: EnrichedFixture[];
  competitions: Competition[];
  results: MatchResultEntry[];
  mode: ExperienceMode;
  entitlement: EntitlementState;
  loading: boolean;
  refreshing?: boolean;
  error: string | null;
  onRetry: () => void;
  onModeChange: (mode: ExperienceMode) => void;
  onNavigate: (route: NavRoute) => void;
  onAnalyzeFixture: (fixtureId: string) => void;
  onOpenOnboarding: () => void;
  onOpenGlossary: (termId?: string) => void;
  onOpenRewardModal: () => void;
}

export function HomePage({
  fixtures,
  competitions,
  results,
  mode,
  entitlement,
  loading,
  refreshing = false,
  error,
  onRetry,
  onModeChange,
  onNavigate,
  onAnalyzeFixture,
  onOpenOnboarding,
  onOpenGlossary,
  onOpenRewardModal,
}: HomePageProps) {
  const todayFixtures = fixtures.filter((f) => f.fixture.bucket === 'today');
  const liveFixtures = fixtures.filter((f) => f.fixture.status === 'LIVE');
  const avgConfidence =
    fixtures.reduce((acc, f) => acc + f.prediction.confidenceScore, 0) / Math.max(1, fixtures.length);
  const highestProbFixture = [...fixtures].sort(
    (a, b) => b.prediction.primaryProbability - a.prediction.primaryProbability
  )[0];
  const valueCount = fixtures.filter((f) => f.prediction.bestValueEdge !== null).length;

  const isAdsFree =
    entitlement.adsFree ||
    (entitlement.rewardedUnlockUntil !== null && entitlement.rewardedUnlockUntil > Date.now());

  return (
    <div className="space-y-8">
      {/* Studio Hero surface layered over the fixed full-page background video */}
      <section className="relative overflow-hidden rounded-2xl border border-[#087BFF]/28 bg-[#05091B]/68 backdrop-blur-[2px] shadow-[0_24px_60px_-28px_rgba(8,123,255,0.35)]">
        <div
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 70% 90% at 88% 20%, rgba(133, 43, 255, 0.18) 0%, transparent 62%), radial-gradient(ellipse 65% 85% at 15% 85%, rgba(8, 123, 255, 0.16) 0%, transparent 64%)',
          }}
          aria-hidden="true"
        />

        {/* Subtle bottom electric-to-purple hairline */}
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-75"
          style={{
            background:
              'linear-gradient(90deg, rgba(8,123,255,0.65) 0%, rgba(0,217,255,0.65) 45%, rgba(133,43,255,0.65) 80%, rgba(213,44,255,0.35) 100%)',
          }}
          aria-hidden="true"
        />

        <div className="relative z-10 grid grid-cols-1 items-center gap-8 px-6 py-10 sm:px-10 sm:py-14 lg:grid-cols-12">
          <div className="lg:col-span-8">
            <p className="text-xs font-medium tracking-wide text-[#00D9FF]">
              GOOD PREDICTOR · Predict • Analyse • Win Smarter
            </p>
            <h1 className="mt-3 text-3xl font-semibold tracking-tight text-[#F5F7FF] sm:text-5xl">
              Understand the game. Analyse the numbers.
            </h1>
            <p className="mt-4 max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
              Transparent football predictions powered by Elo ratings, expected goals (xG), and
              Poisson distributions. Every probability separates outcome likelihood from model
              confidence.
            </p>

            <div className="mt-7 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('today')}
                className="gp-btn-primary inline-flex items-center gap-2 rounded-lg px-5 py-2.5 text-sm font-medium cursor-pointer whitespace-nowrap"
              >
                <span>Explore Today’s Matches</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onOpenOnboarding}
                className="inline-flex items-center gap-2 rounded-lg border border-[#087BFF]/35 bg-[#0A1533]/85 px-4 py-2.5 text-sm font-medium text-[#F5F7FF] transition-colors hover:border-[#00D9FF]/60 hover:bg-[#0D1B3F] cursor-pointer whitespace-nowrap"
              >
                <BookOpen className="h-4 w-4 text-[#00D9FF]" aria-hidden="true" />
                <span>Beginner Guide</span>
              </button>
            </div>

            {/* Mode toggle inline below CTA */}
            <div className="mt-6 flex flex-wrap items-center gap-3 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#00D9FF]" aria-hidden="true" />
                <span>Current experience:</span>
              </span>
              <div className="inline-flex rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 p-1">
                <button
                  type="button"
                  onClick={() => onModeChange('simple')}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'simple'
                      ? 'bg-[#087BFF] text-[#F5F7FF]'
                      : 'text-slate-400 hover:text-[#F5F7FF]'
                  }`}
                >
                  Simple Mode
                </button>
                <button
                  type="button"
                  onClick={() => onModeChange('advanced')}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    mode === 'advanced'
                      ? 'bg-[#852BFF] text-[#F5F7FF]'
                      : 'text-slate-400 hover:text-[#F5F7FF]'
                  }`}
                >
                  Advanced Mode
                </button>
              </div>
            </div>
          </div>

          {/* Right studio spotlight panel derived strictly from real computed fixture projections */}
          {highestProbFixture && (
            <div className="gp-panel-purple rounded-xl p-5 lg:col-span-4">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                <span className="text-[#00D9FF] font-medium">Top model projection</span>
                <span className="font-mono tabular-nums">
                  {highestProbFixture.competition.shortName}
                </span>
              </div>
              <p className="mt-2.5 text-base font-semibold text-[#F5F7FF]">
                {highestProbFixture.fixture.homeTeamName} vs {highestProbFixture.fixture.awayTeamName}
              </p>
              <div className="mt-4 flex items-end justify-between gap-4 border-t border-[#852BFF]/20 pt-3.5">
                <div>
                  <p className="text-[11px] text-slate-400">Primary selection</p>
                  <p className="mt-0.5 text-sm font-semibold text-[#F5F7FF]">
                    {highestProbFixture.prediction.selections.result1X2.code} ·{' '}
                    {highestProbFixture.prediction.selections.result1X2.label}
                  </p>
                </div>
                <p className="font-mono text-2xl font-semibold text-[#00D9FF] tabular-nums">
                  {formatPct(highestProbFixture.prediction.primaryProbability, 0)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onAnalyzeFixture(highestProbFixture.fixture.id)}
                className="mt-4 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#087BFF]/35 bg-[#0A1533] px-3.5 py-2 text-xs font-medium text-[#F5F7FF] transition-colors hover:border-[#00D9FF]/60 hover:bg-[#0D1B3F] cursor-pointer"
              >
                <span>Inspect match model</span>
                <ArrowRight className="h-3.5 w-3.5 text-[#00D9FF]" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Live matches section (rendered automatically whenever real LIVE fixtures are present) */}
      {liveFixtures.length > 0 && (
        <section aria-label="Live matches">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2.5 text-xl font-semibold text-[#F5F7FF]">
              <span className="gp-live-dot inline-flex h-2.5 w-2.5 rounded-full bg-red-500" aria-hidden="true" />
              <span>Live Matches</span>
            </h2>
            <span className="font-mono text-xs text-red-400 tabular-nums">
              {liveFixtures.length} in play
            </span>
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            {liveFixtures.map((item) => (
              <MatchCard
                key={item.fixture.id}
                item={item}
                mode={mode}
                onAnalyze={onAnalyzeFixture}
                onOpenGlossary={(id) => onOpenGlossary(id)}
              />
            ))}
          </div>
        </section>
      )}

      {/* Summary metrics row */}
      <section aria-label="Workspace summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="gp-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Today’s fixtures</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#F5F7FF] tabular-nums">
            {loading ? '—' : todayFixtures.length}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {loading
              ? 'Loading queue…'
              : `${fixtures.length} total scheduled or live`}
          </p>
        </div>

        <div className="gp-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Average model confidence</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#F5F7FF] tabular-nums">
            {loading || fixtures.length === 0 ? (
              '—'
            ) : (
              <>
                {Math.round(avgConfidence)}
                <span className="text-sm font-normal text-slate-400">/100</span>
              </>
            )}
          </p>
          <p className="mt-1 text-xs text-slate-400">Agreement + data depth index</p>
        </div>

        <div className="gp-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Highest 1X2 probability</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#00D9FF] tabular-nums">
            {!loading && highestProbFixture
              ? formatPct(highestProbFixture.prediction.primaryProbability)
              : '—'}
          </p>
          <p className="mt-1 truncate text-xs text-slate-400">
            {loading
              ? 'Loading projections…'
              : highestProbFixture
                ? highestProbFixture.prediction.primaryPick
                : 'No active fixtures'}
          </p>
        </div>

        <div className="gp-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Positive edge candidates</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
            {loading ? '—' : valueCount}
          </p>
          <p className="mt-1 text-xs text-slate-400">Compared vs. available odds</p>
        </div>
      </section>

      {/* Non-intrusive ad slot for Free tier (suppressed when Premium or unlocked) */}
      {!isAdsFree && (
        <aside className="gp-panel-purple flex flex-wrap items-center justify-between gap-4 rounded-xl px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs text-slate-400">Sponsored placeholder · Free tier</p>
            <p className="mt-1 text-sm text-slate-200">
              No live ads are active during Phase 1. Premium Good Predictor license holders browse
              ad-free, or unlock 30 min via a voluntary preview.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenRewardModal}
              className="rounded-lg border border-[#087BFF]/30 bg-[#0A1533] px-3.5 py-2 text-xs font-medium text-[#F5F7FF] transition-colors hover:border-[#00D9FF]/50 hover:bg-[#0D1B3F] cursor-pointer whitespace-nowrap"
            >
              Unlock 30 min
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ads-free')}
              className="rounded-lg bg-[#852BFF]/25 px-3.5 py-2 text-xs font-medium text-[#E9D5FF] border border-[#852BFF]/40 transition-colors hover:bg-[#852BFF]/35 cursor-pointer whitespace-nowrap"
            >
              Go Ads Free
            </button>
          </div>
        </aside>
      )}

      {/* Featured Today's Matches */}
      <section>
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-[#F5F7FF]">Today’s match slate</h2>
            <p className="mt-1 text-xs text-slate-400">
              Fixtures loaded from <span className="font-mono text-slate-300">/api/fixtures</span>{' '}
              with deterministic Elo + Poisson + Dixon-Coles probabilities.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('today')}
            className="text-xs font-medium text-[#00D9FF] transition-colors hover:text-[#F5F7FF] cursor-pointer whitespace-nowrap"
          >
            View all matches →
          </button>
        </div>

        {loading ? (
          <LoadingPanel
            title="Loading today’s fixtures…"
            description="Requesting scheduled and live matches from the backend API."
          />
        ) : error && fixtures.length === 0 ? (
          <ErrorPanel
            title="Fixtures could not be loaded"
            message={error}
            onRetry={onRetry}
            retrying={refreshing}
          />
        ) : todayFixtures.length === 0 ? (
          <EmptyPanel
            title={
              fixtures.length > 0
                ? 'No fixtures scheduled for today'
                : 'No fixtures available yet'
            }
            description={
              fixtures.length > 0
                ? `There are ${fixtures.length} upcoming matches in the schedule. Open Upcoming Matches to browse them.`
                : 'The backend returned zero scheduled or live fixtures. Once the database migration and API-Football sync run, today’s slate will appear here automatically.'
            }
            actionLabel={fixtures.length > 0 ? 'Refresh slate' : 'Check again'}
            onAction={onRetry}
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {todayFixtures.map((item) => (
              <MatchCard
                key={item.fixture.id}
                item={item}
                mode={mode}
                onAnalyze={onAnalyzeFixture}
                onOpenGlossary={(id) => onOpenGlossary(id)}
              />
            ))}
          </div>
        )}
      </section>

      {/* Tracked Competitions & Recent Results overview */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="gp-panel rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#F5F7FF]">
              <Trophy className="h-4 w-4 text-[#00D9FF]" aria-hidden="true" />
              <span>Tracked Competitions</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('standings')}
              className="text-xs font-medium text-[#00D9FF] hover:text-[#F5F7FF] cursor-pointer whitespace-nowrap"
            >
              Standings →
            </button>
          </div>
          {loading ? (
            <p className="mt-4 text-xs text-slate-400">Loading active competitions…</p>
          ) : competitions.length === 0 ? (
            <p className="mt-4 text-xs leading-relaxed text-slate-400">
              No competitions synced yet. Once leagues are added in the Admin Console, standings and
              fixtures appear here automatically.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[#087BFF]/15">
              {competitions.slice(0, 6).map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#F5F7FF]">{c.name}</p>
                    <p className="text-[11px] text-slate-400">
                      {c.country} · Season {c.season || '—'}
                    </p>
                  </div>
                  <span className="font-mono text-[11px] text-slate-400 whitespace-nowrap">
                    {c.shortName}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="gp-panel rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="flex items-center gap-2 text-base font-semibold text-[#F5F7FF]">
              <CheckSquare className="h-4 w-4 text-emerald-400" aria-hidden="true" />
              <span>Recent Settled Results</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('results')}
              className="text-xs font-medium text-[#00D9FF] hover:text-[#F5F7FF] cursor-pointer whitespace-nowrap"
            >
              All results →
            </button>
          </div>
          {loading ? (
            <p className="mt-4 text-xs text-slate-400">Loading finished match results…</p>
          ) : results.length === 0 ? (
            <p className="mt-4 text-xs leading-relaxed text-slate-400">
              No settled results recorded yet. Finished matches and Brier calibration scores appear
              here after matches complete and settlement runs.
            </p>
          ) : (
            <ul className="mt-4 divide-y divide-[#087BFF]/15">
              {results.slice(0, 6).map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[#F5F7FF]">
                      {r.homeTeam} vs {r.awayTeam}
                    </p>
                    <p className="text-[11px] text-slate-400">{r.competitionName}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0 font-mono tabular-nums">
                    <span className="font-semibold text-[#F5F7FF]">
                      {r.homeScore ?? '–'}–{r.awayScore ?? '–'}
                    </span>
                    {r.primaryPickHit !== null && (
                      <span
                        className={`text-[11px] font-medium ${
                          r.primaryPickHit ? 'text-emerald-400' : 'text-slate-400'
                        }`}
                      >
                        {r.primaryPickHit ? 'Hit' : 'Miss'}
                      </span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Two concise action cards: Glossary + Calculator */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="gp-panel gp-panel-interactive flex flex-col justify-between rounded-xl p-6">
          <div>
            <ShieldCheck className="h-5 w-5 text-[#00D9FF]" aria-hidden="true" />
            <h3 className="mt-3 text-lg font-semibold text-[#F5F7FF]">
              New to football probabilities?
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              Learn what BTTS, Over 1.5, Under 2.5, Double Chance, and decimal odds actually mean —
              and why high probability never guarantees a match outcome.
            </p>
          </div>
          <div className="mt-5 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="rounded-lg bg-[#087BFF]/20 border border-[#087BFF]/35 px-4 py-2 text-xs font-medium text-[#F5F7FF] transition-colors hover:bg-[#087BFF]/30 cursor-pointer"
            >
              Launch 4-step guide
            </button>
            <button
              type="button"
              onClick={() => onOpenGlossary()}
              className="rounded-lg border border-[#087BFF]/25 bg-[#0A1533] px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-[#00D9FF]/50 hover:text-[#F5F7FF] cursor-pointer"
            >
              Open terminology glossary
            </button>
          </div>
        </div>

        <div className="gp-panel gp-panel-interactive flex flex-col justify-between rounded-xl p-6">
          <div>
            <Calculator className="h-5 w-5 text-[#D52CFF]" aria-hidden="true" />
            <h3 className="mt-3 text-lg font-semibold text-[#F5F7FF]">
              Inspect or test the mathematical model
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-300">
              Adjust Elo ratings, expected goals (xG), and Dixon-Coles correlation in real time to
              see how every probability, scoreline cell, and fair odd updates immediately.
            </p>
          </div>
          <div className="mt-5">
            <button
              type="button"
              onClick={() => onNavigate('analysis')}
              className="gp-btn-primary rounded-lg px-4 py-2 text-xs font-medium cursor-pointer"
            >
              Open Match Analysis workbench
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
