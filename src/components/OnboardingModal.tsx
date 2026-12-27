import {ArrowLeft, ArrowRight, CheckCircle2, X} from 'lucide-react';
import {useState} from 'react';

interface OnboardingModalProps {
  open: boolean;
  onClose: () => void;
  onComplete: () => void;
  onOpenGlossary: () => void;
}

const STEPS = [
  {
    title: 'How to Read Good Predictor Forecasts',
    summary:
      'Every number on Good Predictor is calculated mathematically using Elo team ratings, Expected Goals (xG), and Poisson scoreline distributions. There is no AI guessing or hype.',
    points: [
      'The Main Model Lean highlights the highest single-outcome likelihood (Home, Draw, or Away).',
      'Probability tells you HOW LIKELY an outcome is across many simulated matches.',
      'Confidence tells you HOW RELIABLE the estimate is (data depth + agreement between Elo and Poisson).',
    ],
  },
  {
    title: 'Understanding Probabilities & Odds',
    summary:
      'Probabilities run from 0% to 100%. Decimal odds translate directly into implied probability using the formula 1 ÷ Odds.',
    points: [
      '2.00 decimal odds imply a 50.0% chance (1 ÷ 2.00).',
      '1.50 decimal odds imply a 66.7% chance (1 ÷ 1.50).',
      'Fair Odds represent the model’s pure break-even price without bookmaker margin.',
    ],
  },
  {
    title: 'Key Goal & Match Markets Explained',
    summary:
      'Here are the four everyday markets you will see inside Simple Mode:',
    points: [
      'BTTS (Both Teams To Score): Both clubs score at least 1 goal each (e.g., 1–1, 2–1).',
      'Over 1.5 Goals: At least 2 combined goals scored during 90 minutes.',
      'Under 2.5 Goals: 2 or fewer combined goals scored (0–0, 1–0, 0–1, 2–0, 1–1, 0–2).',
      'Double Chance (1X / 12 / X2): Covers two of the three outcomes in one selection.',
    ],
  },
  {
    title: 'Why High Probability Never Guarantees a Result',
    summary:
      'Football is a low-scoring sport filled with variance. Even strong statistical favorites lose regularly in single matches.',
    points: [
      'A 75% win probability still loses roughly 1 out of every 4 times.',
      'Red cards, early deflections, penalties, and finishing streaks can overturn any model.',
      'Avoid claims such as “sure odds” or “guaranteed wins” — judge decisions over large samples, never one fixture.',
    ],
  },
];

export function OnboardingModal({
  open,
  onClose,
  onComplete,
  onOpenGlossary,
}: OnboardingModalProps) {
  const [stepIndex, setStepIndex] = useState(0);
  if (!open) return null;

  const current = STEPS[stepIndex];
  const isLast = stepIndex === STEPS.length - 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      onClick={onClose}
    >
      <div
        className="gp-panel-purple w-full max-w-xl rounded-xl p-6 shadow-2xl sm:p-8"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-4">
          <p className="font-mono text-xs text-[#00D9FF] tabular-nums">
            Beginner Guide · Step {stepIndex + 1} of {STEPS.length}
          </p>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-[#0D1B3F] hover:text-[#F5F7FF] cursor-pointer"
            aria-label="Close beginner guide"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step progress bar */}
        <div className="mt-4 flex gap-1.5" aria-hidden="true">
          {STEPS.map((s, idx) => (
            <div
              key={s.title}
              className={`h-1 flex-1 rounded-full transition-colors ${
                idx <= stepIndex
                  ? 'bg-gradient-to-r from-[#087BFF] via-[#00D9FF] to-[#852BFF]'
                  : 'bg-[#0D1B3F]'
              }`}
            />
          ))}
        </div>

        <h2 id="onboarding-title" className="mt-6 text-2xl font-semibold text-white">
          {current.title}
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-slate-300">{current.summary}</p>

        <ul className="mt-5 space-y-3 rounded-lg border border-[#087BFF]/20 bg-[#05091B]/85 p-4">
          {current.points.map((point) => (
            <li key={point} className="flex items-start gap-2.5 text-sm text-slate-200">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" aria-hidden="true" />
              <span>{point}</span>
            </li>
          ))}
        </ul>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenGlossary();
            }}
            className="text-xs font-medium text-blue-300 transition-colors hover:text-blue-200 cursor-pointer"
          >
            Browse full terminology glossary
          </button>

          <div className="flex items-center gap-2">
            {stepIndex > 0 && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => i - 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Back</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) {
                  setStepIndex(0);
                  onComplete();
                } else {
                  setStepIndex((i) => i + 1);
                }
              }}
              className="gp-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium cursor-pointer"
            >
              <span>{isLast ? 'Finish guide' : 'Next'}</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
