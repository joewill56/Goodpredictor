import {Download, Share, WifiOff, X} from 'lucide-react';
import {useState} from 'react';
import {useOnlineStatus, usePWAInstall} from '../hooks/usePWAInstall';

export function PWAInstallButton({compact = false}: {compact?: boolean}) {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      await install();
    } else {
      setShowGuide(true);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className={`inline-flex items-center justify-center gap-2 rounded-lg border border-blue-500/35 bg-blue-600/15 font-medium text-blue-200 transition-colors hover:bg-blue-600/25 focus-visible:outline-2 focus-visible:outline-blue-400 whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'px-3 py-1.5 text-xs' : 'w-full px-3.5 py-2.5 text-xs'
        }`}
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{isIOS ? 'Install on iOS' : 'Install App'}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="install-guide-title"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border border-slate-700/70 bg-[#0B1224] p-6 text-slate-100 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 id="install-guide-title" className="text-lg font-semibold text-white">
                  Install WILL CUT on your device
                </h3>
                <p className="mt-1 text-sm text-slate-400">
                  Launch directly from your home screen with offline caching.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-slate-800 hover:text-white cursor-pointer"
                aria-label="Close install instructions"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isIOS ? (
              <ol className="mt-5 space-y-3 text-sm text-slate-300">
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs font-semibold text-blue-400">01</span>
                  <span>
                    Tap the <Share className="mx-1 inline h-3.5 w-3.5 text-blue-300" />{' '}
                    <strong className="text-white">Share</strong> button in Safari.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs font-semibold text-blue-400">02</span>
                  <span>
                    Scroll down and select <strong className="text-white">Add to Home Screen</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-3">
                  <span className="font-mono text-xs font-semibold text-blue-400">03</span>
                  <span>
                    Confirm <strong className="text-white">Add</strong> to launch WILL CUT full screen.
                  </span>
                </li>
              </ol>
            ) : (
              <div className="mt-5 space-y-3 text-sm text-slate-300">
                <p>
                  Open your browser menu (Chrome, Edge, or Android browser) and choose{' '}
                  <strong className="text-white">Install app</strong> or{' '}
                  <strong className="text-white">Add to Home Screen</strong>.
                </p>
                <p className="text-xs text-slate-400">
                  When hosted directly over HTTPS (outside an embedded preview frame), the native one-tap install prompt triggers automatically here.
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="mt-6 w-full rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
}

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-[#1A160B] px-3.5 py-2 text-xs font-medium text-amber-200 shadow-lg"
      role="status"
      aria-live="polite"
    >
      <WifiOff className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
      <span>Offline mode — displaying cached analysis</span>
    </div>
  );
}
