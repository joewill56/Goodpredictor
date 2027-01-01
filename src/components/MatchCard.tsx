import {AlertTriangle, ArrowRight, CheckCircle2, Lock, ShieldAlert, TrendingUp} from 'lucide-react';
import {formatKickoff, formatPct} from '../engine/statistics';
import type {EnrichedFixture, ExperienceMode} from '../types/football';
import type {FeaturePermissionsMap} from '../types/marketsAndFeatures';
import {TermInfoButton} from './TermInfoButton';

interface MatchCardProps {
  item: EnrichedFixture;
  mode: ExperienceMode;
  permissions?: FeaturePermissionsMap;
  onAnalyze: (fixtureId: string) => void;
  onOpenGlossary: (termId: string) => void;
}

function buildBeginnerSummary(item: EnrichedFixture): string {
  const {fixture, prediction} = item;
  const pick = prediction.selections.result1X2;
  const pct = Math.round(pick.probability * 100);
  const goalFeel =
    prediction.totals.over25 >= 0.56
      ? 'This looks like a fairly open match with good chances for goals.'
      : prediction.totals.over25 <= 0.44
        ? 'This looks like a tight, low-scoring match.'
        : 'Goals could go either way in this balanced fixture.';

  if (prediction.finalAssessment?.recommendationType === 'NO_BET') {
    return 'There is not enough reliable information to recommend a pick for this match right now.';
  }
  if (prediction.confidenceLevel === 'LOW') {
    return `${pick.label} is the slight favourite (${pct}%), but the teams are closely matched so the result is uncertain. ${goalFeel}`;
  }
  return `The numbers favour ${pick.label} (${pct}%). ${goalFeel} Remember, football results are never guaranteed.`;
}

export function MatchCard({item, mode, permissions, onAnalyze, onOpenGlossary}: MatchCardProps) {
  const {fixture, homeTeam, awayTeam, prediction} = item;
  const {result1X2, bestDoubleChance, bttsSelection, hasStrongSelection} = prediction.selections;
  const isLive = fixture.status === 'LIVE';
  const canSeeAdvanced = permissions?.elo_poisson_breakdown ?? false;
  const canSeeEv = permissions?.expected_value ?? false;

  const confidenceColor =
    prediction.confidenceLevel === 'STRONG'
      ? 'text-emerald-400'
      : prediction.confidenceLevel === 'MODERATE'
        ? 'text-[#00D9FF]'
        : 'text-amber-400';

  const simpleConfidenceLabel =
    prediction.confidenceLevel === 'STRONG'
      ? 'High confidence'
      : prediction.confidenceLevel === 'MODERATE'
        ? 'Moderate confidence'
        : 'Low confidence';

  const confidenceIcon =
    prediction.confidenceLevel === 'STRONG' ? (
      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
    ) : prediction.confidenceLevel === 'MODERATE' ? (
      <ShieldAlert className="h-3.5 w-3.5 text-[#00D9FF]" aria-hidden="true" />
    ) : (
      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
    );

  const probHomePct = Math.round(prediction.probHomeWin * 100);
  const probDrawPct = Math.round(prediction.probDraw * 100);
  const probAwayPct = Math.max(0, 100 - probHomePct - probDrawPct);
  const isNoBet = prediction.finalAssessment?.recommendationType === 'NO_BET';

  // ==================== SIMPLE MODE (Beginner-Only, Zero Jargon) ====================
  if (mode === 'simple') {
    return (
      <article
        className={`gp-panel gp-panel-interactive flex flex-col rounded-xl p-5 ${
          isLive ? 'border-red-500/45' : ''
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <div className="flex min-w-0 items-center gap-2">
            <span className="truncate font-medium text-slate-200">{fixture.competitionName}</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">{formatKickoff(fixture.kickoffUtc)}</span>
          </div>
          {isLive && (
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-red-400">
              <span className="gp-live-dot h-2 w-2 rounded-full bg-red-500" aria-hidden="true" />
              <span>LIVE</span>
            </span>
          )}
        </div>

        <div className="mt-4 space-y-1">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="truncate text-base font-semibold text-[#F5F7FF]">{fixture.homeTeamName}</h3>
            {typeof fixture.homeScore === 'number' && (
              <span className="font-mono text-sm font-bold text-[#00D9FF] tabular-nums">{fixture.homeScore}</span>
            )}
          </div>
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="truncate text-base font-semibold text-[#F5F7FF]">{fixture.awayTeamName}</h3>
            {typeof fixture.awayScore === 'number' && (
              <span className="font-mono text-sm font-bold text-[#00D9FF] tabular-nums">{fixture.awayScore}</span>
            )}
          </div>
        </div>

        {/* Simple Win / Draw / Away percentages */}
        <div className="mt-4">
          <div className="grid grid-cols-3 gap-2 text-xs">
            <div>
              <p className="text-[11px] text-slate-400">Home win</p>
              <p className="font-mono text-sm font-semibold text-[#F5F7FF] tabular-nums">{formatPct(prediction.probHomeWin, 0)}</p>
            </div>
            <div className="text-center">
              <p className="text-[11px] text-slate-400">Draw</p>
              <p className="font-mono text-sm font-semibold text-slate-200 tabular-nums">{formatPct(prediction.probDraw, 0)}</p>
            </div>
            <div className="text-right">
              <p className="text-[11px] text-slate-400">Away win</p>
              <p className="font-mono text-sm font-semibold text-[#F5F7FF] tabular-nums">{formatPct(prediction.probAwayWin, 0)}</p>
            </div>
          </div>
          <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-[#05091B]">
            <div className="bg-gradient-to-r from-[#087BFF] to-[#00D9FF]" style={{width: `${probHomePct}%`}} />
            <div className="bg-slate-600" style={{width: `${probDrawPct}%`}} />
            <div className="bg-gradient-to-r from-[#852BFF] to-[#D52CFF]" style={{width: `${probAwayPct}%`}} />
          </div>
        </div>

        {/* Simple main lean + plain-language confidence */}
        <div className="mt-4 flex items-center justify-between gap-3 rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 px-3.5 py-3">
          <div className="min-w-0">
            <p className="text-[11px] text-slate-400">Simple pick</p>
            <p className="truncate text-sm font-semibold text-[#F5F7FF]">
              {isNoBet ? 'No recommended pick' : result1X2.label}
            </p>
          </div>
          <div className={`inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap ${confidenceColor}`}>
            {confidenceIcon}
            <span>{simpleConfidenceLabel}</span>
          </div>
        </div>

        {/* Plain-language summary */}
        <p className="mt-3 text-xs leading-relaxed text-slate-300">
          {buildBeginnerSummary(item)}
        </p>

        {/* Honest risk warning when confidence is low */}
        {prediction.confidenceLevel === 'LOW' && (
          <p className="mt-2.5 flex items-start gap-1.5 rounded-lg border border-amber-500/25 bg-amber-950/20 px-2.5 py-2 text-[11px] text-amber-200">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
            <span>
              {isNoBet
                ? 'Risk warning: Too much uncertainty to pick safely right now.'
                : 'Caution: Close match with high uncertainty — consider safer options or skipping.'}
            </span>
          </p>
        )}

        <div className="mt-auto pt-4">
          <button
            type="button"
            onClick={() => onAnalyze(fixture.id)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#087BFF]/30 bg-[#0A1533] px-4 py-2.5 text-xs font-medium text-[#F5F7FF] transition-colors hover:border-[#00D9FF]/55 hover:bg-[#0D1B3F] cursor-pointer"
          >
            <span>See simple match guide</span>
            <ArrowRight className="h-3.5 w-3.5 text-[#00D9FF]" aria-hidden="true" />
          </button>
        </div>
      </article>
    );
  }

  // ==================== ADVANCED MODE (Statistical & Market Analysis) ====================
  return (
    <article
      className={`gp-panel gp-panel-interactive flex flex-col rounded-xl p-5 ${
        isLive ? 'border-red-500/45 shadow-[0_14px_34px_-18px_rgba(239,68,68,0.45)]' : ''
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-slate-200">{fixture.competitionName}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums whitespace-nowrap">{formatKickoff(fixture.kickoffUtc)}</span>
        </div>
        <span className="text-[11px] font-medium text-[#D8B4FE]">Advanced</span>
      </div>

      <div className="mt-4 space-y-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="truncate text-base font-semibold text-[#F5F7FF]">{fixture.homeTeamName}</h3>
          <div className="flex items-baseline gap-2 shrink-0 font-mono text-xs text-slate-400 tabular-nums">
            {canSeeAdvanced ? (
              <span>Elo {homeTeam.eloRating} · λ {prediction.lambdaHome.toFixed(2)}</span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[10px] text-[#D8B4FE]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Elo/xG
              </span>
            )}
            {typeof fixture.homeScore === 'number' && (
              <span className="text-sm font-bold text-[#00D9FF]">{fixture.homeScore}</span>
            )}
          </div>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="truncate text-base font-semibold text-[#F5F7FF]">{fixture.awayTeamName}</h3>
          <div className="flex items-baseline gap-2 shrink-0 font-mono text-xs text-slate-400 tabular-nums">
            {canSeeAdvanced ? (
              <span>Elo {awayTeam.eloRating} · λ {prediction.lambdaAway.toFixed(2)}</span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[10px] text-[#D8B4FE]">
                <Lock className="h-3 w-3" aria-hidden="true" />
                Elo/xG
              </span>
            )}
            {typeof fixture.awayScore === 'number' && (
              <span className="text-sm font-bold text-[#00D9FF]">{fixture.awayScore}</span>
            )}
          </div>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-[#00D9FF]/40 bg-gradient-to-br from-[#087BFF]/25 to-[#852BFF]/20 font-mono text-base font-bold text-[#00D9FF]">
            {result1X2.code}
          </div>
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <span>Model 1X2</span>
              <TermInfoButton termId="match-winner" onOpenGlossary={onOpenGlossary} />
            </p>
            <p className="font-mono text-sm font-semibold text-[#F5F7FF] tabular-nums">
              {formatPct(result1X2.probability)}
            </p>
          </div>
        </div>

        <div className="text-right">
          <p className="inline-flex items-center justify-end gap-1 text-[11px] text-slate-400">
            <span>Conf. Index</span>
            <TermInfoButton termId="probability-vs-confidence" onOpenGlossary={onOpenGlossary} />
          </p>
          <p className={`mt-0.5 inline-flex items-center justify-end gap-1 text-xs font-semibold ${confidenceColor}`}>
            {confidenceIcon}
            <span>{prediction.confidenceLevel}</span>
          </p>
          <p className="font-mono text-[11px] text-slate-400 tabular-nums">
            {prediction.confidenceScore}/100
            {hasStrongSelection ? ' · Qualified' : ''}
          </p>
        </div>
      </div>

      <div className="mt-3.5 grid grid-cols-3 gap-2 border-t border-[#087BFF]/15 pt-3 text-xs">
        <div>
          <span className="text-slate-400">DC ({bestDoubleChance.code})</span>
          <p className="mt-0.5 font-mono font-medium text-[#F5F7FF] tabular-nums">
            {formatPct(bestDoubleChance.probability)}
          </p>
        </div>
        <div>
          <span className="text-slate-400">BTTS ({bttsSelection.code})</span>
          <p className="mt-0.5 font-mono font-medium text-[#F5F7FF] tabular-nums">
            {formatPct(bttsSelection.probability)}
          </p>
        </div>
        <div className="text-right">
          <span className="text-slate-400">O2.5 / Score</span>
          <p className="mt-0.5 font-mono font-medium text-[#F5F7FF] tabular-nums">
            {formatPct(prediction.totals.over25, 0)} · {prediction.topScorelines[0].label}
          </p>
        </div>
      </div>

      {canSeeAdvanced && (
        <div className="mt-2.5 grid grid-cols-3 gap-2 font-mono text-[11px] text-slate-400 tabular-nums">
          <span>xG tot: {prediction.expectedTotalGoals.toFixed(2)}</span>
          <span className="text-center">
            Elo 1: {formatPct(prediction.eloHomeWin, 0)}
          </span>
          <span className="text-right">
            Poi 1: {formatPct(prediction.poissonHomeWin, 0)}
          </span>
        </div>
      )}

      {canSeeEv && prediction.bestValueEdge ? (
        <div className="mt-3 flex items-center gap-1.5 text-xs text-emerald-400">
          <TrendingUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="font-mono tabular-nums">
            +{prediction.bestValueEdge.edgePct.toFixed(1)}% EV on {prediction.bestValueEdge.market} (@
            {prediction.bestValueEdge.marketOdds.toFixed(2)})
          </span>
        </div>
      ) : !canSeeEv ? (
        <div className="mt-3 flex items-center gap-1.5 text-[11px] text-[#D8B4FE]">
          <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Bookmaker EV &amp; handicap markets require a paid plan</span>
        </div>
      ) : null}

      <div className="mt-auto pt-4">
        <button
          type="button"
          onClick={() => onAnalyze(fixture.id)}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#852BFF]/40 bg-[#140F33] px-4 py-2.5 text-xs font-medium text-[#F5F7FF] transition-colors hover:border-[#00D9FF]/60 hover:bg-[#1B1445] cursor-pointer"
        >
          <span>Open advanced market analysis</span>
          <ArrowRight className="h-3.5 w-3.5 text-[#00D9FF]" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}
