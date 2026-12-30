import {AlertTriangle, CheckCircle2, RotateCcw, ShieldAlert} from 'lucide-react';
import {useMemo, useState} from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {AIAssistantPanel} from '../components/AIAssistantPanel';
import {EmptyPanel, ErrorPanel, LoadingPanel} from '../components/DataStatePanels';
import {TermInfoButton} from '../components/TermInfoButton';
import {formatKickoff, formatPct, predictMatch} from '../engine/statistics';
import type {EnrichedFixture, ExperienceMode} from '../types/football';

interface MatchAnalysisPageProps {
  fixtures: EnrichedFixture[];
  selectedFixtureId: string;
  mode: ExperienceMode;
  loading: boolean;
  refreshing?: boolean;
  error: string | null;
  onRetry: () => void;
  onSelectFixture: (id: string) => void;
  onOpenGlossary: (termId?: string) => void;
}

export function MatchAnalysisPage({
  fixtures,
  selectedFixtureId,
  mode,
  loading,
  refreshing = false,
  error,
  onRetry,
  onSelectFixture,
  onOpenGlossary,
}: MatchAnalysisPageProps) {
  const active = fixtures.find((f) => f.fixture.id === selectedFixtureId) ?? fixtures[0] ?? null;

  // Optional custom parameter overrides so analysts can stress-test the mathematical engine live
  const [customHomeElo, setCustomHomeElo] = useState<number | null>(null);
  const [customAwayElo, setCustomAwayElo] = useState<number | null>(null);
  const [customHomeXg, setCustomHomeXg] = useState<number | null>(null);
  const [customAwayXg, setCustomAwayXg] = useState<number | null>(null);
  const [rho, setRho] = useState(-0.06);

  const isAdjusted =
    customHomeElo !== null ||
    customAwayElo !== null ||
    customHomeXg !== null ||
    customAwayXg !== null ||
    rho !== -0.06;

  const homeTeam = useMemo(
    () =>
      active
        ? {
            ...active.homeTeam,
            eloRating: customHomeElo ?? active.homeTeam.eloRating,
            homeXgAvg: customHomeXg ?? active.homeTeam.homeXgAvg,
          }
        : null,
    [active, customHomeElo, customHomeXg]
  );

  const awayTeam = useMemo(
    () =>
      active
        ? {
            ...active.awayTeam,
            eloRating: customAwayElo ?? active.awayTeam.eloRating,
            awayXgAvg: customAwayXg ?? active.awayTeam.awayXgAvg,
          }
        : null,
    [active, customAwayElo, customAwayXg]
  );

  const prediction = useMemo(() => {
    if (!active || !homeTeam || !awayTeam) return null;
    if (!isAdjusted) return active.prediction;
    return predictMatch(homeTeam, awayTeam, active.competition, active.fixture.marketOdds, {
      dixonColesRho: rho,
    });
  }, [active, homeTeam, awayTeam, isAdjusted, rho]);

  const resetOverrides = () => {
    setCustomHomeElo(null);
    setCustomAwayElo(null);
    setCustomHomeXg(null);
    setCustomAwayXg(null);
    setRho(-0.06);
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-[#F5F7FF] sm:text-3xl">Match Analysis</h1>
          <p className="mt-1 text-sm text-slate-400">
            Interactive Elo + Poisson breakdown and scoreline matrix.
          </p>
        </div>
        <LoadingPanel
          title="Loading match analysis…"
          description="Fetching fixtures, team ratings, and stored model snapshots."
        />
      </div>
    );
  }

  if (error && !active) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-[#F5F7FF] sm:text-3xl">Match Analysis</h1>
        </div>
        <ErrorPanel
          title="Match analysis unavailable"
          message={error}
          onRetry={onRetry}
          retrying={refreshing}
        />
      </div>
    );
  }

  if (!active || !homeTeam || !awayTeam || !prediction) {
    return (
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-[#F5F7FF] sm:text-3xl">Match Analysis</h1>
        </div>
        <EmptyPanel
          title="No fixtures available to analyse"
          description="Once fixtures are synced into the backend database, select any match here to inspect probabilities, scoreline matrices, and model sensitivity."
          actionLabel="Retry"
          onAction={onRetry}
        />
      </div>
    );
  }

  const goalDistData = prediction.homeGoalDistribution.map((d, idx) => ({
    goals: `${d.goals} goals`,
    [homeTeam.shortName]: d.probability,
    [awayTeam.shortName]: prediction.awayGoalDistribution[idx].probability,
  }));

  const modelCompareData = [
    {
      outcome: `Home (${homeTeam.shortName})`,
      Elo: Number((prediction.eloHomeWin * 100).toFixed(1)),
      Poisson: Number((prediction.poissonHomeWin * 100).toFixed(1)),
      Blended: Number((prediction.probHomeWin * 100).toFixed(1)),
    },
    {
      outcome: 'Draw',
      Elo: Number((prediction.eloDraw * 100).toFixed(1)),
      Poisson: Number((prediction.poissonDraw * 100).toFixed(1)),
      Blended: Number((prediction.probDraw * 100).toFixed(1)),
    },
    {
      outcome: `Away (${awayTeam.shortName})`,
      Elo: Number((prediction.eloAwayWin * 100).toFixed(1)),
      Poisson: Number((prediction.poissonAwayWin * 100).toFixed(1)),
      Blended: Number((prediction.probAwayWin * 100).toFixed(1)),
    },
  ];

  const renderForm = (form: Array<'W' | 'D' | 'L'>) => (
    <div className="flex items-center gap-1">
      {form.map((res, idx) => (
        <span
          key={`${res}-${idx}`}
          className={`flex h-6 w-6 items-center justify-center rounded font-mono text-[11px] font-semibold ${
            res === 'W'
              ? 'bg-emerald-500/20 text-emerald-300'
              : res === 'D'
                ? 'bg-slate-700/60 text-slate-200'
                : 'bg-red-500/20 text-red-300'
          }`}
          title={res === 'W' ? 'Win' : res === 'D' ? 'Draw' : 'Loss'}
        >
          {res}
        </span>
      ))}
    </div>
  );

  const confidenceStyle =
    prediction.confidenceLevel === 'STRONG'
      ? 'text-emerald-400'
      : prediction.confidenceLevel === 'MODERATE'
        ? 'text-amber-400'
        : 'text-red-400';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-[#F5F7FF] sm:text-3xl">Match Analysis</h1>
          <p className="mt-1 text-sm text-slate-400">
            {active.fixture.competitionName} · {formatKickoff(active.fixture.kickoffUtc)} ·{' '}
            <span className={active.fixture.isPreview ? 'text-[#00D9FF]/90' : 'text-emerald-400/90'}>
              {active.fixture.isPreview
                ? 'Preview inputs'
                : active.fixture.sourceProvider
                  ? `Source: ${active.fixture.sourceProvider}`
                  : 'Backend inputs'}
            </span>
            {isAdjusted ? ' · Adjusted' : ''}
          </p>
        </div>

        <select
          aria-label="Choose fixture to analyze"
          value={active.fixture.id}
          onChange={(e) => {
            onSelectFixture(e.target.value);
            resetOverrides();
          }}
          className="rounded-lg border border-[#087BFF]/30 bg-[#0A1533] px-3.5 py-2 text-sm text-[#F5F7FF] focus:border-[#00D9FF] focus:outline-none"
        >
          {fixtures.map((item) => (
            <option key={item.fixture.id} value={item.fixture.id}>
              {item.fixture.homeTeamName} vs {item.fixture.awayTeamName}
            </option>
          ))}
        </select>
      </div>

      {/* Matchup summary header */}
      <section className="gp-panel rounded-xl p-6">
        <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-3">
          <div>
            <p className="text-xs text-slate-400">Home</p>
            <h2 className="mt-1 text-xl font-semibold text-[#F5F7FF]">{homeTeam.name}</h2>
            <p className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
              Elo {homeTeam.eloRating} · λ {prediction.lambdaHome.toFixed(2)} xG
            </p>
            <div className="mt-3">{renderForm(homeTeam.recentForm)}</div>
          </div>

          <div className="text-left md:text-center">
            <p className="inline-flex items-center gap-1 text-xs text-slate-400">
              <span>Main prediction ({prediction.selections.result1X2.code})</span>
              <TermInfoButton termId="match-winner" onOpenGlossary={onOpenGlossary} />
            </p>
            <p className="mt-1 text-2xl font-semibold text-white">
              {prediction.selections.result1X2.code} — {prediction.selections.result1X2.label}
            </p>
            <p className="font-mono text-sm text-blue-300 tabular-nums">
              {formatPct(prediction.primaryProbability)} probability
            </p>
            <p className={`mt-2 inline-flex items-center gap-1.5 text-xs font-medium ${confidenceStyle}`}>
              {prediction.confidenceLevel === 'STRONG' ? (
                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              ) : prediction.confidenceLevel === 'MODERATE' ? (
                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>
                {prediction.confidenceLevel} CONFIDENCE ({prediction.confidenceScore}/100)
                {prediction.confidenceProvisional ? ' · Provisional' : ''}
              </span>
            </p>
          </div>

          <div className="md:text-right">
            <p className="text-xs text-slate-400">Away</p>
            <h2 className="mt-1 text-xl font-semibold text-white">{awayTeam.name}</h2>
            <p className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
              Elo {awayTeam.eloRating} · λ {prediction.lambdaAway.toFixed(2)} xG
            </p>
            <div className="mt-3 flex md:justify-end">{renderForm(awayTeam.recentForm)}</div>
          </div>
        </div>

        {/* Simple explanation prose */}
        <p className="mt-6 border-t border-slate-800/80 pt-4 text-sm leading-relaxed text-slate-300">
          {prediction.simpleExplanation}
        </p>
      </section>

      {/* Markets grid: visible in BOTH modes, tailored clarity */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {/* 1X2 & Ranked Double Chance */}
        <div className="gp-panel rounded-xl p-5">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-white">
            <span>Selections (1X2 &amp; Double Chance)</span>
            <TermInfoButton termId="double-chance" onOpenGlossary={onOpenGlossary} />
          </h3>
          <dl className="mt-4 space-y-2.5 text-xs">
            {prediction.selections.all1X2.map((sel) => (
              <div key={sel.code} className="flex items-center justify-between gap-3">
                <dt className="text-slate-300">
                  <span className="mr-2 font-mono font-semibold text-blue-300">{sel.code}</span>
                  {sel.label}
                </dt>
                <dd className="font-mono font-medium text-white tabular-nums">
                  {formatPct(sel.probability)}
                  {!sel.meetsThreshold && (
                    <span className="ml-1.5 text-[10px] text-slate-500">below thr.</span>
                  )}
                </dd>
              </div>
            ))}
            <div className="border-t border-slate-800/70 pt-2.5" />
            {prediction.selections.doubleChanceRanked.map((sel) => (
              <div key={sel.code} className="flex items-center justify-between gap-3">
                <dt className="text-slate-400">
                  <span className="mr-2 font-mono font-semibold text-violet-300">{sel.code}</span>
                  {sel.label}
                </dt>
                <dd className="font-mono font-medium text-slate-100 tabular-nums">
                  {formatPct(sel.probability)}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        {/* Goals Over / Under + BTTS (GG / NG) */}
        <div className="gp-panel rounded-xl p-5">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-white">
            <span>Goals &amp; BTTS (GG / NG)</span>
            <TermInfoButton termId="btts" onOpenGlossary={onOpenGlossary} />
          </h3>
          <dl className="mt-4 space-y-2.5 text-xs">
            {[
              {label: 'Over 0.5 Goals', val: prediction.totals.over05, term: null},
              {label: 'Over 1.5 Goals', val: prediction.totals.over15, term: 'over-15'},
              {label: 'Over 2.5 Goals', val: prediction.totals.over25, term: 'over-25'},
              {label: 'Under 2.5 Goals', val: prediction.totals.under25, term: 'under-25'},
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-3">
                <dt className="inline-flex items-center gap-1 text-slate-400">
                  <span>{row.label}</span>
                  {row.term && <TermInfoButton termId={row.term} onOpenGlossary={onOpenGlossary} />}
                </dt>
                <dd className="font-mono font-medium text-white tabular-nums">
                  {formatPct(row.val)}
                </dd>
              </div>
            ))}
            <div className="border-t border-slate-800/70 pt-2.5" />
            {prediction.selections.allBtts.map((sel) => (
              <div key={sel.code} className="flex items-center justify-between gap-3">
                <dt className="text-slate-300">
                  <span className="mr-2 font-mono font-semibold text-emerald-300">{sel.code}</span>
                  {sel.code === 'GG' ? 'Both Teams Score' : 'At Least One Fails'}
                </dt>
                <dd className="font-mono font-medium text-white tabular-nums">
                  {formatPct(sel.probability)}
                </dd>
              </div>
            ))}
          </dl>
        </div>

        {/* Top Correct Scores */}
        <div className="gp-panel rounded-xl p-5">
          <h3 className="flex items-center gap-1.5 text-sm font-semibold text-white">
            <span>Most Likely Scorelines</span>
            <TermInfoButton termId="correct-score" onOpenGlossary={onOpenGlossary} />
          </h3>
          <div className="mt-4 grid grid-cols-2 gap-2">
            {prediction.topScorelines.slice(0, 6).map((s) => (
              <div
                key={s.label}
                className="flex items-center justify-between rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 px-3 py-2 text-xs"
              >
                <span className="font-mono font-semibold text-white tabular-nums">{s.label}</span>
                <span className="font-mono text-blue-300 tabular-nums">
                  {formatPct(s.probability)}
                </span>
              </div>
            ))}
          </div>
          <p className="mt-3 text-[11px] text-slate-400">
            Selection status: {prediction.selections.note}
          </p>
        </div>
      </section>

      {/* Confidence Classification Breakdown & Risk Factors */}
      <section className="gp-panel rounded-xl p-5">
        <h3 className="flex items-center gap-1.5 text-sm font-semibold text-white">
          <span>Confidence Classification &amp; Risk Factors</span>
          <TermInfoButton termId="probability-vs-confidence" onOpenGlossary={onOpenGlossary} />
        </h3>
        <div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
          <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
            <p className="text-slate-400">Outcome separation</p>
            <p className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
              {(prediction.confidenceBreakdown.probabilitySeparation * 100).toFixed(1)} pp
            </p>
          </div>
          <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
            <p className="text-slate-400">Model stability</p>
            <p className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
              {Math.round(prediction.confidenceBreakdown.modelStability * 100)}%
            </p>
          </div>
          <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
            <p className="text-slate-400">Sample size (avg)</p>
            <p className="mt-1 font-mono text-sm font-semibold text-white tabular-nums">
              {prediction.confidenceBreakdown.averageSampleSize.toFixed(1)} matches
            </p>
          </div>
          <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
            <p className="text-slate-400">Calibration status</p>
            <p className="mt-1 font-mono text-sm font-semibold text-amber-300">
              {prediction.confidenceBreakdown.isProvisional
                ? 'Provisional'
                : `Brier ${prediction.confidenceBreakdown.brierScore?.toFixed(3)}`}
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <ul className="space-y-2 text-xs text-slate-300">
            {prediction.confidenceDrivers.map((d) => (
              <li key={d} className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" aria-hidden="true" />
                <span>{d}</span>
              </li>
            ))}
          </ul>
          <ul className="space-y-2 text-xs text-slate-300">
            {prediction.riskFactors.map((r) => (
              <li key={r} className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Optional safeguarded AI explanation layer */}
      <AIAssistantPanel
        fixture={active.fixture}
        homeTeam={homeTeam}
        awayTeam={awayTeam}
        prediction={prediction}
      />

      {/* Advanced analytical charts & matrix (also available whenever switched to Advanced Mode) */}
      {mode === 'advanced' && (
        <>
          <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {/* Goal Distribution Chart */}
            <div className="gp-panel rounded-xl p-5">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-white">
                <span>Poisson Goal Distribution</span>
                <TermInfoButton termId="poisson-distribution" onOpenGlossary={onOpenGlossary} />
              </h3>
              <p className="mt-1 text-xs text-slate-400">
                Probability (%) of each team scoring 0 through 5+ goals.
              </p>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={goalDistData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(8,123,255,0.16)" />
                    <XAxis dataKey="goals" tick={{fill: '#94A3B8', fontSize: 11}} />
                    <YAxis tick={{fill: '#94A3B8', fontSize: 11}} unit="%" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0A1533',
                        borderColor: 'rgba(0,217,255,0.35)',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#F5F7FF',
                      }}
                    />
                    <Legend wrapperStyle={{fontSize: '12px'}} />
                    <Bar dataKey={homeTeam.shortName} fill="#087BFF" radius={[4, 4, 0, 0]} />
                    <Bar dataKey={awayTeam.shortName} fill="#852BFF" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Elo vs Poisson Comparison */}
            <div className="gp-panel rounded-xl p-5">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-[#F5F7FF]">
                <span>Elo vs. Poisson Outcome Comparison</span>
                <TermInfoButton termId="elo-rating" onOpenGlossary={onOpenGlossary} />
              </h3>
              <p className="mt-1 text-xs text-slate-400">
                Agreement between long-term Elo ratings and goal-rate Poisson simulation.
              </p>
              <div className="mt-4 h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={modelCompareData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(8,123,255,0.16)" />
                    <XAxis dataKey="outcome" tick={{fill: '#94A3B8', fontSize: 11}} />
                    <YAxis tick={{fill: '#94A3B8', fontSize: 11}} unit="%" />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0A1533',
                        borderColor: 'rgba(0,217,255,0.35)',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#F5F7FF',
                      }}
                    />
                    <Legend wrapperStyle={{fontSize: '12px'}} />
                    <Bar dataKey="Elo" fill="#64748B" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Poisson" fill="#00D9FF" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Blended" fill="#852BFF" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>

          {/* Scoreline Heatmap Matrix + Odds Analysis */}
          <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="overflow-x-auto gp-panel rounded-xl p-5">
              <h3 className="text-sm font-semibold text-white">
                Scoreline Probability Matrix ({homeTeam.shortName} rows × {awayTeam.shortName} cols)
              </h3>
              <table className="mt-4 w-full min-w-[380px] border-separate border-spacing-1 text-center font-mono text-xs tabular-nums">
                <thead>
                  <tr className="text-slate-400">
                    <th className="p-1.5 text-[11px] font-normal">H \ A</th>
                    {[0, 1, 2, 3, 4, 5].map((a) => (
                      <th key={a} className="p-1.5 font-medium">
                        {a}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[0, 1, 2, 3, 4, 5].map((h) => (
                    <tr key={h}>
                      <th className="p-1.5 text-slate-400">{h}</th>
                      {[0, 1, 2, 3, 4, 5].map((a) => {
                        const p = prediction.matrix[h][a];
                        const intensity = Math.min(0.85, p * 6.5);
                        return (
                          <td
                            key={a}
                            className="rounded p-2 text-slate-100"
                            style={{backgroundColor: `rgba(8, 123, 255, ${0.1 + intensity * 0.72})`}}
                          >
                            {(p * 100).toFixed(1)}%
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto gp-panel rounded-xl p-5">
              <h3 className="flex items-center gap-1.5 text-sm font-semibold text-white">
                <span>Fair Odds &amp; Implied Edge Analysis</span>
                <TermInfoButton termId="expected-value" onOpenGlossary={onOpenGlossary} />
              </h3>
              <table className="mt-4 w-full min-w-[420px] text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Market</th>
                    <th className="px-2 py-2 text-right font-medium">Model %</th>
                    <th className="px-2 py-2 text-right font-medium">Fair Odds</th>
                    <th className="px-2 py-2 text-right font-medium">Market Odds</th>
                    <th className="py-2 pl-2 text-right font-medium">Edge</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {prediction.oddsComparison.map((row) => (
                    <tr key={row.market}>
                      <td className="py-2.5 pr-3 font-sans text-slate-200">{row.market}</td>
                      <td className="px-2 py-2.5 text-right text-blue-300">
                        {formatPct(row.modelProb)}
                      </td>
                      <td className="px-2 py-2.5 text-right text-slate-300">
                        {row.fairOdds.toFixed(2)}
                      </td>
                      <td className="px-2 py-2.5 text-right text-slate-200">
                        {row.marketOdds ? row.marketOdds.toFixed(2) : '—'}
                      </td>
                      <td
                        className={`py-2.5 pl-2 text-right font-medium ${
                          row.edgePct === null
                            ? 'text-slate-500'
                            : row.edgePct > 0
                              ? 'text-emerald-400'
                              : 'text-red-400'
                        }`}
                      >
                        {row.edgePct === null
                          ? '—'
                          : `${row.edgePct > 0 ? '+' : ''}${row.edgePct.toFixed(1)}%`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Interactive Parameter Stress-Test Sandbox */}
          <section className="gp-panel rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Mathematical Model Sensitivity Controls
                </h3>
                <p className="mt-1 text-xs text-slate-400">
                  Test how live changes to Elo, xG averages, or Dixon-Coles ρ shift probabilities.
                </p>
              </div>
              {isAdjusted && (
                <button
                  type="button"
                  onClick={resetOverrides}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset baseline</span>
                </button>
              )}
            </div>

            <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-5">
              <label className="block text-xs text-slate-300">
                <span className="flex justify-between">
                  <span>{homeTeam.shortName} Elo</span>
                  <span className="font-mono tabular-nums">{homeTeam.eloRating}</span>
                </span>
                <input
                  type="range"
                  min={1400}
                  max={2050}
                  step={5}
                  value={homeTeam.eloRating}
                  onChange={(e) => setCustomHomeElo(Number(e.target.value))}
                  className="mt-2 w-full accent-blue-500"
                />
              </label>

              <label className="block text-xs text-slate-300">
                <span className="flex justify-between">
                  <span>{awayTeam.shortName} Elo</span>
                  <span className="font-mono tabular-nums">{awayTeam.eloRating}</span>
                </span>
                <input
                  type="range"
                  min={1400}
                  max={2050}
                  step={5}
                  value={awayTeam.eloRating}
                  onChange={(e) => setCustomAwayElo(Number(e.target.value))}
                  className="mt-2 w-full accent-violet-500"
                />
              </label>

              <label className="block text-xs text-slate-300">
                <span className="flex justify-between">
                  <span>{homeTeam.shortName} Home xG</span>
                  <span className="font-mono tabular-nums">{homeTeam.homeXgAvg.toFixed(2)}</span>
                </span>
                <input
                  type="range"
                  min={0.5}
                  max={3.5}
                  step={0.05}
                  value={homeTeam.homeXgAvg}
                  onChange={(e) => setCustomHomeXg(Number(e.target.value))}
                  className="mt-2 w-full accent-blue-500"
                />
              </label>

              <label className="block text-xs text-slate-300">
                <span className="flex justify-between">
                  <span>{awayTeam.shortName} Away xG</span>
                  <span className="font-mono tabular-nums">{awayTeam.awayXgAvg.toFixed(2)}</span>
                </span>
                <input
                  type="range"
                  min={0.4}
                  max={3.2}
                  step={0.05}
                  value={awayTeam.awayXgAvg}
                  onChange={(e) => setCustomAwayXg(Number(e.target.value))}
                  className="mt-2 w-full accent-violet-500"
                />
              </label>

              <label className="block text-xs text-slate-300">
                <span className="flex justify-between">
                  <span>Dixon-Coles ρ</span>
                  <span className="font-mono tabular-nums">{rho.toFixed(2)}</span>
                </span>
                <input
                  type="range"
                  min={-0.14}
                  max={0}
                  step={0.01}
                  value={rho}
                  onChange={(e) => setRho(Number(e.target.value))}
                  className="mt-2 w-full accent-emerald-500"
                />
              </label>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
