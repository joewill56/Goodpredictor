import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Lock,
  ShieldAlert,
} from 'lucide-react';
import {useState} from 'react';
import {formatPct} from '../engine/statistics';
import type {FinalAssessment} from '../types/football';
import {MARKET_EXPLANATIONS} from '../types/marketsAndFeatures';

export function MarketExplanationPanel({
  marketId,
  customWhy,
  compact = false,
}: {
  marketId: keyof typeof MARKET_EXPLANATIONS | string;
  customWhy?: string;
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const template = MARKET_EXPLANATIONS[marketId];
  if (!template) return null;

  return (
    <div className={compact ? 'mt-2' : 'mt-3'}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#00D9FF] hover:text-white transition-colors cursor-pointer"
        aria-expanded={open}
      >
        <HelpCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span>{open ? 'Hide explanation' : `How ${template.title} works`}</span>
        {open ? (
          <ChevronUp className="h-3 w-3" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3 w-3" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="mt-2 space-y-2 rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 p-3 text-xs leading-relaxed text-slate-300">
          <div>
            <p className="font-semibold text-[#F5F7FF]">1. What this means</p>
            <p className="mt-0.5 text-slate-300">{template.whatItMeans}</p>
          </div>
          <div>
            <p className="font-semibold text-[#F5F7FF]">2. Why the model looks at it</p>
            <p className="mt-0.5 text-slate-300">{customWhy ?? template.whyModelUsesIt}</p>
          </div>
          <div>
            <p className="font-semibold text-[#F5F7FF]">3. What could make it fail</p>
            <p className="mt-0.5 text-slate-300">{template.whatCouldFail}</p>
          </div>
          <div>
            <p className="font-semibold text-[#F5F7FF]">4. How to read confidence</p>
            <p className="mt-0.5 text-slate-300">{template.howConfidenceApplies}</p>
          </div>
        </div>
      )}
    </div>
  );
}

export function PremiumLockCard({
  title,
  description,
  onUpgrade,
}: {
  title: string;
  description: string;
  onUpgrade?: () => void;
}) {
  return (
    <div className="gp-panel rounded-xl border border-[#852BFF]/35 bg-[#0A1029]/90 p-5 text-center">
      <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-[#852BFF]/40 bg-[#852BFF]/15 text-[#D8B4FE]">
        <Lock className="h-4 w-4" aria-hidden="true" />
      </div>
      <h3 className="mt-3 text-sm font-semibold text-[#F5F7FF]">{title}</h3>
      <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
        {description}
      </p>
      {onUpgrade && (
        <button
          type="button"
          onClick={onUpgrade}
          className="mt-4 inline-flex items-center gap-1.5 rounded-lg bg-[#852BFF]/25 border border-[#852BFF]/45 px-4 py-2 text-xs font-medium text-[#E9D5FF] hover:bg-[#852BFF]/40 transition-colors cursor-pointer"
        >
          <span>View Plans &amp; Upgrade</span>
        </button>
      )}
    </div>
  );
}

export function FinalAssessmentCard({
  assessment,
  simpleMode = false,
}: {
  assessment: FinalAssessment;
  simpleMode?: boolean;
}) {
  const isNoBet = assessment.recommendationType === 'NO_BET';
  const isAlt = assessment.recommendationType === 'ALTERNATIVE_BETTER_SUPPORTED';

  const toneBorder = isNoBet
    ? 'border-red-500/40 bg-red-950/20'
    : assessment.isLowConfidence
      ? 'border-amber-500/40 bg-amber-950/15'
      : 'border-emerald-500/35 bg-emerald-950/15';

  const badgeText = isNoBet
    ? 'NO BET — INSUFFICIENT CONFIDENCE'
    : assessment.isLowConfidence
      ? 'LOW CONFIDENCE'
      : 'SUPPORTED SELECTION';

  const badgeColor = isNoBet
    ? 'text-red-300 border-red-500/40 bg-red-500/10'
    : assessment.isLowConfidence
      ? 'text-amber-300 border-amber-500/40 bg-amber-500/10'
      : 'text-emerald-300 border-emerald-500/40 bg-emerald-500/10';

  const alignmentLabel =
    assessment.bookmakerAlignment === 'SUPPORTS_MODEL'
      ? 'Bookmaker odds broadly agree'
      : assessment.bookmakerAlignment === 'CONTRADICTS_MODEL'
        ? 'Bookmaker odds disagree'
        : assessment.bookmakerAlignment === 'MIXED'
          ? 'Bookmaker odds show mixed gap'
          : 'No live bookmaker odds available';

  return (
    <section
      aria-label="Good Predictor Final Assessment"
      className={`rounded-xl border p-5 sm:p-6 ${toneBorder}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {isNoBet ? (
            <AlertTriangle className="h-5 w-5 text-red-400 shrink-0" aria-hidden="true" />
          ) : assessment.isLowConfidence ? (
            <ShieldAlert className="h-5 w-5 text-amber-400 shrink-0" aria-hidden="true" />
          ) : (
            <CheckCircle2 className="h-5 w-5 text-emerald-400 shrink-0" aria-hidden="true" />
          )}
          <h2 className="text-sm font-semibold uppercase tracking-wide text-[#F5F7FF]">
            Good Predictor’s Final Assessment
          </h2>
        </div>
        <span className={`rounded-md border px-2.5 py-0.5 text-[11px] font-semibold ${badgeColor}`}>
          {badgeText}
        </span>
      </div>

      <p className="mt-3 text-base font-semibold text-white">{assessment.headline}</p>
      <p className="mt-2 text-sm leading-relaxed text-slate-200">{assessment.whyStrongest}</p>

      {assessment.supportingProbability !== null && (
        <p className="mt-2 text-xs text-slate-300">
          Estimated supporting probability:{' '}
          <span className="font-mono font-semibold text-[#00D9FF]">
            {formatPct(assessment.supportingProbability)}
          </span>
          <span className="text-slate-400">
            {' '}
            (remember: higher probability never guarantees an outcome, and it is separate from betting value).
          </span>
        </p>
      )}

      {/* Alternative selection — Better-supported option */}
      {isAlt && assessment.alternativeSelection && (
        <div className="mt-4 rounded-lg border border-amber-500/30 bg-[#05091B]/80 p-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-300">
            Alternative selection — Better-supported option
          </p>
          <p className="mt-1.5 text-sm font-semibold text-white">
            {assessment.alternativeSelection.market}: {assessment.alternativeSelection.label}{' '}
            <span className="font-mono text-[#00D9FF]">
              ({formatPct(assessment.alternativeSelection.probability)})
            </span>
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
            {assessment.alternativeSelection.reasonBetterSupported}
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
            <strong>Risks &amp; limits:</strong> {assessment.alternativeSelection.risksAndLimitations}
          </p>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-4 border-t border-white/10 pt-4 md:grid-cols-2">
        <div>
          <p className="text-xs font-semibold text-[#F5F7FF]">Main risk factors</p>
          <ul className="mt-1.5 space-y-1.5 text-xs text-slate-300">
            {assessment.mainRiskFactors.map((rf) => (
              <li key={rf} className="flex items-start gap-2">
                <span className="mt-1 h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" aria-hidden="true" />
                <span>{rf}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="space-y-2 text-xs">
          <div>
            <p className="font-semibold text-[#F5F7FF]">
              {simpleMode ? 'Bookmaker check' : 'Market odds alignment'}
            </p>
            <p className="mt-0.5 text-slate-300">
              <strong className="text-slate-100">{alignmentLabel}:</strong>{' '}
              {assessment.bookmakerAlignmentNote}
            </p>
          </div>
          <div>
            <p className="font-semibold text-[#F5F7FF]">Suitability guidance</p>
            <p className="mt-0.5 text-slate-300">{assessment.suitabilityNote}</p>
          </div>
        </div>
      </div>

      <p className="mt-4 border-t border-white/10 pt-3 text-[11px] leading-relaxed text-slate-400">
        {assessment.uncertaintySummary} Football results are uncertain; no selection is ever guaranteed.
      </p>
    </section>
  );
}
