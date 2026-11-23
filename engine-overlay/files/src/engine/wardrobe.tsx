import React from 'react';
import type { CastData } from './cast';
import type { TorsoFrame, Vec2 } from './skeleton3d';

// Clothes on the torso, for every view, built on the body's torso frame (skeleton3d.ts `torsoFrameOf`): the same
// silhouette the limb sockets come from, so a garment always fits the body and the arms always start inside it.
// A point of a garment is given on the body's surface (u across, y down, front or back) and projected by the frame, so
// a collar, a placket, a pocket or a hood turns with the body instead of sliding as a flat sticker.

type P = Vec2;
export type Ink = { line: string; accent: string; skin: string };

// ------------------------------------------------------------------------------------------------ colour helpers
const hexRe = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i;
const parse = (c: string): [number, number, number] | null => {
  const s = c.trim();
  const m3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
  if (m3) return [parseInt(m3[1]! + m3[1]!, 16), parseInt(m3[2]! + m3[2]!, 16), parseInt(m3[3]! + m3[3]!, 16)];
  const m = hexRe.exec(s);
  if (!m) return null;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
const hex = (r: number, g: number, b: number) => `#${[r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;
/** a + (b - a) * k, for two colours (a colour that is not a hex value is returned as it is) */
export const mixHex = (a: string, b: string, k: number): string => {
  const x = parse(a);
  const y = parse(b);
  if (!x || !y) return a;
  return hex(x[0] + (y[0] - x[0]) * k, x[1] + (y[1] - x[1]) * k, x[2] + (y[2] - x[2]) * k);
};
export const darken = (c: string, k: number): string => {
  const x = parse(c);
  return x ? hex(x[0] * k, x[1] * k, x[2] * k) : c;
};
/** the line of a coloured shape: DA 1 tinted lineart harmonized deeply with the shape fill (never harsh pure black) */
export const tintInk = (line: string, fill: string): string => mixHex(line, darken(fill, 0.36), 0.56);

const f1 = (v: number) => (Math.abs(v) < 1e-9 ? '0' : v.toFixed(1));
const poly = (pts: P[], close = true) => pts.map((p, i) => `${i ? 'L' : 'M'} ${f1(p.x)} ${f1(p.y)}`).join(' ') + (close ? ' Z' : '');
const smooth = (pts: P[], close = false): string => {
  if (pts.length < 3) return poly(pts, close);
  let d = `M ${f1(pts[0]!.x)} ${f1(pts[0]!.y)}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)]!;
    const p1 = pts[i]!;
    const p2 = pts[i + 1]!;
    const p3 = pts[Math.min(pts.length - 1, i + 2)]!;
    d += ` C ${f1(p1.x + (p2.x - p0.x) / 6)} ${f1(p1.y + (p2.y - p0.y) / 6)} ${f1(p2.x - (p3.x - p1.x) / 6)} ${f1(p2.y - (p3.y - p1.y) / 6)} ${f1(p2.x)} ${f1(p2.y)}`;
  }
  return d + (close ? ' Z' : '');
};
const lin = (a: number, b: number, n: number) => Array.from({ length: n }, (_, i) => a + ((b - a) * i) / Math.max(1, n - 1));

const SW = 2.2;
const RIM = '#FFF5DC';
const SHADE_INK = 'rgba(34, 22, 42, 0.16)';

/** A cel-shade band on the side away from the light (screen-right), and a crisp sunlit rim on the lit edge. */
const CelAndRim: React.FC<{ fr: TorsoFrame; top: number; bottom: number; loose?: number; flare?: number; shade: string }> = ({ fr, top, bottom, loose = 0, flare = 0, shade }) => {
  const { left, right } = fr.edges({ top: top + 2, bottom: bottom - 1, loose: loose - 0.5, flare });
  const inner = right.map((p, i) => ({ x: p.x - (p.x - left[i]!.x) * 0.32, y: p.y }));
  const band = smooth([...right, ...[...inner].reverse()], true);
  const rim = left.map((p, i) => ({ x: p.x + Math.min(4, (right[i]!.x - p.x) * 0.08), y: p.y }));
  return (
    <g>
      <path d={band} fill={shade} opacity={0.68} />
      <path d={smooth(rim.slice(1, -1))} stroke={RIM} strokeWidth={2.8} strokeLinecap="round" fill="none" opacity={0.44} />
    </g>
  );
};

/** A closed piece of cloth drawn on the body's surface (front by default), visible only when that side faces us. */
const onSurface = (fr: TorsoFrame, pts: [number, number][], side: 1 | -1 = 1, loose = 0): P[] => pts.map(([u, y]) => fr.at(u, y, side, loose));

// ------------------------------------------------------------------------------------------------ garments

type G = { id: string; color: string; shade: string; accent?: string };
type Ctx = { fr: TorsoFrame; ink: Ink; k: number };

/** The neckline opening on the front, from one side of the neck to the other, dipping by `dip`. */
const neckline = (fr: TorsoFrame, k: number, dip: number, widen = 1.15, side: 1 | -1 = 1): P[] => {
  const nw = fr.m.neckW * widen;
  const cx = fr.span(fr.m.neckY).cx;
  return lin(-Math.PI / 2, Math.PI / 2, 9).map((theta) => ({
    x: cx + nw * Math.sin(theta) * fr.cosT + side * nw * 0.52 * Math.cos(theta) * fr.sinT,
    y: fr.m.neckY + 2 * k + dip * Math.cos(theta),
  }));
};

const Hood: React.FC<{ c: Ctx; g: G; part: 'behind' | 'front' }> = ({ c, g, part }) => {
  const { fr, ink, k } = c;
  const line = tintInk(ink.line, g.color);
  const nw = fr.m.neckW;
  const y0 = fr.m.neckY;
  if (part === 'behind') {
    if (fr.back > 0.5) {
      // lying on the upper back
      const pts = onSurface(fr, [[-nw * 2.1, y0 - 2 * k], [-nw * 2.3, y0 + 14 * k], [-nw * 1.2, y0 + 34 * k], [0, y0 + 40 * k], [nw * 1.2, y0 + 34 * k], [nw * 2.3, y0 + 14 * k], [nw * 2.1, y0 - 2 * k]], -1, 2);
      return <path d={smooth(pts, true)} fill={g.shade} stroke={line} strokeWidth={SW} strokeLinejoin="round" />;
    }
    // bunched behind the neck: seen on both sides from front, smoothly forming a rounded back hood drape in 3/4 and profile
    const back = fr.at(0, y0, -1, 2);
    const l = fr.at(-nw * 1.9, y0 + 6 * k, 1, 1.5);
    const r = fr.at(nw * 1.9, y0 + 6 * k, 1, 1.5);
    const lb = fr.at(-nw * 1.55, y0 + 2 * k, -1, 2.5);
    const rb = fr.at(nw * 1.55, y0 + 2 * k, -1, 2.5);
    const top = Math.min(l.y, r.y) - 15 * k;
    const turnAbs = Math.abs(fr.sinT);
    const backDir = fr.sinT >= 0 ? -1 : 1;
    const bulgeX = back.x + backDir * (7 + 16 * turnAbs) * k;
    if (turnAbs > 0.45) {
      const collarBack = fr.at(0, y0 + 24 * k, -1, 1.5);
      const neckSide = fr.at(0, y0 + 5 * k, 1, 0.5);
      return (
        <g>
          <path
            d={`M ${f1(neckSide.x)} ${f1(neckSide.y)} Q ${f1(back.x + backDir * 3 * k)} ${f1(y0 - 11 * k)} ${f1(bulgeX)} ${f1(y0 - 3 * k)} Q ${f1(bulgeX + backDir * 6 * k)} ${f1(y0 + 13 * k)} ${f1(collarBack.x + backDir * 2 * k)} ${f1(collarBack.y)} L ${f1(neckSide.x)} ${f1(neckSide.y + 8 * k)} Z`}
            fill={g.shade}
            stroke={line}
            strokeWidth={SW}
            strokeLinejoin="round"
          />
          <path
            d={`M ${f1(back.x + backDir * 2 * k)} ${f1(y0 + 2 * k)} Q ${f1(bulgeX - backDir * 2 * k)} ${f1(y0 + 11 * k)} ${f1(collarBack.x + backDir * 5 * k)} ${f1(y0 + 17 * k)}`}
            stroke={line}
            strokeWidth={1.6}
            fill="none"
            strokeLinecap="round"
            opacity={0.42}
          />
        </g>
      );
    }
    return <path d={`M ${f1(l.x)} ${f1(l.y)} C ${f1(l.x - 2)} ${f1(top)} ${f1(lb.x)} ${f1(top - 4 * k)} ${f1(back.x)} ${f1(top - 5 * k)} C ${f1(rb.x)} ${f1(top - 4 * k)} ${f1(r.x + 2)} ${f1(top)} ${f1(r.x)} ${f1(r.y)} Z`} fill={g.shade} stroke={line} strokeWidth={SW} strokeLinejoin="round" />;
  }
  if (fr.front < 0.5) return null;
  // the hood's front edge crossing below the neck, and the drawstrings
  const rim = [...onSurface(fr, [[-nw * 2.05, y0 + 4 * k], [-nw * 1.0, y0 + 14 * k], [0, y0 + 16 * k], [nw * 1.0, y0 + 14 * k], [nw * 2.05, y0 + 4 * k]], 1, 2)];
  const inner = [...onSurface(fr, [[nw * 1.15, y0 + 1 * k], [0, y0 + 7 * k], [-nw * 1.15, y0 + 1 * k]], 1, 1.5)];
  const sx = [-0.42, 0.42].map((u) => u * nw);
  const sw = (c.fr.yaw * 3) | 0;
  return (
    <g>
      <path d={smooth([...rim, ...inner], true)} fill={g.shade} stroke={line} strokeWidth={SW - 0.6} strokeLinejoin="round" />
      {sx.map((u, i) => {
        const a = fr.at(u, y0 + 13 * k, 1, 1);
        const b = fr.at(u * 1.15, y0 + 40 * k, 1, 1);
        return (
          <g key={i}>
            <path d={`M ${f1(a.x)} ${f1(a.y)} Q ${f1((a.x + b.x) / 2 + sw)} ${f1((a.y + b.y) / 2)} ${f1(b.x)} ${f1(b.y)}`} stroke="#F7F4EC" strokeWidth={3.2} strokeLinecap="round" fill="none" />
            <path d={`M ${f1(b.x)} ${f1(b.y - 1)} L ${f1(b.x)} ${f1(b.y + 4 * k)}`} stroke={line} strokeWidth={3.6} strokeLinecap="round" />
          </g>
        );
      })}
    </g>
  );
};

/** The garment worn on the torso under any jacket: tshirt, shirt, sweater, hoodie, dress (bodice) or a plain jacket. */
const Top: React.FC<{ c: Ctx; g: G; tucked: boolean; print?: { text: string; color: string }; covered: boolean }> = ({ c, g, tucked, print, covered }) => {
  const { fr, ink, k } = c;
  const { m } = fr;
  const line = tintInk(ink.line, g.color);
  const ribbed = g.id === 'sweater' || g.id === 'hoodie';
  const hem = tucked ? m.waistY + 6 * k : g.id === 'dress' ? m.waistY + 2 * k : g.id === 'tshirt' ? 8 * k : ribbed ? 12 * k : 9 * k;
  const loose = g.id === 'hoodie' ? 2.2 : g.id === 'sweater' ? 1.6 : g.id === 'tshirt' ? 0.8 : 0.4;
  const o = fr.outline({ top: m.neckY, bottom: hem, loose, sag: tucked ? 2 : 4 });
  const showFront = fr.front > 0.5;
  const nl = neckline(fr, k, g.id === 'dress' ? 13 * k : g.id === 'shirt' ? 8 * k : 6 * k, 1.12, fr.front >= fr.back ? 1 : -1);
  return (
    <g>
      <path d={o.fill} fill={g.color} />
      <CelAndRim fr={fr} top={m.neckY} bottom={hem} loose={loose} shade={g.shade} />
      {/* ribbed waistband */}
      {ribbed ? (
        <g>
          <path d={fr.outline({ top: hem - 8 * k, bottom: hem, loose: loose + 0.6, sag: 4 }).fill} fill={g.shade} />
          {lin(-0.8, 0.8, 9).map((t, i) => {
            const s = fr.section(hem - 4 * k);
            const side: 1 | -1 = fr.front >= fr.back ? 1 : -1;
            const a = fr.at(t * s.w, hem - 7 * k, side, loose);
            const b = fr.at(t * s.w, hem - 1 * k, side, loose);
            return <path key={i} d={`M ${f1(a.x)} ${f1(a.y)} L ${f1(b.x)} ${f1(b.y + 2)}`} stroke={line} strokeWidth={1.3} opacity={0.35} />;
          })}
          {(() => {
            const pts = lin(-1, 1, 9).map((t) => {
              const s = fr.section(hem - 8 * k);
              return fr.at(t * (s.w + loose), hem - 8 * k, fr.front >= fr.back ? 1 : -1, loose);
            });
            return <path d={smooth(pts)} stroke={line} strokeWidth={1.8} fill="none" opacity={0.6} />;
          })()}
        </g>
      ) : null}
      {/* the neck hole (skin for a dress's scoop), a collar band */}
      {showFront && g.id === 'dress' ? <path d={smooth(nl, true)} fill={ink.skin} stroke={line} strokeWidth={2.4} /> : null}
      {(g.id === 'sweater' || g.id === 'tshirt' || g.id === 'jacket') ? (
        <g>
          <path d={smooth(nl)} stroke={g.id === 'jacket' ? ink.accent : g.shade} strokeWidth={g.id === 'sweater' ? 7 * k : 5 * k} fill="none" strokeLinecap="round" />
          <path d={smooth(nl.map((p) => ({ x: p.x, y: p.y + (g.id === 'sweater' ? 3.2 : 2.4) * k })))} stroke={line} strokeWidth={1.8} fill="none" strokeLinecap="round" opacity={0.7} />
        </g>
      ) : null}
      {/* a zip down a plain jacket */}
      {showFront && g.id === 'jacket' ? <path d={smooth(lin(m.neckY + 6 * k, hem, 6).map((y) => fr.at(0, y, 1, loose)))} stroke={g.shade} strokeWidth={3.4} fill="none" /> : null}
      {/* shirt: placket and buttons (the collar is drawn last, over any jacket) */}
      {showFront && g.id === 'shirt' ? (
        <g>
          <path d={smooth(lin(m.neckY + 9 * k, hem, 6).map((y) => fr.at(1.5, y, 1, loose)))} stroke={line} strokeWidth={1.8} fill="none" opacity={0.55} />
          {lin(-0.84, -0.3, 3).map((f, i) => {
            const p = fr.at(-2, f * m.S, 1, loose);
            return <circle key={i} cx={p.x} cy={p.y} r={1.9 * k} fill={line} opacity={0.75} />;
          })}
        </g>
      ) : null}
      {/* hoodie: kangaroo pocket */}
      {showFront && g.id === 'hoodie' && !covered ? (() => {
        const s = fr.section(-0.3 * m.S);
        const pts = onSurface(fr, [[-0.5 * s.w, -0.42 * m.S], [0.5 * s.w, -0.42 * m.S], [0.68 * s.w, hem - 9 * k], [-0.68 * s.w, hem - 9 * k]], 1, loose + 0.6);
        const lipL = onSurface(fr, [[-0.5 * s.w, -0.42 * m.S], [-0.66 * s.w, -0.2 * m.S]], 1, loose + 0.6);
        const lipR = onSurface(fr, [[0.5 * s.w, -0.42 * m.S], [0.66 * s.w, -0.2 * m.S]], 1, loose + 0.6);
        return (
          <g>
            <path d={poly(pts)} fill={g.color} stroke={line} strokeWidth={2.2} strokeLinejoin="round" />
            <path d={poly(pts.slice(1, 3), false)} stroke={g.shade} strokeWidth={4} opacity={0.6} />
            <path d={`${poly(lipL, false)} ${poly(lipR, false)}`} stroke={line} strokeWidth={2.2} strokeLinecap="round" />
          </g>
        );
      })() : null}
      {showFront && print && !covered ? (() => {
        const p = fr.at(-0.36 * fr.section(-0.7 * m.S).w, -0.66 * m.S, 1, loose);
        return <text x={0} y={0} transform={`translate(${f1(p.x)} ${f1(p.y)}) scale(${f1(Math.max(0.2, fr.cosT))} 1)`} fontSize={14 * k} fontWeight={800} fontFamily="Arial, sans-serif" fill={print.color} textAnchor="middle">{print.text}</text>;
      })() : null}
      <path d={o.ink} fill="none" stroke={line} strokeWidth={SW} strokeLinejoin="round" />
    </g>
  );
};

/** The pointed collar of a shirt, drawn after everything worn over it. */
const ShirtCollar: React.FC<{ c: Ctx; g: G }> = ({ c, g }) => {
  const { fr, ink, k } = c;
  if (fr.back > 0.65) return null;
  const nw = fr.m.neckW;
  const y0 = fr.m.neckY;
  const line = tintInk(ink.line, g.color);
  const fill = g.color === '#EDE8DE' || g.color === '#FAF8F4' ? '#FBF9F4' : g.color;
  const turnAbs = Math.abs(fr.sinT);
  if (turnAbs >= 0.78) {
    // Crisp tailored side-profile collar stand + folded side wing hugging the neck
    const dir = fr.sinT >= 0 ? 1 : -1;
    const cx = fr.span(y0).cx;
    const stand = `M ${f1(cx - dir * nw * 0.88)} ${f1(y0 - 3 * k)} Q ${f1(cx)} ${f1(y0)} ${f1(cx + dir * nw * 0.82)} ${f1(y0 + 6 * k)} L ${f1(cx + dir * nw * 0.24)} ${f1(y0 + 15.5 * k)} Q ${f1(cx - dir * nw * 0.5)} ${f1(y0 + 10 * k)} ${f1(cx - dir * nw * 0.88)} ${f1(y0 - 3 * k)} Z`;
    return <path d={stand} fill={fill} stroke={line} strokeWidth={2.3} strokeLinejoin="round" />;
  }
  const collar = neckline(fr, k, 7 * k);
  const wing = (s: 1 | -1) => {
    const end = collar[s < 0 ? 0 : collar.length - 1]!;
    const mid = collar[Math.floor(collar.length / 2)]!;
    // Foreshorten the far collar wing cleanly so it tucks inside the neck edge at 3/4
    const isFar = s * fr.sinT > 0;
    const reach = isFar ? 1 - 0.36 * turnAbs : 1;
    return poly([
      end,
      fr.at(s * nw * 1.12 * reach, y0 + 8 * k, 1, 0.8),
      fr.at(s * nw * 0.56 * reach, y0 + 16.5 * k, 1, 0.8),
      mid,
    ]);
  };
  return (
    <g fill={fill} stroke={line} strokeWidth={2.4} strokeLinejoin="round">
      <path d={wing(-1)} />
      <path d={wing(1)} />
    </g>
  );
};

/** Trousers over the pelvis: waistband, fly, pockets. The bottom edge has no ink: the legs continue the cloth. */
const Pelvis: React.FC<{ c: Ctx; g: G }> = ({ c, g }) => {
  const { fr, ink, k } = c;
  const { m } = fr;
  if (g.id === 'skirt' || g.id === 'dress') return null;
  const line = tintInk(ink.line, g.color);
  const bottom = fr.sections[fr.sections.length - 1]!.y;
  const o = fr.outline({ top: m.waistY, bottom, loose: 0.6, sag: (m.crotchY - bottom) + 2, openBottom: true });
  const side: 1 | -1 = fr.front >= fr.back ? 1 : -1;
  const s = fr.section(m.waistY + 4 * k);
  const band = lin(-1, 1, 11).map((t) => fr.at(t * (s.w + 0.6), m.waistY + 5 * k, side, 0.6));
  const fly = lin(m.waistY + 5 * k, m.crotchY - 3 * k, 5).map((y, i) => fr.at(i === 4 ? -3 : -1.5, y, 1, 0.6));
  const jeans = g.id === 'jeans';
  return (
    <g>
      <path d={o.fill} fill={g.color} />
      <CelAndRim fr={fr} top={m.waistY} bottom={bottom} loose={0.6} shade={g.shade} />
      <path d={smooth(band)} stroke={line} strokeWidth={1.9} fill="none" opacity={0.7} />
      {[-0.62, -0.2, 0.2, 0.62].map((t, i) => {
        if (side < 0 && Math.abs(t) < 0.3) return null;
        const a = fr.at(t * s.w, m.waistY + 0.5 * k, side, 0.8);
        const b = fr.at(t * s.w, m.waistY + 6 * k, side, 0.8);
        return <path key={i} d={`M ${f1(a.x)} ${f1(a.y)} L ${f1(b.x)} ${f1(b.y)}`} stroke={line} strokeWidth={2} opacity={0.5} />;
      })}
      {side > 0 && fr.front > 0.5 ? <path d={smooth(fly)} stroke={line} strokeWidth={1.8} fill="none" opacity={0.55} /> : null}
      {side > 0 && fr.front > 0.5 && jeans
        ? [-1, 1].map((sd) => {
            const pts = onSurface(fr, [[sd * 0.9 * s.w, m.waistY + 6 * k], [sd * 0.62 * s.w, m.waistY + 9 * k], [sd * 0.5 * s.w, m.waistY + 6 * k]], 1, 0.6);
            return <path key={sd} d={smooth(pts)} stroke={g.accent ?? '#E2B93B'} strokeWidth={1.4} fill="none" opacity={0.7} />;
          })
        : null}
      {side < 0 && jeans
        ? [-1, 1].map((sd) => {
            const pts = onSurface(fr, [[sd * 0.25 * s.w, m.waistY + 9 * k], [sd * 0.72 * s.w, m.waistY + 9 * k], [sd * 0.68 * s.w, m.waistY + 22 * k], [sd * 0.48 * s.w, m.waistY + 25 * k], [sd * 0.28 * s.w, m.waistY + 22 * k]], -1, 0.6);
            return <path key={sd} d={poly(pts)} fill="none" stroke={line} strokeWidth={1.8} opacity={0.55} />;
          })
        : null}
      <path d={o.ink} fill="none" stroke={line} strokeWidth={SW} strokeLinejoin="round" />
    </g>
  );
};

/** A jacket worn open (blazer, cardigan), a lab coat, a coat buttoned up, or an apron. */
const Over: React.FC<{ c: Ctx; g: G }> = ({ c, g }) => {
  const { fr, ink, k } = c;
  const { m } = fr;
  const line = tintInk(ink.line, g.color);
  if (g.id === 'apron') {
    if (fr.back > 0.5) {
      const pts = (a: [number, number], b: [number, number]) => poly(onSurface(fr, [a, b], -1, 1), false);
      const sw = fr.section(-0.9 * m.S).w;
      return <path d={`${pts([-0.75 * sw, -0.98 * m.S], [0.6 * sw, -0.3 * m.S])} ${pts([0.75 * sw, -0.98 * m.S], [-0.6 * sw, -0.3 * m.S])}`} stroke={g.color} strokeWidth={6 * k} strokeLinecap="round" fill="none" />;
    }
    const w1 = fr.section(-0.72 * m.S).w;
    const w2 = fr.section(m.waistY).w;
    const bib = onSurface(fr, [[-0.45 * w1, -0.74 * m.S], [0.45 * w1, -0.74 * m.S], [0.62 * w2, -0.34 * m.S], [0.75 * w2, m.waistY], [0.8 * w2, 0.5 * m.S], [-0.8 * w2, 0.5 * m.S], [-0.75 * w2, m.waistY], [-0.62 * w2, -0.34 * m.S]], 1, 2.5);
    const strap = onSurface(fr, [[-0.38 * w1, -0.74 * m.S], [-fr.m.neckW, m.neckY + 2 * k]], 1, 2.5);
    const strap2 = onSurface(fr, [[0.38 * w1, -0.74 * m.S], [fr.m.neckW, m.neckY + 2 * k]], 1, 2.5);
    const pocket = onSurface(fr, [[-0.35 * w2, -0.1 * m.S], [0.35 * w2, -0.1 * m.S], [0.36 * w2, 0.12 * m.S], [-0.36 * w2, 0.12 * m.S]], 1, 2.6);
    return (
      <g>
        <path d={`${poly(strap, false)} ${poly(strap2, false)}`} stroke={g.color} strokeWidth={4.5 * k} strokeLinecap="round" />
        <path d={poly(bib)} fill={g.color} stroke={line} strokeWidth={SW} strokeLinejoin="round" />
        <path d={poly(pocket)} fill="none" stroke={line} strokeWidth={2} opacity={0.6} />
      </g>
    );
  }
  const long = g.id === 'labcoat' || g.id === 'coat';
  const hem = long ? 0.66 * m.S + 16 * k : 22 * k;
  const loose = long ? 3.2 : 2.6;
  const flare = long ? 9 : 3;
  const closed = g.id === 'coat';
  const o = fr.outline({ top: m.neckY - 1, bottom: hem, loose, flare, sag: 5 });
  const showFront = fr.front > 0.5;
  // half of the opening down the front, by height: a V from the collar, then straight to the hem
  const gap = (y: number): number => {
    const w = fr.section(Math.min(y, 0)).w;
    const vBottom = -0.6 * m.S;
    if (y <= vBottom) {
      const t = (y - m.neckY) / (vBottom - m.neckY);
      return m.neckW * 1.15 + (w * (closed ? 0.05 : 0.3) - m.neckW * 1.15) * t;
    }
    return closed ? 0 : w * (g.id === 'labcoat' ? 0.24 : 0.3);
  };
  const ys = lin(m.neckY + 1, hem, 9);
  const openL = ys.map((y) => fr.at(-gap(y), y, 1, loose + 0.3));
  const openR = ys.map((y) => fr.at(gap(y), y, 1, loose + 0.3));
  const { left, right } = fr.edges({ top: m.neckY - 1, bottom: hem, loose, flare });
  const panel = (edge: P[], open: P[]) => `${smooth(edge)} L ${f1(open[open.length - 1]!.x)} ${f1(open[open.length - 1]!.y)} ${smooth([...open].reverse()).replace(/^M/, 'L')} Z`;
  const lapel = (s: 1 | -1) => poly(onSurface(fr, [[s * m.neckW * 1.15, m.neckY + 1], [s * m.neckW * 1.9, m.neckY + 4 * k], [s * fr.section(-0.75 * m.S).w * 0.5, -0.74 * m.S], [s * gap(-0.6 * m.S), -0.6 * m.S]], 1, loose + 0.6));
  return (
    <g>
      {showFront && !closed ? (
        <g>
          <path d={panel(left, openL)} fill={g.color} />
          <path d={panel(right, openR)} fill={g.color} />
        </g>
      ) : (
        <path d={o.fill} fill={g.color} />
      )}
      <CelAndRim fr={fr} top={m.neckY} bottom={hem} loose={loose} flare={flare} shade={g.shade} />
      {showFront ? (
        <g>
          {!closed ? <path d={`${smooth(openL)} ${smooth(openR)}`} stroke={line} strokeWidth={SW - 0.4} fill="none" strokeLinejoin="round" /> : null}
          {g.id !== 'blazer' || true ? (
            <g fill={g.shade} stroke={line} strokeWidth={2.4} strokeLinejoin="round">
              <path d={lapel(-1)} />
              <path d={lapel(1)} />
            </g>
          ) : null}
          {closed ? <path d={smooth(lin(-0.6 * m.S, hem, 6).map((y) => fr.at(2, y, 1, loose)))} stroke={line} strokeWidth={2.2} fill="none" opacity={0.65} /> : null}
          {closed
            ? lin(-0.5 * m.S, hem - 14 * k, 4).map((y, i) => {
                const p = fr.at(7, y, 1, loose);
                return <circle key={i} cx={p.x} cy={p.y} r={2.6 * k} fill={g.shade} stroke={line} strokeWidth={1.6} />;
              })
            : null}
          {/* pockets: lab coat chest pocket, hip pockets */}
          {[-1, 1].map((sd) => {
            const w0 = fr.section(4 * k).w + loose;
            const pts = onSurface(fr, [[sd * 0.45 * w0, 6 * k], [sd * 0.88 * w0, 6 * k]], 1, loose + 0.2);
            return <path key={sd} d={poly(pts, false)} stroke={line} strokeWidth={2.2} strokeLinecap="round" opacity={0.6} />;
          })}
          {g.id === 'labcoat' ? <path d={poly(onSurface(fr, [[0.3 * m.wsh, -0.7 * m.S], [0.72 * m.wsh, -0.7 * m.S], [0.7 * m.wsh, -0.5 * m.S], [0.32 * m.wsh, -0.5 * m.S]], 1, loose + 0.3))} fill="none" stroke={line} strokeWidth={2} opacity={0.6} /> : null}
        </g>
      ) : (
        <path d={smooth(lin(m.neckY + 4, hem, 6).map((y) => fr.at(0, y, -1, loose)))} stroke={line} strokeWidth={2} fill="none" opacity={0.45} />
      )}
      <path d={o.ink} fill="none" stroke={line} strokeWidth={SW} strokeLinejoin="round" />
    </g>
  );
};

const NeckWear: React.FC<{ c: Ctx; g: G }> = ({ c, g }) => {
  const { fr, ink, k } = c;
  const { m } = fr;
  const line = tintInk(ink.line, g.color);
  const st = { stroke: line, strokeWidth: 2.6, strokeLinejoin: 'round' as const };
  if (g.id === 'tie') {
    if (fr.front < 0.5) return null;
    const knot = onSurface(fr, [[-4 * k, m.neckY + 5 * k], [4 * k, m.neckY + 5 * k], [3 * k, m.neckY + 12 * k], [-3 * k, m.neckY + 12 * k]], 1, 2.6);
    const blade = onSurface(fr, [[-3 * k, m.neckY + 12 * k], [3 * k, m.neckY + 12 * k], [6.5 * k, -0.42 * m.S], [0, -0.36 * m.S], [-6.5 * k, -0.42 * m.S]], 1, 2.6);
    return (
      <g fill={g.color} {...st}>
        <path d={poly(blade)} />
        <path d={poly(knot)} />
      </g>
    );
  }
  // scarf: a band round the neck and one end hanging down the front
  const nw = m.neckW;
  const side: 1 | -1 = fr.front >= fr.back ? 1 : -1;
  const band = [...onSurface(fr, [[-nw * 1.9, m.neckY - 1], [0, m.neckY + 6 * k], [nw * 1.9, m.neckY - 1]], side, 3), ...onSurface(fr, [[nw * 2.0, m.neckY + 10 * k], [0, m.neckY + 18 * k], [-nw * 2.0, m.neckY + 10 * k]], side, 3)];
  const tail = onSurface(fr, [[nw * 0.4, m.neckY + 12 * k], [nw * 1.4, m.neckY + 12 * k], [nw * 1.5, -0.5 * m.S], [nw * 0.5, -0.48 * m.S]], side, 3.4);
  return (
    <g fill={g.color} {...st}>
      {side > 0 ? <path d={poly(tail)} /> : null}
      <path d={smooth(band, true)} />
    </g>
  );
};

/** A backpack: the bag behind the back (seen past the body at three-quarter and in profile), straps in front. */
export const Backpack: React.FC<{ fr: TorsoFrame; part: 'bag' | 'straps'; color: string; shade: string; line: string }> = ({ fr, part, color, shade, line }) => {
  const { m } = fr;
  const k = m.S / 110;
  const ink = tintInk(line, color);
  if (part === 'straps') {
    if (fr.front < 0.5) return null;
    const s = (sd: 1 | -1) => poly(onSurface(fr, [[sd * m.wsh * 0.62, m.neckY + 6 * k], [sd * m.wsh * 0.58, -0.75 * m.S], [sd * m.wsh * 0.66, -0.42 * m.S]], 1, 2.8), false);
    return <path d={`${s(-1)} ${s(1)}`} stroke={shade} strokeWidth={6.5 * k} strokeLinecap="round" fill="none" />;
  }
  const depth = 0.42 * m.wsh;
  const sec = fr.section(-0.55 * m.S);
  const cz = sec.cz - sec.d - depth * 0.5;
  const cx = cz * fr.sinT;
  const hw = Math.hypot(0.68 * m.wsh * fr.cosT, depth * 0.55 * fr.sinT);
  const y0 = -0.98 * m.S;
  const y1 = -0.12 * m.S;
  return (
    <g>
      <rect x={cx - hw} y={y0} width={hw * 2} height={y1 - y0} rx={Math.min(hw, 16 * k)} fill={color} stroke={ink} strokeWidth={SW} />
      {fr.back > 0.5 ? <rect x={cx - hw * 0.66} y={-0.55 * m.S} width={hw * 1.32} height={0.32 * m.S} rx={8 * k} fill={shade} stroke={ink} strokeWidth={2.6} /> : null}
    </g>
  );
};

/** The whole torso of a cast character, for its view. `legacyGear` / `torsoGear` are drawn in the old torso space by the caller. */
export const OutfitTorso: React.FC<{ fr: TorsoFrame; c: CastData; line: string; accent: string; skin: string; gear?: React.ReactNode }> = ({ fr, c, line, accent, skin, gear }) => {
  const ink: Ink = { line, accent, skin };
  const k = fr.m.S / 110;
  const ctx: Ctx = { fr, ink, k };
  const { top, over, neck, back, legs } = c;
  const tucked = top.id === 'shirt';
  const hoodie = top.id === 'hoodie';
  return (
    <g>
      {back && fr.front >= 0.5 ? <Backpack fr={fr} part="bag" color={back.color} shade={back.shade} line={line} /> : null}
      {hoodie ? <Hood c={ctx} g={top} part="behind" /> : null}
      {tucked ? null : <Pelvis c={ctx} g={legs} />}
      <Top c={ctx} g={top} tucked={tucked} print={c.print} covered={!!over && over.id !== 'apron'} />
      {tucked ? <Pelvis c={ctx} g={legs} /> : null}
      {hoodie ? <Hood c={ctx} g={top} part="front" /> : null}
      {over ? <Over c={ctx} g={over} /> : null}
      {top.id === 'shirt' ? <ShirtCollar c={ctx} g={top} /> : null}
      {neck ? <NeckWear c={ctx} g={neck} /> : null}
      {back ? (fr.front >= 0.5 ? <Backpack fr={fr} part="straps" color={back.color} shade={back.shade} line={line} /> : <Backpack fr={fr} part="bag" color={back.color} shade={back.shade} line={line} />) : null}
      {gear}
    </g>
  );
};

/** A skirt from the waist to the knees (or a dress to the ankles), following the legs, so it shortens when the person sits. */
export const Skirt: React.FC<{ fr: TorsoFrame; knees: { x: number; y: number }[]; color: string; shade: string; line: string }> = ({ fr, knees, color, shade, line }) => {
  const { m } = fr;
  const top = fr.span(m.waistY, 1);
  const hip = fr.span(0, 2);
  const y = Math.max(...knees.map((p) => p.y), m.crotchY + 6) + 6;
  const x0 = Math.min(...knees.map((p) => p.x), hip.cx - hip.e) - 12;
  const x1 = Math.max(...knees.map((p) => p.x), hip.cx + hip.e) + 12;
  const ink = tintInk(line, color);
  const d = `M ${f1(top.cx - top.e)} ${f1(m.waistY)} Q ${f1(hip.cx - hip.e - 3)} ${f1(m.waistY * 0.4)} ${f1(hip.cx - hip.e - 2)} 0 L ${f1(x0)} ${f1(y)} Q ${f1((x0 + x1) / 2)} ${f1(y + 8)} ${f1(x1)} ${f1(y)} L ${f1(hip.cx + hip.e + 2)} 0 Q ${f1(hip.cx + hip.e + 3)} ${f1(m.waistY * 0.4)} ${f1(top.cx + top.e)} ${f1(m.waistY)} Z`;
  const shadeD = `M ${f1(top.cx + top.e * 0.4)} ${f1(m.waistY)} L ${f1(top.cx + top.e)} ${f1(m.waistY)} L ${f1(hip.cx + hip.e + 2)} 0 L ${f1(x1)} ${f1(y)} L ${f1(x1 - (x1 - x0) * 0.3)} ${f1(y + 4)} Z`;
  return (
    <g>
      <path d={d} fill={color} />
      <path d={shadeD} fill={shade} opacity={0.6} />
      {[0.3, 0.5, 0.7].map((t) => <path key={t} d={`M ${f1(top.cx - top.e + top.e * 2 * t)} ${f1(m.waistY + 8)} L ${f1(x0 + (x1 - x0) * t)} ${f1(y + 2)}`} stroke={ink} strokeWidth={1.6} opacity={0.3} />)}
      <path d={d} fill="none" stroke={ink} strokeWidth={SW} strokeLinejoin="round" />
      <path d={`M ${f1(top.cx - top.e)} ${f1(m.waistY + 5)} Q ${f1(top.cx)} ${f1(m.waistY + 8)} ${f1(top.cx + top.e)} ${f1(m.waistY + 5)}`} stroke={ink} strokeWidth={1.8} fill="none" opacity={0.6} />
    </g>
  );
};

export { SHADE_INK };
