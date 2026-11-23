import React from 'react';

// The shapes this file reads from the rig, declared here (not imported) so it compiles against every engine copy:
// older rigs have fewer hairstyles and no `talk`.
type HeadShapeKind = 'round' | 'oval' | 'square' | 'narrow';
type Look = {
  skin: string; skinShade: string; jacket: string; jacketShade: string; accent: string; line: string; face: string; hair: string;
  extra?: string; accessory?: string;
  cast?: { eyeR?: [number, number]; browW?: number; noseK?: number; headShape?: HeadShapeKind; face?: { eyes?: 'round' | 'almond' | 'sleepy' | 'wide' } };
};
type Pose = { yaw: number; tilt: number; headTilt: number; brow?: string; expr: string; blink: number; look: number; glasses: number; sway?: number; talk?: number };

// Views of the character. `yaw` is the turn angle of the body, as a number you can read like a compass:
//    0 front · ±0.45 three-quarter · ±1 profile (facing screen-right when > 0) · ±2 seen from behind.
// The front keeps the rig's own head. A three-quarter view adds a nose to it. Profile and back swap in a head drawn
// for that view (the face of the front head cannot be turned into a profile by sliding it), and a back view also
// drops the front details of the jacket. Hair, hats and gear follow the Look's `extra` and `accessory`.

const HEAD = { x: 0, y: -176, r: 62 };
const Y = HEAD.y;

export type View = 'front' | 'three-quarter' | 'profile' | 'back';

/** Which view a yaw is: front under 0.2, three-quarter to 0.72, profile to 1.3, then from behind. */
export const viewOf = (yaw: number): View => {
  const a = Math.abs(yaw);
  return a < 0.2 ? 'front' : a < 0.72 ? 'three-quarter' : a <= 1.3 ? 'profile' : 'back';
};

/** The width-relevant turn: 0 face-on, 1 in profile, and back to 0 as the character turns away (yaw 2 = from behind). */
export const foldYaw = (yaw: number): number => {
  const a = Math.abs(yaw);
  return a <= 1 ? a : Math.max(0, 2 - a);
};

type Ctx = { L: Look; s: 1 | -1; pose: Pose; headShape?: HeadShapeKind };
const tint = (line: string, fill?: string): string => {
  if (!fill || !fill.startsWith('#') || !line.startsWith('#')) return line;
  const p = (h: string) => {
    const r = h.length === 4 ? h[1]! + h[1]! + h[2]! + h[2]! + h[3]! + h[3]! : h.slice(1, 7);
    if (r.length !== 6) return null;
    const n = parseInt(r, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255] as const;
  };
  const a = p(line);
  const b = p(fill);
  if (!a || !b) return line;
  const ch = (v: number) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0');
  return `#${ch(a[0] * 0.44 + b[0] * 0.36 * 0.56)}${ch(a[1] * 0.44 + b[1] * 0.36 * 0.56)}${ch(a[2] * 0.44 + b[2] * 0.36 * 0.56)}`;
};
const stroke = (L: Look, fill?: string) => ({ stroke: tint(L.line, fill), strokeWidth: 2.35, strokeLinejoin: 'round' as const });

const headScaleTransform = (shape?: HeadShapeKind): string | undefined => {
  if (shape === 'oval') return `translate(0 ${Y}) scale(0.95 1.05) translate(0 ${-Y})`;
  if (shape === 'narrow') return `translate(0 ${Y}) scale(0.91 1.03) translate(0 ${-Y})`;
  return undefined;
};
const SQUARE_PROFILE_SKULL = `M -58 ${Y - 10} Q -60 ${Y - 62} 0 ${Y - 62} Q 60 ${Y - 62} 58 ${Y - 10} L 54 ${Y + 26} Q 48 ${Y + 56} 10 ${Y + 60} Q -46 ${Y + 56} -54 ${Y + 24} Z`;
const SQUARE_BACK_SKULL = `M -58 ${Y - 12} Q -60 ${Y - 62} 0 ${Y - 62} Q 60 ${Y - 62} 58 ${Y - 12} L 53 ${Y + 24} Q 46 ${Y + 54} 0 ${Y + 60} Q -46 ${Y + 54} -53 ${Y + 24} Z`;
const CEL_HEAD_PROFILE = `M -16 ${Y - 57.8} A 60 60 0 0 0 -10 ${Y + 59.1} Q -42 ${Y + 4} -16 ${Y - 57.8} Z`;
const CEL_HEAD_BACK = `M 16 ${Y - 57.8} A 60 60 0 0 1 10 ${Y + 59.1} Q 44 ${Y + 4} 16 ${Y - 57.8} Z`;

// ---------------------------------------------------------------------------------------------- hair, profile

/** Hair and hats seen from the side, drawn for a character facing screen-right (the caller mirrors for the left). */
const HairProfile: React.FC<{ L: Look; pose: Pose }> = ({ L, pose }) => {
  const st = stroke(L, L.hair);
  switch (L.extra) {
    case 'bald':
    case 'hood':
      return null;
    case 'curls':
      return (
        <g>
          {/* the front curl stops above the brow: at -15° it sat on the eye, and a close-up in profile read as the back of
              a head (4v9iyhecgpu-1, S2). The mass goes down the back of the skull instead. */}
          {[-200, -175, -150, -125, -100, -75, -52].map((deg, k) => {
            const a = (deg * Math.PI) / 180;
            return <circle key={k} cx={Math.cos(a) * 52 - 4} cy={Y + Math.sin(a) * 52} r={24} fill={L.hair} />;
          })}
        </g>
      );
    case 'afro':
      return <circle cx={-12} cy={Y - 12} r={HEAD.r + 22} fill={L.hair} {...st} />;
    case 'bob':
      return (
        <g>
          <path d={`M 14 ${Y - 66} Q -84 ${Y - 66} -76 ${Y + 38} L -30 ${Y + 38} Q -36 ${Y - 4} 12 ${Y - 40} Z`} fill={L.hair} {...st} />
          <path d={`M -34 ${Y - 58} Q 22 ${Y - 86} 58 ${Y - 30} Q 26 ${Y - 44} -4 ${Y - 28} Z`} fill={L.hair} {...st} />
        </g>
      );
    case 'bunches':
      return (
        <g>
          <circle cx={-58} cy={Y - 28} r={24} fill={L.hair} {...st} />
          <circle cx={-48} cy={Y - 34} r={8} fill={L.accent} />
          <path d={`M -56 ${Y - 18} Q -54 ${Y - 68} 8 ${Y - 66} Q 58 ${Y - 62} 60 ${Y - 24} Q 40 ${Y - 44} 14 ${Y - 38} Q -20 ${Y - 46} -56 ${Y - 18} Z`} fill={L.hair} {...st} />
        </g>
      );
    case 'ponytail':
      return (
        <g>
          <g transform={`rotate(${(pose.sway ?? 0) * 0.6} -50 ${Y - 18})`}>
            <path d={`M -48 ${Y - 24} Q -96 ${Y - 40} -92 ${Y + 20} Q -66 ${Y + 12} -48 ${Y - 8} Z`} fill={L.hair} {...st} />
            <circle cx={-52} cy={Y - 18} r={8} fill={L.accent} />
          </g>
          <path d={`M -58 ${Y - 6} Q -60 ${Y - 68} 6 ${Y - 66} Q 52 ${Y - 62} 56 ${Y - 28} Q 30 ${Y - 48} 6 ${Y - 40} Q -30 ${Y - 40} -58 ${Y - 6} Z`} fill={L.hair} {...st} />
        </g>
      );
    case 'spiky':
      return (
        <path
          d={`M -58 ${Y - 10} L -74 ${Y - 44} L -44 ${Y - 44} L -42 ${Y - 80} L -14 ${Y - 56} L 6 ${Y - 90} L 22 ${Y - 56} L 48 ${Y - 76} L 52 ${Y - 40} Q 10 ${Y - 52} -10 ${Y - 30} Q -34 ${Y - 20} -58 ${Y - 10} Z`}
          fill={L.hair}
          {...st}
        />
      );
    case 'suit':
      return <path d={`M -60 ${Y - 8} Q -66 ${Y - 70} 6 ${Y - 68} Q 60 ${Y - 62} 58 ${Y - 22} Q 36 ${Y - 44} 4 ${Y - 42} Q -34 ${Y - 40} -60 ${Y - 8} Z`} fill={L.hair} {...st} />;
    case 'cap':
      return (
        <g>
          <path d={`M -62 ${Y - 22} A 62 56 0 0 1 62 ${Y - 22} Z`} fill={L.accent} {...st} />
          <path d={`M 24 ${Y - 22} L 100 ${Y - 14} Q 102 ${Y - 4} 28 ${Y - 8} Z`} fill={L.jacket} {...st} />
        </g>
      );
    case 'beanie':
      return (
        <g>
          <path d={`M -62 ${Y - 20} Q -64 ${Y - 76} 0 ${Y - 76} Q 64 ${Y - 76} 62 ${Y - 20} Z`} fill={L.accent} {...st} />
          <rect x={-65} y={Y - 32} width={130} height={18} rx={7} fill={L.jacket} {...st} />
          <circle cx={0} cy={Y - 82} r={12} fill={L.accent} {...st} />
        </g>
      );
    case 'helmet':
      return (
        <g>
          <path d={`M -68 ${Y + 8} A 68 68 0 1 1 68 ${Y + 8} L 54 ${Y + 28} L -54 ${Y + 28} Z`} fill={L.accent} {...st} />
          <path d={`M 8 ${Y - 24} L 64 ${Y - 24} L 64 ${Y + 6} L 8 ${Y + 6} Z`} fill="#1A2639" opacity={0.8} {...st} />
        </g>
      );
    default:
      // Pip's own: a small tuft
      return <path d={`M -6 ${Y - 60} q 10 -26 30 -18 q -16 2 -14 16 q -8 -10 -16 2 Z`} fill={L.hair} />;
  }
};

// ---------------------------------------------------------------------------------------------- head, profile

const eyeShape = (L: Look, pose: Pose, x: number, y: number): React.ReactNode => {
  const e = pose.expr;
  const open = pose.blink >= 0.95 ? 0.08 : e === 'tired' ? 0.5 : e === 'smug' || e === 'cool' ? 0.55 : e === 'disgust' ? 0.58 : e === 'sad' ? 0.68 : e === 'angry' ? 0.76 : e === 'furious' || e === 'shy' ? 0.84 : 1;
  const look = pose.look * 4;
  if (pose.blink >= 0.95) return <path d={`M ${x - 9} ${y + 1} Q ${x} ${y + 6.5} ${x + 9} ${y + 1}`} stroke={L.face} strokeWidth={3.6} fill="none" strokeLinecap="round" />;
  if (e === 'happy' || e === 'laugh') return <path d={`M ${x - 9} ${y + 3} Q ${x} ${y - 8.5} ${x + 9} ${y + 3}`} stroke={L.face} strokeWidth={4.2} fill="none" strokeLinecap="round" />;
  if (e === 'cry')
    return (
      <g>
        <path d={`M ${x - 10} ${y - 3} Q ${x} ${y + 7.5} ${x + 10} ${y - 3}`} stroke={L.face} strokeWidth={4.2} fill="none" strokeLinecap="round" />
        <path d={`M ${x - 5} ${y + 9} L ${x - 6} ${y + 32} Q ${x} ${y + 42} ${x + 6} ${y + 32} L ${x + 5} ${y + 9} Z`} fill="#7CC4F2" opacity={0.92} />
      </g>
    );
  if (e === 'scared' || e === 'terrified')
    return (
      <g>
        <ellipse cx={x} cy={y - 1} rx={e === 'terrified' ? 11 : 10} ry={e === 'terrified' ? 14 : 12} fill="#FBF8F3" stroke={L.face} strokeWidth={2.4} />
        <circle cx={x + 2 + look} cy={y} r={e === 'terrified' ? 3 : 4.2} fill={L.face} />
        <circle cx={x + 3.2 + look} cy={y - 1.5} r={1.3} fill="#FFFFFF" />
      </g>
    );
  if (e === 'dizzy') return <path d={`M ${x - 7} ${y - 7} L ${x + 7} ${y + 7} M ${x + 7} ${y - 7} L ${x - 7} ${y + 7}`} stroke={L.face} strokeWidth={3.8} strokeLinecap="round" />;
  if (e === 'oops') return <path d={`M ${x - 8} ${y - 6} L ${x + 4} ${y} L ${x - 8} ${y + 6}`} stroke={L.face} strokeWidth={4.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
  const big = e === 'shock';
  const eyeKind = L.cast?.face?.eyes;
  const isAlmond = !big && eyeKind === 'almond';
  const isWide = !big && eyeKind === 'wide';
  const isSleepy = !big && eyeKind === 'sleepy';
  const rx = big ? 11 : isAlmond ? 9.5 : isWide ? 9.6 : isSleepy ? 8.8 : Math.max(7.5, (L.cast?.eyeR?.[0] ?? 7) + 1.5);
  const ry = (big ? 13 : isAlmond ? 8.0 : isWide ? 11.8 : isSleepy ? 7.4 : Math.max(8.5, (L.cast?.eyeR?.[1] ?? 10) + 1)) * open;
  const px = x + 1.5 + look * 0.85;
  const pr = Math.min(rx, ry) * (big ? 0.56 : isWide ? 0.65 : 0.62);
  return (
    <g>
      {isAlmond ? (
        <path
          d={`M ${x - rx} ${y + 0.5} Q ${x} ${y - ry * 1.45} ${x + rx} ${y - 0.5} Q ${x} ${y + ry * 1.3} ${x - rx} ${y + 0.5} Z`}
          fill="#FBF8F3"
          stroke={L.face}
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
      ) : (
        <ellipse cx={x} cy={y} rx={rx} ry={ry} fill="#FBF8F3" stroke={L.face} strokeWidth={1.8} />
      )}
      <circle cx={px} cy={y + 0.5} r={Math.max(2.6, pr)} fill={L.face} />
      {open > 0.35 ? <circle cx={px + pr * 0.34} cy={y - pr * 0.34} r={big || isWide ? 2.5 : 2.0} fill="#FFFFFF" /> : null}
      {open > 0.42 ? <circle cx={px - pr * 0.32} cy={y + pr * 0.36} r={1.1} fill="#FFFFFF" opacity={0.82} /> : null}
      {/* Expressive upper lash arc + delicate eyelid crease */}
      <path d={`M ${x - rx - 1.2} ${y - ry * 0.25} Q ${x} ${y - ry * 1.28} ${x + rx + 1.4} ${y - ry * 0.15}`} stroke={L.face} strokeWidth={2.9} strokeLinecap="round" fill="none" />
      {open > 0.55 ? <path d={`M ${x - rx * 0.72} ${y - ry - 3.6} Q ${x} ${y - ry - 5.4} ${x + rx * 0.72} ${y - ry - 3.2}`} stroke={L.face} strokeWidth={1.2} strokeLinecap="round" fill="none" opacity={0.3} /> : null}
      {isSleepy && open > 0.35 ? (
        <path d={`M ${x - rx - 1} ${y - ry * 0.55} Q ${x} ${y - ry * 0.7} ${x + rx + 1} ${y - ry * 0.55}`} stroke={L.face} strokeWidth={3} strokeLinecap="round" fill="none" />
      ) : null}
      {e === 'smug' || e === 'cool' ? <path d={`M ${x - 11} ${y - 4} L ${x + 11} ${y - 2}`} stroke={L.face} strokeWidth={3.1} strokeLinecap="round" /> : null}
    </g>
  );
};

const browPath = (e: string, x: number, y: number): string => {
  switch (e) {
    case 'worried':
      return `M ${x - 10} ${y - 8} L ${x + 10} ${y - 16}`;
    case 'shock':
      return `M ${x - 10} ${y - 18} Q ${x} ${y - 26} ${x + 12} ${y - 18}`;
    case 'smug':
      return `M ${x - 10} ${y - 12} L ${x + 12} ${y - 18}`;
    case 'oops':
      return `M ${x - 10} ${y - 10} L ${x + 12} ${y - 6}`;
    case 'tired':
      return `M ${x - 11} ${y - 8} Q ${x} ${y - 12} ${x + 11} ${y - 9}`;
    // the profile looks screen-right: the inner end of the brow is the right one
    case 'sad':
    case 'cry':
    case 'shy':
      return `M ${x - 11} ${y - 9} L ${x + 11} ${y - 19}`;
    case 'scared':
    case 'terrified':
      return `M ${x - 10} ${y - 17} L ${x + 11} ${y - 27}`;
    case 'angry':
      return `M ${x - 11} ${y - 21} L ${x + 13} ${y - 9}`;
    case 'furious':
      return `M ${x - 12} ${y - 24} L ${x + 14} ${y - 7}`;
    case 'determined':
    case 'disgust':
      return `M ${x - 11} ${y - 17} L ${x + 12} ${y - 11}`;
    case 'laugh':
      return `M ${x - 10} ${y - 16} Q ${x} ${y - 24} ${x + 12} ${y - 17}`;
    default:
      return '';
  }
};

const MouthProfile: React.FC<{ L: Look; pose: Pose }> = ({ L, pose }) => {
  const x = 42;
  const y = Y + 30;
  const talk = Math.max(0, Math.min(1, pose.talk ?? 0));
  if (talk > 0.16 && pose.expr !== 'oops')
    return (
      <g>
        <ellipse cx={x} cy={y} rx={6 + talk * 3} ry={3 + talk * 9} fill="#5C2029" stroke={L.face} strokeWidth={1.6} />
        {talk > 0.42 ? <ellipse cx={x} cy={y + 3 + talk * 3} rx={3.5} ry={2.5} fill="#E06A72" /> : null}
      </g>
    );
  switch (pose.expr) {
    case 'happy':
      return (
        <g>
          <path d={`M ${x - 12} ${y - 4} Q ${x} ${y + 15} ${x + 8} ${y - 4} Z`} fill="#6A232B" stroke={L.face} strokeWidth={1.6} strokeLinejoin="round" />
          <path d={`M ${x - 9} ${y - 2.5} L ${x + 6} ${y - 2.5} Q ${x - 1} ${y + 2.5} ${x - 9} ${y - 2.5} Z`} fill="#FFFDF8" />
        </g>
      );
    case 'shock':
      return <ellipse cx={x + 2} cy={y + 2} rx={7} ry={10} fill="#5C2029" stroke={L.face} strokeWidth={1.8} />;
    case 'worried':
      return <path d={`M ${x - 12} ${y + 4} Q ${x - 4} ${y - 4} ${x + 2} ${y + 3} Q ${x + 8} ${y + 10} ${x + 12} ${y + 2}`} stroke={L.face} strokeWidth={3.6} fill="none" strokeLinecap="round" />;
    case 'smug':
    case 'cool':
      return <path d={`M ${x - 12} ${y + 3} Q ${x} ${y + 8} ${x + 10} ${y - 5}`} stroke={L.face} strokeWidth={3.6} fill="none" strokeLinecap="round" />;
    case 'sad':
      return <path d={`M ${x - 12} ${y + 8} Q ${x} ${y - 4} ${x + 10} ${y + 6}`} stroke={L.face} strokeWidth={3.6} fill="none" strokeLinecap="round" />;
    case 'angry':
      return <path d={`M ${x - 12} ${y + 7} Q ${x} ${y - 3} ${x + 10} ${y + 5}`} stroke={L.face} strokeWidth={4.2} fill="none" strokeLinecap="round" />;
    case 'determined':
      return <path d={`M ${x - 12} ${y + 3} L ${x + 9} ${y + 2}`} stroke={L.face} strokeWidth={3.8} fill="none" strokeLinecap="round" />;
    case 'shy':
      return <g><path d={`M ${x - 8} ${y + 2} Q ${x} ${y + 7} ${x + 7} ${y + 1}`} stroke={L.face} strokeWidth={3.6} fill="none" strokeLinecap="round" /><ellipse cx={x - 10} cy={y - 22} rx={10} ry={6} fill="#F08A8A" opacity={0.6} /></g>;
    case 'scared':
      return <path d={`M ${x - 12} ${y + 4} l 5 -6 l 5 6 l 5 -6 l 5 5`} stroke={L.face} strokeWidth={3.6} fill="none" strokeLinecap="round" strokeLinejoin="round" />;
    case 'disgust':
      return <g><path d={`M ${x - 12} ${y + 6} Q ${x - 5} ${y - 4} ${x + 1} ${y + 3} Q ${x + 6} ${y + 8} ${x + 10} ${y}`} stroke={L.face} strokeWidth={3.6} fill="none" strokeLinecap="round" /><path d={`M ${x + 1} ${y + 6} q 2 10 7 8 q 4 -2 2 -10 Z`} fill="#E06A6A" stroke={L.face} strokeWidth={2} /></g>;
    case 'cry':
      return <path d={`M ${x - 12} ${y + 11} Q ${x - 10} ${y - 7} ${x} ${y - 7} Q ${x + 8} ${y - 7} ${x + 10} ${y + 10} Q ${x} ${y + 5} ${x - 12} ${y + 11} Z`} fill="#5C2029" stroke={L.face} strokeWidth={1.8} />;
    case 'terrified':
      return <path d={`M ${x - 9} ${y - 6} Q ${x} ${y - 11} ${x + 8} ${y - 6} L ${x + 9} ${y + 13} Q ${x} ${y + 20} ${x - 10} ${y + 13} Z`} fill="#5C2029" stroke={L.face} strokeWidth={1.8} />;
    case 'furious':
      return <g><path d={`M ${x - 14} ${y - 5} L ${x + 10} ${y - 5} L ${x + 8} ${y + 11} L ${x - 11} ${y + 11} Z`} fill="#5C2029" stroke={L.face} strokeWidth={2.2} strokeLinejoin="round" /><path d={`M ${x - 10} ${y - 2} L ${x + 8} ${y - 2} L ${x + 7} ${y + 3} L ${x - 9} ${y + 3} Z`} fill="#FFFDF8" /></g>;
    case 'laugh':
      return <g><path d={`M ${x - 16} ${y - 7} Q ${x} ${y + 27} ${x + 10} ${y - 7} Z`} fill="#6A232B" stroke={L.face} strokeWidth={1.8} strokeLinejoin="round" /><path d={`M ${x - 12} ${y - 4.5} L ${x + 8} ${y - 4.5} Q ${x - 2} ${y + 2.5} ${x - 12} ${y - 4.5} Z`} fill="#FFFDF8" /></g>;
    default:
      return <path d={`M ${x - 12} ${y} Q ${x} ${y + 4} ${x + 9} ${y}`} stroke={L.face} strokeWidth={3.6} fill="none" strokeLinecap="round" />;
  }
};

/** A head in profile facing screen-right: skull, nose, ear, one eye, mouth, hair and gear. */
const ProfileHead: React.FC<Ctx> = ({ L, pose, headShape }) => {
  const st = stroke(L, L.skin);
  const ex = 32;
  const ey = Y - 5;
  const hairBehind = L.extra === 'afro' || L.extra === 'ponytail';
  const shape = headShape ?? L.cast?.headShape ?? 'round';
  const scaleT = headScaleTransform(shape);
  return (
    <g transform={scaleT}>
      {hairBehind ? <HairProfile L={L} pose={pose} /> : null}
      {shape === 'square' ? <path d={SQUARE_PROFILE_SKULL} fill={L.skin} {...st} /> : <circle cx={0} cy={Y} r={HEAD.r} fill={L.skin} {...st} />}
      <path d={`M -4 ${Y + 60} A ${HEAD.r} ${HEAD.r} 0 0 0 -58 ${Y + 20} A 70 70 0 0 1 -4 ${Y + 60} Z`} fill={L.skinShade} />
      <path d={CEL_HEAD_PROFILE} fill="rgba(26, 18, 44, 0.16)" />
      {/* sunlit rim highlight along brow/forehead and warm editorial cheek blush */}
      <path d={`M 12 ${Y - 56} A 57 57 0 0 1 56 ${Y - 12}`} stroke="#FFF5DC" strokeWidth={4} strokeLinecap="round" fill="none" opacity={0.44} />
      <ellipse cx={30} cy={Y + 14} rx={12} ry={6.5} fill="#E87B74" opacity={0.26} />
      {/* the nose, in front of the skull */}
      <g transform={`translate(57 ${Y + 6}) scale(${L.cast?.noseK ?? 1}) translate(-57 ${-(Y + 6)})`}>
        <path d={`M 54 ${Y - 7} Q 85 ${Y + 6} 54 ${Y + 18} Z`} fill={L.skin} />
        <path d={`M 57 ${Y - 7} Q 85 ${Y + 6} 57 ${Y + 18}`} fill="none" {...st} />
      </g>
      {/* the ear, set slightly back on the jaw hinge */}
      <ellipse cx={-16} cy={Y + 6} rx={8} ry={11.5} fill={L.skinShade} {...st} strokeWidth={2.2} />
      <path d={`M -18 ${Y + 1} Q -12 ${Y + 6} -17 ${Y + 13}`} stroke={tint(L.line, L.skin)} strokeWidth={1.8} fill="none" strokeLinecap="round" opacity={0.62} />
      {hairBehind ? null : <HairProfile L={L} pose={pose} />}
      {browPath(pose.brow ?? pose.expr, ex, ey) ? <path d={browPath(pose.brow ?? pose.expr, ex, ey)} stroke={L.face} strokeWidth={Math.min(4.4, L.cast?.browW ?? 4.2)} fill="none" strokeLinecap="round" /> : null}
      {eyeShape(L, pose, ex, ey)}
      <MouthProfile L={L} pose={pose} />
      {L.accessory === 'beard' ? <path d={`M 4 ${Y + 20} Q 6 ${Y + 64} 44 ${Y + 62} Q 62 ${Y + 56} 60 ${Y + 28} Q 40 ${Y + 38} 20 ${Y + 34} Z`} fill={L.hair} opacity={0.92} /> : null}
      {L.accessory === 'mustache' ? <path d={`M 50 ${Y + 22} Q 66 ${Y + 14} 74 ${Y + 24} Q 62 ${Y + 28} 50 ${Y + 26} Z`} fill={L.hair} /> : null}
      {L.accessory === 'glasses' || pose.glasses > 0.5 ? (
        <g>
          <circle cx={ex + 2} cy={ey} r={15} fill="#0D0F1C" opacity={0.85} stroke={L.face} strokeWidth={4} />
          <path d={`M ${ex - 13} ${ey - 2} L -14 ${Y - 4}`} stroke={L.face} strokeWidth={4} strokeLinecap="round" />
          <path d={`M ${ex - 6} ${ey + 6} L ${ex + 6} ${ey - 8}`} stroke="#fff" strokeWidth={3} strokeLinecap="round" opacity={0.85} />
        </g>
      ) : null}
      {L.accessory === 'headphones' || L.accessory === 'headset' ? (
        <g>
          <path d={`M -10 ${Y - 4} A 66 66 0 0 1 54 ${Y - 40}`} stroke={L.accent} strokeWidth={9} fill="none" strokeLinecap="round" />
          <rect x={-22} y={Y - 12} width={24} height={40} rx={10} fill={L.accent} {...st} />
          {L.accessory === 'headset' ? (
            <g>
              <path d={`M -10 ${Y + 28} Q 20 ${Y + 52} 50 ${Y + 40}`} stroke={L.line} strokeWidth={5} fill="none" strokeLinecap="round" />
              <circle cx={52} cy={Y + 40} r={6} fill={L.accent} stroke={L.line} strokeWidth={3} />
            </g>
          ) : null}
        </g>
      ) : null}
    </g>
  );
};

// ---------------------------------------------------------------------------------------------- head, back

/** The back of a head: ears at the sides, hair or hat over the whole skull. No face. */
const BackHead: React.FC<Ctx> = ({ L, pose, headShape }) => {
  const hair = L.extra === 'hood' ? L.jacket : L.hair;
  const st = stroke(L, hair);
  const skinSt = stroke(L, L.skin);
  const shape = headShape ?? L.cast?.headShape ?? 'round';
  const scaleT = headScaleTransform(shape);
  const bowl = `M -60 ${Y + 16} A 62 62 0 1 1 60 ${Y + 16} Q 40 ${Y + 46} 0 ${Y + 48} Q -40 ${Y + 46} -60 ${Y + 16} Z`;
  const ears = (
    <g>
      <circle cx={-61} cy={Y + 8} r={11} fill={L.skin} {...skinSt} />
      <circle cx={61} cy={Y + 8} r={11} fill={L.skin} {...skinSt} />
    </g>
  );
  const skull = (
    <g>
      {shape === 'square' ? <path d={SQUARE_BACK_SKULL} fill={L.skin} {...skinSt} /> : <circle cx={0} cy={Y} r={HEAD.r} fill={L.skin} {...skinSt} />}
      <path d={CEL_HEAD_BACK} fill="rgba(22, 16, 40, 0.16)" />
    </g>
  );
  const body = (() => {
    switch (L.extra) {
      case 'bald':
        return <g>{ears}{skull}</g>;
      case 'suit':
        return <g>{ears}<path d={bowl} fill={hair} {...st} /></g>;
      case 'afro':
        return <g>{ears}<circle cx={0} cy={Y - 10} r={HEAD.r + 22} fill={hair} {...st} /></g>;
      case 'curls':
        return (
          <g>
            {ears}
            <path d={bowl} fill={hair} {...st} />
            {[-160, -130, -100, -70, -40, -10, 20, 160, 190].map((deg, k) => {
              const a = (deg * Math.PI) / 180;
              return <circle key={k} cx={Math.cos(a) * 54} cy={Y + Math.sin(a) * 50} r={22} fill={hair} />;
            })}
          </g>
        );
      case 'bob':
        return (
          <g>
            <path d={`M -76 ${Y + 38} Q -88 ${Y - 74} 0 ${Y - 76} Q 88 ${Y - 74} 76 ${Y + 38} Q 38 ${Y + 54} 0 ${Y + 52} Q -38 ${Y + 54} -76 ${Y + 38} Z`} fill={hair} {...st} />
          </g>
        );
      case 'bunches':
        return (
          <g>
            {ears}
            {[-1, 1].map((sd) => (
              <g key={sd}>
                <circle cx={sd * 72} cy={Y - 24} r={24} fill={hair} {...st} />
                <circle cx={sd * 55} cy={Y - 30} r={8} fill={L.accent} />
              </g>
            ))}
            <path d={bowl} fill={hair} {...st} />
          </g>
        );
      case 'ponytail':
        return (
          <g>
            {ears}
            <path d={`M -14 ${Y - 30} Q -34 ${Y + 26} -8 ${Y + 74} Q 16 ${Y + 26} 14 ${Y - 30} Z`} fill={hair} {...st} />
            <path d={bowl} fill={hair} {...st} />
            <circle cx={0} cy={Y - 20} r={8} fill={L.accent} />
          </g>
        );
      case 'spiky':
        return (
          <g>
            {ears}
            <path d={bowl} fill={hair} {...st} />
            <path d={`M -60 ${Y - 24} L -72 ${Y - 58} L -40 ${Y - 52} L -30 ${Y - 88} L -2 ${Y - 62} L 22 ${Y - 90} L 32 ${Y - 56} L 62 ${Y - 70} L 58 ${Y - 24} Z`} fill={hair} {...st} />
          </g>
        );
      case 'cap':
        return (
          <g>
            {ears}
            <path d={bowl} fill={hair} {...st} />
            <path d={`M -62 ${Y - 20} A 62 58 0 0 1 62 ${Y - 20} Z`} fill={L.accent} {...st} />
            <rect x={-26} y={Y - 22} width={52} height={12} rx={3} fill={L.jacket} {...st} />
          </g>
        );
      case 'beanie':
        return (
          <g>
            {ears}
            <path d={bowl} fill={hair} {...st} />
            <path d={`M -62 ${Y - 20} Q -64 ${Y - 76} 0 ${Y - 76} Q 64 ${Y - 76} 62 ${Y - 20} Z`} fill={L.accent} {...st} />
            <rect x={-65} y={Y - 32} width={130} height={18} rx={7} fill={L.jacket} {...st} />
            <circle cx={0} cy={Y - 82} r={12} fill={L.accent} {...st} />
          </g>
        );
      case 'helmet':
        return (
          <g>
            {ears}
            <path d={`M -68 ${Y + 14} A 68 68 0 1 1 68 ${Y + 14} L 56 ${Y + 36} L -56 ${Y + 36} Z`} fill={L.accent} {...st} />
            <path d={`M -30 ${Y - 36} L 30 ${Y - 36} M -34 ${Y - 14} L 34 ${Y - 14}`} stroke={L.line} strokeWidth={4} strokeLinecap="round" />
          </g>
        );
      default:
        return (
          <g>
            {ears}
            <path d={bowl} fill={hair} {...st} />
            <path d={`M -6 ${Y - 60} q 10 -26 30 -18 q -16 2 -14 16 q -8 -10 -16 2 Z`} fill={hair} />
          </g>
        );
    }
  })();
  return (
    <g transform={scaleT}>
      {body}
      {L.accessory === 'headphones' || L.accessory === 'headset' ? (
        <g>
          <path d={`M -62 ${Y - 4} A 64 64 0 0 1 62 ${Y - 4}`} stroke={L.accent} strokeWidth={9} fill="none" strokeLinecap="round" />
          <rect x={-74} y={Y - 20} width={20} height={38} rx={9} fill={L.accent} {...st} />
          <rect x={54} y={Y - 20} width={20} height={38} rx={9} fill={L.accent} {...st} />
        </g>
      ) : null}
      {L.accessory === 'glasses' ? <path d={`M -62 ${Y - 4} L -50 ${Y - 6} M 62 ${Y - 4} L 50 ${Y - 6}`} stroke={L.face} strokeWidth={4} strokeLinecap="round" /> : null}
    </g>
  );
};

// ---------------------------------------------------------------------------------------------- three-quarter

/** A nose on the front head when it turns (the face has slid toward the side it faces). */
const Nose: React.FC<{ L: Look; yaw: number }> = ({ L, yaw }) => {
  const s = yaw > 0 ? 1 : -1;
  const a = Math.min(1, Math.abs(yaw) / 0.72);
  const x = yaw * 40 + s * 6;
  const y = Y + 10.5;
  const len = (7 + a * 12) * (L.cast?.noseK ?? 1);
  return (
    <g>
      <path d={`M ${x + s * 1} ${y - 5} Q ${x + s * (len * 0.9)} ${y + 3} ${x + s * 1} ${y + 8} Z`} fill={L.skinShade} opacity={0.54} />
      <path d={`M ${x} ${y - 7} Q ${x + s * len} ${y + 2} ${x + s * 2} ${y + 7.5}`} stroke={tint(L.line, L.skin)} strokeWidth={2.2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  );
};

// ---------------------------------------------------------------------------------------------- the pieces Hero uses

/** The head for a pose: the rig's own `head` in front and three-quarter views, a drawn profile or back head otherwise. */
export const ViewHead: React.FC<{ pose: Pose; L: Look; head: React.ReactNode; headGear?: React.ReactNode; headShape?: HeadShapeKind }> = ({ pose, L, head, headGear, headShape }) => {
  const v = viewOf(pose.yaw);
  if (v === 'front') return <>{head}</>;
  const T = `rotate(${pose.tilt}) rotate(${pose.headTilt} 0 ${Y + 40})`;
  if (v === 'three-quarter')
    return (
      <>
        {head}
        <g transform={T}>
          <Nose L={L} yaw={pose.yaw} />
        </g>
      </>
    );
  const s: 1 | -1 = pose.yaw > 0 ? 1 : -1;
  return (
    <g transform={T}>
      <g transform={s < 0 ? 'scale(-1 1)' : undefined}>{v === 'profile' ? <ProfileHead L={L} s={s} pose={pose} headShape={headShape} /> : <BackHead L={L} s={s} pose={pose} headShape={headShape} />}</g>
      {headGear}
    </g>
  );
};

/** The jacket: unchanged except from behind, where the collar, zip and tie of the front are not there. */
export const ViewTorso: React.FC<{ pose: Pose; L: Look; torso: React.ReactNode }> = ({ pose, L, torso }) => {
  if (viewOf(pose.yaw) !== 'back') return <>{torso}</>;
  const kw = 1 - 0.4 * foldYaw(pose.yaw);
  const jLine = tint(L.line, L.jacket);
  return (
    <g transform={`rotate(${pose.tilt}) scale(${kw} 1)`}>
      <path d="M -46 -112 Q 0 -124 46 -112 L 40 2 Q 0 12 -40 2 Z" fill={L.jacket} stroke={jLine} strokeWidth={2.3} strokeLinejoin="round" />
      <path d="M 10 -116 Q 30 -114 46 -112 L 40 2 Q 26 8 12 9 Z" fill={L.jacketShade} opacity={0.65} />
      <path d="M 18 -116 Q 32 -114 44 -111 L 38 1 Q 28 6 16 7 Q 22 -52 18 -116 Z" fill="rgba(22, 16, 40, 0.14)" />
      <path d="M -41 -108 L -36 -2" stroke="#FFF5DC" strokeWidth={2.8} strokeLinecap="round" fill="none" opacity={0.38} />
      <path d="M 0 -108 L 0 4" stroke={L.jacketShade} strokeWidth={2.4} opacity={0.68} />
    </g>
  );
};
