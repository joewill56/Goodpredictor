import {Search, X} from 'lucide-react';
import {useMemo, useState} from 'react';
import {GLOSSARY_ENTRIES} from '../data/glossary';
import type {GlossaryEntry} from '../types/football';

interface GlossaryModalProps {
  open: boolean;
  initialTermId?: string | null;
  onClose: () => void;
}

const CATEGORIES: Array<'All' | GlossaryEntry['category']> = [
  'All',
  'Core Markets',
  'Goals Markets',
  'Statistical Concepts',
  'Risk & Odds',
];

export function GlossaryModal({open, initialTermId, onClose}: GlossaryModalProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'All' | GlossaryEntry['category']>('All');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return GLOSSARY_ENTRIES.filter((entry) => {
      if (category !== 'All' && entry.category !== category) return false;
      if (!q) return true;
      return (
        entry.term.toLowerCase().includes(q) ||
        entry.shortLabel.toLowerCase().includes(q) ||
        entry.beginnerDefinition.toLowerCase().includes(q) ||
        entry.analystNote.toLowerCase().includes(q)
      );
    });
  }, [query, category]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="glossary-title"
      onClick={onClose}
    >
      <div
        className="gp-panel flex max-h-[86vh] w-full max-w-3xl flex-col rounded-xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-6 py-5">
          <div>
            <h2 id="glossary-title" className="text-xl font-semibold text-white">
              Betting &amp; Statistical Terminology Glossary
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Plain-English definitions paired with the underlying mathematical formula.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white cursor-pointer"
            aria-label="Close glossary"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 border-b border-slate-800 px-6 py-4">
          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search terms (e.g. BTTS, Poisson, Double Chance, xG)..."
              className="w-full rounded-lg border border-[#087BFF]/25 bg-[#05091B]/90 py-2 pl-9 pr-4 text-sm text-[#F5F7FF] placeholder:text-slate-500 focus:border-[#00D9FF] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  category === cat
                    ? 'bg-[#087BFF] text-[#F5F7FF]'
                    : 'bg-[#0A1533] border border-[#087BFF]/20 text-slate-300 hover:border-[#00D9FF]/45 hover:text-[#F5F7FF]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto px-6 py-5">
          {filtered.length === 0 ? (
            <p className="py-12 text-center text-sm text-slate-400">
              No glossary terms match “{query}”.
            </p>
          ) : (
            filtered.map((entry) => {
              const highlighted = initialTermId === entry.id;
              return (
                <article
                  key={entry.id}
                  className={`rounded-xl border p-4 ${
                    highlighted
                      ? 'border-[#00D9FF]/60 bg-[#087BFF]/12'
                      : 'border-[#087BFF]/18 bg-[#05091B]/85'
                  }`}
                >
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="text-base font-semibold text-white">{entry.term}</h3>
                    <span className="text-xs text-slate-400">{entry.category}</span>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-slate-200">
                    {entry.beginnerDefinition}
                  </p>
                  <p className="mt-2 text-xs text-slate-400">
                    <strong className="text-slate-300">Example:</strong> {entry.simpleExample}
                  </p>
                  <p className="mt-2 text-xs text-violet-300">
                    <strong className="font-medium">Model note:</strong> {entry.analystNote}
                  </p>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
