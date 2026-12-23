import {ArrowRight, BookOpen, Calculator, ShieldCheck, SlidersHorizontal} from 'lucide-react';
import {MatchCard} from '../components/MatchCard';
import {formatPct} from '../engine/statistics';
import type {EnrichedFixture, EntitlementState, ExperienceMode, NavRoute} from '../types/football';

interface HomePageProps {
  fixtures: EnrichedFixture[];
  mode: ExperienceMode;
  entitlement: EntitlementState;
  onModeChange: (mode: ExperienceMode) => void;
  onNavigate: (route: NavRoute) => void;
  onAnalyzeFixture: (fixtureId: string) => void;
  onOpenOnboarding: () => void;
  onOpenGlossary: (termId?: string) => void;
  onOpenRewardModal: () => void;
}

const HERO_PITCH_IMG = '/src/assets/images/willcut_hero_pitch_1797973089265.jpg';

export function HomePage({
  fixtures,
  mode,
  entitlement,
  onModeChange,
  onNavigate,
  onAnalyzeFixture,
  onOpenOnboarding,
  onOpenGlossary,
  onOpenRewardModal,
}: HomePageProps) {
  const todayFixtures = fixtures.filter((f) => f.fixture.bucket === 'today');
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
      {/* Hero section with aerial stadium photography & measured dark scrim */}
      <section className="relative overflow-hidden rounded-2xl border border-slate-800/80 bg-[#080E1E]">
        <img
          src={HERO_PITCH_IMG}
          alt="Aerial night view of a modern football stadium pitch"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover opacity-35"
        />
        <div
          className="absolute inset-0 bg-gradient-to-r from-[#060B18] via-[#060B18]/88 to-[#060B18]/55"
          aria-hidden="true"
        />

        <div className="relative z-10 max-w-3xl px-6 py-10 sm:px-10 sm:py-14">
          <p className="text-xs font-medium text-blue-300">
            Transparent statistical modelling · Elo ratings · Poisson distributions
          </p>
          <h1 className="mt-3 text-3xl font-semibold tracking-tight text-white sm:text-5xl">
            Understand the game. Analyse the numbers.
          </h1>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-slate-300 sm:text-base">
            Make informed football decisions without hype or black-box guesswork. Every probability
            shown here is computed mathematically and separates outcome likelihood from model
            confidence.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('today')}
              className="inline-flex items-center gap-2 rounded-lg bg-gradient-to-r from-blue-600 to-violet-600 px-5 py-2.5 text-sm font-medium text-white shadow-sm transition-opacity hover:opacity-95 cursor-pointer whitespace-nowrap"
            >
              <span>Explore Today’s Matches</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-[#0B1224]/80 px-4 py-2.5 text-sm font-medium text-slate-100 transition-colors hover:border-slate-500 hover:text-white cursor-pointer whitespace-nowrap"
            >
              <BookOpen className="h-4 w-4 text-blue-300" aria-hidden="true" />
              <span>Beginner Guide</span>
            </button>
          </div>

          {/* Mode toggle inline below CTA */}
          <div className="mt-6 flex flex-wrap items-center gap-3 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Current experience:</span>
            </span>
            <div className="inline-flex rounded-lg border border-slate-800 bg-[#060B18]/90 p-1">
              <button
                type="button"
                onClick={() => onModeChange('simple')}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'simple'
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Simple Mode
              </button>
              <button
                type="button"
                onClick={() => onModeChange('advanced')}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  mode === 'advanced'
                    ? 'bg-violet-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Advanced Mode
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Honest preview notice & summary metrics row */}
      <section aria-label="Workspace summary" className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-5">
          <p className="text-xs text-slate-400">Today’s preview fixtures</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
            {todayFixtures.length}
          </p>
          <p className="mt-1 text-xs text-slate-400">{fixtures.length} total scheduled in queue</p>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-5">
          <p className="text-xs text-slate-400">Average model confidence</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
            {Math.round(avgConfidence)}
            <span className="text-sm font-normal text-slate-400">/100</span>
          </p>
          <p className="mt-1 text-xs text-slate-400">Agreement + data depth index</p>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-5">
          <p className="text-xs text-slate-400">Highest 1X2 probability</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-blue-300 tabular-nums">
            {highestProbFixture ? formatPct(highestProbFixture.prediction.primaryProbability) : '—'}
          </p>
          <p className="mt-1 truncate text-xs text-slate-400">
            {highestProbFixture ? highestProbFixture.prediction.primaryPick : 'Awaiting fixtures'}
          </p>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-5">
          <p className="text-xs text-slate-400">Positive edge candidates</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-emerald-400 tabular-nums">
            {valueCount}
          </p>
          <p className="mt-1 text-xs text-slate-400">Compared vs. preview odds</p>
        </div>
      </section>

      {/* Non-intrusive ad slot for Free tier (suppressed when Premium or unlocked) */}
      {!isAdsFree && (
        <aside className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-[#090F20] px-5 py-4">
          <div className="min-w-0">
            <p className="text-xs text-slate-400">Sponsored placeholder · Free tier</p>
            <p className="mt-1 text-sm text-slate-200">
              No live ads are active during Phase 1. Premium <span className="font-mono">WILL-</span>{' '}
              license holders browse ad-free, or unlock 30 min via a voluntary preview.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenRewardModal}
              className="rounded-lg border border-slate-700 bg-[#101933] px-3.5 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-[#152140] cursor-pointer whitespace-nowrap"
            >
              Unlock 30 min
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ads-free')}
              className="rounded-lg bg-violet-600/20 px-3.5 py-2 text-xs font-medium text-violet-200 transition-colors hover:bg-violet-600/30 cursor-pointer whitespace-nowrap"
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
            <h2 className="text-xl font-semibold text-white">Today’s preview slate</h2>
            <p className="mt-1 text-xs text-slate-400">
              Sample fixture parameters computed live with Elo + Poisson + Dixon-Coles. Live feed
              connects in Phase 2.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('today')}
            className="text-xs font-medium text-blue-300 transition-colors hover:text-blue-200 cursor-pointer whitespace-nowrap"
          >
            View all matches →
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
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
      </section>

      {/* Two concise action cards: Glossary + Calculator */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-[#0B1224] p-6">
          <div>
            <ShieldCheck className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            <h3 className="mt-3 text-lg font-semibold text-white">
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
              className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-700 cursor-pointer"
            >
              Launch 4-step guide
            </button>
            <button
              type="button"
              onClick={() => onOpenGlossary()}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 cursor-pointer"
            >
              Open terminology glossary
            </button>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-800/90 bg-[#0B1224] p-6">
          <div>
            <Calculator className="h-5 w-5 text-blue-400" aria-hidden="true" />
            <h3 className="mt-3 text-lg font-semibold text-white">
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
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-500 cursor-pointer"
            >
              Open Match Analysis workbench
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
