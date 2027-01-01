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
import {
  FinalAssessmentCard,
  MarketExplanationPanel,
  PremiumLockCard,
} from '../components/MarketExplanationPanel';
import {TermInfoButton} from '../components/TermInfoButton';
import {formatKickoff, formatPct, predictMatch} from '../engine/statistics';
import type {EnrichedFixture, ExperienceMode} from '../types/football';
import type {FeaturePermissionsMap} from '../types/marketsAndFeatures';

interface MatchAnalysisPageProps {
  fixtures: EnrichedFixture[];
  selectedFixtureId: string;
  mode: ExperienceMode;
  permissions?: FeaturePermissionsMap;
  loading: boolean;
  refreshing?: boolean;
  error: string | null;
  onRetry: () => void;
  onSelectFixture: (id: string) => void;
  onOpenGlossary: (termId?: string) => void;
  onUpgrade?: () => void;
}

export function MatchAnalysisPage({
  fixtures,
  selectedFixtureId,
  mode,
  permissions,
  loading,
  refreshing = false,
  error,
  onRetry,
  onSelectFixture,
  onOpenGlossary,
  onUpgrade,
}: MatchAnalysisPageProps) {
  const active = fixtures.find((f) => f.fixture.id === selectedFixtureId) ?? fixtures[0] ?? null;

  const [customHomeElo, setCustomHomeElo] = useState<number | null>(null);
  const [customAwayElo, setCustomAwayElo] = useState<number | null>(null);
  const [customHomeXg, setCustomHomeXg] = useState<number | null>(null);
  const [customAwayXg, setCustomAwayXg] = useState<number | null>(null);
  const [rho, setRho] = useState(-0.06);

  const canEloPoisson = permissions?.elo_poisson_breakdown ?? false;
  const canHandicaps = permissions?.handicap_markets ?? false;
  const canHalftime = permissions?.halftime_markets ?? false;
  const canHtFt = permissions?.ht_ft_markets ?? false;
  const canCorrectScore = permissions?.correct_score_full ?? false;
  const canExtendedGoals = permissions?.extended_goal_lines ?? false;
  const canTeamTotals = permissions?.team_totals_and_margin ?? false;
  const canBookmaker = permissions?.bookmaker_comparison ?? false;
  const canEv = permissions?.expected_value ?? false;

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
    if (!isAdjusted && active.prediction.extendedMarkets && active.prediction.finalAssessment) {
      return active.prediction;
    }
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
        <h1 className="text-2xl font-semibold text-[#F5F7FF] sm:text-3xl">Match Analysis</h1>
        <LoadingPanel
          title="Loading match breakdown…"
          description="Preparing fixture probabilities and explanations."
        />
      </div>
    );
  }

  if (error && !active) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-[#F5F7FF] sm:text-3xl">Match Analysis</h1>
        <ErrorPanel title="Match analysis unavailable" message={error} onRetry={onRetry} retrying={refreshing} />
      </div>
    );
  }

  if (!active || !homeTeam || !awayTeam || !prediction) {
    return (
      <div className="space-y-6">
        <h1 className="text-2xl font-semibold text-[#F5F7FF] sm:text-3xl">Match Analysis</h1>
        <EmptyPanel
          title="No matches available to analyse"
          description="Please check back once upcoming matches have been published."
          actionLabel="Retry"
          onAction={onRetry}
        />
      </div>
    );
  }

  const ext = prediction.extendedMarkets;
  const assessment = prediction.finalAssessment;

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
        >
          {res}
        </span>
      ))}
    </div>
  );

  const simpleConfidenceLabel =
    prediction.confidenceLevel === 'STRONG'
      ? 'High confidence'
      : prediction.confidenceLevel === 'MODERATE'
        ? 'Moderate confidence'
        : 'Low confidence';

  const confidenceStyle =
    prediction.confidenceLevel === 'STRONG'
      ? 'text-emerald-400'
      : prediction.confidenceLevel === 'MODERATE'
        ? 'text-[#00D9FF]'
        : 'text-amber-400';

  const fixtureSelector = (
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
  );

  // ==================== SIMPLE MODE ANALYSIS (Beginner-Only, No Jargon) ====================
  if (mode === 'simple') {
    const simpleGoalPick =
      prediction.totals.over25 >= 0.54
        ? {label: '3 or more goals (Over 2.5)', prob: prediction.totals.over25}
        : {label: '2 or fewer goals (Under 2.5)', prob: prediction.totals.under25};

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-[#F5F7FF] sm:text-3xl">Simple Match Guide</h1>
            <p className="mt-1 text-sm text-slate-400">
              {active.fixture.competitionName} · {formatKickoff(active.fixture.kickoffUtc)}
            </p>
          </div>
          {fixtureSelector}
        </div>

        {/* Simple Win / Draw / Away Card */}
        <section className="gp-panel rounded-xl p-6">
          <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-3">
            <div>
              <p className="text-xs text-slate-400">Home team</p>
              <h2 className="mt-1 text-xl font-semibold text-[#F5F7FF]">{homeTeam.name}</h2>
              <p className="mt-1 font-mono text-2xl font-semibold text-[#00D9FF]">
                {formatPct(prediction.probHomeWin, 0)}
              </p>
              <p className="text-xs text-slate-400">Chance to win</p>
            </div>

            <div className="md:text-center">
              <p className="text-xs text-slate-400">Draw</p>
              <p className="mt-1 font-mono text-2xl font-semibold text-slate-200">
                {formatPct(prediction.probDraw, 0)}
              </p>
              <p className={`mt-2 inline-flex items-center gap-1.5 text-xs font-semibold ${confidenceStyle}`}>
                {prediction.confidenceLevel === 'STRONG' ? (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : prediction.confidenceLevel === 'MODERATE' ? (
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{simpleConfidenceLabel}</span>
              </p>
            </div>

            <div className="md:text-right">
              <p className="text-xs text-slate-400">Away team</p>
              <h2 className="mt-1 text-xl font-semibold text-[#F5F7FF]">{awayTeam.name}</h2>
              <p className="mt-1 font-mono text-2xl font-semibold text-[#D8B4FE]">
                {formatPct(prediction.probAwayWin, 0)}
              </p>
              <p className="text-xs text-slate-400">Chance to win</p>
            </div>
          </div>

          <MarketExplanationPanel marketId="1x2" />
        </section>

        {/* Two straightforward beginner selections */}
        <section className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="gp-panel rounded-xl p-5">
            <p className="text-xs text-slate-400">Main simple selection</p>
            <p className="mt-1.5 text-lg font-semibold text-white">
              {assessment?.recommendationType === 'NO_BET'
                ? 'No recommended pick'
                : prediction.selections.result1X2.label}
            </p>
            <p className="mt-1 font-mono text-sm text-[#00D9FF]">
              {formatPct(prediction.primaryProbability, 0)} estimated chance
            </p>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {prediction.confidenceLevel === 'LOW'
                ? 'This is only a slight lean — the two teams look evenly matched, so any result is realistic.'
                : `Based on recent results and team strength, ${prediction.selections.result1X2.label} is the likeliest single outcome.`}
            </p>
            <MarketExplanationPanel marketId="double_chance" compact />
          </div>

          <div className="gp-panel rounded-xl p-5">
            <p className="text-xs text-slate-400">Simple goals outlook</p>
            <p className="mt-1.5 text-lg font-semibold text-white">{simpleGoalPick.label}</p>
            <p className="mt-1 font-mono text-sm text-emerald-400">
              {formatPct(simpleGoalPick.prob, 0)} estimated chance
            </p>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              Goals are counted across both teams combined over the full 90 minutes plus stoppage time.
            </p>
            <MarketExplanationPanel marketId="over_under" compact />
          </div>
        </section>

        {assessment && <FinalAssessmentCard assessment={assessment} simpleMode />}
      </div>
    );
  }

  // ==================== ADVANCED MODE ANALYSIS (Full Markets + Permission Gating) ====================
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-[#F5F7FF] sm:text-3xl">Advanced Match Analysis</h1>
          <p className="mt-1 text-sm text-slate-400">
            {active.fixture.competitionName} · {formatKickoff(active.fixture.kickoffUtc)}
            {isAdjusted ? ' · Adjusted parameters (preview only)' : ''}
          </p>
        </div>
        {fixtureSelector}
      </div>

      {/* Matchup header */}
      <section className="gp-panel rounded-xl p-6">
        <div className="grid grid-cols-1 items-center gap-6 md:grid-cols-3">
          <div>
            <p className="text-xs text-slate-400">Home</p>
            <h2 className="mt-1 text-xl font-semibold text-[#F5F7FF]">{homeTeam.name}</h2>
            {canEloPoisson && (
              <p className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                Elo {homeTeam.eloRating} · λ {prediction.lambdaHome.toFixed(2)} xG
              </p>
            )}
            <div className="mt-3">{renderForm(homeTeam.recentForm)}</div>
          </div>

          <div className="text-left md:text-center">
            <p className="inline-flex items-center gap-1 text-xs text-slate-400">
              <span>Main model 1X2 ({prediction.selections.result1X2.code})</span>
              <TermInfoButton termId="match-winner" onOpenGlossary={onOpenGlossary} />
            </p>
            <p className="mt-1 text-2xl font-semibold text-white">
              {prediction.selections.result1X2.code} — {prediction.selections.result1X2.label}
            </p>
            <p className="font-mono text-sm text-[#00D9FF] tabular-nums">
              {formatPct(prediction.primaryProbability)} statistical probability
            </p>
            <p className={`mt-2 inline-flex items-center gap-1.5 text-xs font-medium ${confidenceStyle}`}>
              <span>
                {prediction.confidenceLevel} CONFIDENCE ({prediction.confidenceScore}/100)
                {prediction.confidenceProvisional ? ' · Provisional' : ''}
              </span>
            </p>
          </div>

          <div className="md:text-right">
            <p className="text-xs text-slate-400">Away</p>
            <h2 className="mt-1 text-xl font-semibold text-white">{awayTeam.name}</h2>
            {canEloPoisson && (
              <p className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                Elo {awayTeam.eloRating} · λ {prediction.lambdaAway.toFixed(2)} xG
              </p>
            )}
            <div className="mt-3 flex md:justify-end">{renderForm(awayTeam.recentForm)}</div>
          </div>
        </div>
        <MarketExplanationPanel marketId="expected_goals" />
      </section>

      {/* Core Markets Row */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        <div className="gp-panel rounded-xl p-5">
          <h3 className="text-sm font-semibold text-white">1X2, Double Chance &amp; Draw No Bet</h3>
          <dl className="mt-4 space-y-2 text-xs">
            {prediction.selections.all1X2.map((sel) => (
              <div key={sel.code} className="flex items-center justify-between gap-3">
                <dt className="text-slate-300">
                  <span className="mr-2 font-mono font-semibold text-[#00D9FF]">{sel.code}</span>
                  {sel.label}
                </dt>
                <dd className="font-mono font-medium text-white tabular-nums">{formatPct(sel.probability)}</dd>
              </div>
            ))}
            <div className="border-t border-slate-800/70 pt-2" />
            {prediction.selections.doubleChanceRanked.map((sel) => (
              <div key={sel.code} className="flex items-center justify-between gap-3">
                <dt className="text-slate-400">
                  <span className="mr-2 font-mono font-semibold text-violet-300">{sel.code}</span>
                  {sel.label}
                </dt>
                <dd className="font-mono text-slate-100 tabular-nums">{formatPct(sel.probability)}</dd>
              </div>
            ))}
            {ext && (
              <>
                <div className="border-t border-slate-800/70 pt-2" />
                <div className="flex items-center justify-between text-slate-300">
                  <dt>DNB Home ({homeTeam.shortName})</dt>
                  <dd className="font-mono tabular-nums">
                    {formatPct(ext.drawNoBet.homeProb)} <span className="text-slate-500">(@{ext.drawNoBet.homeEstimatedOdds.toFixed(2)} est.)</span>
                  </dd>
                </div>
                <div className="flex items-center justify-between text-slate-300">
                  <dt>DNB Away ({awayTeam.shortName})</dt>
                  <dd className="font-mono tabular-nums">
                    {formatPct(ext.drawNoBet.awayProb)} <span className="text-slate-500">(@{ext.drawNoBet.awayEstimatedOdds.toFixed(2)} est.)</span>
                  </dd>
                </div>
              </>
            )}
          </dl>
          <MarketExplanationPanel marketId="draw_no_bet" compact />
        </div>

        <div className="gp-panel rounded-xl p-5">
          <h3 className="text-sm font-semibold text-white">Goal Totals &amp; BTTS</h3>
          <dl className="mt-4 space-y-2 text-xs">
            {[
              {label: 'Over / Under 0.5', over: prediction.totals.over05, under: prediction.totals.under05, locked: false},
              {label: 'Over / Under 1.5', over: prediction.totals.over15, under: prediction.totals.under15, locked: false},
              {label: 'Over / Under 2.5', over: prediction.totals.over25, under: prediction.totals.under25, locked: false},
              {label: 'Over / Under 3.5', over: prediction.totals.over35, under: prediction.totals.under35, locked: !canExtendedGoals},
              {label: 'Over / Under 4.5', over: ext?.goalLines.over45 ?? 0, under: ext?.goalLines.under45 ?? 1, locked: !canExtendedGoals},
            ].map((row) => (
              <div key={row.label} className="flex items-center justify-between gap-3">
                <dt className="text-slate-400">{row.label}</dt>
                <dd className="font-mono text-white tabular-nums">
                  {row.locked ? (
                    <span className="text-[11px] text-[#D8B4FE]">Premium</span>
                  ) : (
                    `${formatPct(row.over, 0)} / ${formatPct(row.under, 0)}`
                  )}
                </dd>
              </div>
            ))}
            <div className="border-t border-slate-800/70 pt-2" />
            <div className="flex items-center justify-between">
              <dt className="text-slate-300">BTTS Yes (GG) / No (NG)</dt>
              <dd className="font-mono text-white tabular-nums">
                {formatPct(prediction.btts.yes, 0)} / {formatPct(prediction.btts.no, 0)}
              </dd>
            </div>
          </dl>
          <MarketExplanationPanel marketId="btts" compact />
        </div>

        <div className="gp-panel rounded-xl p-5">
          <h3 className="text-sm font-semibold text-white">Confidence Breakdown</h3>
          <div className="mt-4 grid grid-cols-2 gap-2.5 text-xs">
            <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
              <p className="text-slate-400">Separation</p>
              <p className="mt-1 font-mono font-semibold text-white">
                {(prediction.confidenceBreakdown.probabilitySeparation * 100).toFixed(1)} pp
              </p>
            </div>
            <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
              <p className="text-slate-400">Stability</p>
              <p className="mt-1 font-mono font-semibold text-white">
                {Math.round(prediction.confidenceBreakdown.modelStability * 100)}%
              </p>
            </div>
            <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
              <p className="text-slate-400">Avg. sample</p>
              <p className="mt-1 font-mono font-semibold text-white">
                {prediction.confidenceBreakdown.averageSampleSize.toFixed(1)} matches
              </p>
            </div>
            <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
              <p className="text-slate-400">Calibration</p>
              <p className="mt-1 font-mono font-semibold text-amber-300">
                {prediction.confidenceBreakdown.isProvisional
                  ? 'Provisional'
                  : `Brier ${prediction.confidenceBreakdown.brierScore?.toFixed(3)}`}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Handicaps (Asian & European) */}
      {ext &&
        (canHandicaps ? (
          <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            <div className="gp-panel overflow-x-auto rounded-xl p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">Asian Handicap (Model Estimate)</h3>
                <span className="text-[10px] text-slate-400">Not live bookmaker quotes</span>
              </div>
              <table className="mt-3 w-full min-w-[420px] text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Home Line</th>
                    <th className="px-2 py-2 text-right font-medium">Home Win</th>
                    <th className="px-2 py-2 text-right font-medium">Push (Refund)</th>
                    <th className="px-2 py-2 text-right font-medium">Away Win</th>
                    <th className="py-2 pl-2 text-right font-medium">Est. Odds (H/A)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {ext.asianHandicap.map((row) => (
                    <tr key={row.line}>
                      <td className="py-2 pr-2 text-slate-200">{row.label}</td>
                      <td className="px-2 py-2 text-right text-[#00D9FF]">{formatPct(row.homeWinProb)}</td>
                      <td className="px-2 py-2 text-right text-slate-400">{formatPct(row.pushProb)}</td>
                      <td className="px-2 py-2 text-right text-[#D8B4FE]">{formatPct(row.awayWinProb)}</td>
                      <td className="py-2 pl-2 text-right text-slate-300">
                        {row.homeEstimatedOdds.toFixed(2)} / {row.awayEstimatedOdds.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <MarketExplanationPanel marketId="asian_handicap" />
            </div>

            <div className="gp-panel overflow-x-auto rounded-xl p-5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">European Handicap 3-Way (Model Estimate)</h3>
                <span className="text-[10px] text-slate-400">No push / refund</span>
              </div>
              <table className="mt-3 w-full min-w-[360px] text-left text-xs">
                <thead className="border-b border-slate-800 text-slate-400">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Handicap</th>
                    <th className="px-2 py-2 text-right font-medium">Home</th>
                    <th className="px-2 py-2 text-right font-medium">Draw (Tie)</th>
                    <th className="py-2 pl-2 text-right font-medium">Away</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                  {ext.europeanHandicap.map((row) => (
                    <tr key={row.line}>
                      <td className="py-2 pr-2 font-sans text-slate-200">{row.label}</td>
                      <td className="px-2 py-2 text-right text-[#00D9FF]">{formatPct(row.homeProb)}</td>
                      <td className="px-2 py-2 text-right text-slate-300">{formatPct(row.drawProb)}</td>
                      <td className="py-2 pl-2 text-right text-[#D8B4FE]">{formatPct(row.awayProb)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <MarketExplanationPanel marketId="european_handicap" />
            </div>
          </section>
        ) : (
          <PremiumLockCard
            title="Asian & European Handicap Markets"
            description="Goal-margin handicap lines (-1.5 to +1.5) and 3-way European handicaps are restricted on your current plan. Upgrade to unlock full handicap distributions."
            onUpgrade={onUpgrade}
          />
        ))}

      {/* First-Half, Second-Half & HT/FT */}
      {ext &&
        (canHalftime || canHtFt ? (
          <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {canHalftime && (
              <div className="gp-panel rounded-xl p-5">
                <h3 className="text-sm font-semibold text-white">First-Half &amp; Second-Half Estimates</h3>
                <p className="mt-1 text-[11px] text-slate-400">
                  Statistical model estimates derived from full-match scoring parameters (not live bookmaker prices).
                </p>
                <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3 space-y-1.5">
                    <p className="font-semibold text-[#00D9FF]">1st Half (HT)</p>
                    <p className="flex justify-between"><span>1 / X / 2</span><span className="font-mono">{formatPct(ext.firstHalf.probHomeWin, 0)} / {formatPct(ext.firstHalf.probDraw, 0)} / {formatPct(ext.firstHalf.probAwayWin, 0)}</span></p>
                    <p className="flex justify-between"><span>Over 0.5</span><span className="font-mono">{formatPct(ext.firstHalf.over05)}</span></p>
                    <p className="flex justify-between"><span>Over 1.5</span><span className="font-mono">{formatPct(ext.firstHalf.over15)}</span></p>
                    <p className="flex justify-between"><span>1H BTTS</span><span className="font-mono">{formatPct(ext.firstHalf.bttsYes)}</span></p>
                  </div>
                  <div className="rounded-lg border border-[#852BFF]/20 bg-[#05091B]/85 p-3 space-y-1.5">
                    <p className="font-semibold text-[#D8B4FE]">2nd Half (2H)</p>
                    <p className="flex justify-between"><span>1 / X / 2</span><span className="font-mono">{formatPct(ext.secondHalf.probHomeWin, 0)} / {formatPct(ext.secondHalf.probDraw, 0)} / {formatPct(ext.secondHalf.probAwayWin, 0)}</span></p>
                    <p className="flex justify-between"><span>Over 0.5</span><span className="font-mono">{formatPct(ext.secondHalf.over05)}</span></p>
                    <p className="flex justify-between"><span>Over 1.5</span><span className="font-mono">{formatPct(ext.secondHalf.over15)}</span></p>
                    <p className="flex justify-between"><span>2H BTTS</span><span className="font-mono">{formatPct(ext.secondHalf.bttsYes)}</span></p>
                  </div>
                </div>
                <MarketExplanationPanel marketId="half_time" />
              </div>
            )}

            {canHtFt && (
              <div className="gp-panel rounded-xl p-5">
                <h3 className="text-sm font-semibold text-white">Half-Time / Full-Time Combinations</h3>
                <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
                  {ext.htFt.map((combo) => (
                    <div
                      key={combo.code}
                      className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-2.5 text-center"
                    >
                      <p className="font-mono font-semibold text-[#00D9FF]">{combo.code}</p>
                      <p className="mt-0.5 font-mono text-white tabular-nums">{formatPct(combo.probability)}</p>
                      <p className="text-[10px] text-slate-500">est. @{combo.estimatedOdds.toFixed(1)}</p>
                    </div>
                  ))}
                </div>
                <MarketExplanationPanel marketId="ht_ft" />
              </div>
            )}
          </section>
        ) : (
          <PremiumLockCard
            title="Half-Time, Second-Half & HT/FT Predictions"
            description="Half-specific result probabilities, 1H/2H goal lines, 1H BTTS, and all 9 HT/FT combinations require a plan with Half-Time market access."
            onUpgrade={onUpgrade}
          />
        ))}

      {/* Team Totals & Winning Margins */}
      {ext && canTeamTotals && (
        <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="gp-panel rounded-xl p-5">
            <h3 className="text-sm font-semibold text-white">Team Total Goals (Model Estimate)</h3>
            <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
              <div className="space-y-1.5 rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3">
                <p className="font-semibold text-white">{homeTeam.shortName}</p>
                <p className="flex justify-between"><span>Over 0.5</span><span className="font-mono">{formatPct(ext.teamTotals.homeOver05)}</span></p>
                <p className="flex justify-between"><span>Over 1.5</span><span className="font-mono">{formatPct(ext.teamTotals.homeOver15)}</span></p>
                <p className="flex justify-between"><span>Over 2.5</span><span className="font-mono">{formatPct(ext.teamTotals.homeOver25)}</span></p>
              </div>
              <div className="space-y-1.5 rounded-lg border border-[#852BFF]/20 bg-[#05091B]/85 p-3">
                <p className="font-semibold text-white">{awayTeam.shortName}</p>
                <p className="flex justify-between"><span>Over 0.5</span><span className="font-mono">{formatPct(ext.teamTotals.awayOver05)}</span></p>
                <p className="flex justify-between"><span>Over 1.5</span><span className="font-mono">{formatPct(ext.teamTotals.awayOver15)}</span></p>
                <p className="flex justify-between"><span>Over 2.5</span><span className="font-mono">{formatPct(ext.teamTotals.awayOver25)}</span></p>
              </div>
            </div>
            <MarketExplanationPanel marketId="team_totals" />
          </div>

          <div className="gp-panel rounded-xl p-5">
            <h3 className="text-sm font-semibold text-white">Winning Margin Distribution</h3>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4 text-xs">
              {ext.winningMargins.map((m) => (
                <div key={m.code} className="rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-2.5 text-center">
                  <p className="text-[11px] text-slate-400">{m.label}</p>
                  <p className="mt-1 font-mono font-semibold text-white">{formatPct(m.probability)}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* Elo / Poisson Charts */}
      {canEloPoisson ? (
        <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="gp-panel rounded-xl p-5">
            <h3 className="text-sm font-semibold text-white">Poisson Goal Distribution</h3>
            <div className="mt-4 h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={goalDistData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(8,123,255,0.16)" />
                  <XAxis dataKey="goals" tick={{fill: '#94A3B8', fontSize: 11}} />
                  <YAxis tick={{fill: '#94A3B8', fontSize: 11}} unit="%" />
                  <Tooltip contentStyle={{backgroundColor: '#0A1533', borderColor: 'rgba(0,217,255,0.35)', borderRadius: '8px', fontSize: '12px', color: '#F5F7FF'}} />
                  <Legend wrapperStyle={{fontSize: '12px'}} />
                  <Bar dataKey={homeTeam.shortName} fill="#087BFF" radius={[4, 4, 0, 0]} />
                  <Bar dataKey={awayTeam.shortName} fill="#852BFF" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="gp-panel rounded-xl p-5">
            <h3 className="text-sm font-semibold text-[#F5F7FF]">Elo vs. Poisson Comparison</h3>
            <div className="mt-4 h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={modelCompareData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(8,123,255,0.16)" />
                  <XAxis dataKey="outcome" tick={{fill: '#94A3B8', fontSize: 11}} />
                  <YAxis tick={{fill: '#94A3B8', fontSize: 11}} unit="%" />
                  <Tooltip contentStyle={{backgroundColor: '#0A1533', borderColor: 'rgba(0,217,255,0.35)', borderRadius: '8px', fontSize: '12px', color: '#F5F7FF'}} />
                  <Legend wrapperStyle={{fontSize: '12px'}} />
                  <Bar dataKey="Elo" fill="#64748B" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Poisson" fill="#00D9FF" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Blended" fill="#852BFF" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </section>
      ) : (
        <PremiumLockCard
          title="Elo, Expected Goals & Poisson Breakdown"
          description="Deep statistical charts comparing Elo ratings and Poisson goal simulations are unlocked on plans with Elo & Poisson access."
          onUpgrade={onUpgrade}
        />
      )}

      {/* Scoreline Matrix + Bookmaker Odds Comparison */}
      <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        {canCorrectScore ? (
          <div className="overflow-x-auto gp-panel rounded-xl p-5">
            <h3 className="text-sm font-semibold text-white">
              Scoreline Probability Matrix ({homeTeam.shortName} × {awayTeam.shortName})
            </h3>
            <table className="mt-4 w-full min-w-[380px] border-separate border-spacing-1 text-center font-mono text-xs tabular-nums">
              <thead>
                <tr className="text-slate-400">
                  <th className="p-1.5 text-[11px] font-normal">H \ A</th>
                  {[0, 1, 2, 3, 4, 5].map((a) => (
                    <th key={a} className="p-1.5 font-medium">{a}</th>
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
                        <td key={a} className="rounded p-2 text-slate-100" style={{backgroundColor: `rgba(8, 123, 255, ${0.1 + intensity * 0.72})`}}>
                          {(p * 100).toFixed(1)}%
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            <MarketExplanationPanel marketId="correct_score" />
          </div>
        ) : (
          <PremiumLockCard
            title="Full Correct Score Probability Matrix"
            description="Unlock the complete 6×6 exact-score distribution heatmap with a paid plan."
            onUpgrade={onUpgrade}
          />
        )}

        {canBookmaker ? (
          <div className="overflow-x-auto gp-panel rounded-xl p-5">
            <h3 className="text-sm font-semibold text-white">
              Model Probability vs. Bookmaker Odds
            </h3>
            <p className="mt-1 text-[11px] text-slate-400">
              Model-derived fair odds are separated clearly from live bookmaker quotes.
            </p>
            <table className="mt-3 w-full min-w-[420px] text-left text-xs">
              <thead className="border-b border-slate-800 text-slate-400">
                <tr>
                  <th className="py-2 pr-3 font-medium">Market</th>
                  <th className="px-2 py-2 text-right font-medium">Model %</th>
                  <th className="px-2 py-2 text-right font-medium">Est. Fair</th>
                  <th className="px-2 py-2 text-right font-medium">Bookmaker</th>
                  {canEv && <th className="py-2 pl-2 text-right font-medium">EV Edge</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 font-mono tabular-nums">
                {prediction.oddsComparison.map((row) => (
                  <tr key={row.market}>
                    <td className="py-2.5 pr-3 font-sans text-slate-200">{row.market}</td>
                    <td className="px-2 py-2.5 text-right text-[#00D9FF]">{formatPct(row.modelProb)}</td>
                    <td className="px-2 py-2.5 text-right text-slate-300">{row.fairOdds.toFixed(2)}</td>
                    <td className="px-2 py-2.5 text-right text-slate-200">{row.marketOdds ? row.marketOdds.toFixed(2) : '—'}</td>
                    {canEv && (
                      <td className={`py-2.5 pl-2 text-right font-medium ${row.edgePct === null ? 'text-slate-500' : row.edgePct > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {row.edgePct === null ? '—' : `${row.edgePct > 0 ? '+' : ''}${row.edgePct.toFixed(1)}%`}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <PremiumLockCard
            title="Bookmaker Odds & Expected Value Comparison"
            description="Compare model fair odds against actual bookmaker prices and calculate expected value edges on a paid plan."
            onUpgrade={onUpgrade}
          />
        )}
      </section>

      {/* Parameter Sensitivity Controls (preview only — never changes saved predictions) */}
      {canEloPoisson && (
        <section className="gp-panel rounded-xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-white">Interactive Model Sensitivity (Preview Only)</h3>
              <p className="mt-1 text-xs text-slate-400">
                Adjust Elo, xG averages, or Dixon-Coles ρ locally to explore scenarios. Saved predictions are never altered.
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
              <span className="flex justify-between"><span>{homeTeam.shortName} Elo</span><span className="font-mono">{homeTeam.eloRating}</span></span>
              <input type="range" min={1400} max={2050} step={5} value={homeTeam.eloRating} onChange={(e) => setCustomHomeElo(Number(e.target.value))} className="mt-2 w-full accent-blue-500" />
            </label>
            <label className="block text-xs text-slate-300">
              <span className="flex justify-between"><span>{awayTeam.shortName} Elo</span><span className="font-mono">{awayTeam.eloRating}</span></span>
              <input type="range" min={1400} max={2050} step={5} value={awayTeam.eloRating} onChange={(e) => setCustomAwayElo(Number(e.target.value))} className="mt-2 w-full accent-violet-500" />
            </label>
            <label className="block text-xs text-slate-300">
              <span className="flex justify-between"><span>{homeTeam.shortName} Home xG</span><span className="font-mono">{homeTeam.homeXgAvg.toFixed(2)}</span></span>
              <input type="range" min={0.5} max={3.5} step={0.05} value={homeTeam.homeXgAvg} onChange={(e) => setCustomHomeXg(Number(e.target.value))} className="mt-2 w-full accent-blue-500" />
            </label>
            <label className="block text-xs text-slate-300">
              <span className="flex justify-between"><span>{awayTeam.shortName} Away xG</span><span className="font-mono">{awayTeam.awayXgAvg.toFixed(2)}</span></span>
              <input type="range" min={0.4} max={3.2} step={0.05} value={awayTeam.awayXgAvg} onChange={(e) => setCustomAwayXg(Number(e.target.value))} className="mt-2 w-full accent-violet-500" />
            </label>
            <label className="block text-xs text-slate-300">
              <span className="flex justify-between"><span>Dixon-Coles ρ</span><span className="font-mono">{rho.toFixed(2)}</span></span>
              <input type="range" min={-0.14} max={0} step={0.01} value={rho} onChange={(e) => setRho(Number(e.target.value))} className="mt-2 w-full accent-emerald-500" />
            </label>
          </div>
        </section>
      )}

      {/* Optional safeguarded AI explanation layer */}
      <AIAssistantPanel fixture={active.fixture} homeTeam={homeTeam} awayTeam={awayTeam} prediction={prediction} />

      {/* Mandatory Final Assessment section at the end of Match Analysis */}
      {assessment && <FinalAssessmentCard assessment={assessment} simpleMode={false} />}
    </div>
  );
}
