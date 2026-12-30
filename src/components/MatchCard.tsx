import {AlertTriangle, ArrowRight, CheckCircle2, ShieldAlert, TrendingUp} from 'lucide-react';
import {formatKickoff, formatPct} from '../engine/statistics';
import type {EnrichedFixture, ExperienceMode} from '../types/football';
import {TermInfoButton} from './TermInfoButton';

interface MatchCardProps {
  item: EnrichedFixture;
  mode: ExperienceMode;
  onAnalyze: (fixtureId: string) => void;
  onOpenGlossary: (termId: string) => void;
}

export function MatchCard({item, mode, onAnalyze, onOpenGlossary}: MatchCardProps) {
  const {fixture, homeTeam, awayTeam, prediction} = item;
  const {result1X2, bestDoubleChance, bttsSelection, hasStrongSelection} = prediction.selections;
  const isLive = fixture.status === 'LIVE';

  const confidenceColor =
    prediction.confidenceLevel === 'STRONG'
      ? 'text-emerald-400'
      : prediction.confidenceLevel === 'MODERATE'
        ? 'text-[#00D9FF]'
        : 'text-red-400';

  const confidenceIcon =
    prediction.confidenceLevel === 'STRONG' ? (
      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
    ) : prediction.confidenceLevel === 'MODERATE' ? (
      <ShieldAlert className="h-3.5 w-3.5 text-[#00D9FF]" aria-hidden="true" />
    ) : (
      <AlertTriangle className="h-3.5 w-3.5 text-red-400" aria-hidden="true" />
    );

  const probHomePct = Math.round(prediction.probHomeWin * 100);
  const probDrawPct = Math.round(prediction.probDraw * 100);
  const probAwayPct = Math.max(0, 100 - probHomePct - probDrawPct);

  return (
    <article
      className={`gp-panel gp-panel-interactive flex flex-col rounded-xl p-5 ${
        isLive ? 'border-red-500/45 shadow-[0_14px_34px_-18px_rgba(239,68,68,0.45)]' : ''
      }`}
    >
      {/* Unboxed quiet metadata row */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-medium text-slate-200">{fixture.competitionName}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono tabular-nums whitespace-nowrap">
            {formatKickoff(fixture.kickoffUtc)}
          </span>
        </div>
        <div className="flex items-center gap-2 whitespace-nowrap shrink-0">
          {isLive ? (
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold text-red-400">
              <span
                className="gp-live-dot h-2 w-2 rounded-full bg-red-500"
                aria-hidden="true"
              />
              <span>LIVE</span>
            </span>
          ) : (
            <span>
              {fixture.status === 'SCHEDULED'
                ? 'Scheduled'
                : fixture.status === 'FINISHED'
                  ? 'Finished'
                  : fixture.status === 'POSTPONED'
                    ? 'Postponed'
                    : fixture.status === 'CANCELLED'
                      ? 'Cancelled'
                      : fixture.status}
            </span>
          )}
          {fixture.isPreview ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#00D9FF]/85">Preview</span>
            </>
          ) : fixture.sourceProvider ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-emerald-400/90">{fixture.sourceProvider}</span>
            </>
          ) : null}
        </div>
      </div>

      {/* Matchup header */}
      <div className="mt-4 space-y-1.5">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="truncate text-base font-semibold text-[#F5F7FF]">{fixture.homeTeamName}</h3>
          <div className="flex items-baseline gap-2.5 shrink-0">
            {mode === 'advanced' && (
              <span className="font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                Elo {homeTeam.eloRating} · xG {prediction.lambdaHome.toFixed(2)}
              </span>
            )}
            {typeof fixture.homeScore === 'number' && (
              <span className="font-mono text-sm font-bold text-[#00D9FF] tabular-nums">
                {fixture.homeScore}
              </span>
            )}
          </div>
        </div>
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="truncate text-base font-semibold text-[#F5F7FF]">{fixture.awayTeamName}</h3>
          <div className="flex items-baseline gap-2.5 shrink-0">
            {mode === 'advanced' && (
              <span className="font-mono text-xs text-slate-400 tabular-nums whitespace-nowrap">
                Elo {awayTeam.eloRating} · xG {prediction.lambdaAway.toFixed(2)}
              </span>
            )}
            {typeof fixture.awayScore === 'number' && (
              <span className="font-mono text-sm font-bold text-[#00D9FF] tabular-nums">
                {fixture.awayScore}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Main prediction selection + confidence classification */}
      <div className="mt-4 grid grid-cols-2 gap-3 rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-3.5">
        <div className="flex items-center gap-3">
          <div
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[#00D9FF]/40 bg-gradient-to-br from-[#087BFF]/25 to-[#852BFF]/20 font-mono text-lg font-bold text-[#00D9FF]"
            aria-label={`Selection code ${result1X2.code}`}
          >
            {result1X2.code}
          </div>
          <div className="min-w-0">
            <p className="inline-flex items-center gap-1 text-[11px] text-slate-400">
              <span>Main prediction</span>
              <TermInfoButton termId="match-winner" onOpenGlossary={onOpenGlossary} />
            </p>
            <p className="truncate text-sm font-semibold text-[#F5F7FF]">{result1X2.label}</p>
            <p className="font-mono text-xs text-[#00D9FF] tabular-nums">
              {formatPct(result1X2.probability, 0)}
              {!result1X2.meetsThreshold && (
                <span className="ml-1 font-sans text-[10px] text-amber-300">(weak edge)</span>
              )}
            </p>
          </div>
        </div>

        <div className="text-right">
          <p className="inline-flex items-center justify-end gap-1 text-[11px] text-slate-400">
            <span>Confidence</span>
            <TermInfoButton termId="probability-vs-confidence" onOpenGlossary={onOpenGlossary} />
          </p>
          <p className={`mt-0.5 inline-flex items-center justify-end gap-1 text-sm font-semibold ${confidenceColor}`}>
            {confidenceIcon}
            <span>{prediction.confidenceLevel}</span>
          </p>
          <p className="font-mono text-[11px] text-slate-400 tabular-nums">
            {prediction.confidenceProvisional ? 'Provisional' : `Index ${prediction.confidenceScore}/100`}
            {hasStrongSelection ? ' · Qualified' : ''}
          </p>
        </div>
      </div>

      {/* Explicit 1X2 Probability breakdown */}
      <div className="mt-4">
        <div className="grid grid-cols-3 gap-2 text-xs">
          <div>
            <p className="text-[11px] text-slate-400">Home win (1)</p>
            <p className="font-mono font-semibold text-[#F5F7FF] tabular-nums">
              {formatPct(prediction.probHomeWin, 0)}
            </p>
          </div>
          <div className="text-center">
            <p className="text-[11px] text-slate-400">Draw (X)</p>
            <p className="font-mono font-semibold text-slate-200 tabular-nums">
              {formatPct(prediction.probDraw, 0)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[11px] text-slate-400">Away win (2)</p>
            <p className="font-mono font-semibold text-[#F5F7FF] tabular-nums">
              {formatPct(prediction.probAwayWin, 0)}
            </p>
          </div>
        </div>
        <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-[#05091B]">
          <div
            className="bg-gradient-to-r from-[#087BFF] to-[#00D9FF] transition-all duration-300"
            style={{width: `${probHomePct}%`}}
            aria-label={`Home win ${probHomePct}%`}
          />
          <div
            className="bg-slate-600 transition-all duration-300"
            style={{width: `${probDrawPct}%`}}
            aria-label={`Draw ${probDrawPct}%`}
          />
          <div
            className="bg-gradient-to-r from-[#852BFF] to-[#D52CFF] transition-all duration-300"
            style={{width: `${probAwayPct}%`}}
            aria-label={`Away win ${probAwayPct}%`}
          />
        </div>
      </div>

      {/* Additional supported markets */}
      <div className="mt-4 grid grid-cols-3 gap-2 border-t border-[#087BFF]/15 pt-3.5 text-xs">
        <div>
          <span className="inline-flex items-center gap-1 text-slate-400">
            <span>Double chance</span>
            <TermInfoButton termId="double-chance" onOpenGlossary={onOpenGlossary} />
          </span>
          <p className="mt-0.5 font-mono font-medium text-[#F5F7FF] tabular-nums">
            {bestDoubleChance.code}{' '}
            <span className="text-slate-400">({formatPct(bestDoubleChance.probability, 0)})</span>
          </p>
        </div>
        <div>
          <span className="inline-flex items-center gap-1 text-slate-400">
            <span>BTTS (GG/NG)</span>
            <TermInfoButton termId="btts" onOpenGlossary={onOpenGlossary} />
          </span>
          <p className="mt-0.5 font-mono font-medium text-[#F5F7FF] tabular-nums">
            {bttsSelection.code}{' '}
            <span className="text-slate-400">({formatPct(bttsSelection.probability, 0)})</span>
          </p>
        </div>
        {mode === 'simple' ? (
          <div>
            <span className="inline-flex items-center gap-1 text-slate-400">
              <span>Over 1.5</span>
              <TermInfoButton termId="over-15" onOpenGlossary={onOpenGlossary} />
            </span>
            <p className="mt-0.5 font-mono font-medium text-[#F5F7FF] tabular-nums">
              {formatPct(prediction.totals.over15, 0)}
            </p>
          </div>
        ) : (
          <div>
            <span className="inline-flex items-center gap-1 text-slate-400">
              <span>Top score</span>
              <TermInfoButton termId="correct-score" onOpenGlossary={onOpenGlossary} />
            </span>
            <p className="mt-0.5 font-mono font-medium text-[#F5F7FF] tabular-nums">
              {prediction.topScorelines[0].label}{' '}
              <span className="text-slate-400">
                ({formatPct(prediction.topScorelines[0].probability, 0)})
              </span>
            </p>
          </div>
        )}
      </div>

      {/* Advanced mode extra row */}
      {mode === 'advanced' && (
        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-[#087BFF]/12 pt-3 text-[11px] font-mono tabular-nums text-slate-400">
          <span>xG tot: {prediction.expectedTotalGoals.toFixed(2)}</span>
          <span>O2.5: {formatPct(prediction.totals.over25)}</span>
          <span className="text-right">Idx: {prediction.confidenceScore}/100</span>
        </div>
      )}

      {/* Short statistical explanation */}
      <p className="mt-3.5 line-clamp-2 text-xs leading-relaxed text-slate-400">
        {mode === 'simple'
          ? prediction.simpleExplanation
          : `${prediction.selections.note} ${prediction.confidenceBreakdown.calibrationLabel}`}
      </p>

      {/* Positive theoretical value edge hint */}
      {mode === 'advanced' && prediction.bestValueEdge && (
        <div className="mt-3 flex items-center gap-1.5 text-xs text-emerald-400">
          <TrendingUp className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="font-mono tabular-nums">
            +{prediction.bestValueEdge.edgePct.toFixed(1)}% theoretical edge on{' '}
            {prediction.bestValueEdge.market} (@{prediction.bestValueEdge.marketOdds.toFixed(2)})
          </span>
        </div>
      )}

      {/* Action */}
      <div className="mt-auto pt-4">
        <button
          type="button"
          onClick={() => onAnalyze(fixture.id)}
          className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-[#087BFF]/30 bg-[#0A1533] px-4 py-2.5 text-xs font-medium text-[#F5F7FF] transition-all duration-150 hover:border-[#00D9FF]/55 hover:bg-[#0D1B3F] focus-visible:outline-2 focus-visible:outline-[#00D9FF] cursor-pointer"
        >
          <span>{mode === 'simple' ? 'View full match breakdown' : 'Open statistical analysis'}</span>
          <ArrowRight className="h-3.5 w-3.5 text-[#00D9FF]" aria-hidden="true" />
        </button>
      </div>
    </article>
  );
}
