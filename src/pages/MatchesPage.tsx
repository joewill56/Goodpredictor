import {Search} from 'lucide-react';
import {useMemo, useState} from 'react';
import {EmptyPanel, ErrorPanel, LoadingPanel} from '../components/DataStatePanels';
import {MatchCard} from '../components/MatchCard';
import {TermInfoButton} from '../components/TermInfoButton';
import {formatPct} from '../engine/statistics';
import type {Competition, EnrichedFixture, ExperienceMode} from '../types/football';

import type {FeaturePermissionsMap} from '../types/marketsAndFeatures';

interface MatchesPageProps {
  variant: 'today' | 'upcoming' | 'predictions' | 'opportunities';
  fixtures: EnrichedFixture[];
  competitions: Competition[];
  mode: ExperienceMode;
  permissions?: FeaturePermissionsMap;
  loading: boolean;
  refreshing?: boolean;
  error: string | null;
  onRetry: () => void;
  onAnalyzeFixture: (fixtureId: string) => void;
  onOpenGlossary: (termId?: string) => void;
}

const META = {
  today: {
    title: 'Today’s Matches',
    subtitle: 'Live and scheduled fixtures for today with Elo + Poisson statistical outputs.',
  },
  upcoming: {
    title: 'Upcoming Matches',
    subtitle: 'Upcoming fixture schedule loaded from the Good Predictor backend.',
  },
  predictions: {
    title: 'Predictions',
    subtitle: 'Full overview of calculated 1X2, Over/Under, Double Chance, and BTTS estimates.',
  },
  opportunities: {
    title: 'Best Statistical Opportunities',
    subtitle:
      'Ranked by model-estimated positive expected value (EV) against available odds. Positive edge never guarantees a result.',
  },
};

export function MatchesPage({
  variant,
  fixtures,
  competitions,
  mode,
  permissions,
  loading,
  refreshing = false,
  error,
  onRetry,
  onAnalyzeFixture,
  onOpenGlossary,
}: MatchesPageProps) {
  const [search, setSearch] = useState('');
  const [compFilter, setCompFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'kickoff' | 'probability' | 'confidence' | 'edge'>(
    variant === 'opportunities' ? 'edge' : 'kickoff'
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = fixtures.filter((item) => {
      if (variant === 'today' && item.fixture.bucket !== 'today') return false;
      if (variant === 'upcoming' && item.fixture.bucket !== 'upcoming') return false;
      if (variant === 'opportunities' && !item.prediction.bestValueEdge) return false;
      if (compFilter !== 'all' && item.fixture.competitionId !== compFilter) return false;
      if (q) {
        return (
          item.fixture.homeTeamName.toLowerCase().includes(q) ||
          item.fixture.awayTeamName.toLowerCase().includes(q) ||
          item.fixture.competitionName.toLowerCase().includes(q)
        );
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'probability') {
        return b.prediction.primaryProbability - a.prediction.primaryProbability;
      }
      if (sortBy === 'confidence') {
        return b.prediction.confidenceScore - a.prediction.confidenceScore;
      }
      if (sortBy === 'edge') {
        return (b.prediction.bestValueEdge?.edgePct ?? -999) - (a.prediction.bestValueEdge?.edgePct ?? -999);
      }
      return new Date(a.fixture.kickoffUtc).getTime() - new Date(b.fixture.kickoffUtc).getTime();
    });
  }, [fixtures, variant, search, compFilter, sortBy]);

  const meta = META[variant];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">{meta.title}</h1>
        <p className="mt-1.5 text-sm text-slate-400">
          {mode === 'simple'
            ? 'Simple win, draw, and away chances with plain-language explanations.'
            : meta.subtitle}
        </p>
      </div>

      {/* Filters toolbar */}
      <div className="gp-panel flex flex-col gap-3 rounded-xl p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by team or competition…"
            className="w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 py-2 pl-9 pr-3 text-sm text-[#F5F7FF] placeholder:text-slate-500 focus:border-[#00D9FF] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by competition"
            value={compFilter}
            onChange={(e) => setCompFilter(e.target.value)}
            className="rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 text-xs text-slate-200 focus:border-[#00D9FF] focus:outline-none"
          >
            <option value="all">All competitions</option>
            {competitions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.shortName}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort matches"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 text-xs text-slate-200 focus:border-[#00D9FF] focus:outline-none"
          >
            <option value="kickoff">Sort: Kickoff time</option>
            <option value="probability">Sort: Highest probability</option>
            <option value="confidence">Sort: Confidence index</option>
            <option value="edge">Sort: Statistical edge (EV)</option>
          </select>
        </div>
      </div>

      {/* Extra summary table when viewing Predictions or Opportunities */}
      {variant === 'opportunities' && filtered.length > 0 && (
        <div className="gp-panel overflow-x-auto rounded-xl">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="border-b border-[#087BFF]/20 text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Fixture</th>
                <th className="px-4 py-3 font-medium">Candidate Market</th>
                <th className="px-4 py-3 text-right font-medium">
                  <span className="inline-flex items-center gap-1">
                    Model Prob
                    <TermInfoButton termId="odds-and-implied" onOpenGlossary={(id) => onOpenGlossary(id)} />
                  </span>
                </th>
                <th className="px-4 py-3 text-right font-medium">Market Odds</th>
                <th className="px-4 py-3 text-right font-medium">
                  <span className="inline-flex items-center gap-1">
                    Theo. Edge
                    <TermInfoButton termId="expected-value" onOpenGlossary={(id) => onOpenGlossary(id)} />
                  </span>
                </th>
                <th className="px-4 py-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#087BFF]/12">
              {filtered.map((item) => {
                const edge = item.prediction.bestValueEdge!;
                return (
                  <tr key={item.fixture.id} className="transition-colors hover:bg-[#087BFF]/10">
                    <td className="px-4 py-3 font-medium text-[#F5F7FF]">
                      {item.fixture.homeTeamName} vs {item.fixture.awayTeamName}
                    </td>
                    <td className="px-4 py-3 text-slate-300">{edge.market}</td>
                    <td className="px-4 py-3 text-right font-mono text-[#00D9FF] tabular-nums">
                      {formatPct(edge.modelProb)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-slate-200 tabular-nums">
                      {edge.marketOdds.toFixed(2)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-medium text-emerald-400 tabular-nums">
                      +{edge.edgePct.toFixed(1)}%
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => onAnalyzeFixture(item.fixture.id)}
                        className="text-xs font-medium text-[#00D9FF] hover:text-[#F5F7FF] cursor-pointer"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {loading ? (
        <LoadingPanel
          title={`Loading ${meta.title.toLowerCase()}…`}
          description="Requesting fixtures and predictions from /api/fixtures."
        />
      ) : error && fixtures.length === 0 ? (
        <ErrorPanel
          title="Unable to load fixtures"
          message={error}
          onRetry={onRetry}
          retrying={refreshing}
        />
      ) : fixtures.length === 0 ? (
        <EmptyPanel
          title="No matches available yet"
          description="Upcoming matches and full statistical predictions will appear here once fixtures are published."
          actionLabel="Retry"
          onAction={onRetry}
        />
      ) : filtered.length === 0 ? (
        <div className="gp-panel rounded-xl px-6 py-12 text-center">
          <p className="text-sm text-slate-300">
            {variant === 'opportunities'
              ? 'No loaded fixtures currently show positive estimated edge against available odds.'
              : variant === 'today'
                ? 'No loaded fixtures are scheduled for today.'
                : 'No fixtures match your current filters.'}
          </p>
          {(search || compFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setCompFilter('all');
              }}
              className="mt-4 rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white hover:bg-slate-700 cursor-pointer"
            >
              Reset filters
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((item) => (
            <MatchCard
              key={item.fixture.id}
              item={item}
              mode={mode}
              permissions={permissions}
              onAnalyze={onAnalyzeFixture}
              onOpenGlossary={onOpenGlossary}
            />
          ))}
        </div>
      )}
    </div>
  );
}
