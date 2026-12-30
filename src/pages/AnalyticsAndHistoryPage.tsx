import {CheckCircle2, ShieldAlert, XCircle} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {EmptyPanel, ErrorPanel, LoadingPanel} from '../components/DataStatePanels';
import {TermInfoButton} from '../components/TermInfoButton';
import {computeEloThreeWay, formatKickoff, formatPct} from '../engine/statistics';
import type {CalibrationSummary, EnrichedFixture, MatchResultEntry} from '../types/football';

interface AdvancedAnalyticsPageProps {
  fixtures: EnrichedFixture[];
  calibration: CalibrationSummary;
  loading: boolean;
  onOpenGlossary: (termId?: string) => void;
}

export function AdvancedAnalyticsPage({
  fixtures,
  calibration,
  loading,
  onOpenGlossary,
}: AdvancedAnalyticsPageProps) {
  // Real mathematical sensitivity curve computed from Elo formula (no fabricated historical accuracy)
  const eloCurve = useMemo(() => {
    const pts = [];
    for (let diff = -300; diff <= 300; diff += 50) {
      const res = computeEloThreeWay(1700 + diff, 1700, 65);
      pts.push({
        eloDiff: diff > 0 ? `+${diff}` : String(diff),
        homeWin: Number((res.home * 100).toFixed(1)),
        draw: Number((res.draw * 100).toFixed(1)),
        awayWin: Number((res.away * 100).toFixed(1)),
      });
    }
    return pts;
  }, []);

  const modelStats = useMemo(() => {
    if (fixtures.length === 0) return null;
    const avgTotalXg =
      fixtures.reduce((acc, f) => acc + f.prediction.expectedTotalGoals, 0) / fixtures.length;
    const avgOver25 =
      fixtures.reduce((acc, f) => acc + f.prediction.totals.over25, 0) / fixtures.length;
    const avgBtts =
      fixtures.reduce((acc, f) => acc + f.prediction.btts.yes, 0) / fixtures.length;
    return {avgTotalXg, avgOver25, avgBtts};
  }, [fixtures]);

  const hasCalibration = calibration.evaluatedCount > 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">Advanced Analytics</h1>
        <p className="mt-1 text-sm text-slate-400">
          Mathematical sensitivity curves, aggregate projection metrics, and empirical calibration
          from settled predictions.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="gp-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Mean projected total xG</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#F5F7FF] tabular-nums">
            {loading || !modelStats ? '—' : modelStats.avgTotalXg.toFixed(2)}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            {loading
              ? 'Loading fixtures…'
              : `Across ${fixtures.length} loaded fixture${fixtures.length === 1 ? '' : 's'}`}
          </p>
        </div>

        <div className="gp-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Mean Over 2.5 likelihood</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#00D9FF] tabular-nums">
            {loading || !modelStats ? '—' : `${(modelStats.avgOver25 * 100).toFixed(1)}%`}
          </p>
          <p className="mt-1 text-xs text-slate-400">Derived from Poisson sum</p>
        </div>

        <div className="gp-panel rounded-xl p-5">
          <p className="text-xs text-slate-400">Mean BTTS Yes likelihood</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-[#D52CFF] tabular-nums">
            {loading || !modelStats ? '—' : `${(modelStats.avgBtts * 100).toFixed(1)}%`}
          </p>
          <p className="mt-1 text-xs text-slate-400">Both teams ≥ 1 goal</p>
        </div>
      </div>

      <section className="gp-panel rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-base font-semibold text-[#F5F7FF]">
              <span>Elo Rating Difference Sensitivity Curve</span>
              <TermInfoButton termId="elo-rating" onOpenGlossary={onOpenGlossary} />
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Exact mathematical 1X2 response as home minus away Elo rating moves from −300 to +300
              (with +65 home-advantage Elo adjustment).
            </p>
          </div>
        </div>
        <div className="mt-4 h-72 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={eloCurve}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(8,123,255,0.16)" />
              <XAxis dataKey="eloDiff" tick={{fill: '#94A3B8', fontSize: 11}} />
              <YAxis tick={{fill: '#94A3B8', fontSize: 11}} unit="%" domain={[0, 100]} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0A1533',
                  borderColor: 'rgba(0,217,255,0.35)',
                  borderRadius: '8px',
                  fontSize: '12px',
                  color: '#F5F7FF',
                }}
              />
              <Line
                type="monotone"
                dataKey="homeWin"
                name="Home Win %"
                stroke="#00D9FF"
                strokeWidth={2.5}
                dot={false}
              />
              <Line
                type="monotone"
                dataKey="draw"
                name="Draw %"
                stroke="#94A3B8"
                strokeWidth={2}
                dot={false}
              />
              <Line
                type="monotone"
                dataKey="awayWin"
                name="Away Win %"
                stroke="#D52CFF"
                strokeWidth={2.5}
                dot={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Honest calibration metrics computed strictly from real evaluated D1 rows */}
      <section className="gp-panel-purple rounded-xl p-6">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#00D9FF]" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-semibold text-[#F5F7FF]">
              Model Reliability &amp; Confidence Calibration
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-300">
              {hasCalibration
                ? 'Empirical calibration metrics below are computed directly from evaluated match predictions returned by /api/results.'
                : 'No evaluated predictions have been settled in Cloudflare D1 yet. Good Predictor never invents historical hit rates — real Brier Score and Log Loss appear here automatically once finished matches are settled.'}
            </p>
            <div className="mt-4 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3.5">
                <p className="text-slate-400">Brier Score (mean)</p>
                <p className="mt-1 font-mono text-sm text-slate-100 tabular-nums">
                  {calibration.meanBrierScore !== null
                    ? calibration.meanBrierScore.toFixed(4)
                    : 'Awaiting results'}
                </p>
              </div>
              <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3.5">
                <p className="text-slate-400">Log Loss (1X2)</p>
                <p className="mt-1 font-mono text-sm text-slate-100 tabular-nums">
                  {calibration.meanLogLoss !== null
                    ? calibration.meanLogLoss.toFixed(4)
                    : 'Awaiting results'}
                </p>
              </div>
              <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3.5">
                <p className="text-slate-400">Primary 1X2 hit rate</p>
                <p className="mt-1 font-mono text-sm text-slate-100 tabular-nums">
                  {calibration.primaryPickHitRate !== null
                    ? formatPct(calibration.primaryPickHitRate)
                    : 'Awaiting results'}
                </p>
              </div>
              <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3.5">
                <p className="text-slate-400">Sample size evaluated</p>
                <p className="mt-1 font-mono text-sm text-slate-100 tabular-nums">
                  {calibration.evaluatedCount} match{calibration.evaluatedCount === 1 ? '' : 'es'}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

interface HistoryResultsPageProps {
  variant: 'history' | 'results';
  results: MatchResultEntry[];
  loading: boolean;
  refreshing?: boolean;
  error: string | null;
  onRetry: () => void;
}

export function HistoryResultsPage({
  variant,
  results,
  loading,
  refreshing = false,
  error,
  onRetry,
}: HistoryResultsPageProps) {
  const isHistory = variant === 'history';
  const [compFilter, setCompFilter] = useState('all');

  const compOptions = useMemo(() => {
    const seen = new Map<string, string>();
    for (const r of results) {
      if (!seen.has(r.competitionId)) seen.set(r.competitionId, r.competitionName);
    }
    return Array.from(seen.entries()).map(([id, name]) => ({id, name}));
  }, [results]);

  const filtered = useMemo(() => {
    const base = isHistory
      ? results.filter((r) => r.primaryCode !== null || r.probHome !== null)
      : results;
    if (compFilter === 'all') return base;
    return base.filter((r) => r.competitionId === compFilter);
  }, [results, isHistory, compFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-white sm:text-3xl">
            {isHistory ? 'Prediction History' : 'Results'}
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            {isHistory
              ? 'Archived pre-match prediction snapshots paired with settled outcomes from /api/results.'
              : 'Verified final match scores and model evaluations returned by /api/results.'}
          </p>
        </div>

        {compOptions.length > 1 && (
          <select
            aria-label="Filter results by competition"
            value={compFilter}
            onChange={(e) => setCompFilter(e.target.value)}
            className="rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 px-3 py-2 text-xs text-slate-200 focus:border-[#00D9FF] focus:outline-none"
          >
            <option value="all">All competitions</option>
            {compOptions.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <LoadingPanel
          title={isHistory ? 'Loading prediction history…' : 'Loading match results…'}
          description="Requesting settled fixtures and evaluations from /api/results."
        />
      ) : error && results.length === 0 ? (
        <ErrorPanel
          title={isHistory ? 'Prediction history unavailable' : 'Results unavailable'}
          message={error}
          onRetry={onRetry}
          retrying={refreshing}
        />
      ) : filtered.length === 0 ? (
        <EmptyPanel
          title={
            isHistory
              ? 'No archived prediction snapshots returned yet'
              : 'No settled match results returned yet'
          }
          description="Good Predictor never fabricates past results or accuracy percentages. Once finished matches are synced and settled into the database, verified entries will appear here automatically."
          actionLabel="Retry"
          onAction={onRetry}
        />
      ) : (
        <div className="gp-panel overflow-x-auto rounded-xl">
          <table className="w-full min-w-[780px] text-left text-xs">
            <thead className="border-b border-[#087BFF]/20 text-slate-400">
              <tr>
                <th className="px-4 py-3 font-medium">Kickoff</th>
                <th className="px-4 py-3 font-medium">Competition</th>
                <th className="px-4 py-3 font-medium">Match</th>
                <th className="px-3 py-3 text-center font-medium">Score</th>
                <th className="px-3 py-3 font-medium">Prediction</th>
                <th className="px-3 py-3 text-right font-medium">Confidence</th>
                <th className="px-3 py-3 text-right font-medium">Brier</th>
                <th className="px-4 py-3 text-center font-medium">Outcome</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#087BFF]/12">
              {filtered.map((row) => (
                <tr key={row.id} className="transition-colors hover:bg-[#087BFF]/10">
                  <td className="px-4 py-3 font-mono text-slate-400 whitespace-nowrap tabular-nums">
                    {formatKickoff(row.kickoffUtc)}
                  </td>
                  <td className="px-4 py-3 text-slate-300">{row.competitionName}</td>
                  <td className="px-4 py-3 font-medium text-[#F5F7FF]">
                    {row.homeTeam} vs {row.awayTeam}
                  </td>
                  <td className="px-3 py-3 text-center font-mono font-semibold text-[#00D9FF] tabular-nums">
                    {row.homeScore !== null && row.awayScore !== null
                      ? `${row.homeScore}–${row.awayScore}`
                      : '—'}
                  </td>
                  <td className="px-3 py-3 text-slate-200">
                    {row.primaryCode ? (
                      <span className="font-mono text-[#00D9FF]">{row.primaryCode}</span>
                    ) : null}
                    {row.primaryCode && row.primaryPick ? ' · ' : ''}
                    <span>{row.primaryPick ?? '—'}</span>
                    {row.primaryProbability !== null && (
                      <span className="ml-1 font-mono text-slate-400 tabular-nums">
                        ({formatPct(row.primaryProbability, 0)})
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-300 tabular-nums">
                    {row.confidenceLevel
                      ? `${row.confidenceLevel}${row.confidenceScore !== null ? ` (${row.confidenceScore})` : ''}`
                      : '—'}
                  </td>
                  <td className="px-3 py-3 text-right font-mono text-slate-300 tabular-nums">
                    {row.brierScore !== null ? row.brierScore.toFixed(3) : '—'}
                  </td>
                  <td className="px-4 py-3 text-center">
                    {row.primaryPickHit === true ? (
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-400">
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Hit</span>
                      </span>
                    ) : row.primaryPickHit === false ? (
                      <span className="inline-flex items-center gap-1 font-medium text-red-400">
                        <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Miss</span>
                      </span>
                    ) : (
                      <span className="text-slate-500">Pending</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
