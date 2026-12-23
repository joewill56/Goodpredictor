import {Search} from 'lucide-react';
import {useMemo, useState} from 'react';
import {MatchCard} from '../components/MatchCard';
import {TermInfoButton} from '../components/TermInfoButton';
import {PREVIEW_COMPETITIONS} from '../data/previewFixtures';
import {formatPct} from '../engine/statistics';
import type {EnrichedFixture, ExperienceMode} from '../types/football';

interface MatchesPageProps {
  variant: 'today' | 'upcoming' | 'predictions' | 'opportunities';
  fixtures: EnrichedFixture[];
  mode: ExperienceMode;
  onAnalyzeFixture: (fixtureId: string) => void;
  onOpenGlossary: (termId?: string) => void;
}

const META = {
  today: {
    title: 'Today’s Matches',
    subtitle: 'Preview fixture inputs for today with live Elo + Poisson statistical outputs.',
  },
  upcoming: {
    title: 'Upcoming Matches',
    subtitle: 'Look-ahead fixture schedule prepared for Phase 2 automated Cron sync.',
  },
  predictions: {
    title: 'Predictions',
    subtitle: 'Full overview of calculated 1X2, Over/Under, Double Chance, and BTTS estimates.',
  },
  opportunities: {
    title: 'Best Statistical Opportunities',
    subtitle:
      'Ranked by model-estimated positive expected value (EV) against preview odds. Positive edge never guarantees a result.',
  },
};

export function MatchesPage({
  variant,
  fixtures,
  mode,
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
        <p className="mt-1.5 text-sm text-slate-400">{meta.subtitle}</p>
      </div>

      {/* Filters toolbar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-800/90 bg-[#0B1224] p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by team or competition…"
            className="w-full rounded-lg border border-slate-700 bg-[#060B18] py-2 pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filter by competition"
            value={compFilter}
            onChange={(e) => setCompFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-[#060B18] px-3 py-2 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
          >
            <option value="all">All competitions</option>
            {PREVIEW_COMPETITIONS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.shortName}
              </option>
            ))}
          </select>

          <select
            aria-label="Sort matches"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            className="rounded-lg border border-slate-700 bg-[#060B18] px-3 py-2 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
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
        <div className="overflow-x-auto rounded-xl border border-slate-800/90 bg-[#0B1224]">
          <table className="w-full min-w-[680px] text-left text-xs">
            <thead className="border-b border-slate-800 text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Fixture (Preview)</th>
                <th className="px-4 py-3 font-medium">Candidate Market</th>
                <th className="px-4 py-3 text-right font-medium">
                  <span className="inline-flex items-center gap-1">
                    Model Prob
                    <TermInfoButton termId="odds-and-implied" onOpenGlossary={(id) => onOpenGlossary(id)} />
                  </span>
                </th>
                <th className="px-4 py-3 text-right font-medium">Preview Odds</th>
                <th className="px-4 py-3 text-right font-medium">
                  <span className="inline-flex items-center gap-1">
                    Theo. Edge
                    <TermInfoButton termId="expected-value" onOpenGlossary={(id) => onOpenGlossary(id)} />
                  </span>
                </th>
                <th className="px-4 py-3 text-right font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.map((item) => {
                const edge = item.prediction.bestValueEdge!;
                return (
                  <tr key={item.fixture.id} className="hover:bg-[#101933]/60">
                    <td className="px-4 py-3 font-medium text-white">
                      {item.fixture.homeTeamName} vs {item.fixture.awayTeamName}
                    </td>
                    <td className="px-4 py-3 text-slate-300">{edge.market}</td>
                    <td className="px-4 py-3 text-right font-mono text-blue-300 tabular-nums">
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
                        className="text-xs font-medium text-blue-300 hover:text-blue-200 cursor-pointer"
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

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-800 bg-[#0B1224] px-6 py-12 text-center">
          <p className="text-sm text-slate-300">No fixtures match your current filters.</p>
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
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((item) => (
            <MatchCard
              key={item.fixture.id}
              item={item}
              mode={mode}
              onAnalyze={onAnalyzeFixture}
              onOpenGlossary={onOpenGlossary}
            />
          ))}
        </div>
      )}
    </div>
  );
}
