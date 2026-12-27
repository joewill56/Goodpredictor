import {useEffect, useState} from 'react';

export interface VideoBackgroundProps {
  /** Supplied MP4 background video URL. */
  mp4Src?: string;
  /** Optional supplied WebM background video URL. */
  webmSrc?: string;
  /** Optional static fallback poster image URL. */
  posterSrc?: string;
  /** Overlay tint class for crisp text readability across all video frames. */
  overlayClassName?: string;
}

interface NetworkInfo {
  saveData?: boolean;
  effectiveType?: string;
}

function shouldSkipVideoForDataSaver(): boolean {
  if (typeof navigator === 'undefined') return false;
  const conn = (navigator as Navigator & {connection?: NetworkInfo}).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  if (conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g') return true;
  return false;
}

/**
 * Fixed, full-page background video wallpaper.
 *
 * Always remains pinned to the viewport (`position: fixed; inset: 0; width: 100%; height: 100%`)
 * behind all page content, navigation, cards, buttons, and modals (`z-0`, `pointer-events-none`).
 * Never placed inside scrolling containers. Respects `prefers-reduced-motion` and Save-Data.
 */
export function VideoBackground({
  mp4Src,
  webmSrc,
  posterSrc,
  overlayClassName = 'bg-gradient-to-b from-[#05091B]/72 via-[#05091B]/64 to-[#05091B]/80',
}: VideoBackgroundProps) {
  const [videoFailed, setVideoFailed] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [canLoadVideo, setCanLoadVideo] = useState(false);

  const hasSource = Boolean(mp4Src || webmSrc);

  useEffect(() => {
    if (!hasSource) {
      setCanLoadVideo(false);
      return;
    }

    const mediaQuery =
      typeof window !== 'undefined' && window.matchMedia
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;

    const evaluate = () => {
      if (mediaQuery?.matches || shouldSkipVideoForDataSaver()) {
        setCanLoadVideo(false);
      } else {
        setCanLoadVideo(true);
      }
    };

    // Defer video attachment slightly so initial UI paint is never blocked
    const id = window.setTimeout(evaluate, 120);
    mediaQuery?.addEventListener?.('change', evaluate);

    return () => {
      window.clearTimeout(id);
      mediaQuery?.removeEventListener?.('change', evaluate);
    };
  }, [hasSource]);

  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 h-full w-full overflow-hidden"
      aria-hidden="true"
    >
      {hasSource && canLoadVideo && !videoFailed && (
        <video
          className={`pointer-events-none fixed inset-0 h-full w-full object-cover transition-opacity duration-700 motion-reduce:hidden ${
            videoReady ? 'opacity-100' : 'opacity-0'
          }`}
          poster={posterSrc}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          tabIndex={-1}
          aria-hidden="true"
          onCanPlay={() => setVideoReady(true)}
          onError={() => setVideoFailed(true)}
        >
          {webmSrc && <source src={webmSrc} type="video/webm" />}
          {mp4Src && <source src={mp4Src} type="video/mp4" />}
        </video>
      )}

      {/* Subtle dark navy readability overlay pinned over the video */}
      <div className={`pointer-events-none fixed inset-0 ${overlayClassName}`} />
    </div>
  );
}
