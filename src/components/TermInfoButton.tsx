import {BookOpen, Info, X} from 'lucide-react';
import {useState} from 'react';
import {GLOSSARY_BY_ID} from '../data/glossary';

interface TermInfoButtonProps {
  termId: string;
  label?: string;
  onOpenGlossary?: (termId: string) => void;
  className?: string;
}

export function TermInfoButton({
  termId,
  label,
  onOpenGlossary,
  className = '',
}: TermInfoButtonProps) {
  const [open, setOpen] = useState(false);
  const entry = GLOSSARY_BY_ID[termId];
  if (!entry) return null;

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        className={`inline-flex items-center justify-center rounded-full p-0.5 text-slate-400 transition-colors hover:text-blue-300 focus-visible:outline-2 focus-visible:outline-blue-400 cursor-pointer ${className}`}
        aria-label={label ?? `Explain ${entry.term}`}
        title={`What is ${entry.term}?`}
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby={`term-dialog-${entry.id}`}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-700/80 bg-[#0B1224] p-6 text-left shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-blue-300">{entry.category}</p>
                <h3
                  id={`term-dialog-${entry.id}`}
                  className="mt-1 text-lg font-semibold text-white"
                >
                  {entry.term}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white cursor-pointer"
                aria-label="Close explanation"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-4 text-sm leading-relaxed text-slate-200">
              {entry.beginnerDefinition}
            </p>

            <div className="mt-4 rounded-lg border border-slate-800 bg-[#060B18] p-3.5">
              <p className="text-xs font-medium text-slate-400">Example</p>
              <p className="mt-1 text-sm text-slate-300">{entry.simpleExample}</p>
            </div>

            <div className="mt-3 rounded-lg border border-violet-500/20 bg-violet-500/5 p-3.5">
              <p className="text-xs font-medium text-violet-300">Mathematical basis</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">{entry.analystNote}</p>
            </div>

            <div className="mt-5 flex items-center justify-between gap-3">
              {onOpenGlossary ? (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenGlossary(entry.id);
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-300 transition-colors hover:text-blue-200 cursor-pointer"
                >
                  <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Open full glossary</span>
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-700 cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
