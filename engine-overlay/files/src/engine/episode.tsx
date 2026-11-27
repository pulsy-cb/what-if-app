import React from 'react';
import { AbsoluteFill, Audio, staticFile, useCurrentFrame } from 'remotion';
import { STUDIO } from '../studio.config';
import { clamp, lerp } from './anim';
import { KitDefs } from './kit';
import { SetDefs } from './light';
import { EPISODE_LOOKS } from './accents';
import { Subtitles } from './subtitles';

// World space is always centred at (960, 540).
// In 16:9 (1920x1080), the viewBox is "0 0 1920 1080".
// In 9:16 (1080x1920), the viewBox is "510 -260 900 1600" (9:16 centred on (960, 540), framing the room back wall).
const IS_PORTRAIT = STUDIO.height > STUDIO.width;
const VB = IS_PORTRAIT ? { x: 510, y: -260, w: 900, h: 1600 } : { x: 0, y: 0, w: 1920, h: 1080 };
const VIEW_BOX = `${VB.x} ${VB.y} ${VB.w} ${VB.h}`;

export type SegTransition = 'cut' | 'whip-left' | 'whip-right' | 'flash-cut' | 'dip-black' | 'fade';

export type Seg = {
  shot: string;
  a: number;
  b: number;
  t0: number;
  t1: number;
  look?: string;
  transition?: SegTransition;
  line?: string;
};

export type ShotInfo = { id: string; size: string; key: number; len: number; first: number; line?: string; note?: string };

export type FxKind =
  | 'flash'
  | 'shake'
  | 'fade'
  | 'punch'
  | 'glitch'
  | 'vignette_pulse'
  | 'freeze'
  | 'blackout'
  | 'whip-left'
  | 'whip-right';

export type Fx = {
  f: number;
  kind: FxKind;
  color?: string;
  o?: number;
  len?: number;
  amp?: number;
};

export type Timeline = {
  slug: string;
  title: string;
  fps: number;
  total: number;
  segments: Seg[];
  shots: ShotInfo[];
  fx: Fx[];
  audio: { voice?: string; sfx?: string; music?: string; voiceVol?: number; sfxVol?: number; musicVol?: number };
  subtitles?: { a: number; b: number; words?: unknown[] }[];
};

export type ShotProps = { t: number; len: number; f: number };
export type ShotMap = Record<string, React.FC<ShotProps>>;

export type LookDef = {
  grade?: (lv: number) => string;
  jitter?: number;
  Overlay?: React.FC<{ f: number; lv: number; p: number; n: number }>;
};

const segAt = (tl: Timeline, f: number) => tl.segments.find((s) => f >= s.a && f < s.b) ?? tl.segments[tl.segments.length - 1];
const clockAt = (s: Seg, f: number) => (s.t1 - s.t0 === s.b - s.a ? s.t0 + (f - s.a) : lerp(s.t0, s.t1, (f - s.a) / Math.max(1, s.b - s.a)));

const lookRuns = (tl: Timeline) => {
  const runs: { look: string; a: number; b: number; n: number }[] = [];
  const count: Record<string, number> = {};
  for (const s of tl.segments) {
    if (!s.look) continue;
    const last = runs[runs.length - 1];
    if (last && last.look === s.look && last.b === s.a) last.b = s.b;
    else {
      runs.push({ look: s.look, a: s.a, b: s.b, n: count[s.look] ?? 0 });
      count[s.look] = (count[s.look] ?? 0) + 1;
    }
  }
  return runs;
};

type FxState = {
  flash: { color: string; o: number } | null;
  x: number;
  y: number;
  scale: number;
  blurPx: number;
  glitch: number;
  vigPulse: number;
  freezeAt: number | null;
  blackout: boolean;
};

const fxAt = (tl: Timeline, f: number): FxState => {
  let flash: { color: string; o: number } | null = null;
  let x = 0;
  let y = 0;
  let scale = 1;
  let blurPx = 0;
  let glitch = 0;
  let vigPulse = 0;
  let freezeAt: number | null = null;
  let blackout = false;

  const setFlash = (color: string, o: number) => {
    if (!flash || o > flash.o) flash = { color, o };
  };

  // Segment-level transitions behave identically to centered fx cues
  const allFx: Fx[] = [...(tl.fx ?? [])];
  for (const s of tl.segments) {
    if (!s.transition || s.transition === 'cut' || s.a <= 0) continue;
    if (s.transition === 'flash-cut') allFx.push({ f: s.a, kind: 'flash', color: '#FFF8EC', o: 0.72 });
    else if (s.transition === 'dip-black' || s.transition === 'fade') allFx.push({ f: s.a, kind: 'fade', color: '#0B0816', len: 6, o: 0.94 });
    else if (s.transition === 'whip-left' || s.transition === 'whip-right') allFx.push({ f: s.a, kind: s.transition, len: 5 });
  }

  for (const e of allFx) {
    if (e.kind === 'flash') {
      if (f === e.f) setFlash(e.color ?? '#FFFFFF', e.o ?? 0.85);
      else if (f === e.f + 1) setFlash(e.color ?? '#FFFFFF', (e.o ?? 0.85) * 0.35);
    } else if (e.kind === 'shake') {
      const len = Math.max(1, e.len ?? 8);
      const amp = e.amp ?? 12;
      if (f >= e.f && f < e.f + len) {
        const k = amp * (1 - (f - e.f) / len);
        x += Math.sin(f * 2.9) * k;
        y += Math.cos(f * 3.7) * k * 0.7;
      }
    } else if (e.kind === 'fade') {
      const len = Math.max(2, e.len ?? 6);
      const half = len / 2;
      const d = Math.abs(f - e.f);
      if (d < half) {
        setFlash(e.color ?? '#0E0C1E', (e.o ?? 0.92) * (1 - d / half));
      }
    } else if (e.kind === 'punch') {
      // Snappy zoom-in punch on a hook (0-3s) or climax word: quick hit over 3 frames, smooth settle back
      const len = Math.max(4, e.len ?? 10);
      const target = e.amp && e.amp > 1 ? e.amp : 1.12;
      if (f >= e.f && f < e.f + len) {
        const dt = f - e.f;
        const p = dt < 3 ? dt / 3 : 1 - (dt - 3) / Math.max(1, len - 3);
        const eased = 1 - Math.pow(1 - clamp(p, 0, 1), 2);
        scale = Math.max(scale, 1 + (target - 1) * eased);
      }
    } else if (e.kind === 'glitch') {
      const len = Math.max(2, e.len ?? 6);
      const amp = e.amp ?? 10;
      if (f >= e.f && f < e.f + len) {
        const env = 1 - (f - e.f) / len;
        glitch = Math.max(glitch, env);
        x += Math.sin(f * 19.3) * amp * env;
      }
    } else if (e.kind === 'vignette_pulse') {
      const len = Math.max(6, e.len ?? 24);
      if (f >= e.f && f < e.f + len) {
        const p = (f - e.f) / len;
        const env = Math.sin(p * Math.PI);
        vigPulse = Math.max(vigPulse, env * (e.o ?? 0.55));
      }
    } else if (e.kind === 'freeze') {
      const len = Math.max(2, e.len ?? 7);
      if (f >= e.f && f < e.f + len) {
        freezeAt = e.f;
        scale = Math.max(scale, 1.04);
      }
    } else if (e.kind === 'blackout') {
      const len = Math.max(2, e.len ?? 5);
      if (f >= e.f && f < e.f + len) blackout = true;
    } else if (e.kind === 'whip-left' || e.kind === 'whip-right') {
      // Fast kinetic whip-pan across the cut (2-3 frames exiting, 2-3 frames entering)
      const len = Math.max(4, e.len ?? 5);
      const half = len / 2;
      const d = f - e.f;
      if (Math.abs(d) < half) {
        const dir = e.kind === 'whip-left' ? -1 : 1;
        const strength = 1 - Math.abs(d) / half;
        const travel = (STUDIO.width * 0.22) * strength;
        x += d < 0 ? dir * travel : -dir * travel;
        blurPx = Math.max(blurPx, strength * 5.5);
        scale = Math.max(scale, 1 + strength * 0.08);
      }
    }
  }

  return { flash, x, y, scale, blurPx, glitch, vigPulse, freezeAt, blackout };
};

/** DA 1 Cinema Éclat envelope: indigo-slate filmic vignette, authentic 16mm monochrome grain, optional subtitle scrim, & glitch/pulse FX. */
const Grade: React.FC<{ f: number; grain: boolean; vignette: boolean; vigPulse?: number; glitch?: number; hasSubtitles?: boolean }> = ({
  f,
  grain,
  vignette,
  vigPulse = 0,
  glitch = 0,
  hasSubtitles = false,
}) => (
  <svg width={STUDIO.width} height={STUDIO.height} viewBox={VIEW_BOX} style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }}>
    <defs>
      <radialGradient id="epVig" cx="50%" cy="46%" r="76%">
        <stop offset="52%" stopColor="#090C16" stopOpacity={0} />
        <stop offset="86%" stopColor="#090C16" stopOpacity={Math.min(0.45, 0.1 + vigPulse * 0.28)} />
        <stop offset="100%" stopColor="#090C16" stopOpacity={Math.min(0.84, 0.28 + vigPulse * 0.56)} />
      </radialGradient>
      <linearGradient id="epTopShade" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#0C1120" stopOpacity={0.18} />
        <stop offset="100%" stopColor="#0C1120" stopOpacity={0} />
      </linearGradient>
      <linearGradient id="epSubScrim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#090C16" stopOpacity={0} />
        <stop offset="44%" stopColor="#090C16" stopOpacity={0.26} />
        <stop offset="100%" stopColor="#090C16" stopOpacity={0.48} />
      </linearGradient>
      <filter id="epGrain" x="0" y="0" width="100%" height="100%">
        <feTurbulence type="fractalNoise" baseFrequency="0.82" numOctaves={2} seed={Math.floor(f / 2) % 97} />
        <feColorMatrix type="saturate" values="0" />
        <feComponentTransfer>
          <feFuncA type="linear" slope={0.055} />
        </feComponentTransfer>
      </filter>
    </defs>
    {vignette || vigPulse > 0 ? (
      <g>
        <rect x={VB.x} y={VB.y} width={VB.w} height={VB.h} fill="url(#epVig)" />
        <rect x={VB.x} y={VB.y} width={VB.w} height={VB.h * 0.16} fill="url(#epTopShade)" />
      </g>
    ) : null}
    {hasSubtitles ? (
      <rect x={VB.x} y={VB.y + VB.h * 0.56} width={VB.w} height={VB.h * 0.44} fill="url(#epSubScrim)" />
    ) : null}
    {grain ? (
      <rect
        x={VB.x}
        y={VB.y}
        width={VB.w}
        height={VB.h}
        filter="url(#epGrain)"
        style={{ mixBlendMode: 'overlay' }}
      />
    ) : null}
    {glitch > 0.02 ? (
      <g opacity={glitch * 0.65}>
        {[0, 1, 2, 3, 4].map((i) => {
          const gy = VB.y + ((i * 271 + f * 97) % VB.h);
          const gh = 6 + ((i * 17 + f * 13) % 24);
          return (
            <g key={i}>
              <rect x={VB.x - 40} y={gy} width={VB.w + 80} height={gh} fill={i % 2 === 0 ? '#FF2A55' : '#00E5FF'} opacity={0.28} />
              <rect x={VB.x - 40} y={gy + gh} width={VB.w + 80} height={3} fill="#FFFFFF" opacity={0.45} />
            </g>
          );
        })}
      </g>
    ) : null}
  </svg>
);

export const ShotFrame: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <svg width={STUDIO.width} height={STUDIO.height} viewBox={VIEW_BOX}>
    <KitDefs />
    <SetDefs />
    {children}
  </svg>
);

export type EpisodeProps = { timeline: Timeline; shots: ShotMap; looks?: Record<string, LookDef>; grain?: boolean; vignette?: boolean; bg?: string };

export const Episode: React.FC<EpisodeProps> = ({ timeline: tl, shots, looks = {}, grain = true, vignette = true, bg = '#0E0C1E' }) => {
  const f = useCurrentFrame();
  const { flash, x, y, scale, blurPx, glitch, vigPulse, freezeAt, blackout } = fxAt(tl, f);
  const sampleF = freezeAt ?? f;
  const seg = segAt(tl, sampleF);
  const Shot = shots[seg.shot];
  const info = tl.shots.find((s) => s.id === seg.shot);
  const run = lookRuns(tl).find((r) => f >= r.a && f < r.b);
  const def = run ? (looks[run.look] ?? EPISODE_LOOKS[run.look]) : undefined;
  const lv = run ? Math.min(clamp((f - run.a + 1) / 2), clamp((run.b - f) / 2)) : 0;
  const jitter = def?.jitter && lv > 0 ? Math.sin(f * 13.7) * def.jitter * lv : 0;
  const A = tl.audio;

  const filters: string[] = [];
  if (def?.grade && lv > 0) filters.push(def.grade(lv));
  if (blurPx > 0.2) filters.push(`blur(${blurPx.toFixed(1)}px)`);
  if (freezeAt !== null) filters.push('contrast(1.14) saturate(0.85)');
  if (glitch > 0.05) filters.push(`contrast(${(1 + 0.22 * glitch).toFixed(2)})`);
  const effectiveScale = Math.max(scale, x || y ? 1.02 : 1);

  const hasActiveSubtitle = Boolean(tl.subtitles?.some((c) => f >= c.a && f < c.b));
  return (
    <AbsoluteFill style={{ backgroundColor: bg }}>
      {!blackout ? (
        <AbsoluteFill
          style={{
            transform: `translate(${x + jitter}px, ${y}px) scale(${effectiveScale.toFixed(4)})`,
            filter: filters.length ? filters.join(' ') : undefined,
          }}
        >
          <ShotFrame>{Shot ? <Shot t={clockAt(seg, sampleF)} len={info?.len ?? seg.b - seg.a} f={sampleF} /> : null}</ShotFrame>
        </AbsoluteFill>
      ) : (
        <AbsoluteFill style={{ backgroundColor: '#05040A' }} />
      )}
      <Grade f={f} grain={grain} vignette={vignette} vigPulse={vigPulse} glitch={glitch} hasSubtitles={hasActiveSubtitle} />
      {def?.Overlay && run && !blackout ? (
        <svg width={STUDIO.width} height={STUDIO.height} viewBox={VIEW_BOX} style={{ position: 'absolute', inset: 0, opacity: lv }}>
          <def.Overlay f={f} lv={lv} p={clamp((f - run.a) / Math.max(1, run.b - run.a))} n={run.n} />
        </svg>
      ) : null}
      {flash ? <AbsoluteFill style={{ backgroundColor: flash.color, opacity: flash.o }} /> : null}
      <Subtitles tl={tl} f={f} />
      {A.voice ? <Audio src={staticFile(A.voice)} volume={A.voiceVol ?? 1} /> : null}
      {A.sfx ? <Audio src={staticFile(A.sfx)} volume={A.sfxVol ?? 1} /> : null}
      {A.music ? <Audio src={staticFile(A.music)} volume={A.musicVol ?? 1} /> : null}
    </AbsoluteFill>
  );
};

export const Board: React.FC<{ timeline: Timeline; shots: ShotMap; grain?: boolean; vignette?: boolean; bg?: string }> = ({
  timeline: tl,
  shots,
  grain = true,
  vignette = true,
  bg = '#0E0C1E',
}) => {
  const f = useCurrentFrame();
  const info = tl.shots[Math.min(f, tl.shots.length - 1)];
  const Shot = shots[info.id];
  return (
    <AbsoluteFill style={{ backgroundColor: bg }}>
      <ShotFrame>{Shot ? <Shot t={info.key} len={info.len} f={info.first + info.key} /> : null}</ShotFrame>
      <Grade f={info.key} grain={grain} vignette={vignette} />
    </AbsoluteFill>
  );
};

export const defineEpisode = (id: string, p: EpisodeProps) => ({
  id,
  total: p.timeline.total,
  shotCount: p.timeline.shots.length,
  Main: () => <Episode {...p} />,
  Board: () => <Board timeline={p.timeline} shots={p.shots} grain={p.grain} vignette={p.vignette} bg={p.bg} />,
});
export type EpisodeDef = ReturnType<typeof defineEpisode>;
