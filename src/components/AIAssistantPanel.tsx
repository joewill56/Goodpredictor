import {Bot, Info, Send, ShieldCheck} from 'lucide-react';
import {useState} from 'react';
import {
  AI_DISCLAIMER,
  createDeterministicFallback,
} from '../engine/aiSafeguards';
import type {
  AIExplanationRequest,
  AIExplanationResponse,
  AITaskMode,
  VerifiedMatchContext,
} from '../types/ai';
import type {EnrichedFixture, MatchPrediction, TeamStats} from '../types/football';

interface AIAssistantPanelProps {
  fixture: EnrichedFixture['fixture'];
  homeTeam: TeamStats;
  awayTeam: TeamStats;
  prediction: MatchPrediction;
}

export function buildVerifiedMatchContext(
  fixture: EnrichedFixture['fixture'],
  homeTeam: TeamStats,
  awayTeam: TeamStats,
  prediction: MatchPrediction
): VerifiedMatchContext {
  return {
    fixtureId: fixture.id,
    homeTeam: homeTeam.name,
    awayTeam: awayTeam.name,
    competition: fixture.competitionName,
    isPreview: fixture.isPreview,
    eloHome: homeTeam.eloRating,
    eloAway: awayTeam.eloRating,
    lambdaHome: Number(prediction.lambdaHome.toFixed(2)),
    lambdaAway: Number(prediction.lambdaAway.toFixed(2)),
    prob1: Number((prediction.probHomeWin * 100).toFixed(1)),
    probX: Number((prediction.probDraw * 100).toFixed(1)),
    prob2: Number((prediction.probAwayWin * 100).toFixed(1)),
    prob1X: Number((prediction.doubleChance.homeOrDraw * 100).toFixed(1)),
    probX2: Number((prediction.doubleChance.drawOrAway * 100).toFixed(1)),
    prob12: Number((prediction.doubleChance.homeOrAway * 100).toFixed(1)),
    probGG: Number((prediction.btts.yes * 100).toFixed(1)),
    probNG: Number((prediction.btts.no * 100).toFixed(1)),
    probOver15: Number((prediction.totals.over15 * 100).toFixed(1)),
    probOver25: Number((prediction.totals.over25 * 100).toFixed(1)),
    probUnder25: Number((prediction.totals.under25 * 100).toFixed(1)),
    primaryCode: prediction.selections.result1X2.code,
    primaryDescription: prediction.selections.result1X2.label,
    bestDoubleChanceCode: prediction.selections.bestDoubleChance.code,
    bttsCode: prediction.selections.bttsSelection.code,
    topScoreline: prediction.topScorelines[0].label,
    confidenceLevel: prediction.confidenceLevel,
    confidenceScore: prediction.confidenceScore,
    confidenceProvisional: prediction.confidenceProvisional,
    riskFactors: prediction.riskFactors,
    hasStrongSelection: prediction.selections.hasStrongSelection,
    fairOddsHome: Number((1 / Math.max(0.0001, prediction.probHomeWin)).toFixed(2)),
    fairOddsDraw: Number((1 / Math.max(0.0001, prediction.probDraw)).toFixed(2)),
    fairOddsAway: Number((1 / Math.max(0.0001, prediction.probAwayWin)).toFixed(2)),
    marketOdds: fixture.marketOdds
      ? {
          home: fixture.marketOdds.home,
          draw: fixture.marketOdds.draw,
          away: fixture.marketOdds.away,
        }
      : undefined,
    calibrationSampleSize: prediction.confidenceBreakdown.calibrationSampleSize,
    brierScore: prediction.confidenceBreakdown.brierScore,
  };
}

const QUICK_TASKS: Array<{task: AITaskMode; label: string}> = [
  {task: 'explain_prediction', label: 'Explain selection'},
  {task: 'explain_confidence', label: 'Explain confidence'},
  {task: 'explain_chart', label: 'Explain Poisson chart'},
  {task: 'match_report', label: 'Readable match report'},
];

export function AIAssistantPanel({
  fixture,
  homeTeam,
  awayTeam,
  prediction,
}: AIAssistantPanelProps) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [response, setResponse] = useState<AIExplanationResponse | null>(null);

  const requestExplanation = async (task: AITaskMode, customQuestion?: string) => {
    setLoading(true);
    const matchContext = buildVerifiedMatchContext(fixture, homeTeam, awayTeam, prediction);
    const payload: AIExplanationRequest = {
      task,
      question: customQuestion?.trim() || undefined,
      matchContext,
    };

    try {
      const res = await fetch('/api/ai/explain', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        const data = (await res.json()) as AIExplanationResponse;
        setResponse(data);
        setLoading(false);
        return;
      }
    } catch {
      // Backend Worker endpoint not connected in Phase 1 preview; fall back transparently.
    }

    setResponse({
      text: createDeterministicFallback(payload),
      source: 'deterministic-fallback',
      provider: 'disabled',
      model: null,
      cached: false,
      fallbackReason: 'ai-disabled',
      disclaimer: AI_DISCLAIMER,
    });
    setLoading(false);
  };

  return (
    <section className="rounded-xl border border-slate-800/90 bg-[#0B1224] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
            <Bot className="h-4 w-4 text-violet-300" aria-hidden="true" />
            <span>Optional Explanation Assistant</span>
          </h3>
          <p className="mt-1 text-xs text-slate-400">
            Default: AI disabled. Explanations only describe verified statistical outputs and never
            alter selections, odds, or probabilities.
          </p>
        </div>
        <span className="text-[11px] font-medium text-slate-400 whitespace-nowrap">
          Safeguarded read-only layer
        </span>
      </div>

      {/* Quick task buttons */}
      <div className="mt-4 flex flex-wrap gap-2">
        {QUICK_TASKS.map((t) => (
          <button
            key={t.task}
            type="button"
            disabled={loading}
            onClick={() => requestExplanation(t.task)}
            className="rounded-lg border border-slate-700/80 bg-[#101933] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-violet-500/60 hover:text-white disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Custom question input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!question.trim()) return;
          requestExplanation('question', question);
        }}
        className="mt-3 flex flex-col gap-2 sm:flex-row"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about this match's Elo, xG, GG/NG, or confidence…"
          className="flex-1 rounded-lg border border-slate-700 bg-[#060B18] px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-violet-500 focus:outline-none"
          aria-label="Ask about verified match statistics"
        />
        <button
          type="submit"
          disabled={loading || !question.trim()}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-violet-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-violet-500 disabled:opacity-50 cursor-pointer whitespace-nowrap"
        >
          <Send className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{loading ? 'Explaining…' : 'Explain'}</span>
        </button>
      </form>

      {/* Output area */}
      {response && (
        <div className="mt-4 rounded-lg border border-slate-800 bg-[#060B18] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              {response.source === 'ai'
                ? `AI explanation (${response.provider}${response.cached ? ' · cached' : ''})`
                : `Non-AI deterministic explanation (${response.fallbackReason ?? 'disabled'})`}
            </span>
            {response.model && <span className="font-mono">{response.model}</span>}
          </div>

          <p className="mt-2.5 text-sm leading-relaxed text-slate-200">{response.text}</p>

          <p className="mt-3 flex items-start gap-1.5 border-t border-slate-800/80 pt-2.5 text-[11px] text-slate-500">
            <Info className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />
            <span>{response.disclaimer}</span>
          </p>
        </div>
      )}
    </section>
  );
}
