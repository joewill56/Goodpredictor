import {Database, LineChart as LineChartIcon, ShieldAlert} from 'lucide-react';
import {useMemo} from 'react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {TermInfoButton} from '../components/TermInfoButton';
import {computeEloThreeWay} from '../engine/statistics';
import type {EnrichedFixture} from '../types/football';

interface AdvancedAnalyticsPageProps {
  fixtures: EnrichedFixture[];
  onOpenGlossary: (termId?: string) => void;
}

export function AdvancedAnalyticsPage({fixtures, onOpenGlossary}: AdvancedAnalyticsPageProps) {
  // Real mathematical sensitivity curve computed from Elo formula (no fabricated historical accuracy!)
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
    const avgTotalXg =
      fixtures.reduce((acc, f) => acc + f.prediction.expectedTotalGoals, 0) /
      Math.max(1, fixtures.length);
    const avgOver25 =
      fixtures.reduce((acc, f) => acc + f.prediction.totals.over25, 0) /
      Math.max(1, fixtures.length);
    const avgBtts =
      fixtures.reduce((acc, f) => acc + f.prediction.btts.yes, 0) / Math.max(1, fixtures.length);
    return {avgTotalXg, avgOver25, avgBtts};
  }, [fixtures]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">Advanced Analytics</h1>
        <p className="mt-1 text-sm text-slate-400">
          Mathematical sensitivity curves, model reliability architecture, and calibration readiness.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-5">
          <p className="text-xs text-slate-400">Mean projected total xG</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
            {modelStats.avgTotalXg.toFixed(2)}
          </p>
          <p className="mt-1 text-xs text-slate-400">Across {fixtures.length} preview fixtures</p>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-5">
          <p className="text-xs text-slate-400">Mean Over 2.5 likelihood</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-blue-300 tabular-nums">
            {(modelStats.avgOver25 * 100).toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-slate-400">Derived from Poisson sum</p>
        </div>

        <div className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-5">
          <p className="text-xs text-slate-400">Mean BTTS Yes likelihood</p>
          <p className="mt-2 font-mono text-2xl font-semibold text-violet-300 tabular-nums">
            {(modelStats.avgBtts * 100).toFixed(1)}%
          </p>
          <p className="mt-1 text-xs text-slate-400">Both teams ≥ 1 goal</p>
        </div>
      </div>

      <section className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="flex items-center gap-1.5 text-base font-semibold text-white">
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
              <CartesianGrid strokeDasharray="3 3" stroke="#1E293B" />
              <XAxis dataKey="eloDiff" tick={{fill: '#94A3B8', fontSize: 11}} />
              <YAxis tick={{fill: '#94A3B8', fontSize: 11}} unit="%" domain={[0, 100]} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0B1224',
                  borderColor: '#334155',
                  borderRadius: '8px',
                  fontSize: '12px',
                }}
              />
              <Line type="monotone" dataKey="homeWin" name="Home Win %" stroke="#3B82F6" strokeWidth={2.5} dot={false} />
              <Line type="monotone" dataKey="draw" name="Draw %" stroke="#94A3B8" strokeWidth={2} dot={false} />
              <Line type="monotone" dataKey="awayWin" name="Away Win %" stroke="#8B5CF6" strokeWidth={2.5} dot={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Honest calibration status (NEVER fake Brier Score / hit rates!) */}
      <section className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-6">
        <div className="flex items-start gap-3">
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
          <div>
            <h2 className="text-base font-semibold text-white">
              Model Reliability &amp; Confidence Calibration
            </h2>
            <p className="mt-2 max-w-3xl text-sm leading-relaxed text-slate-300">
              Empirical calibration metrics (Brier Score, Log Loss, and Reliability Diagrams) are
              intentionally unpopulated in Phase 1 because the existing Python prediction history
              has not yet been imported into Cloudflare D1. Rather than inventing historical hit
              rates, WILL CUT will compute real calibration strictly from verified past predictions.
            </p>
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
              <div className="rounded-lg border border-slate-800 bg-[#060B18] p-3.5">
                <p className="text-slate-400">Brier Score</p>
                <p className="mt-1 font-mono text-sm text-slate-300">Awaiting backfill</p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#060B18] p-3.5">
                <p className="text-slate-400">Log Loss (1X2)</p>
                <p className="mt-1 font-mono text-sm text-slate-300">Awaiting backfill</p>
              </div>
              <div className="rounded-lg border border-slate-800 bg-[#060B18] p-3.5">
                <p className="text-slate-400">Sample size evaluated</p>
                <p className="mt-1 font-mono text-sm text-slate-300 tabular-nums">0 matches</p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

export function HistoryResultsPage({variant}: {variant: 'history' | 'results'}) {
  const isHistory = variant === 'history';
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-white sm:text-3xl">
          {isHistory ? 'Prediction History' : 'Results'}
        </h1>
        <p className="mt-1 text-sm text-slate-400">
          {isHistory
            ? 'Immutable archived prediction snapshots stored in Cloudflare D1.'
            : 'Verified final match scores paired with pre-match model evaluations.'}
        </p>
      </div>

      <section className="rounded-xl border border-slate-800/90 bg-[#0B1224] px-6 py-12 text-center">
        {isHistory ? (
          <Database className="mx-auto h-10 w-10 text-blue-400/80" aria-hidden="true" />
        ) : (
          <LineChartIcon className="mx-auto h-10 w-10 text-violet-400/80" aria-hidden="true" />
        )}
        <h2 className="mt-4 text-lg font-semibold text-white">
          No verified historical records imported yet
        </h2>
        <p className="mx-auto mt-2 max-w-xl text-sm leading-relaxed text-slate-400">
          WILL CUT never fabricates past results or fake accuracy percentages. Once the existing
          Python prediction engine archives and data provider feed are migrated into the{' '}
          <span className="font-mono text-slate-300">
            {isHistory ? 'predictions' : 'prediction_evaluations'}
          </span>{' '}
          Cloudflare D1 table in Phase 2, every verified entry will appear here automatically.
        </p>
        <div className="mx-auto mt-6 max-w-md rounded-lg border border-slate-800 bg-[#060B18] p-4 text-left text-xs text-slate-400">
          <p className="font-medium text-slate-200">Schema ready in workers/schema.sql:</p>
          <ul className="mt-2 space-y-1 font-mono text-[11px] text-slate-400">
            <li>• predictions (lambda, 1X2, totals, BTTS, confidence)</li>
            <li>• prediction_evaluations (brier_score, log_loss, pick_hit)</li>
            <li>• fixtures (home_score, away_score, source_provider)</li>
          </ul>
        </div>
      </section>
    </div>
  );
}
