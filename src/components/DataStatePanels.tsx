import {Loader2, RefreshCw, AlertCircle, Database} from 'lucide-react';

interface LoadingPanelProps {
  title?: string;
  description?: string;
}

export function LoadingPanel({
  title = 'Loading football data…',
  description = 'Fetching latest records from the Good Predictor backend.',
}: LoadingPanelProps) {
  return (
    <div
      className="gp-panel rounded-xl px-6 py-12 text-center"
      role="status"
      aria-live="polite"
    >
      <Loader2
        className="mx-auto h-7 w-7 animate-spin text-[#00D9FF]"
        aria-hidden="true"
      />
      <p className="mt-3 text-sm font-medium text-[#F5F7FF]">{title}</p>
      <p className="mt-1 text-xs text-slate-400">{description}</p>
    </div>
  );
}

interface ErrorPanelProps {
  title?: string;
  message: string;
  onRetry?: () => void;
  retrying?: boolean;
}

export function ErrorPanel({
  title = 'Unable to load data',
  message,
  onRetry,
  retrying = false,
}: ErrorPanelProps) {
  return (
    <div
      className="gp-panel rounded-xl border-red-500/35 px-6 py-10 text-center"
      role="alert"
    >
      <AlertCircle
        className="mx-auto h-7 w-7 text-red-400"
        aria-hidden="true"
      />
      <h2 className="mt-3 text-base font-semibold text-[#F5F7FF]">{title}</h2>
      <p className="mx-auto mt-1.5 max-w-xl text-xs leading-relaxed text-slate-300">
        {message}
      </p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          disabled={retrying}
          className="mt-4 inline-flex items-center gap-2 rounded-lg border border-[#087BFF]/40 bg-[#0A1533] px-4 py-2 text-xs font-medium text-[#F5F7FF] transition-colors hover:border-[#00D9FF]/60 hover:bg-[#0D1B3F] disabled:opacity-60 cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 text-[#00D9FF] ${retrying ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{retrying ? 'Retrying…' : 'Retry'}</span>
        </button>
      )}
    </div>
  );
}

interface EmptyPanelProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}

export function EmptyPanel({
  title,
  description,
  actionLabel,
  onAction,
}: EmptyPanelProps) {
  return (
    <div className="gp-panel rounded-xl px-6 py-12 text-center">
      <Database
        className="mx-auto h-8 w-8 text-[#00D9FF]/80"
        aria-hidden="true"
      />
      <h2 className="mt-3 text-base font-semibold text-[#F5F7FF]">{title}</h2>
      <p className="mx-auto mt-1.5 max-w-xl text-xs leading-relaxed text-slate-400">
        {description}
      </p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-4 inline-flex items-center gap-2 rounded-lg border border-[#087BFF]/35 bg-[#0A1533] px-4 py-2 text-xs font-medium text-[#F5F7FF] transition-colors hover:border-[#00D9FF]/55 hover:bg-[#0D1B3F] cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5 text-[#00D9FF]" aria-hidden="true" />
          <span>{actionLabel}</span>
        </button>
      )}
    </div>
  );
}
