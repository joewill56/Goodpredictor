import {PlayCircle, ShieldCheck, X} from 'lucide-react';
import {useEffect, useState} from 'react';

interface RewardedAdModalProps {
  open: boolean;
  onClose: () => void;
  onUnlocked: (minutes: number) => void;
}

export function RewardedAdModal({open, onClose, onUnlocked}: RewardedAdModalProps) {
  const [phase, setPhase] = useState<'ready' | 'playing' | 'done'>('ready');
  const [secondsLeft, setSecondsLeft] = useState(5);

  useEffect(() => {
    if (!open) {
      setPhase('ready');
      setSecondsLeft(5);
      return;
    }
    if (phase !== 'playing') return;
    if (secondsLeft <= 0) {
      setPhase('done');
      return;
    }
    const timer = window.setTimeout(() => setSecondsLeft((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [open, phase, secondsLeft]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reward-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-xl border border-slate-700/80 bg-[#0B1224] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <h3 id="reward-modal-title" className="text-lg font-semibold text-white">
            Voluntary Rewarded Unlock
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {phase === 'ready' && (
          <>
            <p className="mt-3 text-sm leading-relaxed text-slate-300">
              In Phase 2, free users can voluntarily view a short sponsored placement to unlock 30
              minutes of Advanced statistical breakdowns without paying or creating an account.
            </p>
            <p className="mt-2 rounded-lg border border-slate-800 bg-[#060B18] p-3 text-xs text-slate-400">
              Phase 1 preview: no live ad network SDK is loaded yet (₦0 budget). You can preview the
              5-second unlock flow below.
            </p>
            <button
              type="button"
              onClick={() => setPhase('playing')}
              className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-violet-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-violet-500 cursor-pointer"
            >
              <PlayCircle className="h-4 w-4" aria-hidden="true" />
              <span>Preview 5s Unlock Flow</span>
            </button>
          </>
        )}

        {phase === 'playing' && (
          <div className="py-8 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-violet-500/40 bg-violet-500/15 font-mono text-2xl font-semibold text-violet-200 tabular-nums">
              {secondsLeft}
            </div>
            <p className="mt-4 text-sm text-slate-200">Sponsored slot placeholder running…</p>
            <p className="mt-1 text-xs text-slate-400">
              No external ad trackers loaded during Phase 1.
            </p>
          </div>
        )}

        {phase === 'done' && (
          <div className="py-4 text-center">
            <ShieldCheck className="mx-auto h-10 w-10 text-emerald-400" aria-hidden="true" />
            <h4 className="mt-3 text-base font-semibold text-white">Unlock complete</h4>
            <p className="mt-1 text-sm text-slate-300">
              30-minute temporary ad-free preview entitlement is ready.
            </p>
            <button
              type="button"
              onClick={() => {
                onUnlocked(30);
                onClose();
              }}
              className="mt-5 w-full rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-emerald-500 cursor-pointer"
            >
              Apply 30-Min Unlock
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
