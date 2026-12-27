import type {CSSProperties} from 'react';
import {VideoBackground} from './VideoBackground';

const BACKGROUND_VIDEO_SRC = '/brand/good-predictor-background.mp4';

interface ParticleSpec {
  left: string;
  top: string;
  size: number;
  color: string;
  duration: string;
  delay: string;
}

// Sparse, GPU-friendly ambient studio particles (desktop/tablet only, respects reduced-motion)
const PARTICLES: ParticleSpec[] = [
  {left: '14%', top: '22%', size: 3, color: '#00D9FF', duration: '17s', delay: '0s'},
  {left: '28%', top: '68%', size: 2, color: '#087BFF', duration: '21s', delay: '-4s'},
  {left: '47%', top: '16%', size: 2, color: '#852BFF', duration: '24s', delay: '-8s'},
  {left: '63%', top: '54%', size: 3, color: '#00D9FF', duration: '19s', delay: '-2s'},
  {left: '76%', top: '28%', size: 2, color: '#D52CFF', duration: '26s', delay: '-10s'},
  {left: '86%', top: '72%', size: 3, color: '#087BFF', duration: '22s', delay: '-6s'},
  {left: '38%', top: '84%', size: 2, color: '#852BFF', duration: '20s', delay: '-12s'},
  {left: '91%', top: '18%', size: 2, color: '#00D9FF', duration: '25s', delay: '-3s'},
];

export function StudioBackground() {
  return (
    <div
      className="pointer-events-none fixed inset-0 z-0 h-full w-full overflow-hidden bg-[#05091B]"
      aria-hidden="true"
    >
      {/* Layered deep navy foundation gradient (instant paint & fallback if video is unavailable) */}
      <div
        className="absolute inset-0"
        style={{
          background:
            'radial-gradient(ellipse 90% 60% at 15% 0%, rgba(10, 21, 51, 0.95) 0%, #05091B 68%), linear-gradient(145deg, #05091B 0%, #08122C 48%, #05091B 100%)',
        }}
      />

      {/* Slowly drifting electric blue & neon purple fallback glows */}
      <div className="gp-orb-blue absolute -left-[12%] -top-[14%] h-[58vh] w-[58vw] max-h-[680px] max-w-[780px] rounded-full blur-3xl" />
      <div className="gp-orb-purple absolute -right-[14%] top-[8%] h-[56vh] w-[52vw] max-h-[660px] max-w-[740px] rounded-full blur-3xl" />
      <div className="gp-orb-cyan hidden md:block absolute bottom-[-18%] left-[24%] h-[48vh] w-[52vw] max-h-[540px] max-w-[720px] rounded-full blur-3xl" />

      {/* Fixed, full-page GOOD PREDICTOR animated background video + subtle dark navy readability overlay */}
      <VideoBackground
        mp4Src={BACKGROUND_VIDEO_SRC}
        overlayClassName="bg-[radial-gradient(ellipse_at_center,rgba(5,9,27,0.48)_0%,rgba(5,9,27,0.72)_72%,rgba(5,9,27,0.86)_100%)]"
      />

      {/* Subtle studio analytics coordinate grid with radial falloff */}
      <div className="gp-studio-grid relative z-[1] h-full w-full opacity-40" />

      {/* Top electric edge vignette line */}
      <div
        className="absolute inset-x-0 top-0 z-[1] h-px opacity-50"
        style={{
          background:
            'linear-gradient(90deg, transparent 0%, rgba(8,123,255,0.6) 28%, rgba(0,217,255,0.5) 50%, rgba(133,43,255,0.55) 75%, transparent 100%)',
        }}
      />

      {/* Sparse floating ambient light particles (hidden on narrow mobile & reduced-motion) */}
      <div className="absolute inset-0 z-[1] hidden md:block motion-reduce:hidden">
        {PARTICLES.map((p) => {
          const style: CSSProperties = {
            left: p.left,
            top: p.top,
            width: `${p.size}px`,
            height: `${p.size}px`,
            backgroundColor: p.color,
            boxShadow: `0 0 10px ${p.color}`,
            ['--gp-dur' as string]: p.duration,
            ['--gp-delay' as string]: p.delay,
          };
          return (
            <span
              key={`${p.left}-${p.top}`}
              className="gp-particle absolute rounded-full"
              style={style}
            />
          );
        })}
      </div>
    </div>
  );
}
