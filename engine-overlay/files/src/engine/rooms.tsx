import React from 'react';
import { Box, makeRoom } from './room';
import type { Room } from './room';
import { RoomShell, FloorPlant, FloorShadow, WallFrame, WallClock, Pendant, pendantLight } from './furnish';
import { LightVeil, Dust, Glow } from './light';
import { WallBoard, PinBoard } from './pieces';
import { StageItem, roomGround } from './stage';
import type { Ground } from './stage';

// Places made of pieces. A place is a recipe: a room shell in the episode's colours, and a list of pieces at positions
// on the floor or the back wall. Nothing belongs to a story: what is written on a board, who sits where, comes from the
// shot. A piece on the floor sorts by depth with the people around it. Use a ready recipe (PLACES) and change what you
// need, or list your own pieces, or add a piece of your own with `draw`.

export const ROOM = makeRoom({ x: 900, y: 470 }, { x0: 300, x1: 1500, y0: 130, y1: 720 }, 3.2);
export const ROOM_3Q_L = makeRoom({ x: 580, y: 465 }, { x0: 460, x1: 1580, y0: 130, y1: 720 }, 3.2);
export const ROOM_3Q_R = makeRoom({ x: 1220, y: 465 }, { x0: 220, x1: 1340, y0: 130, y1: 720 }, 3.2);
export type PlaceView = 'front' | 'reverse' | 'left' | 'right' | '3/4-left' | '3/4-right';
export type WallStyle = 'plain' | 'wainscot' | 'tiles' | 'brick' | 'stripes' | 'panels' | 'concrete';

type Solid = { front: string; top: string; side: string };
export type RoomTokens = {
  wall: string; side: string; ceiling: string; floor: string; floorLine: string; floorKind: 'boards' | 'tiles'; trim: string;
  wood: Solid; fabric: Solid; metal: string; sky: [string, string, string]; frame: string; curtain: string; board: string; boardFrame: string;
  /** darkening of the mid-tones: about 0.07 by day, 0.42 at dusk, 0.55 at night */ veil: number;
  dust: number;
  /** lit ceiling and lamps */ lamps: boolean;
};
export type Mood = 'day' | 'dusk' | 'night';

const solid = (top: string, front: string, side: string): Solid => ({ top, front, side });
export const MOODS: Record<Mood, RoomTokens> = {
  day: {
    wall: '#F2E6D0', side: '#DFCEB4', ceiling: '#EAE0CE', floor: '#C89F70', floorLine: '#A67F52', floorKind: 'tiles', trim: '#7A6248',
    wood: solid('#E6B873', '#CF984E', '#A37033'), fabric: solid('#54A3C4', '#3E89AA', '#2C6985'), metal: '#8894A4',
    sky: ['#3B9BE8', '#8AD0FA', '#F7F1DE'], frame: '#FAF5EC', curtain: '#D6B792', board: '#1F5C4A', boardFrame: '#9A6C40', veil: 0.03, dust: 0.2, lamps: false,
  },
  dusk: {
    wall: '#38465C', side: '#2A3548', ceiling: '#1B2333', floor: '#323446', floorLine: '#232433', floorKind: 'boards', trim: '#202636',
    wood: solid('#AC754F', '#8D5A39', '#613B24'), fabric: solid('#5E749E', '#485B82', '#334363'), metal: '#737D94',
    sky: ['#223254', '#865A76', '#F4A25E'], frame: '#212736', curtain: '#5B3E56', board: '#1E463F', boardFrame: '#784E3C', veil: 0.26, dust: 0.42, lamps: true,
  },
  night: {
    wall: '#243559', side: '#1A2844', ceiling: '#0F172B', floor: '#18223A', floorLine: '#10182B', floorKind: 'boards', trim: '#121B2E',
    wood: solid('#725A5C', '#584448', '#3E2F34'), fabric: solid('#465E96', '#364A7A', '#27375E'), metal: '#5A6988',
    sky: ['#060D20', '#112550', '#294580'], frame: '#13192B', curtain: '#2F3862', board: '#1A3434', boardFrame: '#383E54', veil: 0.38, dust: 0.28, lamps: true,
  },
};

export type PieceSpec = {
  /** a name from PIECES, or your own when you give `draw` */ p: string;
  /** how the shot refers to it: seats and slots. Defaults to `p` */ id?: string;
  /** u across the floor or wall, w depth (0 back wall, 1 camera) */ at?: { u: number; w?: number };
  /** width across (0..1 of the room), depth, or size where it applies */ len?: number; deep?: number;
  /** a colour for this one piece */ color?: string;
  /** your own drawing: receives the room and the tokens. A way out when the catalogue does not have it */ draw?: (c: DrawCtx) => React.ReactNode;
  /** with `draw`: true when it hangs on the wall (no depth sorting) */ wall?: boolean;
  /** extra options for this piece (see the catalogue) */ opt?: Record<string, unknown>;
};
export type DrawCtx = { r: Room; T: RoomTokens; t: number; u: number; w: number; len: number; deep: number; color?: string; opt: Record<string, unknown>; slot?: React.ReactNode; parallaxX?: number };

type PieceDef = {
  kind: 'floor' | 'wall' | 'flat';
  len: number;
  deep: number;
  w?: number;
  draw: (c: DrawCtx) => React.ReactNode;
  /** the piece is sat at, not on: the person gets a stool */ stool?: boolean;
  /** height of its top surface, as a room v (0 ceiling, 1 floor): where a hand goes to touch it */ top?: number;
  /** where people sit: floor position of seat i */
  seats?: (c: { u: number; w: number; len: number; deep: number }, i: number) => { u: number; w: number };
};

const tone = (c: string | undefined, fallback: Solid): Solid => {
  if (!c) return fallback;
  const hex = c.trim();
  if (!hex.startsWith('#')) return fallback;
  let raw = hex.slice(1);
  if (raw.length === 3 || raw.length === 4) {
    raw = raw.slice(0, 3).split('').map((ch) => ch + ch).join('');
  } else if (raw.length === 8) {
    raw = raw.slice(0, 6);
  }
  if (raw.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(raw)) return fallback;
  const norm = `#${raw}`;
  const n = parseInt(raw, 16);
  const k = (f: number) => {
    const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v * f))).toString(16).padStart(2, '0');
    return `#${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
  };
  return solid(k(1.12), norm, k(0.8));
};
const backX = (r: Room, u: number) => r.back.x0 + (r.back.x1 - r.back.x0) * u;
const backY = (r: Room, v: number) => r.back.y0 + (r.back.y1 - r.back.y0) * v;

/** A slot's own origin is the centre of what it sits on, so `<text x={0} y={0} textAnchor="middle">` lands in the middle. */
const slotAt = (x: number, y: number, slot: React.ReactNode) => (slot ? <g transform={`translate(${x} ${y})`}>{slot}</g> : null);

const legs = (c: DrawCtx, top: number, inset = 0.01): React.ReactNode =>
  [[c.u + inset, c.w + inset], [c.u + c.len - inset, c.w + inset], [c.u + inset, c.w + c.deep - inset], [c.u + c.len - inset, c.w + c.deep - inset]].map(([u, w], i) => {
    const a = c.r.P(u!, top, w!);
    const b = c.r.P(u!, 1, w!);
    return <path key={i} d={`M ${a.x} ${a.y} L ${b.x} ${b.y}`} stroke={c.T.metal} strokeWidth={5} />;
  });

const shadow = (c: DrawCtx) => <FloorShadow r={c.r} u={[c.u - 0.01, c.u + c.len + 0.01]} w={[c.w - 0.005, c.w + c.deep + 0.01]} />;

export const PIECES: Record<string, PieceDef> = {
  // ---------------------------------------- on the floor
  desk: { kind: 'floor', len: 0.14, deep: 0.05, stool: true, seats: (c, i) => ({ u: c.u + 0.07 + i * 0.14, w: c.w + c.deep + 0.03 }),
    draw: (c) => { const s = tone(c.color, c.T.wood); return <g>{shadow(c)}{legs(c, 0.83)}<Box r={c.r} u={[c.u, c.u + c.len]} v={[0.8, 0.83]} w={[c.w, c.w + c.deep]} front={s.front} top={s.top} side={s.side} rim /></g>; } },
  table: { kind: 'floor', len: 0.34, deep: 0.16, stool: true, seats: (c, i) => ({ u: c.u + c.len * (0.25 + 0.5 * (i % 2)), w: c.w + c.deep + 0.03 }),
    draw: (c) => { const s = tone(c.color, c.T.wood); return <g>{shadow(c)}{legs(c, 0.84)}<Box r={c.r} u={[c.u, c.u + c.len]} v={[0.8, 0.84]} w={[c.w, c.w + c.deep]} front={s.front} top={s.top} side={s.side} rim />{slotAt(c.r.P(c.u + c.len / 2, 0.8, c.w + c.deep / 2).x, c.r.P(c.u + c.len / 2, 0.8, c.w + c.deep / 2).y, c.slot)}</g>; } },
  chair: { kind: 'floor', len: 0.07, deep: 0.05, seats: (c) => ({ u: c.u + c.len / 2, w: c.w + c.deep / 2 + 0.01 }),
    draw: (c) => {
      const s = tone(c.color, c.T.wood);
      const face = String(c.opt.face ?? 'front');
      const back =
        face === 'right'
          ? <Box r={c.r} u={[c.u, c.u + 0.012]} v={[0.68, 0.87]} w={[c.w, c.w + c.deep]} front={s.front} top={s.top} side={s.side} />
          : face === 'left'
            ? <Box r={c.r} u={[c.u + c.len - 0.012, c.u + c.len]} v={[0.68, 0.87]} w={[c.w, c.w + c.deep]} front={s.front} top={s.top} side={s.side} />
            : face === 'back'
              ? <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.68, 0.87]} w={[c.w + c.deep - 0.008, c.w + c.deep]} front={s.front} top={s.top} side={s.side} />
              : <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.68, 0.87]} w={[c.w, c.w + 0.008]} front={s.front} top={s.top} side={s.side} />;
      return <g>{shadow(c)}{legs(c, 0.88)}<Box r={c.r} u={[c.u, c.u + c.len]} v={[0.86, 0.89]} w={[c.w, c.w + c.deep]} front={s.front} top={s.top} side={s.side} />{back}</g>;
    } },
  sofa: { kind: 'floor', len: 0.34, deep: 0.16, seats: (c, i) => ({ u: c.u + c.len * (0.25 + 0.5 * (i % 2)), w: c.w + c.deep * 0.7 }),
    draw: (c) => { const s = tone(c.color, c.T.fabric); const pL = c.r.P(c.u + c.len * 0.14, 0.78, c.w + 0.06); const pR = c.r.P(c.u + c.len * 0.86, 0.78, c.w + 0.06); const k = c.r.s(c.w + 0.06); const seamA = c.r.P(c.u + c.len * 0.5, 0.84, c.w + 0.05); const seamB = c.r.P(c.u + c.len * 0.5, 0.96, c.w + c.deep); return (
      <g>
        {shadow(c)}
        <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.64, 0.86]} w={[c.w, c.w + 0.05]} front={s.front} top={s.top} side={s.side} rim />
        <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.84, 0.98]} w={[c.w, c.w + c.deep]} front={s.side} top={s.top} side={s.side} />
        <line x1={seamA.x} y1={seamA.y} x2={seamB.x} y2={seamB.y} stroke="#000" strokeOpacity={0.18} strokeWidth={2.5} />
        <Box r={c.r} u={[c.u - 0.025, c.u]} v={[0.74, 0.98]} w={[c.w, c.w + c.deep]} front={s.front} top={s.top} side={s.side} />
        <Box r={c.r} u={[c.u + c.len, c.u + c.len + 0.025]} v={[0.74, 0.98]} w={[c.w, c.w + c.deep]} front={s.front} top={s.top} side={s.side} />
        <rect x={pL.x - 26 * k} y={pL.y - 34 * k} width={52 * k} height={48 * k} rx={12 * k} transform={`rotate(-9 ${pL.x} ${pL.y})`} fill="#E8B96B" stroke="#000" strokeOpacity={0.14} strokeWidth={2} />
        <rect x={pR.x - 26 * k} y={pR.y - 34 * k} width={52 * k} height={48 * k} rx={12 * k} transform={`rotate(9 ${pR.x} ${pR.y})`} fill="#D86E5C" stroke="#000" strokeOpacity={0.14} strokeWidth={2} />
      </g>
    ); } },
  'coffee-table': { kind: 'floor', len: 0.2, deep: 0.09,
    draw: (c) => { const s = tone(c.color, c.T.wood); return <g>{shadow(c)}{legs(c, 0.93, 0.012)}<Box r={c.r} u={[c.u, c.u + c.len]} v={[0.9, 0.93]} w={[c.w, c.w + c.deep]} front={s.front} top={s.top} side={s.side} rim /></g>; } },
  bed: { kind: 'floor', len: 0.36, deep: 0.42, w: 0, seats: (c, i) => ({ u: c.u + c.len * (0.3 + 0.4 * (i % 2)), w: c.w + c.deep + 0.02 }),
    draw: (c) => { const s = tone(c.color, c.T.fabric); const w = c.T.wood; const P = c.r.P; const thr = tone('#D99B58', s); return (
      <g>
        {shadow(c)}
        <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.5, 1]} w={[c.w, c.w + 0.03]} front={w.front} side={w.side} top={w.top} rim />
        <Box r={c.r} u={[c.u + 0.02, c.u + c.len - 0.02]} v={[0.55, 0.76]} w={[c.w + 0.03, c.w + 0.036]} front={w.side} side={w.side} top={w.top} />
        <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.86, 1]} w={[c.w + 0.03, c.w + c.deep]} front={w.side} side={w.side} top={w.top} />
        <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.79, 0.86]} w={[c.w + 0.03, c.w + 0.14]} front="#E6E0D2" side="#C6BEB0" top="#EFE9DC" />
        {[0.3, 0.7].map((k) => { const p = P(c.u + c.len * k, 0.79, c.w + 0.07); return <g key={k}><ellipse cx={p.x} cy={p.y - 8} rx={72} ry={24} fill="#000" opacity={0.12} /><ellipse cx={p.x} cy={p.y - 13} rx={70} ry={25} fill="#F4EFE4" stroke="#C6BEB0" strokeWidth={3} /></g>; })}
        <Box r={c.r} u={[c.u - 0.005, c.u + c.len + 0.005]} v={[0.78, 0.9]} w={[c.w + 0.14, c.w + c.deep]} front={s.front} top={s.top} side={s.side} />
        <Box r={c.r} u={[c.u - 0.006, c.u + c.len + 0.006]} v={[0.775, 0.91]} w={[c.w + c.deep - 0.09, c.w + c.deep - 0.01]} front={thr.front} top={thr.top} side={thr.side} />
      </g>
    ); } },
  nightstand: { kind: 'floor', len: 0.09, deep: 0.1, w: 0,
    draw: (c) => { const s = tone(c.color, c.T.wood); const P = c.r.P; const drA = P(c.u + 0.01, 0.81, c.w + c.deep); const drB = P(c.u + c.len - 0.01, 0.89, c.w + c.deep); const lm = P(c.u + c.len * 0.5, 0.78, c.w + c.deep * 0.5); const k = c.r.s(c.w + c.deep * 0.5); return (
      <g>
        {shadow(c)}
        <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.78, 1]} w={[c.w, c.w + c.deep]} front={s.front} top={s.top} side={s.side} rim />
        <rect x={drA.x} y={drA.y} width={Math.max(4, drB.x - drA.x)} height={Math.max(4, drB.y - drA.y)} fill="none" stroke={s.side} strokeWidth={2.5} />
        <circle cx={(drA.x + drB.x) / 2} cy={(drA.y + drB.y) / 2} r={4 * k} fill="#D8B66E" />
        {c.opt.lamp !== false ? (
          <g>
            <rect x={lm.x - 10 * k} y={lm.y - 34 * k} width={20 * k} height={34 * k} rx={4 * k} fill="#5C5060" />
            <path d={`M ${lm.x - 24 * k} ${lm.y - 32 * k} L ${lm.x + 24 * k} ${lm.y - 32 * k} L ${lm.x + 17 * k} ${lm.y - 68 * k} L ${lm.x - 17 * k} ${lm.y - 68 * k} Z`} fill={c.T.lamps ? '#FFE5A8' : '#E6D6B8'} />
            {c.T.lamps ? <Glow x={lm.x} y={lm.y - 46 * k} r={160 * k} o={0.45} /> : null}
          </g>
        ) : null}
      </g>
    ); } },
  wardrobe: { kind: 'floor', len: 0.13, deep: 0.3, w: 0.1,
    draw: (c) => { const s = tone(c.color, c.T.wood); const P = c.r.P; const a = P(c.u + c.len * 0.5, 0.13, c.w + c.deep); const b = P(c.u + c.len * 0.5, 0.98, c.w + c.deep); const hL = P(c.u + c.len * 0.42, 0.56, c.w + c.deep); const hR = P(c.u + c.len * 0.58, 0.56, c.w + c.deep); return (
      <g>
        {shadow(c)}
        <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.1, 1]} w={[c.w, c.w + c.deep]} front={s.front} top={s.top} side={s.side} rim />
        <Box r={c.r} u={[c.u - 0.006, c.u + c.len + 0.006]} v={[0.08, 0.11]} w={[c.w, c.w + c.deep + 0.01]} front={s.side} top={s.top} side={s.side} />
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={s.side} strokeWidth={3} />
        <rect x={hL.x - 3} y={hL.y - 16} width={5} height={32} rx={2} fill="#D4B572" />
        <rect x={hR.x - 2} y={hR.y - 16} width={5} height={32} rx={2} fill="#D4B572" />
      </g>
    ); } },
  bookshelf: { kind: 'floor', len: 0.2, deep: 0.05, w: 0,
    draw: (c) => { const s = tone(c.color, c.T.wood); const inks = ['#B0463A', '#3E6A8A', '#6A8A4A', '#C9A44A', '#8A5A9A', '#D8D0BE']; return (
      <g>
        {shadow(c)}
        <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.12, 1]} w={[c.w, c.w + c.deep]} front={s.side} top={s.top} side={s.side} />
        {[0.2, 0.38, 0.56, 0.74, 0.92].map((v, row) => Array.from({ length: 9 }, (_, i) => { const a = c.r.P(c.u + 0.012 + (i * (c.len - 0.024)) / 9, v, c.w + c.deep); const b = c.r.P(c.u + 0.012 + ((i + 0.8) * (c.len - 0.024)) / 9, v + 0.12 - ((i * 7 + row * 3) % 4) * 0.012, c.w + c.deep); return <rect key={`${row}${i}`} x={a.x} y={Math.min(a.y, b.y)} width={Math.abs(b.x - a.x)} height={Math.abs(b.y - a.y)} fill={inks[(i * 5 + row) % inks.length]} />; }))}
      </g>
    ); } },
  counter: { kind: 'floor', len: 0.55, deep: 0.1, w: 0,
    draw: (c) => { const s = tone(c.color, c.T.wood); const P = c.r.P; const n = Math.max(2, Math.round(c.len / 0.11)); const midTop = P(c.u + c.len * 0.5, 0.72, c.w + c.deep * 0.5); const k = c.r.s(c.w + c.deep * 0.5); return (
      <g>
        {shadow(c)}
        <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.72, 1]} w={[c.w, c.w + c.deep]} front={s.front} top={c.opt.judge ? s.top : '#D9D4C6'} side={s.side} rim />
        {Array.from({ length: n }, (_, i) => { const a = P(c.u + (i + 0.08) * (c.len / n), 0.76, c.w + c.deep); const b = P(c.u + (i + 0.92) * (c.len / n), 0.96, c.w + c.deep); return <rect key={i} x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} fill="none" stroke={s.side} strokeWidth={3} />; })}
        {c.opt.belt ? (
          <g>
            {/* Supermarket checkout conveyor belt + POS register */}
            {box(c, [c.u + c.len * 0.06, c.u + c.len * 0.62], [0.7, 0.725], [c.w + 0.02, c.w + c.deep - 0.02], solid('#2A303A', '#1E232B', '#161A20'))}
            <rect x={midTop.x + 28 * k} y={midTop.y - 44 * k} width={48 * k} height={34 * k} rx={4 * k} fill="#1E242E" stroke="#6E7A88" strokeWidth={2.5} />
            <rect x={midTop.x + 34 * k} y={midTop.y - 38 * k} width={36 * k} height={20 * k} fill="#3ED88C" opacity={0.8} />
            <rect x={midTop.x + 48 * k} y={midTop.y - 10 * k} width={8 * k} height={12 * k} fill="#3A424E" />
          </g>
        ) : c.opt.judge ? (
          <g>
            {/* Courtroom carved crest + brass gavel */}
            <circle cx={midTop.x} cy={midTop.y + 62 * k} r={28 * k} fill="none" stroke="#D4AF5A" strokeWidth={4 * k} opacity={0.78} />
            <path d={`M ${midTop.x} ${midTop.y + 42 * k} L ${midTop.x} ${midTop.y + 82 * k} M ${midTop.x - 16 * k} ${midTop.y + 54 * k} L ${midTop.x + 16 * k} ${midTop.y + 54 * k}`} stroke="#D4AF5A" strokeWidth={3 * k} opacity={0.85} />
            <rect x={midTop.x + 36 * k} y={midTop.y - 12 * k} width={30 * k} height={12 * k} rx={3 * k} fill="#5A331C" />
            <line x1={midTop.x + 51 * k} y1={midTop.y - 6 * k} x2={midTop.x + 84 * k} y2={midTop.y - 2 * k} stroke="#7D4A2A" strokeWidth={5 * k} strokeLinecap="round" />
          </g>
        ) : (
          (() => { const a = P(c.u + c.len * 0.3, 0.72, c.w + 0.02); const b = P(c.u + c.len * 0.5, 0.72, c.w + 0.08); return <rect x={a.x} y={a.y} width={b.x - a.x} height={Math.max(3, b.y - a.y)} fill="#8A8F99" />; })()
        )}
      </g>
    ); } },
  fridge: { kind: 'floor', len: 0.11, deep: 0.1, w: 0,
    draw: (c) => { const col = c.color ?? '#D5D8DC'; const P = c.r.P; const h1 = P(c.u + 0.02, 0.3, c.w + c.deep); const h2 = P(c.u + 0.02, 0.58, c.w + c.deep); const seamL = P(c.u, 0.42, c.w + c.deep); const seamR = P(c.u + c.len, 0.42, c.w + c.deep); const glassA = P(c.u + 0.015, 0.22, c.w + c.deep); const glassB = P(c.u + c.len - 0.015, 0.92, c.w + c.deep); return (
      <g>
        {shadow(c)}
        <Box r={c.r} u={[c.u, c.u + c.len]} v={[0.16, 1]} w={[c.w, c.w + c.deep]} front={col} top="#E6E8EB" side="#AEB2B8" rim />
        {c.opt.glass ? (
          <g>
            <rect x={glassA.x} y={glassA.y} width={Math.max(8, glassB.x - glassA.x)} height={Math.max(12, glassB.y - glassA.y)} rx={4} fill="#BCE6F4" stroke="#6E94A8" strokeWidth={4} />
            {[0.38, 0.56, 0.74].map((v, rIdx) => { const y = P(c.u, v, c.w + c.deep).y; const cols = ['#E0573E', '#F2C14E', '#48A9A6', '#5C7AEA', '#7BC950']; return <g key={v}><line x1={glassA.x + 4} y1={y} x2={glassB.x - 4} y2={y} stroke="#7A9EAE" strokeWidth={3} />{Array.from({ length: 5 }, (_, i) => <rect key={i} x={glassA.x + 8 + i * ((glassB.x - glassA.x - 16) / 5)} y={y - 26} width={Math.max(6, (glassB.x - glassA.x - 24) / 5 - 4)} height={24} rx={3} fill={cols[(i + rIdx) % cols.length]} />)}</g>; })}
            <line x1={glassA.x + 12} y1={glassA.y + 14} x2={glassA.x + 48} y2={glassB.y - 36} stroke="#FFFFFF" strokeOpacity={0.35} strokeWidth={8} strokeLinecap="round" />
          </g>
        ) : (
          <g>
            <line x1={seamL.x} y1={seamL.y} x2={seamR.x} y2={seamR.y} stroke="#9AA0A8" strokeWidth={3} />
            <rect x={h1.x} y={h1.y - 18} width={7} height={36} rx={3} fill="#7A7E86" />
            <rect x={h2.x} y={h2.y - 26} width={7} height={54} rx={3} fill="#7A7E86" />
            <rect x={h1.x + 28} y={h1.y - 6} width={16} height={18} rx={2} fill="#FFE27A" transform={`rotate(-5 ${h1.x + 36} ${h1.y})`} />
            <circle cx={h1.x + 56} cy={h1.y + 8} r={5} fill="#E0573E" />
          </g>
        )}
      </g>
    ); } },
  plant: { kind: 'floor', len: 0.04, deep: 0.04, draw: (c) => <FloorPlant r={c.r} u={c.u} w={c.w} size={c.len / 0.04} /> },
  bin: { kind: 'floor', len: 0.04, deep: 0.04, draw: (c) => { const b = c.r.P(c.u, 1, c.w); const k = c.r.s(c.w) * 0.75; const col = c.color ?? '#3E6A8A'; return <g><ellipse cx={b.x + 6} cy={b.y + 4} rx={40 * k} ry={10 * k} fill="#000" opacity={0.3} /><path d={`M ${b.x - 30 * k} ${b.y - 70 * k} L ${b.x + 30 * k} ${b.y - 70 * k} L ${b.x + 24 * k} ${b.y} L ${b.x - 24 * k} ${b.y} Z`} fill={col} /></g>; } },
  'floor-lamp': { kind: 'floor', len: 0.05, deep: 0.05, draw: (c) => { const b = c.r.P(c.u, 1, c.w); const k = c.r.s(c.w); return <g><ellipse cx={b.x} cy={b.y} rx={36 * k} ry={8 * k} fill="#2A2026" /><path d={`M ${b.x} ${b.y} L ${b.x} ${b.y - 330 * k}`} stroke="#2A2026" strokeWidth={7} /><path d={`M ${b.x - 30 * k} ${b.y - 360 * k} L ${b.x + 30 * k} ${b.y - 360 * k} L ${b.x + 44 * k} ${b.y - 310 * k} L ${b.x - 44 * k} ${b.y - 310 * k} Z`} fill="#F2D2A0" /><Glow x={b.x} y={b.y - 320 * k} r={240} o={c.T.lamps ? 0.55 : 0.16} /></g>; } },
  // ---------------------------------------- on the floor, flat under everyone
  rug: { kind: 'flat', len: 0.42, deep: 0.3, draw: (c) => { const col = c.color ?? '#7A5A7A'; return <g><polygon points={c.r.Q([[c.u, 1, c.w], [c.u + c.len, 1, c.w], [c.u + c.len, 1, c.w + c.deep], [c.u, 1, c.w + c.deep]])} fill={col} /><polygon points={c.r.Q([[c.u + 0.02, 1, c.w + 0.02], [c.u + c.len - 0.02, 1, c.w + 0.02], [c.u + c.len - 0.02, 1, c.w + c.deep - 0.02], [c.u + 0.02, 1, c.w + c.deep - 0.02]])} fill="none" stroke="#FFFFFF" strokeOpacity={0.25} strokeWidth={4} /></g>; } },
  // ---------------------------------------- on the back wall (u is the left edge, or the centre for small things)
  window: { kind: 'wall', len: 0.24, deep: 0, draw: (c) => {
    const x0 = backX(c.r, c.u); const x1 = backX(c.r, c.u + c.len); const y0 = backY(c.r, 0.14); const y1 = backY(c.r, 0.62); const id = `win${Math.round(c.u * 1000)}`; const w = x1 - x0; const h = y1 - y0;
    const isNight = Boolean(c.opt.night || c.T.veil >= 0.38);
    const isDusk = !isNight && c.T.veil >= 0.18;
    const curTone = tone(c.T.curtain, c.T.fabric);
    const px = Math.max(-w * 0.22, Math.min(w * 0.22, (c.parallaxX ?? 0) * 0.65));
    return (
      <g>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={c.T.sky[0]} /><stop offset="70%" stopColor={c.T.sky[1]} /><stop offset="100%" stopColor={c.T.sky[2]} /></linearGradient>
          <clipPath id={`${id}_clip`}><rect x={x0} y={y0} width={w} height={h} /></clipPath>
        </defs>
        <rect x={x0} y={y0} width={w} height={h} fill={`url(#${id})`} />
        <g clipPath={`url(#${id}_clip)`}>
          <g transform={`translate(${px.toFixed(1)} 0)`}>
            {isNight ? (
              <g>
                <circle cx={x0 + w * 0.72} cy={y0 + 62} r={44} fill="#B8CEFF" opacity={0.18} />
                <circle cx={x0 + w * 0.72} cy={y0 + 62} r={24} fill="#EEF2FF" />
                <circle cx={x0 + w * 0.24} cy={y0 + 44} r={3} fill="#FFFFFF" opacity={0.8} />
                <circle cx={x0 + w * 0.44} cy={y0 + 78} r={2.2} fill="#DDE8FF" opacity={0.7} />
                <circle cx={x0 + w * 0.18} cy={y0 + 106} r={2.5} fill="#FFF6D6" opacity={0.75} />
                <circle cx={x0 + w * 0.56} cy={y0 + 34} r={2} fill="#FFFFFF" opacity={0.65} />
                {/* distant nocturnal city silhouettes inside window */}
                <rect x={x0 - 24} y={y1 - 62} width={w * 0.34} height={62} fill="#101830" opacity={0.78} />
                <rect x={x0 + w * 0.28} y={y1 - 88} width={w * 0.3} height={88} fill="#15203E" opacity={0.78} />
                <rect x={x0 + w * 0.6} y={y1 - 54} width={w * 0.46} height={54} fill="#101830" opacity={0.78} />
                <rect x={x0 + w * 0.36} y={y1 - 70} width={8} height={10} fill="#FFE28A" opacity={0.75} />
                <rect x={x0 + w * 0.45} y={y1 - 50} width={8} height={10} fill="#FFE28A" opacity={0.65} />
              </g>
            ) : (
              <g>
                {isDusk ? <circle cx={x0 + w * 0.62} cy={y1 - 46} r={54} fill="#FFD39A" opacity={0.28} /> : null}
                <g opacity={isDusk ? 0.32 : 0.42}>
                  <ellipse cx={x0 + w * 0.32} cy={y0 + h * 0.26} rx={w * 0.22} ry={14} fill={isDusk ? '#FFD6B4' : '#FFFFFF'} />
                  <ellipse cx={x0 + w * 0.68} cy={y0 + h * 0.4} rx={w * 0.18} ry={12} fill={isDusk ? '#F5AE94' : '#FFFFFF'} />
                </g>
                {/* distant horizon ridge / skyline outside the window for true 2.5D window parallax */}
                <path
                  d={`M ${x0 - 40} ${y1} Q ${x0 + w * 0.22} ${y1 - 58} ${x0 + w * 0.52} ${y1 - 36} Q ${x0 + w * 0.82} ${y1 - 66} ${x1 + 40} ${y1 - 28} L ${x1 + 40} ${y1} Z`}
                  fill={isDusk ? '#483452' : '#7BA6C2'}
                  opacity={isDusk ? 0.58 : 0.32}
                />
                <path
                  d={`M ${x0 - 40} ${y1} L ${x0 - 40} ${y1 - 26} L ${x0 + w * 0.18} ${y1 - 26} L ${x0 + w * 0.18} ${y1 - 40} L ${x0 + w * 0.36} ${y1 - 40} L ${x0 + w * 0.36} ${y1 - 20} L ${x0 + w * 0.64} ${y1 - 20} L ${x0 + w * 0.64} ${y1 - 34} L ${x1 + 40} ${y1 - 34} L ${x1 + 40} ${y1} Z`}
                  fill={isDusk ? '#2C2238' : '#658DA6'}
                  opacity={isDusk ? 0.52 : 0.24}
                />
              </g>
            )}
          </g>
        </g>
        {/* diagonal glass reflection */}
        <polygon points={`${x0 + w * 0.12},${y0 + 6} ${x0 + w * 0.28},${y0 + 6} ${x0 + w * 0.08},${y1 - 6} ${x0 + 4},${y1 - 6}`} fill="#FFFFFF" opacity={isNight ? 0.08 : 0.18} />
        <rect x={x0} y={y0} width={w} height={h} fill="none" stroke={c.T.frame} strokeWidth={12} />
        <path d={`M ${(x0 + x1) / 2} ${y0} L ${(x0 + x1) / 2} ${y1} M ${x0} ${y0 + h * 0.4} L ${x1} ${y0 + h * 0.4}`} stroke={c.T.frame} strokeWidth={8} />
        {/* 3D window sill */}
        <rect x={x0 - 16} y={y1 - 2} width={w + 32} height={14} rx={3} fill={c.T.frame} />
        <rect x={x0 - 14} y={y1 + 10} width={w + 28} height={6} fill="#000" opacity={0.18} />
        {c.opt.curtains === false ? null : (
          <g>
            <rect x={x0 - 54} y={y0 - 26} width={w + 108} height={7} rx={3.5} fill="#342C36" />
            <circle cx={x0 - 54} cy={y0 - 22.5} r={7} fill="#C9A258" />
            <circle cx={x1 + 54} cy={y0 - 22.5} r={7} fill="#C9A258" />
            {[x0 - 44, x1 - 26].map((x, i) => (
              <g key={i}>
                <rect x={x} y={y0 - 20} width={70} height={h + 102} rx={4} fill={c.T.curtain} opacity={0.96} />
                <rect x={x + 16} y={y0 - 18} width={14} height={h + 98} fill={curTone.side} opacity={0.45} />
                <rect x={x + 42} y={y0 - 18} width={12} height={h + 98} fill={curTone.top} opacity={0.28} />
              </g>
            ))}
          </g>
        )}
      </g>
    );
  } },
  board: { kind: 'wall', len: 0.5, deep: 0, draw: (c) => <WallBoard x={backX(c.r, c.u)} y={backY(c.r, 0.1)} w={backX(c.r, c.u + c.len) - backX(c.r, c.u)} h={360} frame={c.T.boardFrame} surface={c.color ?? c.T.board} tray={c.T.boardFrame}>{slotAt((backX(c.r, c.u) + backX(c.r, c.u + c.len)) / 2, backY(c.r, 0.1) + 180, c.slot)}</WallBoard> },
  whiteboard: { kind: 'wall', len: 0.42, deep: 0, draw: (c) => <WallBoard x={backX(c.r, c.u)} y={backY(c.r, 0.12)} w={backX(c.r, c.u + c.len) - backX(c.r, c.u)} h={300} frame="#AEB4C0" surface="#F6F7F9" tray="#C4C9D4" chalk={false}>{slotAt((backX(c.r, c.u) + backX(c.r, c.u + c.len)) / 2, backY(c.r, 0.12) + 150, c.slot)}</WallBoard> },
  pinboard: { kind: 'wall', len: 0.2, deep: 0, draw: (c) => <PinBoard x={backX(c.r, c.u)} y={backY(c.r, 0.14)} /> },
  frame: { kind: 'wall', len: 0.09, deep: 0, draw: (c) => <WallFrame x={backX(c.r, c.u)} y={backY(c.r, 0.3)} w={(c.len * 1200)} h={c.len * 1200 * 0.8} art={Number(c.opt.art ?? 0) as 0 | 1 | 2} /> },
  clock: { kind: 'wall', len: 0.05, deep: 0, draw: (c) => <WallClock x={backX(c.r, c.u)} y={backY(c.r, 0.18)} r={42} t={c.t} /> },
  tv: { kind: 'wall', len: 0.24, deep: 0, draw: (c) => { const x = backX(c.r, c.u); const w = c.len * 1200; const h = w * 0.58; const y = backY(c.r, 0.3); return <g><rect x={x + 6} y={y + 10} width={w} height={h} rx={10} fill="#000" opacity={0.22} /><rect x={x} y={y} width={w} height={h} rx={8} fill="#14161C" /><rect x={x + 10} y={y + 10} width={w - 20} height={h - 20} fill={c.color ?? '#26304A'} /><polygon points={`${x + 18},${y + 10} ${x + 58},${y + 10} ${x + 26},${y + h - 10} ${x + 10},${y + h - 10}`} fill="#FFFFFF" opacity={0.09} /><circle cx={x + w - 18} cy={y + h - 5} r={3} fill="#46E08A" />{slotAt(x + w / 2, y + h / 2, c.slot)}</g>; } },
  door: { kind: 'wall', len: 0.13, deep: 0, draw: (c) => { const x = backX(c.r, c.u); const w = c.len * 1200; const y0 = backY(c.r, 0.24); const y1 = backY(c.r, 1); const h = y1 - y0; const s = tone(c.color, c.T.wood); return <g><rect x={x - 10} y={y0 - 10} width={w + 20} height={h + 10} fill={c.T.trim} /><rect x={x} y={y0} width={w} height={h} fill={s.front} /><rect x={x + 16} y={y0 + 22} width={w - 32} height={h * 0.36} rx={3} fill="none" stroke={s.side} strokeWidth={4} /><rect x={x + 16} y={y0 + h * 0.54} width={w - 32} height={h * 0.36} rx={3} fill="none" stroke={s.side} strokeWidth={4} /><rect x={x + w - 24} y={(y0 + y1) / 2 + 4} width={12} height={32} rx={4} fill="#8C744A" /><circle cx={x + w - 18} cy={(y0 + y1) / 2 + 20} r={7} fill="#D8B66E" /></g>; } },
};
export const PIECE_NAMES = (): string[] => Object.keys(PIECES);

/** Add a piece to the catalogue (a promoted piece, or your own helper). */
export const definePiece = (name: string, def: PieceDef): void => {
  PIECES[name] = def;
};

/** Ready recipes. Start from one and change the mood, the palette, or the pieces. */
export type Recipe = {
  mood: Mood;
  floor?: 'boards' | 'tiles';
  /** architectural wall finish for the back wall ('plain' | 'wainscot' | 'tiles' | 'brick' | 'stripes' | 'panels' | 'concrete') */
  wallStyle?: WallStyle;
  lights?: { u: number; w: number }[];
  pieces: PieceSpec[];
  /** what hangs on the opposite wall, seen in the reverse view (view: 'reverse') */ front?: PieceSpec[];
  /** what hangs on the side walls when seen in 90-degree side views (view: 'left' | 'right') */ leftWall?: PieceSpec[]; rightWall?: PieceSpec[];
  /** an open-air place: sky and ground, no walls or ceiling */ outdoor?: boolean;
  /** this recipe's own colours, before the episode's palette */ palette?: Partial<Omit<RoomTokens, 'wood' | 'fabric'>> & { wood?: string | Solid; fabric?: string | Solid };
};
export const PLACES: Record<string, Recipe> = {
  classroom: {
    mood: 'day', floor: 'tiles', wallStyle: 'wainscot', lights: [{ u: 0.3, w: 0.35 }, { u: 0.7, w: 0.35 }],
    palette: { wall: '#DCEFE8', side: '#C2DDD3', ceiling: '#F6FBF8', floor: '#CFC6B2', floorLine: '#B5AB96', trim: '#567068', wood: solid('#E6B873', '#CF9B52', '#AB7B3A'), board: '#1F5E48' },
    pieces: [
      { p: 'board', at: { u: 0.1 } }, { p: 'pinboard', at: { u: 0.64 } }, { p: 'clock', at: { u: 0.88 } }, { p: 'desk', id: 'teacher', at: { u: 0.12, w: 0.14 }, len: 0.24, deep: 0.09 },
      { p: 'desk', id: 'd1', at: { u: 0.3, w: 0.32 } }, { p: 'desk', id: 'd2', at: { u: 0.55, w: 0.32 } }, { p: 'desk', id: 'd3', at: { u: 0.25, w: 0.52 } }, { p: 'desk', id: 'd4', at: { u: 0.55, w: 0.52 } },
      { p: 'bin', at: { u: 0.84, w: 0.2 } },
      { p: 'desk', id: 'fg_d1', at: { u: 0.04, w: 0.78 }, len: 0.14, deep: 0.06 }, { p: 'desk', id: 'fg_d2', at: { u: 0.82, w: 0.78 }, len: 0.14, deep: 0.06 },
    ],
  },
  bedroom: {
    mood: 'night', floor: 'boards', wallStyle: 'stripes', lights: [{ u: 0.52, w: 0.2 }],
    palette: { wall: '#3B4674', side: '#2D365E', ceiling: '#1A203C', floor: '#4F3C3A', floorLine: '#3A2B2A', trim: '#252A48', wood: solid('#8C6350', '#6E4B3C', '#4E342A'), fabric: solid('#8E6BB8', '#73519E', '#583B7E'), curtain: '#56427A' },
    pieces: [
      { p: 'window', at: { u: 0.56 } }, { p: 'frame', at: { u: 0.14 }, opt: { art: 1 } }, { p: 'frame', at: { u: 0.28 }, opt: { art: 2 } }, { p: 'rug', at: { u: 0.42, w: 0.42 } },
      { p: 'bed', at: { u: 0.12, w: 0 } }, { p: 'nightstand', at: { u: 0.49, w: 0 } }, { p: 'wardrobe', at: { u: 0.8, w: 0.1 } }, { p: 'plant', at: { u: 0.74, w: 0.1 } },
      { p: 'plant', id: 'fg_plant', at: { u: 0.88, w: 0.78 }, len: 0.05 },
    ],
  },
  kitchen: {
    mood: 'day', floor: 'tiles', wallStyle: 'tiles', lights: [{ u: 0.5, w: 0.4 }],
    palette: { wall: '#F8ECCE', side: '#E8D9B4', ceiling: '#FFFDF5', floor: '#D6B89B', floorLine: '#BD9D7F', trim: '#7D6852', wood: solid('#78B5A2', '#5E9B88', '#467D6C'), curtain: '#E89B6C' },
    pieces: [
      { p: 'window', at: { u: 0.22 }, len: 0.2 }, { p: 'clock', at: { u: 0.62 } }, { p: 'counter', at: { u: 0.02, w: 0 }, len: 0.62 }, { p: 'fridge', at: { u: 0.66, w: 0 } },
      { p: 'table', at: { u: 0.32, w: 0.42 } }, { p: 'chair', id: 'c1', at: { u: 0.36, w: 0.34 } }, { p: 'chair', id: 'c2', at: { u: 0.55, w: 0.34 } }, { p: 'plant', at: { u: 0.84, w: 0.2 } },
    ],
  },
  living: {
    mood: 'dusk', floor: 'boards', wallStyle: 'wainscot', lights: [{ u: 0.5, w: 0.45 }],
    palette: { wall: '#7C544E', side: '#65423E', ceiling: '#3A282B', floor: '#6B4E3E', floorLine: '#523A2D', trim: '#3D2924', wood: solid('#B47B52', '#945E3B', '#6F4428'), fabric: solid('#4F8EA4', '#3B748A', '#2B5B6E'), curtain: '#9E5448' },
    pieces: [
      { p: 'window', at: { u: 0.58 } }, { p: 'frame', at: { u: 0.1 }, opt: { art: 0 } }, { p: 'frame', at: { u: 0.24 }, opt: { art: 2 } }, { p: 'rug', at: { u: 0.26, w: 0.3 } },
      { p: 'bookshelf', at: { u: 0.4, w: 0 } }, { p: 'sofa', at: { u: 0.2, w: 0.24 }, len: 0.3 }, { p: 'coffee-table', at: { u: 0.26, w: 0.52 } }, { p: 'floor-lamp', at: { u: 0.8, w: 0.3 } }, { p: 'plant', at: { u: 0.78, w: 0.08 } },
    ],
  },
  office: {
    mood: 'day', floor: 'tiles', wallStyle: 'panels', lights: [{ u: 0.35, w: 0.4 }, { u: 0.7, w: 0.4 }],
    palette: { wall: '#D6E2EE', side: '#BCCCD9', ceiling: '#F4F8FC', floor: '#B5BFC9', floorLine: '#9BA6B2', trim: '#4A5B6E', wood: solid('#E2C79A', '#CBB082', '#A88E62'), metal: '#6E7C8C' },
    pieces: [
      { p: 'window', at: { u: 0.68 } }, { p: 'whiteboard', at: { u: 0.14 } }, { p: 'clock', at: { u: 0.6 } }, { p: 'table', id: 'd1', at: { u: 0.2, w: 0.4 }, len: 0.25, deep: 0.1 },
      { p: 'table', id: 'd2', at: { u: 0.55, w: 0.4 }, len: 0.25, deep: 0.1 }, { p: 'plant', at: { u: 0.86, w: 0.12 } }, { p: 'bin', at: { u: 0.5, w: 0.2 } },
    ],
  },
  restaurant: {
    mood: 'dusk', floor: 'boards', wallStyle: 'wainscot', lights: [{ u: 0.3, w: 0.45 }, { u: 0.72, w: 0.45 }],
    palette: { wall: '#6E3542', side: '#562733', ceiling: '#2E161E', floor: '#583932', floorLine: '#422924', trim: '#341B20', wood: solid('#A86A48', '#8A5034', '#663822'), curtain: '#8E384A' },
    pieces: [
      { p: 'window', at: { u: 0.38 } }, { p: 'frame', at: { u: 0.12 }, opt: { art: 1 } }, { p: 'frame', at: { u: 0.76 }, opt: { art: 0 } }, { p: 'table', id: 't1', at: { u: 0.2, w: 0.42 }, len: 0.25, deep: 0.14 },
      { p: 'table', id: 't2', at: { u: 0.55, w: 0.42 }, len: 0.25, deep: 0.14 }, { p: 'plant', at: { u: 0.13, w: 0.1 } }, { p: 'plant', at: { u: 0.87, w: 0.1 } },
    ],
  },
  blank: { mood: 'day', pieces: [] },
};

// ------------------------------------------------------------------------------------------------ more pieces
// Pieces for the places that come back most often in the channel's stories: streets and gardens, corridors and lockers,
// hospital rooms, reception halls, shops, police offices. Each one is a few boxes in the room's perspective.

const box = (c: DrawCtx, u: [number, number], v: [number, number], w: [number, number], s: Solid, rim = false) => (
  <Box r={c.r} u={u} v={v} w={w} front={s.front} top={s.top} side={s.side} rim={rim} />
);
const back = (c: DrawCtx) => ({ x0: backX(c.r, c.u), x1: backX(c.r, c.u + c.len) });

Object.assign(PIECES, {
  // ---------------------------------------- indoors
  'hospital-bed': { kind: 'floor', len: 0.22, deep: 0.34, w: 0.05, top: 0.8, seats: (c: { u: number; w: number; len: number; deep: number }, i: number) => ({ u: c.u + c.len * (0.3 + 0.4 * (i % 2)), w: c.w + c.deep + 0.02 }),
    draw: (c: DrawCtx) => { const m = c.T.metal; const sheet = tone(c.color ?? '#B9C4E8', c.T.fabric); return (
      <g>{shadow(c)}{legs(c, 0.84, 0.015)}
        {box(c, [c.u, c.u + c.len], [0.55, 0.84], [c.w, c.w + 0.02], solid('#E8ECF0', '#D5DAE0', '#B8BEC8'))}
        {box(c, [c.u, c.u + c.len], [0.8, 0.85], [c.w + 0.02, c.w + c.deep], solid('#F2F4F6', '#DDE2E8', '#C0C6D0'))}
        {box(c, [c.u + 0.01, c.u + c.len - 0.01], [0.77, 0.81], [c.w + 0.02, c.w + 0.09], solid('#FFFFFF', '#F0F0F2', '#D8DCE2'))}
        {box(c, [c.u - 0.004, c.u + c.len + 0.004], [0.78, 0.83], [c.w + 0.1, c.w + c.deep], sheet)}
        <path d={`M ${c.r.P(c.u, 0.74, c.w + c.deep * 0.5).x} ${c.r.P(c.u, 0.74, c.w + c.deep * 0.5).y} L ${c.r.P(c.u, 0.74, c.w + c.deep).x} ${c.r.P(c.u, 0.74, c.w + c.deep).y}`} stroke={m} strokeWidth={5} />
      </g>
    ); } },
  monitor: { kind: 'floor', len: 0.05, deep: 0.04, w: 0.04, top: 0.5,
    draw: (c: DrawCtx) => { const a = c.r.P(c.u + c.len / 2, 1, c.w); const t = c.r.P(c.u + c.len / 2, 0.45, c.w); const k = c.r.s(c.w); const beat = (c.t * 3) % 60; return (
      <g><path d={`M ${a.x} ${a.y} L ${t.x} ${t.y}`} stroke={c.T.metal} strokeWidth={6} />
        <rect x={t.x - 52 * k} y={t.y - 80 * k} width={104 * k} height={74 * k} rx={6} fill="#1B222B" stroke="#4A5562" strokeWidth={4} />
        <path d={`M ${t.x - 44 * k} ${t.y - 42 * k} l ${20 * k} 0 l ${8 * k} ${-22 * k} l ${10 * k} ${36 * k} l ${8 * k} ${-14 * k} l ${42 * k} 0`} stroke="#5BE38A" strokeWidth={3} fill="none" opacity={0.6 + 0.4 * Math.sin(beat / 9)} />
      </g>
    ); } },
  'iv-stand': { kind: 'floor', len: 0.03, deep: 0.03, w: 0.1, top: 0.35,
    draw: (c: DrawCtx) => { const a = c.r.P(c.u, 1, c.w); const t = c.r.P(c.u, 0.3, c.w); const k = c.r.s(c.w); return (
      <g><path d={`M ${a.x} ${a.y} L ${t.x} ${t.y} M ${t.x - 30 * k} ${t.y} L ${t.x + 30 * k} ${t.y}`} stroke={c.T.metal} strokeWidth={5} />
        <rect x={t.x + 14 * k} y={t.y + 6 * k} width={26 * k} height={44 * k} rx={8 * k} fill="#DDEEF8" stroke="#9FB5C6" strokeWidth={3} />
        <path d={`M ${t.x + 27 * k} ${t.y + 50 * k} q ${10 * k} ${120 * k} ${-60 * k} ${200 * k}`} stroke="#B8D4E6" strokeWidth={2.5} fill="none" />
      </g>
    ); } },
  curtain: { kind: 'floor', len: 0.2, deep: 0.01, w: 0.3, top: 0.5,
    draw: (c: DrawCtx) => { const col = c.color ?? '#9EC9C2'; const a = c.r.P(c.u, 0.12, c.w); const b = c.r.P(c.u + c.len, 0.98, c.w); const n = 7; return (
      <g><path d={`M ${a.x} ${a.y} L ${b.x} ${a.y}`} stroke={c.T.metal} strokeWidth={5} />
        {Array.from({ length: n }, (_, i) => { const x = a.x + ((b.x - a.x) * i) / n; return <rect key={i} x={x} y={a.y} width={(b.x - a.x) / n + 2} height={b.y - a.y} fill={i % 2 ? col : tone(col, c.T.fabric).side} opacity={0.92} />; })}
      </g>
    ); } },
  locker: { kind: 'floor', len: 0.36, deep: 0.05, w: 0, top: 0.2,
    draw: (c: DrawCtx) => { const col = tone(c.color ?? '#3E6A8A', c.T.fabric); const n = Math.max(2, Math.round(c.len / 0.06)); const P = c.r.P; return (
      <g>{box(c, [c.u, c.u + c.len], [0.2, 1], [c.w, c.w + c.deep], col)}
        {Array.from({ length: n }, (_, i) => { const a = P(c.u + (i * c.len) / n, 0.22, c.w + c.deep); const b = P(c.u + ((i + 1) * c.len) / n, 0.98, c.w + c.deep); return (
          <g key={i}><rect x={a.x + 3} y={a.y} width={b.x - a.x - 6} height={b.y - a.y} fill="none" stroke={col.side} strokeWidth={3} />
            {[0.1, 0.16, 0.22].map((v) => <rect key={v} x={a.x + (b.x - a.x) * 0.3} y={a.y + (b.y - a.y) * v} width={(b.x - a.x) * 0.4} height={3} fill={col.side} />)}
            <rect x={b.x - 14} y={a.y + (b.y - a.y) * 0.5} width={5} height={18} fill="#C8CCD2" /></g>); })}
      </g>
    ); } },
  shelf: { kind: 'floor', len: 0.28, deep: 0.06, w: 0, top: 0.5,
    draw: (c: DrawCtx) => { const s = tone(c.color ?? '#D8D2C4', c.T.wood); const inks = ['#E0573E', '#F2B33D', '#3E8C5A', '#3E6A8A', '#B05A8A', '#EDE8DE', '#E8853A']; return (
      <g>{shadow(c)}{box(c, [c.u, c.u + c.len], [0.22, 1], [c.w, c.w + c.deep], s, true)}
        {[0.38, 0.56, 0.74, 0.92].map((v, row) => { const shL = c.r.P(c.u + 0.008, v, c.w + c.deep); const shR = c.r.P(c.u + c.len - 0.008, v, c.w + c.deep); return (
          <g key={row}>
            <line x1={shL.x} y1={shL.y + 2} x2={shR.x} y2={shR.y + 2} stroke={s.side} strokeWidth={5} />
            <line x1={shL.x} y1={shL.y + 5} x2={shR.x} y2={shR.y + 5} stroke="#FFF3B0" strokeOpacity={0.75} strokeWidth={2.5} strokeDasharray="12 10" />
            {Array.from({ length: 10 }, (_, i) => { const hVar = 0.08 + ((i * 5 + row * 3) % 4) * 0.015; const a = c.r.P(c.u + 0.01 + (i * (c.len - 0.02)) / 10, v - hVar, c.w + c.deep); const b = c.r.P(c.u + 0.01 + ((i + 0.82) * (c.len - 0.02)) / 10, v, c.w + c.deep); return <rect key={i} x={a.x} y={a.y} width={Math.max(4, b.x - a.x)} height={Math.max(6, b.y - a.y)} rx={i % 3 === 0 ? 5 : 2} fill={inks[(i * 3 + row * 2) % inks.length]} />; })}
          </g>
        ); })}
      </g>
    ); } },
  stage: { kind: 'floor', len: 0.7, deep: 0.18, w: 0, top: 0.9,
    draw: (c: DrawCtx) => { const s = tone(c.color ?? '#3A2A30', c.T.wood); return <g>{box(c, [c.u, c.u + c.len], [0.9, 1], [c.w, c.w + c.deep], s, true)}</g>; } },
  podium: { kind: 'floor', len: 0.07, deep: 0.05, w: 0.08, top: 0.72,
    draw: (c: DrawCtx) => { const s = tone(c.color ?? '#5A3A2E', c.T.wood); return <g>{shadow(c)}{box(c, [c.u, c.u + c.len], [0.7, 1], [c.w, c.w + c.deep], s, true)}</g>; } },
  'seat-row': { kind: 'floor', len: 0.6, deep: 0.05, top: 0.84, seats: (c: { u: number; w: number; len: number; deep: number }, i: number) => ({ u: c.u + 0.04 + (i % Math.max(1, Math.round(c.len / 0.08))) * 0.08, w: c.w + c.deep / 2 + 0.01 }),
    draw: (c: DrawCtx) => { const s = tone(c.color ?? '#7A1F2E', c.T.fabric); const n = Math.max(1, Math.round(c.len / 0.08)); return (
      <g>{Array.from({ length: n }, (_, i) => { const u = c.u + i * 0.08; return <g key={i}>{box(c, [u + 0.008, u + 0.072], [0.84, 0.9], [c.w, c.w + c.deep], s)}{box(c, [u + 0.008, u + 0.072], [0.765, 0.86], [c.w, c.w + 0.01], s)}</g>; })}</g>
    ); } },
  'round-table': { kind: 'floor', len: 0.14, deep: 0.1, stool: true, top: 0.82, seats: (c: { u: number; w: number; len: number; deep: number }, i: number) => ({ u: c.u + c.len * (i % 2 ? 0.9 : 0.1), w: c.w + c.deep + 0.02 }),
    draw: (c: DrawCtx) => { const mid = c.r.P(c.u + c.len / 2, 0.82, c.w + c.deep / 2); const foot = c.r.P(c.u + c.len / 2, 1, c.w + c.deep / 2); const rx = (backX(c.r, c.u + c.len) - backX(c.r, c.u)) * c.r.s(c.w + c.deep / 2) / 2; const cloth = c.color ?? '#F4EFE6'; return (
      <g><ellipse cx={foot.x} cy={foot.y} rx={rx * 0.9} ry={rx * 0.18} fill="#000" opacity={0.25} />
        <path d={`M ${mid.x - rx} ${mid.y} L ${mid.x - rx * 0.92} ${foot.y - 6} L ${mid.x + rx * 0.92} ${foot.y - 6} L ${mid.x + rx} ${mid.y} Z`} fill={tone(cloth, c.T.fabric).side} />
        <ellipse cx={mid.x} cy={mid.y} rx={rx} ry={rx * 0.22} fill={cloth} />{c.slot ? slotAt(mid.x, mid.y, c.slot) : null}
      </g>
    ); } },
  arch: { kind: 'floor', len: 0.2, deep: 0.02, w: 0.06, top: 0.3,
    draw: (c: DrawCtx) => { const a = c.r.P(c.u, 1, c.w); const b = c.r.P(c.u + c.len, 1, c.w); const top = c.r.P(c.u + c.len / 2, 0.18, c.w); const flowers = ['#F2B6C6', '#FFFFFF', '#F7D58B', '#E58FA8']; const pts = Array.from({ length: 22 }, (_, i) => { const k = i / 21; const ang = Math.PI * (1 - k); return { x: (a.x + b.x) / 2 + Math.cos(ang) * (b.x - a.x) / 2, y: a.y - Math.sin(ang) * (a.y - top.y) }; }); return (
      <g><path d={`M ${pts.map((p) => `${p.x} ${p.y}`).join(' L ')}`} stroke="#5E7A4A" strokeWidth={14} fill="none" />
        {pts.map((p, i) => <circle key={i} cx={p.x + Math.sin(i * 7) * 6} cy={p.y} r={13 + (i % 3) * 3} fill={flowers[i % flowers.length]} />)}</g>
    ); } },
  bars: { kind: 'floor', len: 1, deep: 0.01, w: 0.62, top: 0.5,
    draw: (c: DrawCtx) => { const n = 14; const m = c.T.metal; return (
      <g>{Array.from({ length: n + 1 }, (_, i) => { const a = c.r.P(c.u + (i * c.len) / n, 0, c.w); const b = c.r.P(c.u + (i * c.len) / n, 1, c.w); return <path key={i} d={`M ${a.x} ${a.y} L ${b.x} ${b.y}`} stroke={m} strokeWidth={9} />; })}
        {[0.15, 0.55].map((v) => { const a = c.r.P(c.u, v, c.w); const b = c.r.P(c.u + c.len, v, c.w); return <path key={v} d={`M ${a.x} ${a.y} L ${b.x} ${b.y}`} stroke={m} strokeWidth={12} />; })}</g>
    ); } },
  bench: { kind: 'floor', len: 0.16, deep: 0.05, top: 0.86, seats: (c: { u: number; w: number; len: number; deep: number }, i: number) => ({ u: c.u + c.len * (0.25 + 0.5 * (i % 2)), w: c.w + c.deep / 2 + 0.01 }),
    draw: (c: DrawCtx) => { const s = tone(c.color, c.T.wood); return <g>{shadow(c)}{legs(c, 0.88, 0.012)}{box(c, [c.u, c.u + c.len], [0.86, 0.89], [c.w, c.w + c.deep], s, true)}{box(c, [c.u, c.u + c.len], [0.7, 0.78], [c.w, c.w + 0.008], s)}</g>; } },
  'picnic-table': { kind: 'floor', len: 0.22, deep: 0.12, stool: false, top: 0.8, seats: (c: { u: number; w: number; len: number; deep: number }, i: number) => ({ u: c.u + c.len * (0.25 + 0.5 * (i % 2)), w: c.w + c.deep + 0.02 }),
    draw: (c: DrawCtx) => { const s = tone(c.color ?? '#C9A06A', c.T.wood); return (
      <g>{shadow(c)}{box(c, [c.u - 0.01, c.u + c.len + 0.01], [0.9, 0.92], [c.w - 0.03, c.w - 0.005], s)}{legs(c, 0.82, 0.02)}{box(c, [c.u, c.u + c.len], [0.8, 0.83], [c.w, c.w + c.deep], s, true)}{box(c, [c.u - 0.01, c.u + c.len + 0.01], [0.9, 0.92], [c.w + c.deep + 0.005, c.w + c.deep + 0.03], s)}</g>
    ); } },
  flowers: { kind: 'floor', len: 0.04, deep: 0.04, top: 0.6,
    draw: (c: DrawCtx) => { const b = c.r.P(c.u, 0.75, c.w); const k = c.r.s(c.w); const cols = ['#F2B6C6', '#FFFFFF', '#F7D58B', '#C7A2E8']; return (
      <g><path d={`M ${b.x - 18 * k} ${b.y} L ${b.x + 18 * k} ${b.y} L ${b.x + 12 * k} ${b.y + 60 * k} L ${b.x - 12 * k} ${b.y + 60 * k} Z`} fill={c.color ?? '#D8D2C4'} />
        {Array.from({ length: 9 }, (_, i) => <circle key={i} cx={b.x + Math.cos(i * 2.1) * 26 * k} cy={b.y - 22 * k + Math.sin(i * 2.1) * 16 * k} r={11 * k} fill={cols[i % cols.length]} />)}</g>
    ); } },
  // ---------------------------------------- on the back wall
  mirror: { kind: 'wall', len: 0.14, deep: 0, draw: (c: DrawCtx) => { const { x0, x1 } = back(c); const y = backY(c.r, 0.22); const w = x1 - x0; const h = w * 1.25; return <g><rect x={x0} y={y} width={w} height={h} rx={10} fill="#9DB4C2" stroke={c.color ?? '#C9A24B'} strokeWidth={12} /><path d={`M ${x0 + 20} ${y + 60} l 50 -40 M ${x0 + 20} ${y + 110} l 90 -75`} stroke="#FFFFFF" strokeOpacity={0.42} strokeWidth={8} />{c.opt.bulbs ? Array.from({ length: 5 }, (_, i) => <circle key={i} cx={x0 + 18 + (i * (w - 36)) / 4} cy={y - 2} r={7} fill="#FFF4C2" stroke="#D9A84E" strokeWidth={2} />) : null}</g>; } },
  screen: { kind: 'wall', len: 0.5, deep: 0, draw: (c: DrawCtx) => { const { x0, x1 } = back(c); const y = backY(c.r, 0.08); const h = (x1 - x0) * 0.5; return <g><rect x={x0 - 10} y={y - 10} width={x1 - x0 + 20} height={h + 20} fill="#0E0F14" /><rect x={x0} y={y} width={x1 - x0} height={h} fill={c.color ?? '#2B3F6E'} />{slotAt((x0 + x1) / 2, y + h / 2, c.slot)}</g>; } },
  'wall-shelf': { kind: 'wall', len: 0.2, deep: 0, draw: (c: DrawCtx) => { const { x0, x1 } = back(c); const cols = ['#E0B36A', '#7FB8A0', '#D87A7A', '#8CA8D8', '#E498C0', '#6CC27A']; return <g>{[0.28, 0.46].map((v, row) => { const y = backY(c.r, v); return <g key={v}><rect x={x0} y={y} width={x1 - x0} height={10} fill={c.T.trim} />{Array.from({ length: 6 }, (_, i) => { const bx = x0 + 10 + i * ((x1 - x0 - 20) / 6); const bw = (x1 - x0 - 20) / 6 - 8; const bh = 32 + ((i + row) % 3) * 9; return <g key={i}><rect x={bx} y={y - bh} width={bw} height={bh} rx={4} fill={cols[(i + row) % cols.length]} />{c.opt.bottles ? <rect x={bx + bw * 0.3} y={y - bh - 9} width={bw * 0.4} height={10} rx={2} fill="#2A2630" /> : null}</g>; })}</g>; })}</g>; } },
  'alarm': { kind: 'wall', len: 0.03, deep: 0, draw: (c: DrawCtx) => { const x = backX(c.r, c.u); const y = backY(c.r, 0.5); return <g><rect x={x} y={y} width={36} height={48} rx={4} fill="#D3302F" /><rect x={x + 10} y={y + 14} width={16} height={20} fill="#FFFFFF" /></g>; } },
  // ---------------------------------------- outdoors: the back plane is the far side of the street
  facade: { kind: 'wall', len: 0.4, deep: 0, draw: (c: DrawCtx) => {
    const { x0, x1 } = back(c); const floors = Number(c.opt.floors ?? 3); const yb = backY(c.r, 1); const fh = (backY(c.r, 1) - backY(c.r, 0)) * 0.42; const top = yb - fh * floors; const col = c.color ?? '#C98F6A'; const cols = Math.max(2, Math.round((x1 - x0) / 120));
    const lit = c.T.lamps; const neon = typeof c.opt.neon === 'string' ? c.opt.neon : null; return (
      <g><rect x={x0} y={top} width={x1 - x0} height={yb - top} fill={col} /><rect x={x0 - 8} y={top - 16} width={x1 - x0 + 16} height={18} fill={tone(col, c.T.wood).side} />
        {Array.from({ length: floors }, (_, f) => Array.from({ length: cols }, (_, i) => { const wx = x0 + ((i + 0.22) * (x1 - x0)) / cols; const wy = top + f * fh + fh * 0.22; const ww = ((x1 - x0) / cols) * 0.56; const isDoor = f === floors - 1 && i === Math.floor(cols / 2) && c.opt.door !== false; return isDoor ? <rect key={`${f}${i}`} x={wx} y={yb - fh * 0.72} width={ww} height={fh * 0.72} fill="#4A3428" /> : <g key={`${f}${i}`}><rect x={wx} y={wy} width={ww} height={fh * 0.5} fill={lit && (f * 3 + i) % 4 !== 0 ? '#F6D27A' : c.T.sky[1]} stroke={tone(col, c.T.wood).side} strokeWidth={4} /><line x1={wx + ww / 2} y1={wy} x2={wx + ww / 2} y2={wy + fh * 0.5} stroke={tone(col, c.T.wood).side} strokeWidth={2} /></g>; }))}
        {c.opt.shop ? (
          <g>
            <rect x={x0 + 14} y={yb - fh * 0.86} width={x1 - x0 - 28} height={24} rx={4} fill={neon ?? '#D94B4B'} />
            {Array.from({ length: Math.max(3, Math.round((x1 - x0 - 28) / 36)) }, (_, i) => <rect key={i} x={x0 + 14 + i * 36} y={yb - fh * 0.86} width={18} height={24} fill="#FFFFFF" opacity={0.28} />)}
          </g>
        ) : null}
        {neon && lit ? <Glow x={(x0 + x1) / 2} y={yb - fh * 0.78} r={140} o={0.35} /> : null}
      </g>
    ); } },
  house: { kind: 'wall', len: 0.5, deep: 0, draw: (c: DrawCtx) => {
    const { x0, x1 } = back(c); const yb = backY(c.r, 1); const h = (backY(c.r, 1) - backY(c.r, 0)) * 0.75; const col = c.color ?? '#EDE4D3'; const roof = String(c.opt.roof ?? '#8A4A3A'); const w = x1 - x0; return (
      <g><rect x={x0} y={yb - h} width={w} height={h} fill={col} /><path d={`M ${x0 - 30} ${yb - h} L ${(x0 + x1) / 2} ${yb - h - w * 0.32} L ${x1 + 30} ${yb - h} Z`} fill={roof} />
        <rect x={x0 + w * 0.42} y={yb - h * 0.6} width={w * 0.16} height={h * 0.6} fill="#5A3A2A" /><circle cx={x0 + w * 0.55} cy={yb - h * 0.3} r={5} fill="#E0C080" />
        {[0.12, 0.7].map((k) => <rect key={k} x={x0 + w * k} y={yb - h * 0.72} width={w * 0.18} height={h * 0.34} fill={c.T.lamps ? '#F6D27A' : c.T.sky[1]} stroke="#FFFFFF" strokeWidth={8} />)}
      </g>
    ); } },
  skyline: { kind: 'wall', len: 1.6, deep: 0, draw: (c: DrawCtx) => { const { x0, x1 } = back(c); const yb = backY(c.r, 1); const n = 16; const col = c.color ?? (c.T.lamps ? '#2A2F4A' : '#9AA8BC'); return <g opacity={0.95}>{Array.from({ length: n }, (_, i) => { const w = (x1 - x0) / n; const h = 180 + ((i * 53) % 7) * 60; return <g key={i}><rect x={x0 + i * w} y={yb - h} width={w - 6} height={h} fill={col} />{c.T.lamps ? Array.from({ length: 6 }, (_, k) => <rect key={k} x={x0 + i * w + 12 + (k % 2) * (w / 2 - 10)} y={yb - h + 24 + Math.floor(k / 2) * 46} width={10} height={14} fill="#F6D27A" opacity={(i + k) % 3 ? 0.8 : 0.2} />) : null}</g>; })}</g>; } },
  fence: { kind: 'wall', len: 1.4, deep: 0, draw: (c: DrawCtx) => { const { x0, x1 } = back(c); const yb = backY(c.r, 1); const col = c.color ?? '#F2EEE6'; const n = Math.round((x1 - x0) / 34); return <g><rect x={x0} y={yb - 90} width={x1 - x0} height={10} fill={col} /><rect x={x0} y={yb - 40} width={x1 - x0} height={10} fill={col} />{Array.from({ length: n }, (_, i) => <path key={i} d={`M ${x0 + i * 34} ${yb} l 0 -110 l 10 -12 l 10 12 l 0 110 Z`} fill={col} />)}</g>; } },
  hedge: { kind: 'wall', len: 1.4, deep: 0, draw: (c: DrawCtx) => { const { x0, x1 } = back(c); const yb = backY(c.r, 1); const col = c.color ?? '#4E7A3E'; return <g><rect x={x0} y={yb - 120} width={x1 - x0} height={120} rx={40} fill={col} />{Array.from({ length: Math.round((x1 - x0) / 60) }, (_, i) => <circle key={i} cx={x0 + 30 + i * 60} cy={yb - 118} r={34} fill={col} />)}</g>; } },
  parapet: { kind: 'flat', len: 1.4, deep: 0.04, draw: (c: DrawCtx) => { const s = tone(c.color ?? '#B9B2A6', c.T.wood); return box(c, [c.u, c.u + c.len], [0.78, 1], [c.w, c.w + c.deep], s, true); } },
  // ---------------------------------------- outdoors, flat on the ground
  road: { kind: 'flat', len: 1.6, deep: 0.3, draw: (c: DrawCtx) => { const col = c.color ?? '#4A4C52'; const mid = c.w + c.deep / 2; return <g><polygon points={c.r.Q([[c.u, 1, c.w], [c.u + c.len, 1, c.w], [c.u + c.len, 1, c.w + c.deep], [c.u, 1, c.w + c.deep]])} fill={col} />{Array.from({ length: 10 }, (_, i) => { const u = c.u + (i + 0.2) * (c.len / 10); return <polygon key={i} points={c.r.Q([[u, 1, mid - 0.006], [u + c.len / 22, 1, mid - 0.006], [u + c.len / 22, 1, mid + 0.006], [u, 1, mid + 0.006]])} fill="#E8E2C8" />; })}</g>; } },
  sidewalk: { kind: 'flat', len: 1.6, deep: 0.2, draw: (c: DrawCtx) => { const col = c.color ?? '#B8B2A8'; return <g><polygon points={c.r.Q([[c.u, 1, c.w], [c.u + c.len, 1, c.w], [c.u + c.len, 1, c.w + c.deep], [c.u, 1, c.w + c.deep]])} fill={col} />{Array.from({ length: 14 }, (_, i) => { const u = c.u + (i * c.len) / 14; const a = c.r.P(u, 1, c.w); const b = c.r.P(u, 1, c.w + c.deep); return <path key={i} d={`M ${a.x} ${a.y} L ${b.x} ${b.y}`} stroke={tone(col, c.T.wood).side} strokeWidth={2} />; })}</g>; } },
  path: { kind: 'flat', len: 0.16, deep: 0.9, draw: (c: DrawCtx) => <polygon points={c.r.Q([[c.u, 1, c.w], [c.u + c.len, 1, c.w], [c.u + c.len * 1.3, 1, c.w + c.deep], [c.u - c.len * 0.3, 1, c.w + c.deep]])} fill={c.color ?? '#D8C6A0'} /> },
  // ---------------------------------------- outdoors, standing
  tree: { kind: 'floor', len: 0.06, deep: 0.06, top: 0.3,
    draw: (c: DrawCtx) => { const b = c.r.P(c.u, 1, c.w); const k = c.r.s(c.w); const leaf = c.color ?? '#5E8F48'; return (
      <g><ellipse cx={b.x} cy={b.y} rx={70 * k} ry={14 * k} fill="#000" opacity={0.25} /><path d={`M ${b.x - 14 * k} ${b.y} L ${b.x - 9 * k} ${b.y - 300 * k} L ${b.x + 9 * k} ${b.y - 300 * k} L ${b.x + 14 * k} ${b.y} Z`} fill="#6A4A34" />
        {[[-60, -380, 110], [60, -400, 100], [0, -470, 120], [-20, -330, 90], [50, -320, 80]].map(([dx, dy, r], i) => <circle key={i} cx={b.x + dx! * k} cy={b.y + dy! * k} r={r! * k} fill={i % 2 ? tone(leaf, c.T.wood).front : leaf} />)}</g>
    ); } },
  'street-lamp': { kind: 'floor', len: 0.03, deep: 0.03, top: 0.2,
    draw: (c: DrawCtx) => { const b = c.r.P(c.u, 1, c.w); const k = c.r.s(c.w); const top = b.y - 520 * k; return (
      <g><path d={`M ${b.x} ${b.y} L ${b.x} ${top} q 0 -30 40 -30 L ${b.x + 70 * k} ${top - 30}`} stroke="#2E3138" strokeWidth={9 * k} fill="none" /><rect x={b.x + 50 * k} y={top - 34} width={46 * k} height={16 * k} rx={6} fill="#F6E2A8" />
        <Glow x={b.x + 72 * k} y={top - 20} r={260 * k} o={c.T.lamps ? 0.6 : 0} /></g>
    ); } },
  car: { kind: 'floor', len: 0.26, deep: 0.1, top: 0.7,
    draw: (c: DrawCtx) => { const body = tone(c.color ?? '#B0352E', c.T.fabric); const glass = '#9FC3DA'; const u0 = c.u; const u1 = c.u + c.len; const P = c.r.P; const wf = c.w + c.deep; const wheel = (u: number) => { const p = P(u, 1, wf); const k = c.r.s(wf); return <g key={u}><circle cx={p.x} cy={p.y - 28 * k} r={30 * k} fill="#1E1E22" /><circle cx={p.x} cy={p.y - 28 * k} r={13 * k} fill="#A8ACB4" /></g>; }; return (
      <g>{shadow(c)}{box(c, [u0, u1], [0.82, 0.96], [c.w, wf], body, true)}{box(c, [u0 + c.len * 0.22, u1 - c.len * 0.2], [0.7, 0.82], [c.w + 0.01, wf - 0.01], solid(body.top, glass, body.side))}
        {wheel(u0 + c.len * 0.2)}{wheel(u1 - c.len * 0.2)}</g>
    ); } },
  bus: { kind: 'floor', len: 0.55, deep: 0.12, top: 0.5,
    draw: (c: DrawCtx) => { const body = tone(c.color ?? '#F2B33D', c.T.fabric); const u0 = c.u; const u1 = c.u + c.len; const wf = c.w + c.deep; const P = c.r.P; return (
      <g>{shadow(c)}{box(c, [u0, u1], [0.5, 0.95], [c.w, wf], body, true)}
        {Array.from({ length: 7 }, (_, i) => { const a = P(u0 + 0.02 + i * (c.len - 0.04) / 7, 0.56, wf); const b = P(u0 + 0.02 + (i + 0.8) * (c.len - 0.04) / 7, 0.7, wf); return <rect key={i} x={a.x} y={a.y} width={b.x - a.x} height={b.y - a.y} fill="#9FC3DA" />; })}
        {[u0 + c.len * 0.15, u1 - c.len * 0.15].map((u) => { const p = P(u, 1, wf); const k = c.r.s(wf); return <circle key={u} cx={p.x} cy={p.y - 26 * k} r={30 * k} fill="#1E1E22" />; })}</g>
    ); } },
});

const OUT_DAY: Partial<RoomTokens> = { sky: ['#3B9BE8', '#8FD0F8', '#F6EED8'], floor: '#7BB65E', veil: 0.02, dust: 0.14, lamps: false };
const OUT_DUSK: Partial<RoomTokens> = { sky: ['#27345E', '#9C5E72', '#F5A664'], floor: '#586A4D', veil: 0.28, dust: 0.34, lamps: true };
const OUT_NIGHT: Partial<RoomTokens> = { sky: ['#050A18', '#101F44', '#243A6B'], floor: '#27342E', veil: 0.48, dust: 0.22, lamps: true };
export const OUTDOOR_MOODS: Record<Mood, Partial<RoomTokens>> = { day: OUT_DAY, dusk: OUT_DUSK, night: OUT_NIGHT };

Object.assign(PLACES, {
  // ---------------------------------------- streets and outside (about a third of the stories)
  street: { mood: 'day', outdoor: true, palette: { floor: '#9C9890' }, lights: [],
    pieces: [{ p: 'facade', at: { u: -0.35 }, len: 0.5, color: '#C98F6A', opt: { shop: true, neon: '#E05A5A' } }, { p: 'facade', at: { u: 0.17 }, len: 0.42, color: '#D8C7A2', opt: { floors: 4, shop: true, neon: '#3FA796' } }, { p: 'facade', at: { u: 0.62 }, len: 0.75, color: '#9C6A5A' },
      { p: 'sidewalk', at: { u: -0.3, w: 0 }, len: 1.6, deep: 0.16 }, { p: 'road', at: { u: -0.3, w: 0.16 }, len: 1.6, deep: 0.34 }, { p: 'crosswalk', at: { u: 0.32, w: 0.18 }, len: 0.2, deep: 0.3 }, { p: 'sidewalk', at: { u: -0.3, w: 0.5 }, len: 1.6, deep: 0.5 },
      { p: 'street-lamp', at: { u: 0.22, w: 0.12 } }, { p: 'traffic-light', at: { u: 0.52, w: 0.12 } }, { p: 'car', id: 'car', at: { u: 0.64, w: 0.18 } }, { p: 'tree', at: { u: 0.88, w: 0.1 } }, { p: 'bin', at: { u: 0.08, w: 0.56 } }],
    front: [{ p: 'facade', at: { u: -0.35 }, len: 0.9, color: '#A88A6A', opt: { floors: 4, shop: true, neon: '#D9822B' } }, { p: 'facade', at: { u: 0.55 }, len: 0.8, color: '#C9B08A' }] },
  garden: { mood: 'day', outdoor: true, lights: [],
    pieces: [{ p: 'hedge', at: { u: -0.3 }, len: 1.6 }, { p: 'house', at: { u: 0.25 }, len: 0.5 }, { p: 'path', at: { u: 0.44, w: 0 }, len: 0.12, deep: 1 }, { p: 'tree', at: { u: 0.1, w: 0.2 } }, { p: 'flowers', at: { u: 0.72, w: 0.3 } }, { p: 'bench', at: { u: 0.7, w: 0.46 } }],
    front: [{ p: 'fence', at: { u: -0.3 }, len: 1.6 }, { p: 'skyline', at: { u: -0.3 }, len: 1.6 }] },
  park: { mood: 'day', outdoor: true, lights: [],
    pieces: [{ p: 'hedge', at: { u: -0.3 }, len: 1.6, color: '#5E8F48' }, { p: 'skyline', at: { u: -0.3 }, len: 1.6 }, { p: 'path', at: { u: 0.36, w: 0 }, len: 0.2, deep: 1 }, { p: 'tree', at: { u: 0.08, w: 0.15 } }, { p: 'tree', at: { u: 0.86, w: 0.24 } }, { p: 'bench', id: 'bench', at: { u: 0.62, w: 0.36 } }, { p: 'street-lamp', at: { u: 0.3, w: 0.22 } }],
    front: [{ p: 'hedge', at: { u: -0.3 }, len: 1.6 }] },
  schoolyard: { mood: 'day', outdoor: true, palette: { floor: '#B8826A' }, lights: [],
    pieces: [{ p: 'facade', at: { u: -0.3 }, len: 1.6, color: '#F2D34A', opt: { floors: 2 } }, { p: 'picnic-table', id: 't1', at: { u: 0.18, w: 0.4 } }, { p: 'picnic-table', id: 't2', at: { u: 0.58, w: 0.4 } }, { p: 'tree', at: { u: 0.04, w: 0.14 } }, { p: 'tree', at: { u: 0.92, w: 0.16 } }, { p: 'bus', at: { u: 0.62, w: 0.04 } }],
    front: [{ p: 'fence', at: { u: -0.3 }, len: 1.6, color: '#9AA0A8' }, { p: 'skyline', at: { u: -0.3 }, len: 1.6 }] },
  rooftop: { mood: 'dusk', outdoor: true, palette: { floor: '#6E6A66' }, lights: [],
    pieces: [{ p: 'skyline', at: { u: -0.3 }, len: 1.6 }, { p: 'parapet', at: { u: -0.3, w: 0.02 }, len: 1.6 }, { p: 'bench', at: { u: 0.18, w: 0.4 } }, { p: 'plant', at: { u: 0.82, w: 0.3 } }],
    front: [{ p: 'facade', at: { u: 0.3 }, len: 0.4, color: '#7A6A62', opt: { floors: 1 } }] },
  // ---------------------------------------- corridors, offices, services
  corridor: { mood: 'day', floor: 'tiles', palette: { wall: '#D9E4DC', side: '#C0CFC5', ceiling: '#F2F6F3', floor: '#B0BAB6', floorLine: '#95A19C', trim: '#4F605A', wood: solid('#C9A276', '#AE875C', '#8C6A44') }, lights: [{ u: 0.5, w: 0.25 }, { u: 0.5, w: 0.6 }],
    pieces: [{ p: 'door', at: { u: 0.1 } }, { p: 'door', at: { u: 0.43 } }, { p: 'door', at: { u: 0.76 } }, { p: 'alarm', at: { u: 0.62 } }, { p: 'locker', id: 'lockers', at: { u: 0.0, w: 0.25 }, len: 0.05, deep: 0.5 }, { p: 'plant', at: { u: 0.9, w: 0.3 } }],
    front: [{ p: 'door', at: { u: 0.45 } }, { p: 'clock', at: { u: 0.2 } }] },
  hallway: { mood: 'day', floor: 'tiles', palette: { wall: '#EFE0BE', side: '#DBC9A2', ceiling: '#FAF4E4', floor: '#C8BDA4', floorLine: '#AEA38A', trim: '#5B6478', fabric: solid('#4A7FB5', '#38689B', '#28517D') }, lights: [{ u: 0.5, w: 0.3 }],
    pieces: [{ p: 'locker', id: 'lockers', at: { u: 0.04, w: 0 }, len: 0.56 }, { p: 'door', at: { u: 0.72 } }, { p: 'pinboard', at: { u: 0.62 } }, { p: 'bin', at: { u: 0.9, w: 0.2 } }],
    front: [{ p: 'locker', at: { u: 0.3, w: 0 }, len: 0.4 }, { p: 'window', at: { u: 0.05 }, len: 0.2 }] },
  hospital: { mood: 'day', floor: 'tiles', wallStyle: 'tiles', palette: { wall: '#CFE6DE', side: '#B6D2C8', floor: '#C8CEC8' }, lights: [{ u: 0.5, w: 0.35 }],
    pieces: [{ p: 'window', at: { u: 0.66 }, len: 0.2, opt: { curtains: false } }, { p: 'hospital-bed', id: 'bed', at: { u: 0.28, w: 0.05 } }, { p: 'monitor', at: { u: 0.2, w: 0.04 } }, { p: 'iv-stand', at: { u: 0.55, w: 0.12 } }, { p: 'curtain', at: { u: 0.0, w: 0.4 }, len: 0.16 }, { p: 'chair', id: 'visitor', at: { u: 0.62, w: 0.32 } }],
    front: [{ p: 'door', at: { u: 0.4 } }, { p: 'tv', at: { u: 0.7 }, len: 0.16 }] },
  clinic: { mood: 'day', floor: 'tiles', wallStyle: 'tiles', palette: { wall: '#E4ECF0', side: '#CCD6DC' }, lights: [{ u: 0.5, w: 0.35 }],
    pieces: [{ p: 'hospital-bed', id: 'exam', at: { u: 0.1, w: 0.05 }, len: 0.2, deep: 0.26 }, { p: 'desk', id: 'desk', at: { u: 0.56, w: 0.24 }, len: 0.24, deep: 0.08 }, { p: 'chair', id: 'patient', at: { u: 0.62, w: 0.38 } }, { p: 'frame', at: { u: 0.62 }, opt: { art: 2 } }, { p: 'wall-shelf', at: { u: 0.36 }, opt: { bottles: true } }],
    front: [{ p: 'door', at: { u: 0.45 } }] },
  'police-office': { mood: 'dusk', floor: 'tiles', wallStyle: 'wainscot', palette: { wall: '#C9BFA6', side: '#B4AA92' }, lights: [{ u: 0.5, w: 0.35 }],
    pieces: [{ p: 'whiteboard', at: { u: 0.12 }, len: 0.34 }, { p: 'window', at: { u: 0.62 }, len: 0.24, opt: { curtains: false } }, { p: 'table', id: 'desk', at: { u: 0.32, w: 0.34 }, len: 0.3, deep: 0.12 }, { p: 'chair', id: 'c1', at: { u: 0.38, w: 0.5 } }, { p: 'chair', id: 'c2', at: { u: 0.54, w: 0.5 } }, { p: 'bookshelf', at: { u: 0.78, w: 0 }, len: 0.16 }],
    front: [{ p: 'door', at: { u: 0.3 } }, { p: 'frame', at: { u: 0.6 } }] },
  cell: { mood: 'night', floor: 'tiles', wallStyle: 'concrete', palette: { wall: '#8C8E8A', side: '#767874', floor: '#5E605C' }, lights: [{ u: 0.5, w: 0.3 }],
    pieces: [{ p: 'bench', id: 'bench', at: { u: 0.2, w: 0.1 }, len: 0.3 }, { p: 'window', at: { u: 0.6 }, len: 0.1, opt: { curtains: false } }, { p: 'bars', at: { u: 0, w: 0.62 } }],
    front: [{ p: 'door', at: { u: 0.45 } }] },
  shop: { mood: 'day', floor: 'tiles', palette: { wall: '#F4DFCC', side: '#E2C8B0', ceiling: '#FDF7F0', floor: '#CFC4B4', floorLine: '#B5A896', trim: '#8B5E48', wood: solid('#E6B97A', '#CF9E5E', '#AC7E42') }, lights: [{ u: 0.3, w: 0.35 }, { u: 0.7, w: 0.35 }],
    pieces: [{ p: 'shelf', at: { u: 0.04, w: 0 } }, { p: 'shelf', at: { u: 0.36, w: 0 } }, { p: 'counter', id: 'counter', at: { u: 0.62, w: 0.3 }, len: 0.3 }, { p: 'shelf', at: { u: 0.08, w: 0.4 }, len: 0.22 }],
    front: [{ p: 'window', at: { u: 0.1 }, len: 0.34, opt: { curtains: false } }, { p: 'door', at: { u: 0.6 } }] },
  diner: { mood: 'dusk', floor: 'tiles', wallStyle: 'brick', palette: { wall: '#E4D6B8', floor: '#B05A4A' }, lights: [{ u: 0.3, w: 0.35 }, { u: 0.7, w: 0.35 }],
    pieces: [{ p: 'counter', id: 'counter', at: { u: 0.04, w: 0 }, len: 0.6 }, { p: 'wall-shelf', at: { u: 0.7 }, opt: { bottles: true } }, { p: 'table', id: 't1', at: { u: 0.2, w: 0.44 }, len: 0.2, deep: 0.1 }, { p: 'table', id: 't2', at: { u: 0.56, w: 0.44 }, len: 0.2, deep: 0.1 }],
    front: [{ p: 'window', at: { u: 0.1 }, len: 0.4 }, { p: 'door', at: { u: 0.65 } }] },
  salon: { mood: 'dusk', floor: 'boards', wallStyle: 'stripes', palette: { wall: '#6E5661', floor: '#7A5C49' }, lights: [{ u: 0.5, w: 0.3 }],
    pieces: [{ p: 'mirror', at: { u: 0.43 }, opt: { bulbs: true } }, { p: 'wall-shelf', at: { u: 0.12 }, opt: { bottles: true } }, { p: 'chair', id: 'seat', at: { u: 0.47, w: 0.3 }, color: '#1B1B22' }, { p: 'counter', id: 'counter', at: { u: 0.72, w: 0 }, len: 0.26 }, { p: 'plant', at: { u: 0.08, w: 0.2 } }],
    front: [{ p: 'window', at: { u: 0.15 }, len: 0.3 }, { p: 'door', at: { u: 0.62 } }] },
  // a nail salon: two manicure tables, the technician on one side and the client on the other (telephone-salon, 2026-11-10)
  nails: { mood: 'dusk', floor: 'boards', wallStyle: 'stripes', palette: { wall: '#7E9C86', side: '#6C8A74', floor: '#4A3629', wood: '#EFE4D2' }, lights: [{ u: 0.32, w: 0.35 }, { u: 0.68, w: 0.35 }],
    pieces: [{ p: 'window', at: { u: 0.04 }, len: 0.2, opt: { curtains: false } }, { p: 'wall-shelf', at: { u: 0.3 }, opt: { bottles: true } }, { p: 'wall-shelf', at: { u: 0.52 }, opt: { bottles: true } }, { p: 'frame', at: { u: 0.8 }, opt: { art: 2 } },
      { p: 'table', id: 't1', at: { u: 0.24, w: 0.43 }, len: 0.16, deep: 0.1 }, { p: 'chair', id: 'tech1', at: { u: 0.16, w: 0.44 }, opt: { face: 'right' } }, { p: 'chair', id: 'client1', at: { u: 0.41, w: 0.44 }, opt: { face: 'left' } },
      { p: 'table', id: 't2', at: { u: 0.58, w: 0.43 }, len: 0.16, deep: 0.1 }, { p: 'chair', id: 'tech2', at: { u: 0.5, w: 0.44 }, opt: { face: 'right' } }, { p: 'chair', id: 'client2', at: { u: 0.75, w: 0.44 }, opt: { face: 'left' } },
      { p: 'plant', at: { u: 0.92, w: 0.16 } }],
    front: [{ p: 'counter', id: 'desk', at: { u: 0.3, w: 0 }, len: 0.3 }, { p: 'door', at: { u: 0.72 } }, { p: 'wall-shelf', at: { u: 0.08 } }] },
  // ---------------------------------------- big rooms: receptions, stages
  reception: { mood: 'dusk', floor: 'boards', palette: { wall: '#E8DCCB', side: '#D6C8B4' }, lights: [{ u: 0.3, w: 0.35 }, { u: 0.7, w: 0.35 }],
    pieces: [{ p: 'arch', at: { u: 0.4, w: 0.04 } }, { p: 'window', at: { u: 0.08 }, len: 0.2 }, { p: 'window', at: { u: 0.72 }, len: 0.2 }, { p: 'round-table', id: 't1', at: { u: 0.14, w: 0.4 } }, { p: 'round-table', id: 't2', at: { u: 0.62, w: 0.4 } }, { p: 'flowers', at: { u: 0.21, w: 0.44 } }, { p: 'flowers', at: { u: 0.69, w: 0.44 } }],
    front: [{ p: 'door', at: { u: 0.45 } }, { p: 'frame', at: { u: 0.2 } }, { p: 'frame', at: { u: 0.7 } }] },
  auditorium: { mood: 'night', floor: 'boards', palette: { wall: '#2A2430', side: '#221C28' }, lights: [{ u: 0.5, w: 0.2 }],
    pieces: [{ p: 'screen', at: { u: 0.2 }, len: 0.6 }, { p: 'stage', at: { u: 0.05, w: 0 }, len: 0.9 }, { p: 'podium', id: 'podium', at: { u: 0.72, w: 0.08 } }, { p: 'seat-row', id: 'r1', at: { u: 0.1, w: 0.42 }, len: 0.8 }, { p: 'seat-row', id: 'r2', at: { u: 0.1, w: 0.56 }, len: 0.8 }],
    front: [{ p: 'door', at: { u: 0.1 } }, { p: 'door', at: { u: 0.78 } }] },
  cafeteria: { mood: 'day', floor: 'tiles', palette: { wall: '#D4E8F2', side: '#B9D4E3', ceiling: '#F3FAFD', floor: '#D5C7AE', floorLine: '#BCAE94', trim: '#53768C', wood: solid('#E8BE78', '#D4A45B', '#B08440') }, lights: [{ u: 0.3, w: 0.35 }, { u: 0.7, w: 0.35 }],
    pieces: [{ p: 'counter', id: 'counter', at: { u: 0.04, w: 0 }, len: 0.56 }, { p: 'window', at: { u: 0.7 }, len: 0.22 }, { p: 'table', id: 't1', at: { u: 0.18, w: 0.42 }, len: 0.24, deep: 0.1 }, { p: 'table', id: 't2', at: { u: 0.56, w: 0.42 }, len: 0.24, deep: 0.1 }, { p: 'table', id: 'fg_t', at: { u: 0.8, w: 0.78 }, len: 0.18, deep: 0.1 }],
    front: [{ p: 'door', at: { u: 0.45 } }, { p: 'pinboard', at: { u: 0.1 } }] },
});
// ---------------------------------------- 2026-11-16: the places the agents kept faking
// Toilets were made from a corridor, a gym from the auditorium, a bar from the restaurant, a car from the street.
type SeatBox = { u: number; w: number; len: number; deep: number };
Object.assign(PIECES, {
  // a toilet cubicle seen with its door open: two partitions, the bowl and its tank. on: 'stall1' sits someone on it
  stall: { kind: 'floor', len: 0.17, deep: 0.2, w: 0, top: 0.86, seats: (c: SeatBox) => ({ u: c.u + c.len / 2, w: c.w + c.deep * 0.5 }),
    draw: (c: DrawCtx) => { const s = tone(c.color ?? '#7F9CA8', c.T.wood); const white = tone('#F1F1EC', c.T.wood); return (
      <g>{box(c, [c.u, c.u + 0.008], [0.3, 0.97], [c.w, c.w + c.deep], s)}
        {box(c, [c.u + c.len * 0.3, c.u + c.len * 0.7], [0.64, 0.86], [c.w + 0.004, c.w + 0.03], white)}
        {box(c, [c.u + c.len * 0.28, c.u + c.len * 0.72], [0.86, 1], [c.w + 0.03, c.w + c.deep * 0.62], white, true)}
        {box(c, [c.u + c.len - 0.008, c.u + c.len], [0.3, 0.97], [c.w, c.w + c.deep], s)}</g>
    ); } },
  sink: { kind: 'floor', len: 0.12, deep: 0.06, w: 0, top: 0.72,
    draw: (c: DrawCtx) => { const white = tone(c.color ?? '#F1F1EC', c.T.wood); const p = c.r.P(c.u + c.len / 2, 0.66, c.w + 0.01); const k = c.r.s(c.w); return (
      <g>{box(c, [c.u + c.len * 0.38, c.u + c.len * 0.62], [0.78, 1], [c.w + 0.01, c.w + c.deep - 0.01], white)}{box(c, [c.u, c.u + c.len], [0.72, 0.79], [c.w, c.w + c.deep], white, true)}
        <path d={`M ${p.x} ${p.y + 22 * k} L ${p.x} ${p.y} Q ${p.x} ${p.y - 12 * k} ${p.x + 16 * k} ${p.y - 8 * k}`} stroke="#9AA3AD" strokeWidth={7 * k} fill="none" strokeLinecap="round" /></g>
    ); } },
  // tiered benches along a wall of a gym: on: 'bleachers', seat 0..4
  bleachers: { kind: 'floor', len: 0.5, deep: 0.18, w: 0, top: 0.84, seats: (c: SeatBox, i: number) => ({ u: c.u + 0.07 + (i % 5) * ((c.len - 0.14) / 4), w: c.w + c.deep + 0.01 }),
    draw: (c: DrawCtx) => { const s = tone(c.color ?? '#B98A56', c.T.wood); const d = c.deep / 3; return (
      <g>{shadow(c)}{box(c, [c.u, c.u + c.len], [0.64, 1], [c.w, c.w + d], s, true)}{box(c, [c.u, c.u + c.len], [0.76, 1], [c.w + d, c.w + 2 * d], s, true)}{box(c, [c.u, c.u + c.len], [0.88, 1], [c.w + 2 * d, c.w + c.deep], s, true)}</g>
    ); } },
  'bar-stool': { kind: 'floor', len: 0.045, deep: 0.04, top: 0.76, seats: (c: SeatBox) => ({ u: c.u + c.len / 2, w: c.w + c.deep / 2 + 0.01 }),
    draw: (c: DrawCtx) => { const s = tone(c.color ?? '#2B2B33', c.T.fabric); const m = tone('#8A8F99', c.T.wood); return (
      <g>{shadow(c)}{box(c, [c.u + c.len * 0.42, c.u + c.len * 0.58], [0.79, 1], [c.w + c.deep * 0.42, c.w + c.deep * 0.58], m)}{box(c, [c.u, c.u + c.len], [0.76, 0.79], [c.w, c.w + c.deep], s, true)}</g>
    ); } },
  // a car seat seen from the side, facing screen-right: on: 'driver'
  'car-seat': { kind: 'floor', len: 0.1, deep: 0.12, top: 0.84, seats: (c: SeatBox) => ({ u: c.u + c.len * 0.6, w: c.w + c.deep / 2 }),
    draw: (c: DrawCtx) => { const s = tone(c.color ?? '#3A3F4C', c.T.fabric); return (
      <g>{shadow(c)}{box(c, [c.u + 0.012, c.u + c.len], [0.84, 0.93], [c.w, c.w + c.deep], s, true)}{box(c, [c.u, c.u + 0.022], [0.52, 0.93], [c.w, c.w + c.deep], s, true)}{box(c, [c.u + 0.002, c.u + 0.02], [0.44, 0.52], [c.w + c.deep * 0.25, c.w + c.deep * 0.75], s, true)}</g>
    ); } },
  dashboard: { kind: 'floor', len: 0.1, deep: 0.3, top: 0.7,
    draw: (c: DrawCtx) => { const s = tone(c.color ?? '#23262E', c.T.wood); const p = c.r.P(c.u - 0.02, 0.68, c.w + c.deep * 0.3); const k = c.r.s(c.w + c.deep * 0.3); return (
      <g>{box(c, [c.u, c.u + c.len], [0.72, 1], [c.w, c.w + c.deep], s, true)}<ellipse cx={p.x} cy={p.y} rx={16 * k} ry={46 * k} fill="none" stroke="#14161B" strokeWidth={11 * k} /></g>
    ); } },
  // on the back wall
  hoop: { kind: 'wall', len: 0.12, deep: 0, draw: (c: DrawCtx) => { const { x0, x1 } = back(c); const y = backY(c.r, 0.16); const w = x1 - x0; const h = w * 0.66; return (
      <g><rect x={x0} y={y} width={w} height={h} rx={6} fill="#F4F2EC" stroke="#3A3A40" strokeWidth={6} /><rect x={x0 + w * 0.32} y={y + h * 0.38} width={w * 0.36} height={h * 0.42} fill="none" stroke="#E0573E" strokeWidth={6} />
        <ellipse cx={x0 + w / 2} cy={y + h + 6} rx={w * 0.26} ry={9} fill="none" stroke="#E0573E" strokeWidth={7} />
        <path d={`M ${x0 + w * 0.26} ${y + h + 8} L ${x0 + w * 0.36} ${y + h + 62} L ${x0 + w * 0.64} ${y + h + 62} L ${x0 + w * 0.74} ${y + h + 8} M ${x0 + w * 0.42} ${y + h + 12} L ${x0 + w * 0.46} ${y + h + 62} M ${x0 + w * 0.58} ${y + h + 12} L ${x0 + w * 0.54} ${y + h + 62}`} stroke="#FFFFFF" strokeWidth={3} fill="none" opacity={0.85} /></g>
    ); } },
  'court-lines': { kind: 'flat', len: 0.9, deep: 0.8, draw: (c: DrawCtx) => { const Q = (pts: [number, number][]) => pts.map(([u, w]) => { const p = c.r.P(u, 1, w); return `${p.x},${p.y}`; }).join(' '); return (
      <g fill="none" stroke="#FFFFFF" strokeWidth={5} opacity={0.75}><polygon points={Q([[0.05, 0.08], [0.95, 0.08], [0.95, 0.9], [0.05, 0.9]])} /><polygon points={Q([[0.38, 0.08], [0.62, 0.08], [0.62, 0.4], [0.38, 0.4]])} /><polyline points={Q([[0.05, 0.62], [0.95, 0.62]])} /></g>
    ); } },
  stairs: { kind: 'floor', len: 0.42, deep: 0.52, w: 0.08, top: 0.42, seats: (c: SeatBox, i: number) => ({ u: c.u + c.len * (0.32 + 0.36 * (i % 2)), w: c.w + c.deep * (0.4 + 0.25 * (i % 2)) }),
    draw: (c: DrawCtx) => {
      const s = tone(c.color, c.T.wood);
      const n = Math.max(3, Math.round(Number(c.opt.steps ?? 7)));
      const top = Number(c.opt.top ?? 0.42);
      const landing = c.opt.landing !== false;
      const hr = String(c.opt.handrail ?? 'both');
      const u0 = c.u; const u1 = c.u + c.len; const w0 = c.w; const w1 = c.w + c.deep;
      const railH = 0.22;
      const sides = hr === 'none' ? [] : hr === 'left' ? [u0 + 0.012] : hr === 'right' ? [u1 - 0.012] : [u0 + 0.012, u1 - 0.012];
      return (
        <g>
          {shadow(c)}
          {landing ? box(c, [u0 - 0.04, u1 + 0.04], [top, 1], [0, w0], s, true) : null}
          {Array.from({ length: n }, (_, i) => {
            const sw0 = w0 + (i / n) * c.deep;
            const sw1 = w0 + ((i + 1) / n) * c.deep;
            const vStep = top + (i / n) * (1 - top);
            const nL = c.r.P(u0, vStep, sw1);
            const nR = c.r.P(u1, vStep, sw1);
            return (
              <g key={`st${i}`}>
                {box(c, [u0, u1], [vStep, 1], [sw0, sw1], s, true)}
                <line x1={nL.x} y1={nL.y} x2={nR.x} y2={nR.y} stroke="#FFFFFF" strokeOpacity={0.22} strokeWidth={2.5} />
              </g>
            );
          })}
          {sides.map((su, si) => {
            const topR = c.r.P(su, top - railH, w0);
            const botR = c.r.P(su, 1 - railH, w1);
            const topB = c.r.P(su, top, w0);
            const botB = c.r.P(su, 1, w1);
            const kBot = c.r.s(w1);
            return (
              <g key={`hr${si}`}>
                {Array.from({ length: n }, (_, i) => {
                  if (i > 0 && i < n - 1 && i % 2 === 1) return null;
                  const wm = w0 + ((i + 0.5) / n) * c.deep;
                  const vStep = top + (i / n) * (1 - top);
                  const b = c.r.P(su, vStep, wm);
                  const tp = c.r.P(su, vStep - railH, wm);
                  return <line key={`b${i}`} x1={b.x} y1={b.y} x2={tp.x} y2={tp.y} stroke={c.T.metal} strokeWidth={Math.max(3, 3.8 * c.r.s(wm))} strokeLinecap="round" />;
                })}
                <line x1={topB.x} y1={topB.y} x2={topR.x} y2={topR.y} stroke={c.T.metal} strokeWidth={5} strokeLinecap="round" />
                <line x1={botB.x} y1={botB.y} x2={botR.x} y2={botR.y} stroke={c.T.metal} strokeWidth={Math.max(5, 6 * kBot)} strokeLinecap="round" />
                <line x1={topR.x} y1={topR.y} x2={botR.x} y2={botR.y} stroke={c.T.metal} strokeWidth={Math.max(6, 7.5 * kBot)} strokeLinecap="round" />
                <line x1={topR.x} y1={topR.y - 2} x2={botR.x} y2={botR.y - 2} stroke="#FFFFFF" strokeOpacity={0.22} strokeWidth={2} strokeLinecap="round" />
              </g>
            );
          })}
        </g>
      );
    } },
  pole: { kind: 'floor', len: 0.02, deep: 0.02, top: 0.02,
    draw: (c: DrawCtx) => {
      const a = c.r.P(c.u, 0.02, c.w);
      const b = c.r.P(c.u, 1, c.w);
      const sw = Math.max(5, 10 * c.r.s(c.w));
      return (
        <g>
          <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={c.color ?? '#C8D0DA'} strokeWidth={sw} strokeLinecap="round" />
          <line x1={a.x - sw * 0.22} y1={a.y} x2={b.x - sw * 0.22} y2={b.y} stroke="#FFFFFF" strokeOpacity={0.45} strokeWidth={Math.max(1.5, sw * 0.24)} strokeLinecap="round" />
        </g>
      );
    } },
  porthole: { kind: 'wall', len: 0.09, deep: 0,
    draw: (c: DrawCtx) => {
      const x = backX(c.r, c.u);
      const y = backY(c.r, 0.38);
      const isNight = c.T.veil >= 0.35;
      return (
        <g>
          <rect x={x} y={y - 70} width={92} height={132} rx={44} fill={isNight ? '#0B1633' : c.T.sky[1]} stroke="#A6B4C4" strokeWidth={12} />
          {isNight ? (
            <g>
              <circle cx={x + 62} cy={y - 26} r={13} fill="#EEF2FF" />
              <circle cx={x + 26} cy={y - 16} r={2.2} fill="#FFFFFF" opacity={0.8} />
              <circle cx={x + 38} cy={y + 8} r={1.8} fill="#DCE8FF" opacity={0.7} />
            </g>
          ) : (
            <g>
              <ellipse cx={x + 46} cy={y + 24} rx={34} ry={14} fill="#FFFFFF" opacity={0.72} />
              <polygon points={`${x + 12},${y + 44} ${x + 80},${y + 32} ${x + 80},${y + 52} ${x + 12},${y + 52}`} fill="#BCC8D6" opacity={0.65} />
            </g>
          )}
          <rect x={x + 10} y={y - 66} width={72} height={18} rx={8} fill="#DCE3EC" opacity={0.85} />
        </g>
      );
    } },
  'elev-doors': { kind: 'wall', len: 0.52, deep: 0,
    draw: (c: DrawCtx) => {
      const x0 = backX(c.r, c.u);
      const x1 = backX(c.r, c.u + c.len);
      const y0 = backY(c.r, 0.2);
      const y1 = backY(c.r, 1);
      const mid = (x0 + x1) / 2;
      const floorLbl = String(c.opt.floor ?? '04');
      return (
        <g>
          <rect x={x0 - 16} y={y0 - 16} width={x1 - x0 + 32} height={y1 - y0 + 16} fill="#3A404A" />
          <rect x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill="#B6C0CA" />
          <polygon points={`${x0 + 24},${y0} ${x0 + 78},${y0} ${x0 + 34},${y1} ${x0},${y1}`} fill="#FFFFFF" opacity={0.14} />
          <line x1={mid} y1={y0} x2={mid} y2={y1} stroke="#2B3038" strokeWidth={6} />
          <rect x={mid - 64} y={y0 - 68} width={128} height={44} rx={8} fill="#141820" stroke="#4D5562" strokeWidth={4} />
          <text x={mid} y={y0 - 38} textAnchor="middle" fontFamily="ui-monospace, monospace" fontWeight={700} fontSize={28} fill="#FF5A4A">{floorLbl}</text>
          {slotAt(mid, y0 - 46, c.slot)}
        </g>
      );
    } },
  'elev-panel': { kind: 'wall', len: 0.06, deep: 0,
    draw: (c: DrawCtx) => {
      const x = backX(c.r, c.u);
      const y = backY(c.r, 0.45);
      return (
        <g>
          <rect x={x} y={y} width={64} height={156} rx={8} fill="#2A303A" stroke="#7A8492" strokeWidth={4} />
          {[0, 1, 2, 3].map((r) =>
            [0, 1].map((col) => (
              <circle key={`${r}${col}`} cx={x + 20 + col * 24} cy={y + 28 + r * 30} r={7} fill={r === 1 && col === 0 ? '#FFE27A' : '#8A94A0'} />
            )),
          )}
        </g>
      );
    } },
  // --- Lot 6 illustrated pieces for street upgrades & 14 new Storytime environments ---
  crosswalk: { kind: 'flat', len: 0.2, deep: 0.3,
    draw: (c: DrawCtx) => (
      <g>
        {Array.from({ length: 5 }, (_, i) => {
          const w0 = c.w + i * (c.deep / 5) + 0.01;
          const w1 = w0 + c.deep / 9;
          return <polygon key={i} points={c.r.Q([[c.u, 1, w0], [c.u + c.len, 1, w0], [c.u + c.len, 1, w1], [c.u, 1, w1]])} fill="#F2EEE2" opacity={0.85} />;
        })}
      </g>
    ) },
  'traffic-light': { kind: 'floor', len: 0.03, deep: 0.03, top: 0.22,
    draw: (c: DrawCtx) => {
      const b = c.r.P(c.u, 1, c.w);
      const k = c.r.s(c.w);
      const top = b.y - 440 * k;
      const active = Math.floor(c.t / 70) % 3;
      return (
        <g>
          <line x1={b.x} y1={b.y} x2={b.x} y2={top} stroke="#2E343E" strokeWidth={9 * k} />
          <rect x={b.x - 18 * k} y={top - 96 * k} width={36 * k} height={102 * k} rx={8 * k} fill="#1E222A" stroke="#464E5C" strokeWidth={3 * k} />
          {['#FF4A4A', '#FFBE3D', '#3BE078'].map((col, idx) => (
            <circle key={col} cx={b.x} cy={top - (74 - idx * 28) * k} r={9 * k} fill={col} opacity={idx === active ? 1 : 0.25} />
          ))}
        </g>
      );
    } },
  'door-num': { kind: 'wall', len: 0.13, deep: 0,
    draw: (c: DrawCtx) => {
      const x = backX(c.r, c.u);
      const w = c.len * 1200;
      const y0 = backY(c.r, 0.24);
      const y1 = backY(c.r, 1);
      const h = y1 - y0;
      const s = tone(c.color, c.T.wood);
      const num = String(c.opt.num ?? '304');
      return (
        <g>
          <rect x={x - 10} y={y0 - 10} width={w + 20} height={h + 10} fill={c.T.trim} />
          <rect x={x} y={y0} width={w} height={h} fill={s.front} />
          <rect x={x + 16} y={y0 + 24} width={w - 32} height={h * 0.34} rx={3} fill="none" stroke={s.side} strokeWidth={4} />
          <rect x={x + 16} y={y0 + h * 0.56} width={w - 32} height={h * 0.34} rx={3} fill="none" stroke={s.side} strokeWidth={4} />
          <rect x={x + w * 0.24} y={y0 + 44} width={w * 0.52} height={34} rx={4} fill="#D4AF5A" stroke="#7A5E24" strokeWidth={2.5} />
          <text x={x + w * 0.5} y={y0 + 68} textAnchor="middle" fontFamily="ui-monospace, monospace" fontWeight={800} fontSize={22} fill="#2A1F0C">{num}</text>
          <circle cx={x + w * 0.5} cy={y0 + 104} r={5} fill="#2A2428" stroke="#D4AF5A" strokeWidth={2} />
          <circle cx={x + w - 18} cy={(y0 + y1) / 2 + 20} r={7} fill="#D8B66E" />
        </g>
      );
    } },
  sconce: { kind: 'wall', len: 0.04, deep: 0,
    draw: (c: DrawCtx) => {
      const x = backX(c.r, c.u);
      const y = backY(c.r, 0.34);
      return (
        <g>
          <rect x={x - 6} y={y + 10} width={12} height={24} rx={4} fill="#342830" />
          <path d={`M ${x - 18} ${y + 12} L ${x + 18} ${y + 12} L ${x + 12} ${y - 20} L ${x - 12} ${y - 20} Z`} fill="#FFE4A8" stroke="#8C6A3A" strokeWidth={2.5} />
          <Glow x={x} y={y - 2} r={175} o={c.T.lamps ? 0.55 : 0.2} />
        </g>
      );
    } },
  runner: { kind: 'flat', len: 0.32, deep: 0.9,
    draw: (c: DrawCtx) => {
      const col = c.color ?? '#8A2B3B';
      return (
        <g>
          <polygon points={c.r.Q([[c.u, 1, c.w], [c.u + c.len, 1, c.w], [c.u + c.len, 1, c.w + c.deep], [c.u, 1, c.w + c.deep]])} fill={col} />
          <polygon points={c.r.Q([[c.u + 0.025, 1, c.w], [c.u + c.len - 0.025, 1, c.w], [c.u + c.len - 0.025, 1, c.w + c.deep], [c.u + 0.025, 1, c.w + c.deep]])} fill="none" stroke="#E8C272" strokeOpacity={0.55} strokeWidth={4} />
        </g>
      );
    } },
  'metro-doors': { kind: 'wall', len: 0.32, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const y0 = backY(c.r, 0.16);
      const y1 = backY(c.r, 1);
      const mid = (x0 + x1) / 2;
      const w = x1 - x0;
      const col = c.color ?? '#D2DCE4';
      return (
        <g>
          <rect x={x0 - 10} y={y0 - 10} width={w + 20} height={y1 - y0 + 10} fill="#36404D" />
          <rect x={x0} y={y0} width={w} height={y1 - y0} fill={col} />
          <rect x={x0 + 24} y={y0 + 36} width={w / 2 - 42} height={(y1 - y0) * 0.44} rx={18} fill="#182234" stroke="#5A6674" strokeWidth={6} />
          <rect x={mid + 18} y={y0 + 36} width={w / 2 - 42} height={(y1 - y0) * 0.44} rx={18} fill="#182234" stroke="#5A6674" strokeWidth={6} />
          <line x1={mid} y1={y0} x2={mid} y2={y1} stroke="#232B36" strokeWidth={6} />
          <rect x={x0} y={y1 - 24} width={w} height={14} fill="#F2C14E" />
        </g>
      );
    } },
  'metro-map': { kind: 'wall', len: 0.24, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const y0 = backY(c.r, 0.2);
      const w = x1 - x0;
      const h = 110;
      return (
        <g>
          <rect x={x0} y={y0} width={w} height={h} rx={6} fill="#F8F9FA" stroke="#4A5666" strokeWidth={5} />
          <line x1={x0 + 20} y1={y0 + 36} x2={x1 - 20} y2={y0 + 36} stroke="#E0573E" strokeWidth={6} strokeLinecap="round" />
          <line x1={x0 + 20} y1={y0 + 72} x2={x1 - 20} y2={y0 + 72} stroke="#3B78C4" strokeWidth={6} strokeLinecap="round" />
          {[0.15, 0.38, 0.62, 0.85].map((k) => (
            <g key={k}>
              <circle cx={x0 + w * k} cy={y0 + 36} r={6} fill="#FFFFFF" stroke="#E0573E" strokeWidth={3} />
              <circle cx={x0 + w * k} cy={y0 + 72} r={6} fill="#FFFFFF" stroke="#3B78C4" strokeWidth={3} />
            </g>
          ))}
        </g>
      );
    } },
  'station-sign': { kind: 'wall', len: 0.22, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const y = backY(c.r, 0.14);
      const w = x1 - x0;
      const label = String(c.opt.label ?? 'MÉTRO');
      return (
        <g>
          <rect x={x0} y={y} width={w} height={54} rx={8} fill="#1E3C72" stroke="#FFFFFF" strokeWidth={4} />
          <text x={(x0 + x1) / 2} y={y + 36} textAnchor="middle" fontFamily="ui-sans-serif, system-ui, sans-serif" fontWeight={800} fontSize={24} letterSpacing={2} fill="#FFFFFF">{label}</text>
        </g>
      );
    } },
  'cinema-screen': { kind: 'wall', len: 0.72, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const y0 = backY(c.r, 0.08);
      const w = x1 - x0;
      const h = w * 0.44;
      const flicker = 0.88 + 0.12 * Math.sin(c.t * 0.35);
      return (
        <g>
          <rect x={x0 - 44} y={y0 - 20} width={52} height={h + 44} fill="#6E1423" />
          <rect x={x1 - 8} y={y0 - 20} width={52} height={h + 44} fill="#6E1423" />
          <rect x={x0 - 10} y={y0 - 10} width={w + 20} height={h + 20} fill="#0B0C10" />
          <rect x={x0} y={y0} width={w} height={h} fill={c.color ?? '#D8E4F2'} opacity={flicker} />
          <Glow x={(x0 + x1) / 2} y={y0 + h * 0.5} r={420} o={0.32 * flicker} />
          {slotAt((x0 + x1) / 2, y0 + h / 2, c.slot)}
        </g>
      );
    } },
  'flight-board': { kind: 'wall', len: 0.34, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const y = backY(c.r, 0.14);
      const w = x1 - x0;
      const h = 165;
      const rows = [
        { code: 'AF 402', gate: 'B12', col: '#5BE08A' },
        { code: 'LH 118', gate: 'A04', col: '#FFE27A' },
        { code: 'BA 309', gate: 'C08', col: '#FFE27A' },
        { code: 'KL 771', gate: 'B19', col: '#FF6B5A' },
      ];
      return (
        <g>
          <rect x={x0} y={y} width={w} height={h} rx={8} fill="#141822" stroke="#4F5A6E" strokeWidth={5} />
          <rect x={x0 + 12} y={y + 12} width={w - 24} height={24} rx={3} fill="#23304A" />
          <text x={x0 + 24} y={y + 30} fontFamily="ui-monospace, monospace" fontWeight={700} fontSize={16} fill="#9FC5F8">DEPARTURES / VOLS</text>
          {rows.map((row, i) => (
            <g key={row.code}>
              <text x={x0 + 24} y={y + 62 + i * 28} fontFamily="ui-monospace, monospace" fontWeight={700} fontSize={18} fill="#F4F6FA">{row.code}</text>
              <text x={x1 - 24} y={y + 62 + i * 28} textAnchor="end" fontFamily="ui-monospace, monospace" fontWeight={700} fontSize={18} fill={row.col}>{row.gate}</text>
            </g>
          ))}
        </g>
      );
    } },
  'runway-window': { kind: 'wall', len: 0.54, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const y0 = backY(c.r, 0.12);
      const y1 = backY(c.r, 0.72);
      const w = x1 - x0;
      const h = y1 - y0;
      return (
        <g>
          <rect x={x0} y={y0} width={w} height={h} fill={c.T.sky[1]} />
          <rect x={x0} y={y1 - h * 0.28} width={w} height={h * 0.28} fill="#6E7582" />
          {/* distant parked airplane silhouette on tarmac */}
          <g transform={`translate(${x0 + w * 0.56} ${y1 - h * 0.31})`}>
            <ellipse cx={0} cy={0} rx={78} ry={13} fill="#EEF2F6" />
            <polygon points="-58,-4 -82,-36 -66,-36 -38,-4" fill="#325D96" />
            <polygon points="-8,4 22,22 36,22 14,4" fill="#C8D2DE" />
          </g>
          <rect x={x0} y={y0} width={w} height={h} fill="none" stroke="#5D6878" strokeWidth={10} />
          {[0.33, 0.66].map((k) => <line key={k} x1={x0 + w * k} y1={y0} x2={x0 + w * k} y2={y1} stroke="#5D6878" strokeWidth={8} />)}
        </g>
      );
    } },
  pillar: { kind: 'floor', len: 0.09, deep: 0.09, top: 0.02,
    draw: (c: DrawCtx) => {
      const s = tone(c.color ?? '#7E848C', c.T.wood);
      const stripeA = c.r.P(c.u, 0.74, c.w + c.deep);
      const stripeB = c.r.P(c.u + c.len, 0.84, c.w + c.deep);
      return (
        <g>
          {shadow(c)}
          {box(c, [c.u, c.u + c.len], [0, 1], [c.w, c.w + c.deep], s)}
          <rect x={stripeA.x} y={stripeA.y} width={Math.max(8, stripeB.x - stripeA.x)} height={Math.max(12, stripeB.y - stripeA.y)} fill="#E5B93A" />
          <line x1={stripeA.x} y1={stripeA.y} x2={stripeB.x} y2={stripeB.y} stroke="#1E2024" strokeWidth={8} />
        </g>
      );
    } },
  'neon-tube': { kind: 'wall', len: 0.32, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const y = backY(c.r, 0.08);
      const col = c.color ?? '#DCEEFF';
      return (
        <g>
          <rect x={x0 - 8} y={y - 6} width={x1 - x0 + 16} height={18} rx={4} fill="#363C46" />
          <rect x={x0} y={y} width={x1 - x0} height={8} rx={4} fill={col} />
          <Glow x={(x0 + x1) / 2} y={y + 8} r={240} o={0.38} />
        </g>
      );
    } },
  'parking-lines': { kind: 'flat', len: 0.9, deep: 0.8,
    draw: (c: DrawCtx) => (
      <g fill="none" stroke="#EAE6D8" strokeWidth={5} opacity={0.62}>
        {[0.18, 0.48, 0.78].map((u) => {
          const a = c.r.P(u, 1, 0.08);
          const b = c.r.P(u, 1, 0.62);
          return <line key={u} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
        })}
        {(() => { const l = c.r.P(0.1, 1, 0.62); const r = c.r.P(0.9, 1, 0.62); return <line x1={l.x} y1={l.y} x2={r.x} y2={r.y} stroke="#E5B93A" strokeWidth={6} />; })()}
      </g>
    ) },
  'exit-sign': { kind: 'wall', len: 0.11, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const y = backY(c.r, 0.12);
      const w = x1 - x0;
      return (
        <g>
          <rect x={x0} y={y} width={w} height={36} rx={5} fill="#1E8C4A" stroke="#0E4A26" strokeWidth={3} />
          <text x={(x0 + x1) / 2} y={y + 25} textAnchor="middle" fontFamily="ui-sans-serif, system-ui, sans-serif" fontWeight={800} fontSize={18} fill="#FFFFFF">SORTIE</text>
          <Glow x={(x0 + x1) / 2} y={y + 18} r={90} o={0.28} />
        </g>
      );
    } },
  doormat: { kind: 'flat', len: 0.2, deep: 0.12,
    draw: (c: DrawCtx) => (
      <g>
        <polygon points={c.r.Q([[c.u, 1, c.w], [c.u + c.len, 1, c.w], [c.u + c.len, 1, c.w + c.deep], [c.u, 1, c.w + c.deep]])} fill={c.color ?? '#9C7248'} />
        <polygon points={c.r.Q([[c.u + 0.014, 1, c.w + 0.012], [c.u + c.len - 0.014, 1, c.w + 0.012], [c.u + c.len - 0.014, 1, c.w + c.deep - 0.012], [c.u + 0.014, 1, c.w + c.deep - 0.012]])} fill="none" stroke="#4A321C" strokeWidth={3} opacity={0.6} />
      </g>
    ) },
  intercom: { kind: 'wall', len: 0.04, deep: 0,
    draw: (c: DrawCtx) => {
      const x = backX(c.r, c.u);
      const y = backY(c.r, 0.48);
      return (
        <g>
          <rect x={x} y={y} width={42} height={74} rx={5} fill="#C6CCD4" stroke="#5A6472" strokeWidth={3} />
          <rect x={x + 8} y={y + 10} width={26} height={18} rx={2} fill="#2A303A" />
          {[0, 1, 2].map((i) => <circle key={i} cx={x + 21} cy={y + 40 + i * 11} r={3.5} fill={i === 1 ? '#5BE08A' : '#4A5260'} />)}
        </g>
      );
    } },
  washer: { kind: 'floor', len: 0.14, deep: 0.12, w: 0, top: 0.62,
    draw: (c: DrawCtx) => {
      const s = tone(c.color ?? '#E4E8EE', c.T.wood);
      const ctr = c.r.P(c.u + c.len * 0.5, 0.82, c.w + c.deep);
      const k = c.r.s(c.w + c.deep);
      const rot = (c.t * 9) % 360;
      return (
        <g>
          {shadow(c)}
          {box(c, [c.u, c.u + c.len], [0.62, 1], [c.w, c.w + c.deep], s, true)}
          <circle cx={ctr.x} cy={ctr.y} r={44 * k} fill="#5E6876" />
          <circle cx={ctr.x} cy={ctr.y} r={34 * k} fill="#253852" />
          <g transform={`rotate(${rot} ${ctr.x} ${ctr.y})`}>
            <path d={`M ${ctr.x - 24 * k} ${ctr.y} A ${24 * k} ${24 * k} 0 0 1 ${ctr.x + 24 * k} ${ctr.y}`} stroke="#82C6F4" strokeWidth={8 * k} fill="none" opacity={0.75} />
            <circle cx={ctr.x + 12 * k} cy={ctr.y - 10 * k} r={7 * k} fill="#E87A90" opacity={0.8} />
          </g>
        </g>
      );
    } },
  'pharmacy-cross': { kind: 'wall', len: 0.08, deep: 0,
    draw: (c: DrawCtx) => {
      const x = backX(c.r, c.u);
      const y = backY(c.r, 0.18);
      return (
        <g>
          <rect x={x + 26} y={y} width={32} height={84} rx={6} fill="#2ECC71" stroke="#FFFFFF" strokeWidth={4} />
          <rect x={x} y={y + 26} width={84} height={32} rx={6} fill="#2ECC71" stroke="#FFFFFF" strokeWidth={4} />
          <Glow x={x + 42} y={y + 42} r={130} o={0.35} />
        </g>
      );
    } },
  pine: { kind: 'floor', len: 0.08, deep: 0.08, top: 0.2,
    draw: (c: DrawCtx) => {
      const b = c.r.P(c.u, 1, c.w);
      const k = c.r.s(c.w);
      const col = c.color ?? (c.T.lamps ? '#1A342B' : '#2C5E3E');
      const hi = tone(col, c.T.wood).top;
      return (
        <g>
          <ellipse cx={b.x} cy={b.y} rx={62 * k} ry={13 * k} fill="#000" opacity={0.28} />
          <rect x={b.x - 14 * k} y={b.y - 120 * k} width={28 * k} height={120 * k} fill="#4D3526" />
          <polygon points={`${b.x},${b.y - 520 * k} ${b.x - 95 * k},${b.y - 290 * k} ${b.x + 95 * k},${b.y - 290 * k}`} fill={hi} />
          <polygon points={`${b.x},${b.y - 420 * k} ${b.x - 120 * k},${b.y - 180 * k} ${b.x + 120 * k},${b.y - 180 * k}`} fill={col} />
          <polygon points={`${b.x},${b.y - 310 * k} ${b.x - 140 * k},${b.y - 90 * k} ${b.x + 140 * k},${b.y - 90 * k}`} fill={tone(col, c.T.wood).side} />
        </g>
      );
    } },
  rock: { kind: 'floor', len: 0.1, deep: 0.06, top: 0.84,
    draw: (c: DrawCtx) => {
      const b = c.r.P(c.u, 1, c.w);
      const k = c.r.s(c.w);
      const col = c.color ?? '#8F7D6A';
      return (
        <g>
          <ellipse cx={b.x} cy={b.y} rx={76 * k} ry={15 * k} fill="#000" opacity={0.22} />
          <polygon points={`${b.x - 74 * k},${b.y} ${b.x - 52 * k},${b.y - 68 * k} ${b.x + 6 * k},${b.y - 92 * k} ${b.x + 66 * k},${b.y - 54 * k} ${b.x + 78 * k},${b.y}`} fill={col} />
          <polygon points={`${b.x + 6 * k},${b.y - 92 * k} ${b.x + 66 * k},${b.y - 54 * k} ${b.x + 78 * k},${b.y} ${b.x + 18 * k},${b.y}`} fill="#000" opacity={0.18} />
        </g>
      );
    } },
  ocean: { kind: 'flat', len: 1.8, deep: 0.26,
    draw: (c: DrawCtx) => {
      const sway = Math.sin(c.t * 0.08) * 0.012;
      const col = c.color ?? (c.T.lamps ? '#14385C' : '#248CC4');
      return (
        <g>
          <polygon points={c.r.Q([[c.u, 1, c.w], [c.u + c.len, 1, c.w], [c.u + c.len, 1, c.w + c.deep + sway], [c.u, 1, c.w + c.deep + sway]])} fill={col} />
          <polygon points={c.r.Q([[c.u, 1, c.w + c.deep - 0.02 + sway], [c.u + c.len, 1, c.w + c.deep - 0.02 + sway], [c.u + c.len, 1, c.w + c.deep + 0.015 + sway], [c.u, 1, c.w + c.deep + 0.015 + sway]])} fill="#FFFFFF" opacity={0.72} />
        </g>
      );
    } },
  parasol: { kind: 'floor', len: 0.14, deep: 0.1, top: 0.42,
    draw: (c: DrawCtx) => {
      const b = c.r.P(c.u, 1, c.w);
      const k = c.r.s(c.w);
      const topY = b.y - 310 * k;
      const col = c.color ?? '#E0573E';
      return (
        <g>
          <ellipse cx={b.x + 28 * k} cy={b.y + 4} rx={120 * k} ry={22 * k} fill="#000" opacity={0.22} />
          <line x1={b.x} y1={b.y} x2={b.x} y2={topY} stroke="#D8C4A0" strokeWidth={8 * k} />
          <path d={`M ${b.x - 145 * k} ${topY + 46 * k} Q ${b.x} ${topY - 42 * k} ${b.x + 145 * k} ${topY + 46 * k} Z`} fill={col} />
          <path d={`M ${b.x - 54 * k} ${topY + 46 * k} Q ${b.x} ${topY - 38 * k} ${b.x + 54 * k} ${topY + 46 * k} Z`} fill="#FFF8EC" />
        </g>
      );
    } },
  palm: { kind: 'floor', len: 0.08, deep: 0.08, top: 0.2,
    draw: (c: DrawCtx) => {
      const b = c.r.P(c.u, 1, c.w);
      const k = c.r.s(c.w);
      const tx = b.x + 36 * k;
      const ty = b.y - 430 * k;
      const sway = Math.sin(c.t * 0.05) * 6 * k;
      return (
        <g>
          <ellipse cx={b.x} cy={b.y} rx={58 * k} ry={12 * k} fill="#000" opacity={0.22} />
          <path d={`M ${b.x} ${b.y} Q ${b.x - 24 * k} ${b.y - 210 * k} ${tx} ${ty}`} stroke="#8E6744" strokeWidth={24 * k} fill="none" strokeLinecap="round" />
          {[[-130, -35], [-95, 30], [10, -70], [110, -25], [130, 38]].map(([dx, dy], i) => (
            <path key={i} d={`M ${tx} ${ty} Q ${tx + dx! * 0.55 * k} ${ty + (dy! - 50) * k} ${tx + dx! * k + sway} ${ty + dy! * k} Q ${tx + dx! * 0.5 * k} ${ty + (dy! - 12) * k} ${tx} ${ty} Z`} fill={i % 2 ? '#3C8C4E' : '#4FA65D'} />
          ))}
        </g>
      );
    } },
  lounger: { kind: 'floor', len: 0.2, deep: 0.08, top: 0.86, seats: (c: SeatBox) => ({ u: c.u + c.len * 0.45, w: c.w + c.deep * 0.5 }),
    draw: (c: DrawCtx) => {
      const s = tone(c.color ?? '#58A8D8', c.T.fabric);
      return (
        <g>
          {shadow(c)}
          {legs(c, 0.88, 0.015)}
          {box(c, [c.u, c.u + c.len], [0.85, 0.89], [c.w, c.w + c.deep], s, true)}
          {box(c, [c.u, c.u + 0.04], [0.72, 0.86], [c.w, c.w + c.deep], s, true)}
        </g>
      );
    } },
  mesa: { kind: 'wall', len: 1.6, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const yb = backY(c.r, 1);
      const w = x1 - x0;
      const col = c.color ?? '#C46D42';
      const dark = tone(col, c.T.wood).side;
      return (
        <g>
          <polygon points={`${x0},${yb} ${x0 + w * 0.08},${yb - 210} ${x0 + w * 0.28},${yb - 210} ${x0 + w * 0.36},${yb}`} fill={dark} />
          <polygon points={`${x0 + w * 0.48},${yb} ${x0 + w * 0.58},${yb - 270} ${x0 + w * 0.82},${yb - 270} ${x0 + w * 0.92},${yb}`} fill={col} />
          <polygon points={`${x0 + w * 0.25},${yb} ${x0 + w * 0.4},${yb - 130} ${x0 + w * 0.56},${yb}`} fill={dark} opacity={0.8} />
        </g>
      );
    } },
  cactus: { kind: 'floor', len: 0.04, deep: 0.04, top: 0.45,
    draw: (c: DrawCtx) => {
      const b = c.r.P(c.u, 1, c.w);
      const k = c.r.s(c.w);
      const col = c.color ?? '#4B7D42';
      return (
        <g>
          <ellipse cx={b.x} cy={b.y} rx={36 * k} ry={8 * k} fill="#000" opacity={0.22} />
          <path d={`M ${b.x} ${b.y} L ${b.x} ${b.y - 230 * k}`} stroke={col} strokeWidth={28 * k} strokeLinecap="round" />
          <path d={`M ${b.x} ${b.y - 115 * k} L ${b.x - 42 * k} ${b.y - 115 * k} L ${b.x - 42 * k} ${b.y - 175 * k}`} stroke={col} strokeWidth={20 * k} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d={`M ${b.x} ${b.y - 145 * k} L ${b.x + 42 * k} ${b.y - 145 * k} L ${b.x + 42 * k} ${b.y - 195 * k}`} stroke={col} strokeWidth={20 * k} fill="none" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      );
    } },
  'gas-pump': { kind: 'floor', len: 0.09, deep: 0.07, top: 0.52,
    draw: (c: DrawCtx) => {
      const s = tone(c.color ?? '#D94336', c.T.fabric);
      const scA = c.r.P(c.u + 0.015, 0.58, c.w + c.deep);
      const scB = c.r.P(c.u + c.len - 0.015, 0.72, c.w + c.deep);
      return (
        <g>
          {shadow(c)}
          {box(c, [c.u, c.u + c.len], [0.52, 1], [c.w, c.w + c.deep], s, true)}
          <rect x={scA.x} y={scA.y} width={Math.max(12, scB.x - scA.x)} height={Math.max(16, scB.y - scA.y)} rx={3} fill="#18202B" />
          <rect x={scA.x + 4} y={scA.y + 4} width={Math.max(6, scB.x - scA.x - 8)} height={Math.max(8, (scB.y - scA.y) * 0.4)} fill="#5BE08A" opacity={0.85} />
          <path d={`M ${scB.x + 4} ${scA.y + 18} Q ${scB.x + 34} ${scB.y + 40} ${scB.x + 8} ${scB.y + 84}`} stroke="#1A1D24" strokeWidth={7} fill="none" strokeLinecap="round" />
        </g>
      );
    } },
  canopy: { kind: 'wall', len: 1.2, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const y = backY(c.r, 0.06);
      const w = x1 - x0;
      const accent = c.color ?? '#E84A3C';
      return (
        <g>
          <rect x={x0} y={y} width={w} height={68} rx={4} fill="#EEF2F6" stroke="#8C96A4" strokeWidth={4} />
          <rect x={x0} y={y + 46} width={w} height={18} fill={accent} />
          <Glow x={(x0 + x1) / 2} y={y + 68} r={340} o={c.T.lamps ? 0.45 : 0.14} />
        </g>
      );
    } },
  'pool-water': { kind: 'flat', len: 0.72, deep: 0.42,
    draw: (c: DrawCtx) => {
      const sh = Math.sin(c.t * 0.1) * 0.015;
      return (
        <g>
          <polygon points={c.r.Q([[c.u - 0.02, 1, c.w - 0.02], [c.u + c.len + 0.02, 1, c.w - 0.02], [c.u + c.len + 0.02, 1, c.w + c.deep + 0.02], [c.u - 0.02, 1, c.w + c.deep + 0.02]])} fill="#E6E0D2" />
          <polygon points={c.r.Q([[c.u, 1, c.w], [c.u + c.len, 1, c.w], [c.u + c.len, 1, c.w + c.deep], [c.u, 1, c.w + c.deep]])} fill={c.color ?? '#36B8DF'} />
          {[0.22, 0.5, 0.78].map((f, i) => {
            const a = c.r.P(c.u + 0.08 + sh * (i % 2 ? -1 : 1), 1, c.w + c.deep * f);
            const b = c.r.P(c.u + c.len - 0.08 + sh * (i % 2 ? -1 : 1), 1, c.w + c.deep * f);
            return <line key={f} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#BDF0FF" strokeWidth={5} strokeLinecap="round" strokeDasharray="36 28" opacity={0.62} />;
          })}
        </g>
      );
    } },
  bathtub: { kind: 'floor', len: 0.42, deep: 0.2, top: 0.62,
    draw: (c: DrawCtx) => {
      const w = solid('#F6F4EF', '#E7E3DA', '#D4CFC4');
      const cur = tone(c.color ?? '#87C2BE', c.T.fabric);
      const b0 = c.r.P(c.u, 0.2, c.w);
      const b1 = c.r.P(c.u + c.len, 0.2, c.w);
      const t0 = c.r.P(c.u, 0.62, c.w);
      const t1 = c.r.P(c.u + c.len, 0.62, c.w);
      return (
        <g>
          {shadow(c)}
          <line x1={b0.x} y1={b0.y} x2={b1.x} y2={b1.y} stroke="#B8C2CC" strokeWidth={5} />
          <path d={`M ${b0.x} ${b0.y} L ${b0.x + (b1.x - b0.x) * 0.34} ${b0.y} L ${t0.x + (t1.x - t0.x) * 0.3} ${t0.y + 12} L ${t0.x} ${t0.y + 12} Z`} fill={cur.front} stroke="#231D1A" strokeWidth={2.5} opacity={0.92} />
          <path d={`M ${b1.x - 24} ${b1.y + 30} L ${b1.x - 42} ${b1.y + 42}`} stroke="#AEB8C4" strokeWidth={5} strokeLinecap="round" />
          {box(c, [c.u, c.u + c.len], [0.62, 1], [c.w, c.w + c.deep], w, true)}
          {box(c, [c.u + 0.02, c.u + c.len - 0.02], [0.63, 0.66], [c.w + 0.02, c.w + c.deep - 0.02], solid('#C7E5EE', '#A7D3E0', '#8EC0D0'), false)}
        </g>
      );
    } },
  'closet-rail': { kind: 'wall', len: 0.76, deep: 0,
    draw: (c: DrawCtx) => {
      const { x0, x1 } = back(c);
      const yShelf = backY(c.r, 0.24);
      const yRod = backY(c.r, 0.34);
      const w = x1 - x0;
      const clothes = ['#4A7FB5', '#D96B52', '#528A62', '#8C5B8E', '#E2B448', '#44586E', '#C95B72'];
      const n = 7;
      return (
        <g>
          {/* Upper wooden closet shelf + storage boxes */}
          <rect x={x0} y={yShelf} width={w} height={16} rx={3} fill={c.T.wood.front} stroke={c.T.wood.side} strokeWidth={3} />
          <rect x={x0 + w * 0.08} y={yShelf - 68} width={w * 0.24} height={68} rx={5} fill="#D8C8AE" stroke="#8C7A60" strokeWidth={3} />
          <rect x={x0 + w * 0.64} y={yShelf - 58} width={w * 0.26} height={58} rx={5} fill="#6E8296" stroke="#3E5062" strokeWidth={3} />
          {/* Metal hanging rod */}
          <line x1={x0 + 8} y1={yRod} x2={x1 - 8} y2={yRod} stroke="#B8C2CC" strokeWidth={9} strokeLinecap="round" />
          {/* Hanging jackets/shirts on hangers */}
          {Array.from({ length: n }, (_, i) => {
            const cx = x0 + ((i + 0.5) * w) / n;
            const gw = (w / n) * 0.78;
            const gh = 185 + (i % 3) * 28;
            return (
              <g key={i}>
                <path d={`M ${cx} ${yRod} L ${cx - gw * 0.42} ${yRod + 26} L ${cx + gw * 0.42} ${yRod + 26} Z`} fill="none" stroke="#8E7252" strokeWidth={3.5} />
                <rect x={cx - gw / 2} y={yRod + 24} width={gw} height={gh} rx={10} fill={clothes[i % clothes.length]} stroke="#241E28" strokeOpacity={0.35} strokeWidth={2.5} />
              </g>
            );
          })}
        </g>
      );
    } },
});
Object.assign(PLACES, {
  bathroom: { mood: 'day', floor: 'tiles', wallStyle: 'tiles', palette: { wall: '#CFE0E4', side: '#B8CDD3', floor: '#9FB2B8' }, lights: [{ u: 0.3, w: 0.3 }, { u: 0.7, w: 0.3 }],
    pieces: [{ p: 'mirror', at: { u: 0.05 }, len: 0.12 }, { p: 'mirror', at: { u: 0.22 }, len: 0.12 }, { p: 'sink', id: 'sink1', at: { u: 0.05, w: 0 } }, { p: 'sink', id: 'sink2', at: { u: 0.22, w: 0 } },
      { p: 'stall', id: 'stall1', at: { u: 0.44, w: 0 } }, { p: 'stall', id: 'stall2', at: { u: 0.62, w: 0 } }, { p: 'stall', id: 'stall3', at: { u: 0.8, w: 0 } }, { p: 'bin', at: { u: 0.36, w: 0.12 } }],
    front: [{ p: 'door', at: { u: 0.45 } }, { p: 'mirror', at: { u: 0.12 } }], leftWall: [{ p: 'door', at: { u: 0.4 } }], rightWall: [{ p: 'window', at: { u: 0.4 }, len: 0.2, opt: { curtains: false } }] },
  gym: { mood: 'day', floor: 'boards', wallStyle: 'panels', palette: { wall: '#DDD6C4', side: '#C9C1AE', floor: '#C89A5C', floorLine: '#B5874C' }, lights: [{ u: 0.3, w: 0.3 }, { u: 0.7, w: 0.3 }],
    pieces: [{ p: 'court-lines', at: { u: 0.05, w: 0.08 } }, { p: 'hoop', at: { u: 0.44 } }, { p: 'window', at: { u: 0.74 }, len: 0.18, opt: { curtains: false } }, { p: 'bleachers', id: 'bleachers', at: { u: 0.02, w: 0 }, len: 0.36 }, { p: 'bench', id: 'bench', at: { u: 0.72, w: 0.14 }, len: 0.2 }],
    front: [{ p: 'door', at: { u: 0.2 } }, { p: 'hoop', at: { u: 0.5 } }, { p: 'pinboard', at: { u: 0.74 } }], leftWall: [{ p: 'door', at: { u: 0.45 } }], rightWall: [{ p: 'window', at: { u: 0.3 }, len: 0.3, opt: { curtains: false } }] },
  bar: { mood: 'dusk', floor: 'boards', wallStyle: 'brick', palette: { wall: '#4A3440', side: '#3C2A34', floor: '#5A4033' }, lights: [{ u: 0.3, w: 0.2 }, { u: 0.62, w: 0.2 }],
    pieces: [{ p: 'wall-shelf', at: { u: 0.1 }, opt: { bottles: true } }, { p: 'wall-shelf', at: { u: 0.34 }, opt: { bottles: true } }, { p: 'wall-shelf', at: { u: 0.58 }, opt: { bottles: true } }, { p: 'counter', id: 'bar', at: { u: 0.06, w: 0.08 }, len: 0.66 },
      { p: 'bar-stool', id: 's1', at: { u: 0.16, w: 0.24 } }, { p: 'bar-stool', id: 's2', at: { u: 0.34, w: 0.24 } }, { p: 'bar-stool', id: 's3', at: { u: 0.52, w: 0.24 } }, { p: 'table', id: 't1', at: { u: 0.74, w: 0.44 }, len: 0.18, deep: 0.1 }, { p: 'plant', at: { u: 0.92, w: 0.14 } }],
    front: [{ p: 'door', at: { u: 0.2 } }, { p: 'window', at: { u: 0.55 }, len: 0.3 }], leftWall: [{ p: 'frame', at: { u: 0.3 }, opt: { art: 1 } }, { p: 'frame', at: { u: 0.6 }, opt: { art: 2 } }], rightWall: [{ p: 'door', at: { u: 0.5 } }] },
  // the inside of a car seen from the passenger side: the driver faces screen-right
  car: { mood: 'day', floor: 'tiles', palette: { wall: '#3A4150', side: '#2E3440', floor: '#23262E', ceiling: '#2A2E38', floorLine: '#23262E' }, lights: [],
    pieces: [{ p: 'window', at: { u: 0.1 }, len: 0.3, opt: { curtains: false } }, { p: 'window', at: { u: 0.5 }, len: 0.3, opt: { curtains: false } }, { p: 'car-seat', id: 'back', at: { u: 0.2, w: 0.3 } }, { p: 'car-seat', id: 'driver', at: { u: 0.52, w: 0.3 } }, { p: 'dashboard', at: { u: 0.8, w: 0.18 } }],
    front: [{ p: 'window', at: { u: 0.1 }, len: 0.3, opt: { curtains: false } }, { p: 'window', at: { u: 0.5 }, len: 0.3, opt: { curtains: false } }], leftWall: [{ p: 'window', at: { u: 0.25 }, len: 0.5, opt: { curtains: false } }], rightWall: [{ p: 'window', at: { u: 0.25 }, len: 0.5, opt: { curtains: false } }] },
  stairwell: { mood: 'day', floor: 'tiles', wallStyle: 'concrete', palette: { wall: '#DDD8CE', side: '#C6C0B4', ceiling: '#F2EFE9', floor: '#A8A298', floorLine: '#8F897F', trim: '#5A554E', wood: solid('#C89866', '#AA7B4C', '#845D36'), metal: '#5D646E' }, lights: [{ u: 0.5, w: 0.32 }],
    pieces: [{ p: 'door', at: { u: 0.08 }, len: 0.13 }, { p: 'window', at: { u: 0.64 }, len: 0.22, opt: { curtains: false } }, { p: 'alarm', at: { u: 0.9 } }, { p: 'stairs', id: 'stairs', at: { u: 0.24, w: 0.08 }, len: 0.42, deep: 0.52, opt: { steps: 7, handrail: 'both', landing: true } }, { p: 'plant', at: { u: 0.84, w: 0.22 } }],
    front: [{ p: 'door', at: { u: 0.44 } }, { p: 'window', at: { u: 0.12 }, len: 0.2, opt: { curtains: false } }, { p: 'clock', at: { u: 0.78 } }], leftWall: [{ p: 'door', at: { u: 0.2 } }, { p: 'frame', at: { u: 0.62 }, opt: { art: 1 } }], rightWall: [{ p: 'window', at: { u: 0.34 }, len: 0.26, opt: { curtains: false } }, { p: 'alarm', at: { u: 0.74 } }] },
  // --- Lot 3 Storytime rooms: bus, supermarket, courtroom, airplane, elevator ---
  bus: { mood: 'day', floor: 'tiles', wallStyle: 'panels', palette: { wall: '#C9D3DC', side: '#B3C0CC', ceiling: '#E6ECF2', floor: '#4A515E', floorLine: '#3B414D', trim: '#2E3642', fabric: solid('#3E6EA8', '#2E588A', '#22446E'), metal: '#AEB6C2' }, lights: [{ u: 0.32, w: 0.3 }, { u: 0.68, w: 0.3 }],
    pieces: [
      { p: 'window', at: { u: 0.04 }, len: 0.28, opt: { curtains: false } },
      { p: 'window', at: { u: 0.36 }, len: 0.28, opt: { curtains: false } },
      { p: 'window', at: { u: 0.68 }, len: 0.28, opt: { curtains: false } },
      { p: 'chair', id: 's1', at: { u: 0.12, w: 0.24 }, len: 0.14, deep: 0.08, color: '#2E588A' },
      { p: 'chair', id: 's2', at: { u: 0.3, w: 0.24 }, len: 0.14, deep: 0.08, color: '#2E588A' },
      { p: 'chair', id: 's3', at: { u: 0.56, w: 0.24 }, len: 0.14, deep: 0.08, color: '#2E588A' },
      { p: 'chair', id: 's4', at: { u: 0.74, w: 0.24 }, len: 0.14, deep: 0.08, color: '#2E588A' },
      { p: 'chair', id: 's5', at: { u: 0.16, w: 0.48 }, len: 0.14, deep: 0.08, color: '#2E588A' },
      { p: 'chair', id: 's6', at: { u: 0.7, w: 0.48 }, len: 0.14, deep: 0.08, color: '#2E588A' },
      { p: 'pole', id: 'pole1', at: { u: 0.46, w: 0.28 } },
      { p: 'pole', id: 'pole2', at: { u: 0.54, w: 0.52 } },
    ],
    front: [{ p: 'window', at: { u: 0.14 }, len: 0.72, opt: { curtains: false } }, { p: 'dashboard', at: { u: 0.18, w: 0.06 }, len: 0.64 }],
    leftWall: [{ p: 'window', at: { u: 0.1 }, len: 0.36, opt: { curtains: false } }, { p: 'window', at: { u: 0.54 }, len: 0.36, opt: { curtains: false } }],
    rightWall: [{ p: 'window', at: { u: 0.1 }, len: 0.36, opt: { curtains: false } }, { p: 'window', at: { u: 0.54 }, len: 0.36, opt: { curtains: false } }] },
  supermarket: { mood: 'day', floor: 'tiles', wallStyle: 'panels', palette: { wall: '#EEF2F5', side: '#DCE3E9', ceiling: '#FFFFFF', floor: '#D4D9DE', floorLine: '#B8C0C8', trim: '#3D7A5E', wood: solid('#E6B97A', '#CF9E5E', '#AC7E42'), metal: '#9AA4B0' }, lights: [{ u: 0.28, w: 0.28 }, { u: 0.72, w: 0.28 }],
    pieces: [
      { p: 'shelf', id: 'aisle1', at: { u: 0.04, w: 0 }, len: 0.26 },
      { p: 'shelf', id: 'aisle2', at: { u: 0.34, w: 0 }, len: 0.26 },
      { p: 'fridge', id: 'freezer', at: { u: 0.66, w: 0 }, len: 0.28, color: '#D7EDF5', opt: { glass: true } },
      { p: 'counter', id: 'checkout', at: { u: 0.58, w: 0.44 }, len: 0.36, color: '#3D7A5E', opt: { belt: true } },
    ],
    front: [{ p: 'window', at: { u: 0.08 }, len: 0.42, opt: { curtains: false } }, { p: 'door', at: { u: 0.62 } }],
    leftWall: [{ p: 'shelf', at: { u: 0.1, w: 0 }, len: 0.34 }, { p: 'shelf', at: { u: 0.52, w: 0 }, len: 0.34 }],
    rightWall: [{ p: 'fridge', at: { u: 0.14, w: 0 }, len: 0.34, color: '#D7EDF5', opt: { glass: true } }, { p: 'fridge', at: { u: 0.54, w: 0 }, len: 0.34, color: '#D7EDF5', opt: { glass: true } }] },
  courtroom: { mood: 'dusk', floor: 'boards', wallStyle: 'wainscot', palette: { wall: '#CBB89D', side: '#B39F84', ceiling: '#EFE5D6', floor: '#7D5C43', floorLine: '#634732', trim: '#4F3624', wood: solid('#9B6A42', '#7D5130', '#5C3A20') }, lights: [{ u: 0.32, w: 0.3 }, { u: 0.68, w: 0.3 }],
    pieces: [
      { p: 'frame', at: { u: 0.45 }, len: 0.1, opt: { art: 1 } },
      { p: 'window', at: { u: 0.08 }, len: 0.18 },
      { p: 'window', at: { u: 0.74 }, len: 0.18 },
      { p: 'counter', id: 'judge', at: { u: 0.28, w: 0.06 }, len: 0.44, deep: 0.12, color: '#6E4528', opt: { judge: true } },
      { p: 'table', id: 'defense', at: { u: 0.14, w: 0.44 }, len: 0.24, deep: 0.12, color: '#7D5130' },
      { p: 'table', id: 'prosecution', at: { u: 0.62, w: 0.44 }, len: 0.24, deep: 0.12, color: '#7D5130' },
    ],
    front: [{ p: 'door', at: { u: 0.44 } }, { p: 'bench', id: 'gallery1', at: { u: 0.14, w: 0.34 }, len: 0.26 }, { p: 'bench', id: 'gallery2', at: { u: 0.6, w: 0.34 }, len: 0.26 }],
    leftWall: [{ p: 'window', at: { u: 0.2 }, len: 0.22 }, { p: 'window', at: { u: 0.58 }, len: 0.22 }],
    rightWall: [{ p: 'window', at: { u: 0.2 }, len: 0.22 }, { p: 'window', at: { u: 0.58 }, len: 0.22 }] },
  airplane: { mood: 'day', floor: 'tiles', wallStyle: 'panels', palette: { wall: '#DCE4EC', side: '#C8D3DF', ceiling: '#EEF3F8', floor: '#3A4B66', floorLine: '#2E3D54', trim: '#283549', fabric: solid('#385B8E', '#2B4975', '#1F375B') }, lights: [{ u: 0.5, w: 0.25 }, { u: 0.5, w: 0.58 }],
    pieces: [
      { p: 'porthole', at: { u: 0.12 } },
      { p: 'porthole', at: { u: 0.46 } },
      { p: 'porthole', at: { u: 0.8 } },
      { p: 'chair', id: 's1', at: { u: 0.16, w: 0.28 }, len: 0.13, deep: 0.08, color: '#2B4975' },
      { p: 'chair', id: 's2', at: { u: 0.31, w: 0.28 }, len: 0.13, deep: 0.08, color: '#2B4975' },
      { p: 'chair', id: 's3', at: { u: 0.56, w: 0.28 }, len: 0.13, deep: 0.08, color: '#2B4975' },
      { p: 'chair', id: 's4', at: { u: 0.71, w: 0.28 }, len: 0.13, deep: 0.08, color: '#2B4975' },
    ],
    front: [{ p: 'door', at: { u: 0.44 }, color: '#B8C4D0' }],
    leftWall: [{ p: 'window', at: { u: 0.2 }, len: 0.16, opt: { curtains: false } }, { p: 'window', at: { u: 0.56 }, len: 0.16, opt: { curtains: false } }],
    rightWall: [{ p: 'window', at: { u: 0.2 }, len: 0.16, opt: { curtains: false } }, { p: 'window', at: { u: 0.56 }, len: 0.16, opt: { curtains: false } }] },
  elevator: { mood: 'dusk', floor: 'tiles', wallStyle: 'panels', palette: { wall: '#8F9AA6', side: '#7A8592', ceiling: '#C4CCD4', floor: '#484E57', floorLine: '#383D45', trim: '#2E343D', metal: '#BAC2CC' }, lights: [{ u: 0.5, w: 0.35 }],
    pieces: [
      { p: 'elev-doors', id: 'doors', at: { u: 0.24 }, len: 0.52 },
      { p: 'elev-panel', id: 'panel', at: { u: 0.8 } },
    ],
    front: [{ p: 'mirror', at: { u: 0.34 }, len: 0.32 }],
    leftWall: [{ p: 'mirror', at: { u: 0.3 }, len: 0.4 }],
    rightWall: [{ p: 'mirror', at: { u: 0.3 }, len: 0.4 }] },
  // --- Lot 6 Storytime rooms: 9 interiors + 5 outdoors ---
  hotel: { mood: 'dusk', floor: 'boards', wallStyle: 'stripes', palette: { wall: '#5D445A', side: '#4A3448', ceiling: '#2A1E2B', floor: '#5A3E36', floorLine: '#422C26', trim: '#32222A', wood: solid('#9B6C4E', '#7D543B', '#5A3A28'), fabric: solid('#C75B62', '#A6464D', '#7E3238'), curtain: '#7D3B4D' }, lights: [{ u: 0.5, w: 0.3 }],
    pieces: [
      { p: 'window', at: { u: 0.62 }, len: 0.24 },
      { p: 'frame', at: { u: 0.22 }, len: 0.14, opt: { art: 0 } },
      { p: 'sconce', at: { u: 0.12 } },
      { p: 'sconce', at: { u: 0.52 } },
      { p: 'rug', at: { u: 0.38, w: 0.46 }, color: '#6E2F42' },
      { p: 'bed', id: 'bed', at: { u: 0.14, w: 0 }, len: 0.36 },
      { p: 'nightstand', id: 'ns1', at: { u: 0.04, w: 0 } },
      { p: 'nightstand', id: 'ns2', at: { u: 0.51, w: 0 } },
    ],
    front: [{ p: 'door-num', at: { u: 0.18 }, opt: { num: '408' } }, { p: 'tv', at: { u: 0.48 }, len: 0.26 }, { p: 'mirror', at: { u: 0.8 }, len: 0.12 }],
    leftWall: [{ p: 'frame', at: { u: 0.32 }, opt: { art: 1 } }, { p: 'sconce', at: { u: 0.68 } }],
    rightWall: [{ p: 'window', at: { u: 0.28 }, len: 0.36 }] },
  'hotel-corridor': { mood: 'night', floor: 'boards', wallStyle: 'stripes', palette: { wall: '#4B3242', side: '#3A2634', ceiling: '#241720', floor: '#4E2A34', floorLine: '#381C24', trim: '#29171E', wood: solid('#8C5A3C', '#6E442C', '#4D2E1D') }, lights: [{ u: 0.5, w: 0.22 }, { u: 0.5, w: 0.62 }],
    pieces: [
      { p: 'runner', at: { u: 0.34, w: 0 }, len: 0.32, deep: 0.96, color: '#7D2234' },
      { p: 'door-num', id: 'room1', at: { u: 0.12 }, opt: { num: '302' } },
      { p: 'door-num', id: 'room2', at: { u: 0.44 }, opt: { num: '304' } },
      { p: 'door-num', id: 'room3', at: { u: 0.76 }, opt: { num: '306' } },
      { p: 'sconce', at: { u: 0.32 } },
      { p: 'sconce', at: { u: 0.66 } },
      { p: 'exit-sign', at: { u: 0.45 } },
    ],
    front: [{ p: 'elev-doors', at: { u: 0.3 }, len: 0.4 }, { p: 'sconce', at: { u: 0.18 } }, { p: 'sconce', at: { u: 0.82 } }],
    leftWall: [{ p: 'door-num', at: { u: 0.2 }, opt: { num: '301' } }, { p: 'sconce', at: { u: 0.5 } }, { p: 'door-num', at: { u: 0.68 }, opt: { num: '303' } }],
    rightWall: [{ p: 'door-num', at: { u: 0.2 }, opt: { num: '305' } }, { p: 'sconce', at: { u: 0.5 } }, { p: 'door-num', at: { u: 0.68 }, opt: { num: '307' } }] },
  subway: { mood: 'dusk', floor: 'tiles', wallStyle: 'tiles', palette: { wall: '#DCE2E8', side: '#C2CCD6', ceiling: '#EAEFF4', floor: '#58606B', floorLine: '#444C56', trim: '#2E3846', metal: '#B8C2CE', fabric: solid('#3869A8', '#29548C', '#1D3E6B') }, lights: [{ u: 0.28, w: 0.3 }, { u: 0.72, w: 0.3 }],
    pieces: [
      { p: 'station-sign', at: { u: 0.08 }, opt: { label: 'MÉTRO L4' } },
      { p: 'metro-doors', id: 'doors', at: { u: 0.34 }, len: 0.32 },
      { p: 'metro-map', at: { u: 0.7 } },
      { p: 'bench', id: 'b1', at: { u: 0.08, w: 0.18 }, len: 0.22, color: '#29548C' },
      { p: 'bench', id: 'b2', at: { u: 0.7, w: 0.18 }, len: 0.22, color: '#29548C' },
      { p: 'pole', id: 'pole1', at: { u: 0.36, w: 0.44 } },
      { p: 'pole', id: 'pole2', at: { u: 0.64, w: 0.44 } },
    ],
    front: [{ p: 'metro-doors', at: { u: 0.34 }, len: 0.32 }, { p: 'metro-map', at: { u: 0.06 } }],
    leftWall: [{ p: 'station-sign', at: { u: 0.32 }, opt: { label: 'SORTIE' } }],
    rightWall: [{ p: 'metro-map', at: { u: 0.32 } }] },
  cinema: { mood: 'night', floor: 'boards', wallStyle: 'panels', palette: { wall: '#241822', side: '#1A111A', ceiling: '#120C14', floor: '#2E1820', floorLine: '#201016', trim: '#160C12', fabric: solid('#A82436', '#8A1A2A', '#64121E') }, lights: [],
    pieces: [
      { p: 'cinema-screen', id: 'screen', at: { u: 0.14 }, len: 0.72 },
      { p: 'seat-row', id: 'r1', at: { u: 0.12, w: 0.36 }, len: 0.76, color: '#8A1A2A' },
      { p: 'seat-row', id: 'r2', at: { u: 0.12, w: 0.52 }, len: 0.76, color: '#8A1A2A' },
      { p: 'seat-row', id: 'r3', at: { u: 0.12, w: 0.68 }, len: 0.76, color: '#8A1A2A' },
    ],
    front: [{ p: 'door', at: { u: 0.14 } }, { p: 'exit-sign', at: { u: 0.15 } }, { p: 'door', at: { u: 0.74 } }],
    leftWall: [{ p: 'sconce', at: { u: 0.3 } }, { p: 'sconce', at: { u: 0.7 } }],
    rightWall: [{ p: 'sconce', at: { u: 0.3 } }, { p: 'sconce', at: { u: 0.7 } }] },
  airport: { mood: 'day', floor: 'tiles', wallStyle: 'panels', palette: { wall: '#E2E9F0', side: '#CBD6E2', ceiling: '#F6F9FC', floor: '#B6C0CA', floorLine: '#9DA8B4', trim: '#465466', metal: '#8894A4' }, lights: [{ u: 0.3, w: 0.3 }, { u: 0.7, w: 0.3 }],
    pieces: [
      { p: 'runway-window', at: { u: 0.06 }, len: 0.52 },
      { p: 'flight-board', id: 'board', at: { u: 0.62 }, len: 0.32 },
      { p: 'counter', id: 'gate', at: { u: 0.66, w: 0.2 }, len: 0.28, color: '#33527A' },
      { p: 'seat-row', id: 'seats1', at: { u: 0.08, w: 0.42 }, len: 0.46, color: '#38587E' },
      { p: 'plant', at: { u: 0.58, w: 0.14 } },
    ],
    front: [{ p: 'door', at: { u: 0.42 } }, { p: 'flight-board', at: { u: 0.06 }, len: 0.3 }],
    leftWall: [{ p: 'runway-window', at: { u: 0.18 }, len: 0.64 }],
    rightWall: [{ p: 'flight-board', at: { u: 0.3 }, len: 0.38 }] },
  parking: { mood: 'night', floor: 'tiles', wallStyle: 'concrete', palette: { wall: '#585E66', side: '#464C54', ceiling: '#3A4048', floor: '#3E4248', floorLine: '#30343A', trim: '#282C32', metal: '#7E8690' }, lights: [],
    pieces: [
      { p: 'neon-tube', at: { u: 0.14 }, len: 0.28 },
      { p: 'neon-tube', at: { u: 0.58 }, len: 0.28 },
      { p: 'exit-sign', at: { u: 0.44 } },
      { p: 'parking-lines', at: { u: 0.05, w: 0.08 } },
      { p: 'pillar', id: 'p1', at: { u: 0.12, w: 0.22 } },
      { p: 'pillar', id: 'p2', at: { u: 0.78, w: 0.22 } },
      { p: 'car', id: 'car1', at: { u: 0.28, w: 0.14 }, color: '#34495E' },
      { p: 'car', id: 'car2', at: { u: 0.58, w: 0.14 }, color: '#8C3238' },
    ],
    front: [{ p: 'door', at: { u: 0.44 }, color: '#6E747E' }, { p: 'exit-sign', at: { u: 0.45 } }],
    leftWall: [{ p: 'neon-tube', at: { u: 0.3 }, len: 0.36 }],
    rightWall: [{ p: 'neon-tube', at: { u: 0.3 }, len: 0.36 }] },
  porch: { mood: 'dusk', floor: 'tiles', wallStyle: 'wainscot', palette: { wall: '#C9B9A6', side: '#B3A28F', ceiling: '#E6DDD0', floor: '#8A8074', floorLine: '#70675C', trim: '#4A3C32', wood: solid('#7C4E32', '#623B24', '#462918') }, lights: [{ u: 0.5, w: 0.35 }],
    pieces: [
      { p: 'door-num', id: 'front-door', at: { u: 0.42 }, len: 0.16, opt: { num: '2B' } },
      { p: 'sconce', at: { u: 0.32 } },
      { p: 'intercom', id: 'intercom', at: { u: 0.62 } },
      { p: 'doormat', at: { u: 0.4, w: 0.08 }, len: 0.2, deep: 0.12 },
      { p: 'plant', at: { u: 0.22, w: 0.14 } },
      { p: 'plant', at: { u: 0.76, w: 0.14 } },
    ],
    front: [{ p: 'window', at: { u: 0.34 }, len: 0.32 }, { p: 'sconce', at: { u: 0.2 } }],
    leftWall: [{ p: 'door-num', at: { u: 0.36 }, opt: { num: '2A' } }, { p: 'sconce', at: { u: 0.6 } }],
    rightWall: [{ p: 'frame', at: { u: 0.38 }, opt: { art: 0 } }] },
  laundromat: { mood: 'dusk', floor: 'tiles', wallStyle: 'tiles', palette: { wall: '#DCECF0', side: '#C3DCE2', ceiling: '#F4FAFC', floor: '#BCC6CC', floorLine: '#A2AEB6', trim: '#427084' }, lights: [{ u: 0.3, w: 0.3 }, { u: 0.7, w: 0.3 }],
    pieces: [
      { p: 'neon-tube', at: { u: 0.18 }, len: 0.28, color: '#D4F6FF' },
      { p: 'neon-tube', at: { u: 0.56 }, len: 0.28, color: '#D4F6FF' },
      { p: 'washer', id: 'w1', at: { u: 0.08, w: 0 } },
      { p: 'washer', id: 'w2', at: { u: 0.26, w: 0 } },
      { p: 'washer', id: 'w3', at: { u: 0.44, w: 0 } },
      { p: 'washer', id: 'w4', at: { u: 0.62, w: 0 } },
      { p: 'washer', id: 'w5', at: { u: 0.8, w: 0 } },
      { p: 'bench', id: 'bench', at: { u: 0.2, w: 0.48 }, len: 0.24, color: '#427084' },
      { p: 'table', id: 'fold', at: { u: 0.58, w: 0.44 }, len: 0.26, deep: 0.12 },
    ],
    front: [{ p: 'window', at: { u: 0.12 }, len: 0.46, opt: { curtains: false } }, { p: 'door', at: { u: 0.68 } }],
    leftWall: [{ p: 'washer', at: { u: 0.2, w: 0 } }, { p: 'washer', at: { u: 0.54, w: 0 } }],
    rightWall: [{ p: 'window', at: { u: 0.24 }, len: 0.44, opt: { curtains: false } }] },
  pharmacy: { mood: 'day', floor: 'tiles', wallStyle: 'tiles', palette: { wall: '#EAF5EE', side: '#D3E8DB', ceiling: '#FFFFFF', floor: '#CFDAD4', floorLine: '#B4C4BC', trim: '#2E8B57' }, lights: [{ u: 0.3, w: 0.32 }, { u: 0.7, w: 0.32 }],
    pieces: [
      { p: 'pharmacy-cross', at: { u: 0.46 } },
      { p: 'wall-shelf', at: { u: 0.08 }, len: 0.3, opt: { bottles: true } },
      { p: 'wall-shelf', at: { u: 0.62 }, len: 0.3, opt: { bottles: true } },
      { p: 'counter', id: 'counter', at: { u: 0.22, w: 0.24 }, len: 0.56, color: '#2E8B57' },
      { p: 'shelf', id: 's1', at: { u: 0.04, w: 0.44 }, len: 0.2 },
      { p: 'plant', at: { u: 0.88, w: 0.18 } },
    ],
    front: [{ p: 'window', at: { u: 0.1 }, len: 0.4, opt: { curtains: false } }, { p: 'door', at: { u: 0.62 } }],
    leftWall: [{ p: 'shelf', at: { u: 0.16, w: 0 }, len: 0.3 }, { p: 'shelf', at: { u: 0.52, w: 0 }, len: 0.3 }],
    rightWall: [{ p: 'wall-shelf', at: { u: 0.24 }, len: 0.44, opt: { bottles: true } }] },
  // --- Lot 6 Outdoor Storytime environments ---
  forest: { mood: 'day', outdoor: true, palette: { floor: '#3E5C38' }, lights: [],
    pieces: [
      { p: 'pine', at: { u: -0.05, w: 0.05 } },
      { p: 'pine', at: { u: 0.16, w: 0.08 } },
      { p: 'pine', at: { u: 0.38, w: 0.04 } },
      { p: 'pine', at: { u: 0.68, w: 0.06 } },
      { p: 'pine', at: { u: 0.88, w: 0.09 } },
      { p: 'pine', at: { u: 1.06, w: 0.05 } },
      { p: 'path', at: { u: 0.42, w: 0 }, len: 0.18, deep: 1, color: '#8A7052' },
      { p: 'rock', at: { u: 0.24, w: 0.36 }, color: '#6E726C' },
      { p: 'rock', at: { u: 0.78, w: 0.44 }, color: '#646862' },
    ],
    front: [{ p: 'pine', at: { u: 0.15, w: 0.08 } }, { p: 'pine', at: { u: 0.5, w: 0.05 } }, { p: 'pine', at: { u: 0.84, w: 0.08 } }] },
  beach: { mood: 'day', outdoor: true, palette: { floor: '#E8CFA0' }, lights: [],
    pieces: [
      { p: 'ocean', at: { u: -0.4, w: 0 }, len: 1.8, deep: 0.26 },
      { p: 'palm', at: { u: 0.08, w: 0.14 } },
      { p: 'parasol', at: { u: 0.74, w: 0.28 }, color: '#E0573E' },
      { p: 'lounger', id: 'l1', at: { u: 0.58, w: 0.42 }, color: '#3E8EC4' },
      { p: 'lounger', id: 'l2', at: { u: 0.22, w: 0.44 }, color: '#F0B642' },
    ],
    front: [{ p: 'palm', at: { u: 0.2, w: 0.18 } }, { p: 'palm', at: { u: 0.82, w: 0.16 } }, { p: 'house', at: { u: 0.44 }, len: 0.32, color: '#F6F0E4' }] },
  desert: { mood: 'day', outdoor: true, palette: { sky: ['#5FA4DF', '#B8D8EA', '#F6DFB0'], floor: '#D9A76A' }, lights: [],
    pieces: [
      { p: 'mesa', at: { u: -0.3 }, len: 1.6, color: '#C46D42' },
      { p: 'road', at: { u: -0.3, w: 0.36 }, len: 1.6, deep: 0.26, color: '#585452' },
      { p: 'cactus', at: { u: 0.14, w: 0.18 } },
      { p: 'cactus', at: { u: 0.84, w: 0.22 } },
      { p: 'rock', at: { u: 0.72, w: 0.16 }, color: '#B46A46' },
      { p: 'rock', at: { u: 0.26, w: 0.68 }, color: '#B46A46' },
    ],
    front: [{ p: 'mesa', at: { u: -0.3 }, len: 1.6, color: '#B8623A' }, { p: 'cactus', at: { u: 0.62, w: 0.2 } }] },
  'gas-station': { mood: 'night', outdoor: true, palette: { floor: '#444850' }, lights: [],
    pieces: [
      { p: 'canopy', at: { u: -0.1 }, len: 1.2, color: '#E84A3C' },
      { p: 'facade', at: { u: 0.62 }, len: 0.48, color: '#DCE4EC', opt: { floors: 1, shop: true, neon: '#3ED88C' } },
      { p: 'gas-pump', id: 'pump1', at: { u: 0.22, w: 0.24 }, color: '#D94336' },
      { p: 'gas-pump', id: 'pump2', at: { u: 0.48, w: 0.24 }, color: '#D94336' },
      { p: 'car', id: 'car', at: { u: 0.26, w: 0.44 }, color: '#3E648A' },
      { p: 'street-lamp', at: { u: 0.06, w: 0.14 } },
    ],
    front: [{ p: 'road', at: { u: -0.3, w: 0.16 }, len: 1.6, deep: 0.34 }, { p: 'street-lamp', at: { u: 0.72, w: 0.14 } }] },
  pool: { mood: 'day', outdoor: true, palette: { floor: '#DBD4C4' }, lights: [],
    pieces: [
      { p: 'hedge', at: { u: -0.3 }, len: 1.6, color: '#4E8244' },
      { p: 'pool-water', at: { u: 0.14, w: 0.14 }, len: 0.72, deep: 0.42 },
      { p: 'palm', at: { u: 0.06, w: 0.12 } },
      { p: 'parasol', at: { u: 0.86, w: 0.2 }, color: '#3E8EC4' },
      { p: 'lounger', id: 'l1', at: { u: 0.12, w: 0.64 }, color: '#F0B642' },
      { p: 'lounger', id: 'l2', at: { u: 0.66, w: 0.64 }, color: '#E06A54' },
    ],
    front: [{ p: 'house', at: { u: 0.24 }, len: 0.52, color: '#F4EFE4' }] },
  closet: { mood: 'dusk', floor: 'boards', wallStyle: 'panels', palette: { wall: '#9A7C62', side: '#7E634C', ceiling: '#6E5540', floor: '#5C4432', floorLine: '#443224', trim: '#3D2B1E', wood: solid('#B4865C', '#946A44', '#6E4C2E') }, lights: [{ u: 0.5, w: 0.32 }],
    pieces: [
      { p: 'closet-rail', id: 'rail', at: { u: 0.12 }, len: 0.76 },
      { p: 'bench', id: 'seat', at: { u: 0.68, w: 0.14 }, len: 0.24, color: '#A47850' },
      { p: 'bin', at: { u: 0.14, w: 0.14 }, color: '#7D6852' },
    ],
    front: [{ p: 'door', at: { u: 0.42 } }],
    leftWall: [{ p: 'wall-shelf', at: { u: 0.24 }, len: 0.48 }],
    rightWall: [{ p: 'wall-shelf', at: { u: 0.24 }, len: 0.48 }] },
  'home-bathroom': { mood: 'day', floor: 'tiles', wallStyle: 'tiles', palette: { wall: '#E3ECEA', side: '#CDDCD9', ceiling: '#F6F9F8', floor: '#C2D0CE', floorLine: '#AABBB8', wood: solid('#C59A6C', '#A67D52', '#825F3C'), fabric: '#7FB9B5' }, lights: [{ u: 0.48, w: 0.32 }],
    pieces: [
      { p: 'mirror', id: 'mirror', at: { u: 0.12 }, len: 0.18 },
      { p: 'sink', id: 'vanity', at: { u: 0.1, w: 0.02 }, len: 0.22 },
      { p: 'bathtub', id: 'tub', at: { u: 0.44, w: 0.04 }, len: 0.44, deep: 0.2 },
      { p: 'rug', id: 'bathmat', at: { u: 0.46, w: 0.34 }, len: 0.28, deep: 0.14, color: '#7FB9B5' },
      { p: 'plant', at: { u: 0.9, w: 0.12 } },
    ],
    front: [{ p: 'door', at: { u: 0.44 } }, { p: 'wall-shelf', at: { u: 0.12 }, len: 0.22 }],
    leftWall: [{ p: 'window', at: { u: 0.35 }, len: 0.22, opt: { curtains: false } }],
    rightWall: [{ p: 'door', at: { u: 0.45 } }] },
});
// the reverse views of the first recipes: what was behind the camera
Object.assign(PLACES.classroom!, { front: [{ p: 'door', at: { u: 0.12 } }, { p: 'pinboard', at: { u: 0.34 } }, { p: 'window', at: { u: 0.62 }, len: 0.26 }] });
Object.assign(PLACES.bedroom!, { front: [{ p: 'door', at: { u: 0.62 } }, { p: 'frame', at: { u: 0.2 }, opt: { art: 0 } }, { p: 'mirror', at: { u: 0.4 } }] });
Object.assign(PLACES.kitchen!, { front: [{ p: 'door', at: { u: 0.7 } }, { p: 'window', at: { u: 0.2 }, len: 0.24 }] });
Object.assign(PLACES.living!, { front: [{ p: 'tv', at: { u: 0.36 }, len: 0.26 }, { p: 'door', at: { u: 0.78 } }, { p: 'frame', at: { u: 0.12 }, opt: { art: 1 } }] });
Object.assign(PLACES.office!, { front: [{ p: 'door', at: { u: 0.2 } }, { p: 'window', at: { u: 0.5 }, len: 0.3, opt: { curtains: false } }] });
Object.assign(PLACES.restaurant!, { front: [{ p: 'window', at: { u: 0.1 }, len: 0.3 }, { p: 'door', at: { u: 0.62 } }] });

export type PlaceOpts = {
  mood?: Mood;
  /** Alias for `mood` ('day' | 'dusk' | 'night') — cleanly tints walls, floor, ceiling and window sky for night/dusk scenes! */
  time?: Mood;
  /** Architectural wall texture finish for indoor rooms ('plain' | 'wainscot' | 'tiles' | 'brick' | 'stripes' | 'panels' | 'concrete') */
  wallStyle?: WallStyle;
  /** colours to override: wall, floor, side, wood, fabric, board… (a hex; wood and fabric take a hex or a full {top, front, side}) */
  palette?: Partial<Omit<RoomTokens, 'wood' | 'fabric'>> & { wood?: string | Solid; fabric?: string | Solid };
  /** add pieces to the recipe */ add?: PieceSpec[];
  /** remove pieces of the recipe by id or name */ remove?: string[];
  /** replace all pieces */ pieces?: PieceSpec[];
  /** what goes on the board, screen or table, by piece id: { board: <g>…</g> } */ slots?: Record<string, React.ReactNode>;
  /** what hangs on the opposite wall, seen in the reverse view; replaces the recipe's */ front?: PieceSpec[];
  /** what hangs on the left or right side walls in view: 'left' | 'right' */ leftWall?: PieceSpec[]; rightWall?: PieceSpec[];
  lights?: { u: number; w: number }[];
  /** optional animated outdoor weather overlay (deterministic from t) */
  weather?: 'rain' | 'snow' | 'dust';
};
type Resolved = PieceSpec & { name: string; id: string; def: PieceDef; u: number; w: number; len: number; deep: number };
export type Placed = {
  ground: Ground;
  /** the room and what hangs on its walls; goes first in a Stage */ Shell: React.FC<{ t: number; id?: string; parallaxX?: number }>;
  /** volumetric foreground atmosphere (window rays, lamp cones, dust, ambient light integration, outdoor weather) rendered OVER people & furniture */
  Atmosphere?: React.FC<{ t: number; id?: string }>;
  /** the furniture, as stage elements sorted by depth with the people */ items: (t: number) => React.ReactNode[];
  /** active lighting mood ('day' | 'dusk' | 'night') */ mood?: Mood;
  /** dominant key light direction (-1 left, 0 center, 1 right) for grounded shadows & rim light */ lightDir?: -1 | 0 | 1;
  /** room-appropriate subtle foreground framing amorce kind */ fgKind?: 'plant' | 'doorframe' | 'lamp' | 'chair' | 'curtain';
  /** floor position of seat `i` on piece `id` */ seat: (id: string, i?: number) => { u: number; w: number };
  /** natural yaw of seat on piece `id` when the chair faces sideways (e.g. across a manicure table) */ seatYaw?: (id: string) => number | undefined;
  has: (id: string) => boolean;
  /** true when someone sitting at piece `id` needs a stool under them */ wantsStool: (id: string) => boolean;
  /** the world point a hand goes to on piece `id` (its top, or the middle of a wall piece) */ pointOf: (id: string) => { x: number; y: number };
  /** the id of the table, desk, counter or bed whose footprint holds this floor point, if any */ pieceAt?: (u: number, w: number) => string | undefined;
  /** camera anchor for a sub-zone or piece of this room (e.g. 'window', 'door', 'sofa', 'counter', 'left', 'right') */
  zoneOf: (zone: string) => { x: number; y: number; zoom: number } | null;
  /** the same place seen from any supported camera perspective */
  viewOf: (view: PlaceView) => Placed;
  tokens: RoomTokens;
  outdoor: boolean;
  view: PlaceView;
  /** the same place seen from the other end of the room: the opposite wall, the furniture mirrored */ reverse: Placed;
};

/** Finds a piece by id, or by a loose name the model tends to use (chair2, table, couch). */
/** The message for a piece id this place does not have: what it has, which of those seat someone, and the closest name. */
const missingPieceMessage = (id: string, list: { id: string; def?: { seats?: unknown } }[], where: string): string => {
  const ids = [...new Set(list.map((x) => x.id))];
  const dist = (a: string, b: string): number => {
    const m: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j++) m[0]![j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) m[i]![j] = Math.min(m[i - 1]![j]! + 1, m[i]![j - 1]! + 1, m[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    return m[a.length]![b.length]!;
  };
  const want = id.toLowerCase();
  const near = [...ids].sort((x, y) => dist(want, x.toLowerCase()) - dist(want, y.toLowerCase()))[0];
  const seats = [...new Set(list.filter((x) => x.def?.seats).map((x) => x.id))];
  return `no piece "${id}" in this ${where}. It has: ${ids.join(', ')}.${seats.length ? ` Pieces someone can sit on (use as on: "..."): ${seats.join(', ')}.` : ' None of them seats anyone: give the person an `at` and stance: "sit".'}${near ? ` Closest to "${id}": "${near}".` : ''} Name pieces with { p, id } in place('name', { pieces: [...] }) if you need your own.`;
};
const finderOf = (resolved: Resolved[]) => (id: string, i = 0): { piece: Resolved; idx: number } | undefined => {
  const direct = resolved.find((x) => x.id === id);
  if (direct) return { piece: direct, idx: i };
  const m = /^(stool|chair|seat|arm|armchair|couch|desk|table)([1-4])?$/i.exec(id);
  if (!m) return undefined;
  const kind = m[1]!.toLowerCase();
  const n = m[2] ? Number(m[2]) - 1 : i;
  if (kind === 'stool' || kind === 'chair' || kind === 'seat' || kind === 'arm' || kind === 'armchair') {
    const byC = resolved.find((x) => x.id === `c${n + 1}`);
    if (byC) return { piece: byC, idx: 0 };
    const chairs = resolved.filter((x) => x.name === 'chair' || x.name === 'sofa');
    if (chairs[n]) return { piece: chairs[n]!, idx: 0 };
    const tbl = resolved.find((x) => x.name === 'table' || x.name === 'desk');
    if (tbl) return { piece: tbl, idx: n };
  }
  if (kind === 'couch') {
    const sofa = resolved.find((x) => x.name === 'sofa');
    if (sofa) return { piece: sofa, idx: n };
  }
  if (kind === 'desk' || kind === 'table') {
    const byD = resolved.find((x) => x.id === `d${n + 1}` || x.id === `t${n + 1}`);
    if (byD) return { piece: byD, idx: 0 };
    const tbl = resolved.find((x) => x.name === kind || x.name === 'table' || x.name === 'desk');
    if (tbl) return { piece: tbl, idx: n };
  }
  return undefined;
};

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const wrapYaw = (y: number): number => {
  let v = ((y + 2) % 4 + 4) % 4 - 2;
  if (v === -2 && y > 0) v = 2;
  return v;
};

/** The same spot seen from the other end of the room: left and right swap, near and far swap. */
export const mirrorSpot = (at: { u: number; w: number }): { u: number; w: number } => ({ u: 1 - at.u, w: Math.min(0.95, 1 - at.w) });
/** A person's yaw seen from the other end of the room: a face becomes a back, screen-right becomes screen-left. */
export const mirrorYaw = (yaw: number): number => (yaw >= 0 ? -(2 - yaw) : 2 + yaw);

/** Floor spot transformed into any camera perspective (`front`, `reverse`, `left`, `right`, `3/4-left`, `3/4-right`). */
export const spotForView = (at: { u: number; w: number }, view: PlaceView): { u: number; w: number } => {
  if (view === 'reverse') return mirrorSpot(at);
  if (view === 'left') return { u: clamp01(1 - at.w), w: Math.min(0.95, clamp01(at.u)) };
  if (view === 'right') return { u: clamp01(at.w), w: Math.min(0.95, clamp01(1 - at.u)) };
  return at;
};

/**
 * Person yaw in any camera perspective. A yaw is written the way the picture is read: 0 faces the viewer, 0.4 looks
 * toward screen-right, 1.6 is a back. So a person standing still keeps a visible face from the opposite wall or a side
 * wall: the first runs with views turned 54 framed people in 252 into the back of a head, 43 of them by `reverse`
 * (2026-11-16). Seen from the other end, left and right swap, so the yaw changes side. Someone who walks is turned
 * with the room (`walking`), or they would slide sideways.
 */
export const yawForView = (yaw: number | undefined, view: PlaceView, walking = false): number | undefined => {
  if (yaw === undefined) {
    if (view === '3/4-left') return 0.24;
    if (view === '3/4-right') return -0.24;
    return undefined;
  }
  if (!walking) {
    if (view === 'reverse') return -yaw;
    if (view === 'left' || view === 'right') return yaw;
  }
  if (view === 'reverse') return mirrorYaw(yaw);
  if (view === 'left') return wrapYaw(yaw - 1);
  if (view === 'right') return wrapYaw(yaw + 1);
  if (view === '3/4-left') return wrapYaw(yaw + 0.24);
  if (view === '3/4-right') return wrapYaw(yaw - 0.24);
  return yaw;
};

const PLACE_ALIASES: Record<string, string> = {
  study: 'office', bureau: 'office', library: 'office', school: 'classroom', class: 'classroom',
  home: 'living', lounge: 'living', cafe: 'restaurant', road: 'street', yard: 'garden',
  toilet: 'bathroom', restroom: 'bathroom', pub: 'bar', stairs: 'stairwell', staircase: 'stairwell', escalier: 'stairwell',
  transit: 'bus', metro: 'subway', gare: 'subway', train: 'subway',
  grocery: 'supermarket', supermarche: 'supermarket',
  court: 'courtroom', tribunal: 'courtroom', plane: 'airplane', avion: 'airplane', cabin: 'airplane',
  ascenseur: 'elevator', lift: 'elevator',
  motel: 'hotel', 'hotel-room': 'hotel',
  theatre: 'cinema', theater: 'cinema', movie: 'cinema',
  aeroport: 'airport', terminal: 'airport',
  garage: 'parking', 'sous-sol': 'parking', basement: 'parking',
  palier: 'porch', entree: 'porch', seuil: 'porch', 'front-door': 'porch',
  laverie: 'laundromat', laundry: 'laundromat',
  pharmacie: 'pharmacy', drugstore: 'pharmacy',
  foret: 'forest', bois: 'forest', woods: 'forest',
  plage: 'beach', mer: 'beach', ocean: 'beach',
  piscine: 'pool', 'swimming-pool': 'pool',
  station: 'gas-station', essence: 'gas-station',
  mariage: 'reception', wedding: 'reception',
  placard: 'closet', armoire: 'closet', dressing: 'closet', penderie: 'closet', wardrobe: 'closet',
};
/** Build a place from a recipe name (see PLACES) and your changes. */
export const place = (name: string, opts: PlaceOpts = {}): Placed => {
  // names the stories use for a place that exists under another name (a launch lost a pass on 'study', 2026-11-16)
  name = PLACE_ALIASES[name] ?? name;
  const base = PLACES[name];
  if (!base) throw new Error(`unknown place "${name}". Places: ${Object.keys(PLACES).join(', ')}. For anything else use place('blank', { pieces: [...] }), or an outdoor place like place('park', { pieces: [...] }).`);
  const outdoor = Boolean(base.outdoor);
  const explicitMood = opts.time ?? opts.mood;
  const moodName = explicitMood ?? base.mood;
  const mood = { ...MOODS[moodName], ...(outdoor ? OUTDOOR_MOODS[moodName] : {}) };
  const pal = opts.palette ?? {};
  // When the caller overrides a recipe's default time/mood in EITHER direction (e.g. daytime room -> night, OR night bedroom -> time: 'day'),
  // keep the requested mood's wall/side/ceiling/floor/sky lighting instead of letting base.palette clobber it!
  const moodOverridden = Boolean(explicitMood && explicitMood !== base.mood);
  const rawBasePal = (base.palette as Partial<RoomTokens> | undefined) ?? {};
  const basePal: Partial<RoomTokens> = moodOverridden
    ? Object.fromEntries(Object.entries(rawBasePal).filter(([k]) => !['wall', 'side', 'ceiling', 'floor', 'floorLine', 'sky', 'veil', 'lamps'].includes(k)))
    : rawBasePal;
  const baseWood = typeof base.palette?.wood === 'string' ? tone(base.palette.wood, mood.wood) : base.palette?.wood ?? mood.wood;
  const baseFabric = typeof base.palette?.fabric === 'string' ? tone(base.palette.fabric, mood.fabric) : base.palette?.fabric ?? mood.fabric;
  const T: RoomTokens = {
    ...mood,
    floorKind: base.floor ?? mood.floorKind,
    ...basePal,
    ...(pal as Partial<RoomTokens>),
    wood: typeof pal.wood === 'string' ? tone(pal.wood, baseWood) : pal.wood ?? baseWood,
    fabric: typeof pal.fabric === 'string' ? tone(pal.fabric, baseFabric) : pal.fabric ?? baseFabric,
  };
  const removed = new Set(opts.remove ?? []);
  const keep = (list: PieceSpec[]) => list.filter((x) => !removed.has(x.id ?? x.p) && !removed.has(x.p));
  const resolve = (x: PieceSpec): Resolved => {
    const def: PieceDef | undefined = x.draw ? { kind: x.wall ? 'wall' : 'floor', len: x.len ?? 0.1, deep: x.deep ?? 0.1, draw: x.draw } : PIECES[x.p];
    if (!def) throw new Error(`unknown piece "${x.p}". Pieces: ${Object.keys(PIECES).join(', ')}. For anything else give the piece a draw function.`);
    return { ...x, name: x.p, id: x.id ?? x.p, def, u: x.at?.u ?? 0.5, w: x.at?.w ?? def.w ?? 0.3, len: x.len ?? def.len, deep: x.deep ?? def.deep };
  };
  const frontList = keep([...(opts.pieces ?? base.pieces), ...(opts.add ?? [])]).map(resolve);
  // the reverse view: floor pieces seen from the other end (those right behind the camera drop out), and the opposite wall
  const mirrorFace = (f: unknown): string | undefined =>
    f === 'right' ? 'left' : f === 'left' ? 'right' : f === 'back' ? 'front' : f === 'front' ? 'back' : undefined;
  const rotateLeftFace = (f: unknown): string | undefined =>
    f === 'front' ? 'left' : f === 'back' ? 'right' : f === 'left' ? 'back' : f === 'right' ? 'front' : undefined;
  const rotateRightFace = (f: unknown): string | undefined =>
    f === 'front' ? 'right' : f === 'back' ? 'left' : f === 'right' ? 'back' : f === 'left' ? 'front' : undefined;
  const reverseList = [
    ...frontList
      .filter((x) => x.def.kind !== 'wall')
      .map((x) => ({
        ...x,
        u: 1 - x.u - x.len,
        w: x.def.kind === 'flat' ? Math.max(0, 1 - x.w - x.deep) : 1 - x.w - x.deep,
        opt: x.name === 'chair' ? { ...(x.opt ?? {}), face: mirrorFace(x.opt?.face ?? 'front') } : x.opt,
      }))
      .filter((x) => x.def.kind === 'flat' || x.w + x.deep <= 0.9),
    ...keep(opts.front ?? base.front ?? [{ p: 'door', at: { u: 0.45 } }]).map(resolve),
  ];
  const leftList = [
    ...frontList
      .filter((x) => x.def.kind !== 'wall')
      .map((x) => ({
        ...x,
        u: clamp01(1 - x.w - x.deep),
        w: x.def.kind === 'flat' ? Math.max(0, x.u) : x.u,
        len: x.deep,
        deep: x.len,
        opt: x.name === 'chair' ? { ...(x.opt ?? {}), face: rotateLeftFace(x.opt?.face ?? 'front') } : x.opt,
      }))
      .filter((x) => x.def.kind === 'flat' || x.w + x.deep <= 0.92),
    ...keep(opts.leftWall ?? base.leftWall ?? [{ p: 'window', at: { u: 0.18 }, len: 0.26 }, { p: 'frame', at: { u: 0.62 }, opt: { art: 1 } }, { p: 'frame', at: { u: 0.78 }, opt: { art: 2 } }]).map(resolve),
  ];
  const rightList = [
    ...frontList
      .filter((x) => x.def.kind !== 'wall')
      .map((x) => ({
        ...x,
        u: clamp01(x.w),
        w: x.def.kind === 'flat' ? Math.max(0, 1 - x.u - x.len) : 1 - x.u - x.len,
        len: x.deep,
        deep: x.len,
        opt: x.name === 'chair' ? { ...(x.opt ?? {}), face: rotateRightFace(x.opt?.face ?? 'front') } : x.opt,
      }))
      .filter((x) => x.def.kind === 'flat' || x.w + x.deep <= 0.92),
    ...keep(opts.rightWall ?? base.rightWall ?? [{ p: 'door', at: { u: 0.14 } }, { p: 'frame', at: { u: 0.46 }, opt: { art: 2 } }, { p: 'clock', at: { u: 0.74 } }]).map(resolve),
  ];
  const lights = opts.lights ?? base.lights ?? (outdoor ? [] : [{ u: 0.5, w: 0.4 }]);
  const roomFor = (view: PlaceView): Room =>
    view === '3/4-left' ? ROOM_3Q_L : view === '3/4-right' ? ROOM_3Q_R : ROOM;

  const fgKind: 'plant' | 'doorframe' | 'lamp' | 'chair' | 'curtain' = outdoor
    ? 'plant'
    : /^(classroom|cafeteria|office|restaurant|diner|courtroom|auditorium|bar|clinic|nails|bus|airplane)$/.test(name)
      ? 'chair'
      : /^(bedroom|hotel|reception|salon)$/.test(name)
        ? 'curtain'
        : /^(living|study)$/.test(name)
          ? 'lamp'
          : 'doorframe';

  const build = (resolved: Resolved[], lamps: { u: number; w: number }[], view: PlaceView): Placed => {
    const r = roomFor(view);
    const ctx = (x: Resolved, t: number, parallaxX = 0): DrawCtx => ({ r, T, t, u: x.u, w: x.w, len: x.len, deep: x.deep, color: x.color, opt: x.opt ?? {}, slot: opts.slots?.[x.id], parallaxX });
    const walls = (t: number, parallaxX = 0) => resolved.filter((x) => x.def.kind === 'wall').map((x, i) => <g key={`w${i}`}>{x.def.draw(ctx(x, t, parallaxX))}</g>);
    const flats = (t: number) => resolved.filter((x) => x.def.kind === 'flat').map((x, i) => <g key={`f${i}`}>{x.def.draw(ctx(x, t))}</g>);
    const skySuffix = `${name}${view.replace(/[^a-z0-9]/gi, '')}`;
    const windows = resolved.filter((x) => x.name === 'window');
    const keyU = windows[0] ? windows[0].u + windows[0].len / 2 : lamps[0] ? lamps[0].u : 0.72;
    const lightDir: -1 | 0 | 1 = keyU < 0.44 ? -1 : keyU > 0.56 ? 1 : 0;
    const weather = opts.weather;
    const beamStyle =
      moodName === 'night'
        ? { c0: '#A8CCFF', c1: '#7AA6F0', o0: 0.22, o1: 0.07 }
        : moodName === 'dusk'
          ? { c0: '#FFC27A', c1: '#F59452', o0: 0.28, o1: 0.1 }
          : { c0: '#FFF4C6', c1: '#FFE496', o0: 0.26, o1: 0.09 };
    const lampConeColor = moodName === 'dusk' ? '#FFD79A' : '#FFE4B5';
    const clouds: readonly [number, number, number, number][] = [
      [120, 120, 1.15, 0.55],
      [620, 190, 0.9, 0.8],
      [1140, 105, 1.3, 0.45],
      [1650, 175, 1.0, 0.7],
      [2050, 130, 0.85, 0.95],
      [2460, 215, 1.1, 0.6],
    ];
    const renderWeather = (t: number) => {
      if (!weather) return null;
      if (weather === 'rain') {
        const col = moodName === 'dusk' ? '#FFD8BA' : '#CFE4FF';
        return (
          <g pointerEvents="none">
            {Array.from({ length: 48 }, (_, i) => {
              const speed = 26 + (i % 5) * 4;
              const y = (((t * speed + i * 173) % 1600) + 1600) % 1600 - 200;
              const x = ((i * 211 + 89) % 2400) - 240 - y * 0.16;
              return <line key={`rn${i}`} x1={x} y1={y} x2={x - 10} y2={y + 42} stroke={col} strokeWidth={1.8 + (i % 2) * 0.6} strokeOpacity={0.32 + (i % 4) * 0.06} strokeLinecap="round" />;
            })}
          </g>
        );
      }
      if (weather === 'snow') {
        return (
          <g pointerEvents="none">
            {Array.from({ length: 42 }, (_, i) => {
              const speed = 3.2 + (i % 4) * 0.9;
              const y = (((t * speed + i * 149) % 1500) + 1500) % 1500 - 150;
              const x = ((i * 227 + 61) % 2300) - 200 + Math.sin(t * 0.045 + i * 1.3) * 28;
              return <circle key={`sn${i}`} cx={x} cy={y} r={2.5 + (i % 4) * 0.85} fill="#FFFFFF" opacity={0.55 + (i % 3) * 0.12} />;
            })}
          </g>
        );
      }
      return (
        <g pointerEvents="none">
          {Array.from({ length: 36 }, (_, i) => {
            const span = 2300;
            const speed = 1.8 + (i % 4) * 0.55;
            const x = (((t * speed + i * 193) % span) + span) % span - 200;
            const y = 120 + ((i * 127 + 37) % 860) + Math.sin(t * 0.05 + i * 2.1) * 18;
            return <circle key={`ds${i}`} cx={x} cy={y} r={2 + (i % 3) * 0.9} fill="#F4DFB0" opacity={0.28 + (i % 4) * 0.07} />;
          })}
        </g>
      );
    };
    const Shell: Placed['Shell'] = ({ t, id = 'pl', parallaxX = 0 }) =>
      outdoor ? (
        <g>
          <defs>
            <linearGradient id={`${id}sky${skySuffix}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={T.sky[0]} />
              <stop offset="70%" stopColor={T.sky[1]} />
              <stop offset="100%" stopColor={T.sky[2]} />
            </linearGradient>
          </defs>
          <rect x={-3000} y={-3000} width={9000} height={3000 + r.back.y1} fill={`url(#${id}sky${skySuffix})`} />
          {moodName === 'night' ? (
            <g pointerEvents="none" transform={`translate(${(parallaxX * 0.62).toFixed(1)} 0)`}>
              {Array.from({ length: 36 }, (_, i) => {
                const sx = ((i * 197 + 43) % 2300) - 200;
                const sy = ((i * 131 + 29) % Math.max(200, r.back.y1 - 90)) - 60;
                const tw = 0.35 + 0.55 * (0.5 + 0.5 * Math.sin(t * (0.08 + (i % 5) * 0.025) + i * 1.7));
                return <circle key={`st${i}`} cx={sx} cy={sy} r={1.6 + (i % 3) * 0.85} fill={i % 4 === 0 ? '#FFF6D6' : '#EEF4FF'} opacity={tw} />;
              })}
            </g>
          ) : (
            <g pointerEvents="none" transform={`translate(${(parallaxX * 0.6).toFixed(1)} 0)`}>
              {clouds.map(([bx, by, sc, spd], i) => {
                const span = 2700;
                const cx = (((bx + t * spd) % span) + span) % span - 400;
                const fill = moodName === 'dusk' ? (i % 2 === 0 ? '#FFD6B8' : '#F7B29B') : '#FFFFFF';
                const op = moodName === 'dusk' ? 0.42 : 0.62;
                return (
                  <g key={`cl${i}`} transform={`translate(${cx} ${by}) scale(${sc})`} opacity={op}>
                    <ellipse cx={0} cy={0} rx={78} ry={24} fill={fill} />
                    <circle cx={-34} cy={-12} r={28} fill={fill} />
                    <circle cx={8} cy={-20} r={34} fill={fill} />
                    <circle cx={44} cy={-10} r={24} fill={fill} />
                  </g>
                );
              })}
            </g>
          )}
          {/* 2-layer outdoor depth silhouettes with multiplane parallax: distant hills + midground trees/buildings */}
          <g pointerEvents="none">
            <g transform={`translate(${(parallaxX * 0.48).toFixed(1)} 0)`}>
              <path
                d={`M -1200 ${r.back.y1} Q -800 ${r.back.y1 - 155} -420 ${r.back.y1 - 90} Q -40 ${r.back.y1 - 210} 360 ${r.back.y1 - 105} Q 760 ${r.back.y1 - 195} 1180 ${r.back.y1 - 100} Q 1580 ${r.back.y1 - 185} 1980 ${r.back.y1 - 95} Q 2420 ${r.back.y1 - 165} 3000 ${r.back.y1} Z`}
                fill={moodName === 'night' ? '#121E3D' : moodName === 'dusk' ? '#5A446E' : '#94B4CC'}
                opacity={moodName === 'night' ? 0.68 : moodName === 'dusk' ? 0.46 : 0.36}
              />
            </g>
            <g transform={`translate(${(parallaxX * 0.24).toFixed(1)} 0)`} fill={moodName === 'night' ? '#0C152B' : moodName === 'dusk' ? '#433256' : '#7A9EB0'} opacity={moodName === 'night' ? 0.62 : moodName === 'dusk' ? 0.4 : 0.3}>
              {Array.from({ length: 18 }, (_, i) => {
                const bx = -900 + i * 210;
                const bh = 54 + ((i * 47) % 5) * 26;
                return i % 3 === 0 ? (
                  <g key={`mg${i}`}>
                    <circle cx={bx + 42} cy={r.back.y1 - 44} r={44} />
                    <circle cx={bx + 88} cy={r.back.y1 - 54} r={50} />
                    <circle cx={bx + 132} cy={r.back.y1 - 38} r={38} />
                  </g>
                ) : (
                  <rect key={`mg${i}`} x={bx + 16} y={r.back.y1 - bh} width={112} height={bh} rx={4} />
                );
              })}
            </g>
          </g>
          <rect x={-3000} y={r.back.y1} width={9000} height={4000} fill={T.floor} />
          {flats(t)}
          {walls(t, parallaxX)}
          <LightVeil id={`${id}v`} lights={[[960, 200, 900]]} o={T.veil * 0.72} />
        </g>
      ) : (
        <g>
          <defs>
            <linearGradient id={`${id}ceil_${skySuffix}`} gradientUnits="userSpaceOnUse" x1={0} y1={r.back.y0 - 440} x2={0} y2={r.back.y0 + 18}>
              <stop offset="0%" stopColor={moodName === 'day' ? '#4A3C32' : '#090D1A'} stopOpacity={moodName === 'day' ? 0.36 : 0.64} />
              <stop offset="56%" stopColor={moodName === 'day' ? '#5E4E42' : '#0F1526'} stopOpacity={moodName === 'day' ? 0.16 : 0.3} />
              <stop offset="100%" stopColor={moodName === 'day' ? '#6B5A4C' : '#0F1526'} stopOpacity={moodName === 'day' ? 0.04 : 0} />
            </linearGradient>
            <linearGradient id={`${id}wallG_${skySuffix}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={moodName === 'day' ? '#FFF6DD' : '#18223A'} stopOpacity={moodName === 'day' ? 0.14 : 0.24} />
              <stop offset="65%" stopColor={moodName === 'day' ? '#FFE9B8' : '#0F1526'} stopOpacity={0} />
              <stop offset="100%" stopColor="#1B1624" stopOpacity={moodName === 'day' ? 0.14 : 0.28} />
            </linearGradient>
            {/* subtle aerial perspective haze band right along the back-wall junction */}
            <linearGradient id={`${id}backHaze_${skySuffix}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={moodName === 'day' ? '#F8EED8' : moodName === 'dusk' ? '#24304B' : '#0B1328'} stopOpacity={moodName === 'day' ? 0.1 : 0.22} />
              <stop offset="100%" stopColor={moodName === 'day' ? '#F8EED8' : moodName === 'dusk' ? '#24304B' : '#0B1328'} stopOpacity={0} />
            </linearGradient>
          </defs>
          <RoomShell r={r} id={id} wall={T.wall} side={T.side} floorC={T.floor} ceiling={T.ceiling} lines={T.floorLine} floor={T.floorKind} />
          {/* DA 1 architectural ceiling depth & subtle perspective beams so tall 9:16 and low-angle frames never show a stark flat white void */}
          <rect x={-1500} y={-1500} width={5000} height={1500 + r.back.y0 + 16} fill={`url(#${id}ceil_${skySuffix})`} pointerEvents="none" />
          <g pointerEvents="none" opacity={moodName === 'day' ? 0.1 : 0.16}>
            {[0.25, 0.5, 0.75].map((u) => {
              const a = r.P(u, 0, 0);
              const b = r.P(u, 0, 1);
              return <line key={`cb${u}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={T.trim} strokeWidth={4} />;
            })}
          </g>
          {/* soften the back-wall noise texture and add directional top-to-bottom light falloff */}
          <rect x={r.back.x0} y={r.back.y0} width={r.back.x1 - r.back.x0} height={r.back.y1 - r.back.y0} fill={T.wall} opacity={0.45} />
          <rect x={r.back.x0} y={r.back.y0} width={r.back.x1 - r.back.x0} height={r.back.y1 - r.back.y0} fill={`url(#${id}wallG_${skySuffix})`} pointerEvents="none" />
          {/* Architectural back-wall finish: wainscot, ceramic tiles, brick, wallpaper stripes, cabin panels, concrete */}
          {(() => {
            const ws = opts.wallStyle ?? base.wallStyle ?? 'plain';
            const bx0 = r.back.x0;
            const by0 = r.back.y0;
            const bw = r.back.x1 - r.back.x0;
            const bh = r.back.y1 - r.back.y0;
            if (ws === 'wainscot') {
              const wy = by0 + bh * 0.64;
              return (
                <g pointerEvents="none">
                  <rect x={bx0} y={wy} width={bw} height={bh * 0.36} fill={T.side} opacity={0.48} />
                  <rect x={bx0} y={wy - 6} width={bw} height={10} fill={T.trim} opacity={0.62} />
                  {Array.from({ length: 8 }, (_, i) => (
                    <rect key={i} x={bx0 + 24 + i * ((bw - 48) / 8)} y={wy + 16} width={(bw - 48) / 8 - 20} height={bh * 0.36 - 42} rx={3} fill="none" stroke={T.trim} strokeOpacity={0.28} strokeWidth={3} />
                  ))}
                </g>
              );
            }
            if (ws === 'tiles') {
              return (
                <g pointerEvents="none" opacity={0.18}>
                  {Array.from({ length: 12 }, (_, rIdx) => {
                    const y = by0 + ((rIdx + 1) * bh) / 12;
                    return <line key={`ty${rIdx}`} x1={bx0} y1={y} x2={bx0 + bw} y2={y} stroke={T.trim} strokeWidth={2} />;
                  })}
                  {Array.from({ length: 16 }, (_, cIdx) => {
                    const x = bx0 + ((cIdx + 1) * bw) / 16;
                    return <line key={`tx${cIdx}`} x1={x} y1={by0} x2={x} y2={by0 + bh} stroke={T.trim} strokeWidth={2} />;
                  })}
                </g>
              );
            }
            if (ws === 'brick') {
              return (
                <g pointerEvents="none" opacity={0.22}>
                  {Array.from({ length: 14 }, (_, row) => {
                    const y = by0 + (row * bh) / 14;
                    const off = (row % 2) * 44;
                    return (
                      <g key={row}>
                        <line x1={bx0} y1={y} x2={bx0 + bw} y2={y} stroke="#000" strokeWidth={2} />
                        {Array.from({ length: 14 }, (_, col) => (
                          <line key={col} x1={bx0 + off + col * 88} y1={y} x2={bx0 + off + col * 88} y2={y + bh / 14} stroke="#000" strokeWidth={2} />
                        ))}
                      </g>
                    );
                  })}
                </g>
              );
            }
            if (ws === 'stripes') {
              return (
                <g pointerEvents="none">
                  {Array.from({ length: 18 }, (_, i) => (
                    <rect key={i} x={bx0 + (i * bw) / 18} y={by0} width={bw / 36} height={bh} fill={i % 2 ? '#FFFFFF' : '#000000'} opacity={i % 2 ? 0.05 : 0.06} />
                  ))}
                  <rect x={bx0} y={by0 + bh * 0.68} width={bw} height={7} fill={T.trim} opacity={0.45} />
                </g>
              );
            }
            if (ws === 'panels') {
              return (
                <g pointerEvents="none" opacity={0.24}>
                  {Array.from({ length: 6 }, (_, i) => {
                    const x = bx0 + ((i + 1) * bw) / 6;
                    return <line key={i} x1={x} y1={by0} x2={x} y2={by0 + bh} stroke={T.trim} strokeWidth={2.5} />;
                  })}
                  <line x1={bx0} y1={by0 + bh * 0.2} x2={bx0 + bw} y2={by0 + bh * 0.2} stroke={T.trim} strokeWidth={2.5} />
                </g>
              );
            }
            if (ws === 'concrete') {
              return (
                <g pointerEvents="none">
                  {Array.from({ length: 5 }, (_, i) => {
                    const x = bx0 + ((i + 1) * bw) / 5;
                    return <line key={i} x1={x} y1={by0} x2={x} y2={by0 + bh} stroke="#000" strokeOpacity={0.14} strokeWidth={2} />;
                  })}
                  <line x1={bx0} y1={by0 + bh * 0.5} x2={bx0 + bw} y2={by0 + bh * 0.5} stroke="#000" strokeOpacity={0.14} strokeWidth={2} />
                  <rect x={bx0} y={by0 + bh * 0.72} width={bw} height={18} fill="#E5B93A" opacity={0.28} />
                </g>
              );
            }
            return null;
          })()}
          <rect x={r.back.x0} y={r.back.y0} width={r.back.x1 - r.back.x0} height={14} fill="#000" opacity={0.12} pointerEvents="none" />
          <rect x={r.back.x0} y={r.back.y1 - 14} width={r.back.x1 - r.back.x0} height={14} fill={T.trim} />
          {walls(t, parallaxX)}
          {flats(t)}
          <rect x={r.back.x0} y={r.back.y0} width={r.back.x1 - r.back.x0} height={r.back.y1 - r.back.y0} fill={`url(#${id}backHaze_${skySuffix})`} pointerEvents="none" />
          <LightVeil id={`${id}v`} lights={[...lamps.map((l) => pendantLight(r, l.u, l.w)), ...windows.map((x): [number, number, number] => [backX(r, x.u + x.len / 2), 360, 420])]} o={T.veil * 0.72} />
        </g>
      );
    // Volumetric foreground atmosphere rendered OVER characters & furniture so light shafts, lamp cones, dust,
    // outdoor weather, and twilight/night environmental shading genuinely wrap around characters instead of sitting behind them.
    const Atmosphere: Placed['Atmosphere'] = ({ t, id = 'pl' }) =>
      outdoor ? (
        <g pointerEvents="none">
          {moodName === 'dusk' || moodName === 'night' ? (
            <rect
              x={-1500}
              y={-1500}
              width={5000}
              height={4500}
              fill={moodName === 'night' ? '#0B1636' : '#1E2440'}
              opacity={moodName === 'night' ? 0.16 : 0.08}
              style={{ mixBlendMode: 'multiply' }}
            />
          ) : null}
          <Dust t={t} seed={7} x0={300} y0={200} w={1300} h={600} n={14} o={T.dust} />
          {renderWeather(t)}
        </g>
      ) : (
        <g pointerEvents="none">
          <defs>
            {windows.map((_, i) => (
              <linearGradient key={`awb${i}`} id={`${id}awbeam_${skySuffix}_${i}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={beamStyle.c0} stopOpacity={beamStyle.o0} />
                <stop offset="55%" stopColor={beamStyle.c1} stopOpacity={beamStyle.o1} />
                <stop offset="100%" stopColor={beamStyle.c1} stopOpacity={0} />
              </linearGradient>
            ))}
            {(moodName === 'dusk' || moodName === 'night')
              ? lamps.map((_, i) => (
                  <linearGradient key={`alc${i}`} id={`${id}alcone_${skySuffix}_${i}`} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor={lampConeColor} stopOpacity={0.24} />
                    <stop offset="55%" stopColor={lampConeColor} stopOpacity={0.09} />
                    <stop offset="100%" stopColor={lampConeColor} stopOpacity={0} />
                  </linearGradient>
                ))
              : null}
          </defs>
          {/* Ambient environmental veil over characters & furniture in dusk/night so characters belong to the room lighting */}
          {moodName === 'dusk' || moodName === 'night' ? (
            <g>
              <LightVeil
                id={`${id}av`}
                lights={[
                  ...lamps.map((l) => pendantLight(r, l.u, l.w)),
                  ...windows.map((x): [number, number, number] => [backX(r, x.u + x.len / 2), 400, 520]),
                ]}
                o={T.veil * 0.44}
              />
              <rect
                x={-1500}
                y={-1500}
                width={5000}
                height={4500}
                fill={moodName === 'night' ? '#0C1736' : '#1A2442'}
                opacity={moodName === 'night' ? 0.14 : 0.08}
                style={{ mixBlendMode: 'multiply' }}
              />
            </g>
          ) : null}
          {/* Directional angled window light shafts crossing OVER characters & furniture (feathered volumetric god-rays) */}
          <g filter="url(#blur6)" style={{ mixBlendMode: 'screen' }}>
            {windows.map((x, i) => {
              const du = x.u + x.len / 2 < 0.5 ? 0.16 : -0.16;
              const tl = r.P(x.u, 0.15, 0);
              const tr = r.P(x.u + x.len, 0.15, 0);
              const br = r.P(x.u + x.len + du, 1, 0.68);
              const bl = r.P(x.u + du, 1, 0.68);
              return (
                <polygon
                  key={`wb${i}`}
                  points={`${tl.x.toFixed(1)},${tl.y.toFixed(1)} ${tr.x.toFixed(1)},${tr.y.toFixed(1)} ${br.x.toFixed(1)},${br.y.toFixed(1)} ${bl.x.toFixed(1)},${bl.y.toFixed(1)}`}
                  fill={`url(#${id}awbeam_${skySuffix}_${i})`}
                />
              );
            })}
            {/* Soft ceiling pendant lamp light cones crossing over characters in dusk/night */}
            {(moodName === 'dusk' || moodName === 'night')
              ? lamps.map((l, i) => {
                  const top = r.P(l.u, 0.18, l.w);
                  const bot = r.P(l.u, 1, l.w);
                  const k = r.s(l.w);
                  const pts = `${(top.x - 24 * k).toFixed(1)},${top.y.toFixed(1)} ${(top.x + 24 * k).toFixed(1)},${top.y.toFixed(1)} ${(bot.x + 205 * k).toFixed(1)},${bot.y.toFixed(1)} ${(bot.x - 205 * k).toFixed(1)},${bot.y.toFixed(1)}`;
                  return <polygon key={`lc${i}`} points={pts} fill={`url(#${id}alcone_${skySuffix}_${i})`} />;
                })
              : null}
          </g>
          <Dust t={t} seed={11} x0={380} y0={260} w={1040} h={480} n={22} o={T.dust} />
        </g>
      );
    const items: Placed['items'] = (t) => [
      ...resolved.filter((x) => x.def.kind === 'floor').map((x, i) => (
        <StageItem key={i} depth={x.name === 'chair' && x.opt?.face === 'back' ? x.w + x.deep + 0.025 : x.w + x.deep / 2}>
          {x.def.draw(ctx(x, t))}
        </StageItem>
      )),
      // Sort hanging ceiling pendants at their true depth w instead of pinning them behind every character
      ...(!outdoor
        ? lamps.map((l, i) => (
            <StageItem key={`lamp-${i}`} depth={l.w}>
              <Pendant r={r} u={l.u} w={l.w} t={t} glow={T.lamps ? 0.55 : 0.12} cone={T.lamps ? 0.24 : 0.04} />
            </StageItem>
          ))
        : []),
    ];
    const findPiece = finderOf(resolved);
    // seats always come from the front layout: a shot in the reverse/side view transforms the people itself
    const frontSeat = (id: string, i = 0) => {
      const found = findFront(id, i);
      if (!found) throw new Error(missingPieceMessage(id, frontList as never, 'place'));
      const { piece: x, idx } = found;
      if (!x.def.seats) throw new Error(`piece "${id}" has no seat: give the person an \`at\` instead.`);
      return x.def.seats(x, idx);
    };
    const frontSeatYaw = (id: string): number | undefined => {
      const face = findFront(id)?.piece.opt?.face;
      return face === 'right' ? 0.75 : face === 'left' ? -0.75 : undefined;
    };
    const zoneOf = (zone: string): { x: number; y: number; zoom: number } | null => {
      const z = zone.trim().toLowerCase();
      const named: Record<string, { u: number; w: number; v: number; zoom: number }> = {
        left: { u: 0.24, w: 0.36, v: 0.62, zoom: 1.22 },
        'corner-left': { u: 0.16, w: 0.2, v: 0.58, zoom: 1.3 },
        right: { u: 0.76, w: 0.36, v: 0.62, zoom: 1.22 },
        'corner-right': { u: 0.84, w: 0.2, v: 0.58, zoom: 1.3 },
        back: { u: 0.5, w: 0.14, v: 0.56, zoom: 1.2 },
        entry: { u: 0.5, w: 0.62, v: 0.68, zoom: 1.12 },
      };
      if (named[z]) {
        const n = named[z]!;
        const p = r.P(n.u, n.v, n.w);
        return { x: p.x, y: p.y, zoom: n.zoom };
      }
      const x = findPiece(zone)?.piece ?? resolved.find((item) => item.name.toLowerCase() === z);
      if (!x) return null;
      if (x.def.kind !== 'floor') {
        const p = r.P(x.u + x.len / 2, 0.5, 0.08);
        return { x: p.x, y: p.y, zoom: 1.3 };
      }
      const p = r.P(x.u + x.len / 2, 0.64, x.w + x.deep / 2);
      return { x: p.x, y: p.y, zoom: 1.26 };
    };
    return {
      ground: roomGround(r),
      Shell,
      Atmosphere,
      items,
      mood: moodName,
      lightDir,
      fgKind,
      seat: frontSeat,
      seatYaw: frontSeatYaw,
      has: (id) => !!findPiece(id),
      wantsStool: (id) => !!findFront(id)?.piece.def.stool || /^stool[1-4]?$/i.test(id),
      pointOf: (id) => {
        const x = findPiece(id)?.piece;
        if (!x) throw new Error(missingPieceMessage(id, resolved as never, view === 'front' ? 'place' : `${view} view`));
        if (x.def.kind !== 'floor') return r.P(x.u + x.len / 2, 0.45, 0);
        return r.P(x.u + x.len / 2, x.def.top ?? 0.8, x.w + x.deep / 2);
      },
      pieceAt: (u, w) =>
        resolved.find((x) => x.def.kind === 'floor' && /desk|table|counter|bed|podium|sink|dashboard/.test(x.name) && u >= x.u - 0.01 && u <= x.u + x.len + 0.01 && w >= x.w - 0.03 && w <= x.w + x.deep + 0.03)?.id,
      zoneOf,
      viewOf,
      tokens: T,
      outdoor,
      view,
      get reverse(): Placed {
        return viewOf('reverse');
      },
    };
  };
  const cache = new Map<PlaceView, Placed>();
  const findFront = finderOf(frontList);
  const viewOf = (view: PlaceView): Placed => {
    const hit = cache.get(view);
    if (hit) return hit;
    const list =
      view === 'reverse' ? reverseList :
      view === 'left' ? leftList :
      view === 'right' ? rightList :
      frontList;
    const viewLamps = lights.map((l) => spotForView(l, view));
    const built = build(list, viewLamps, view);
    cache.set(view, built);
    return built;
  };
  return viewOf('front');
};
