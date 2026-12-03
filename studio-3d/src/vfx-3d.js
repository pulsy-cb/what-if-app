import * as THREE from 'three';
import { getHandheldDriftOffset } from './motion-curves.js';

export { getHandheldDriftOffset };

function hash01(i, salt = 1) {
  const x = Math.sin(i * 127.1 + salt * 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

const VFX_PRESETS = {
  rain: { count: 180, color: 0xa5d8ff, color2: 0xe0f2fe, shape: 'streak', size: [0.015, 0.24], vel: [0.2, -5.2, 0.0], spread: [4.5, 3.6, 4.5], origin: [0, 2.2, 0] },
  snow: { count: 140, color: 0xffffff, color2: 0xe2e8f0, shape: 'dot', size: [0.035, 0.035], vel: [0.18, -0.85, 0.10], spread: [4.5, 3.5, 4.5], origin: [0, 2.0, 0] },
  petals: { count: 70, color: 0xf9a8d4, color2: 0xfbcfe8, shape: 'petal', size: [0.055, 0.035], vel: [0.45, -0.65, 0.15], spread: [4.2, 3.2, 4.2], origin: [0, 2.0, 0] },
  confetti: { count: 110, color: 0xfde047, color2: 0xf43f5e, shape: 'petal', size: [0.05, 0.03], vel: [0.15, -1.15, 0.15], spread: [3.6, 3.0, 3.6], origin: [0, 2.1, 0] },
  sparkles: { count: 48, color: 0xfef08a, color2: 0xffffff, shape: 'dot', size: [0.045, 0.045], vel: [0.05, 0.45, 0.05], spread: [2.2, 2.0, 2.2], origin: [0, 1.1, 0] },
  dark_aura: { count: 55, color: 0x3b0764, color2: 0x1e1b4b, shape: 'dot', size: [0.08, 0.14], vel: [0.0, 0.75, 0.0], spread: [1.3, 1.8, 1.3], origin: [0, 0.9, 0] },
  dust_motes: { count: 50, color: 0xfef9c3, color2: 0xfde68a, shape: 'dot', size: [0.025, 0.025], vel: [0.08, 0.12, 0.05], spread: [3.8, 2.5, 3.8], origin: [0, 1.3, 0] },
};

/**
 * Deterministic 3D scene particle VFX (supports presets + arbitrary `custom_particles`).
 */
export function applySceneVfx3D(scene, vfxList = [], tSec = 0) {
  const cache = (scene.userData.__vfx3dCache ??= new Map());
  for (const grp of cache.values()) grp.visible = false;
  if (!Array.isArray(vfxList) || !vfxList.length) return;

  vfxList.forEach((vfx, idx) => {
    if (vfx.startSec !== undefined && tSec < vfx.startSec) return;
    if (vfx.endSec !== undefined && tSec > vfx.endSec) return;
    const preset = VFX_PRESETS[vfx.type];
    if (!preset && vfx.type !== 'custom_particles') return;

    const cfg = {
      count: vfx.count ?? preset?.count ?? 60,
      color: vfx.color ?? preset?.color ?? 0xfef08a,
      color2: vfx.color2 ?? preset?.color2 ?? 0xffffff,
      size: vfx.size ?? preset?.size ?? [0.04, 0.04],
      vel: vfx.velocity ?? preset?.vel ?? [0, 0.5, 0],
      spread: vfx.spread ?? preset?.spread ?? [3.0, 2.5, 3.0],
      origin: vfx.origin ?? preset?.origin ?? [0, 1.2, 0],
    };

    const key = `${idx}_${vfx.type}_${cfg.count}_${cfg.color}`;
    let grp = cache.get(key);
    if (!grp) {
      grp = new THREE.Group();
      const geo = new THREE.PlaneGeometry(cfg.size[0], cfg.size[1]);
      const mat1 = new THREE.MeshBasicMaterial({ color: cfg.color, transparent: true, opacity: vfx.opacity ?? 0.85, side: THREE.DoubleSide });
      const mat2 = new THREE.MeshBasicMaterial({ color: cfg.color2, transparent: true, opacity: vfx.opacity ?? 0.85, side: THREE.DoubleSide });
      for (let i = 0; i < cfg.count; i++) {
        const m = new THREE.Mesh(geo, i % 2 === 0 ? mat1 : mat2);
        m.userData.seed = i + idx * 100;
        grp.add(m);
      }
      scene.add(grp);
      cache.set(key, grp);
    }

    grp.visible = true;
    const [sx, sy, sz] = cfg.spread;
    const [ox, oy, oz] = cfg.origin;
    const [vx, vy, vz] = cfg.vel;
    for (let i = 0; i < grp.children.length; i++) {
      const m = grp.children[i];
      const s = m.userData.seed;
      const x0 = (hash01(s, 1) - 0.5) * sx;
      const y0 = (hash01(s, 2) - 0.5) * sy;
      const z0 = (hash01(s, 3) - 0.5) * sz;
      const wrap = (val, span) => ((((val + span * 0.5) % span) + span) % span) - span * 0.5;
      m.position.set(
        ox + wrap(x0 + vx * tSec + Math.sin(tSec * 2 + s) * 0.08, sx),
        oy + wrap(y0 + vy * tSec, sy),
        oz + wrap(z0 + vz * tSec, sz)
      );
      if (vfx.type === 'confetti' || vfx.type === 'petals') {
        m.rotation.set(tSec * 2.4 + s, tSec * 1.9 + s, s);
      }
    }
  });
}

/**
 * Screen-space 2.5D anime VFX overlays (`speed_lines`, `impact_flash`, `dramatic_vignette`, `flashback_glow`).
 */
export function drawPostVfx2D(ctx, vfxList = [], tSec = 0, cutStartSec = 0, W = 1080, H = 1920) {
  if (!Array.isArray(vfxList) || !vfxList.length) return;
  for (const vfx of vfxList) {
    if (vfx.startSec !== undefined && tSec < vfx.startSec) continue;
    if (vfx.endSec !== undefined && tSec > vfx.endSec) continue;

    if (vfx.type === 'speed_lines') {
      ctx.save();
      const cx = W / 2, cy = H * 0.45;
      const count = vfx.count ?? 44;
      ctx.strokeStyle = vfx.color || 'rgba(255, 255, 255, 0.58)';
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + Math.sin(tSec * 14 + i) * 0.02;
        const r0 = Math.min(W, H) * (0.34 + hash01(i, Math.floor(tSec * 15)) * 0.14);
        const r1 = Math.max(W, H) * 0.95;
        ctx.lineWidth = 2 + hash01(i, 9) * 5;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
        ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
        ctx.stroke();
      }
      ctx.restore();
    } else if (vfx.type === 'impact_flash') {
      const dt = tSec - (vfx.startSec ?? cutStartSec);
      if (dt >= 0 && dt < 0.25) {
        const alpha = (1 - dt / 0.25) * (vfx.intensity ?? 0.65);
        ctx.save();
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        ctx.fillRect(0, 0, W, H);
        ctx.restore();
      }
    } else if (vfx.type === 'dramatic_vignette') {
      ctx.save();
      const g = ctx.createRadialGradient(W / 2, H * 0.45, Math.min(W, H) * 0.26, W / 2, H * 0.45, Math.max(W, H) * 0.72);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(1, vfx.color || 'rgba(10, 12, 24, 0.62)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    } else if (vfx.type === 'flashback_glow') {
      ctx.save();
      // Warm golden radial edge vignette (clear center, warm memory glow on edges)
      const g = ctx.createRadialGradient(W * 0.5, H * 0.46, Math.min(W, H) * 0.24, W * 0.5, H * 0.46, Math.max(W, H) * 0.68);
      g.addColorStop(0, 'rgba(255, 248, 225, 0.03)');
      g.addColorStop(0.65, 'rgba(254, 240, 199, 0.16)');
      g.addColorStop(1, 'rgba(245, 208, 138, 0.42)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);

      // Subtle double memory film border
      const pad = Math.round(Math.min(W, H) * 0.024);
      ctx.strokeStyle = 'rgba(255, 250, 235, 0.48)';
      ctx.lineWidth = 4;
      ctx.strokeRect(pad, pad, W - pad * 2, H - pad * 2);
      ctx.strokeStyle = 'rgba(255, 250, 235, 0.24)';
      ctx.lineWidth = 2;
      ctx.strokeRect(pad + 10, pad + 10, W - (pad + 10) * 2, H - (pad + 10) * 2);

      // Soft deterministic floating memory dust motes
      for (let i = 0; i < 18; i++) {
        const px = ((hash01(i, 31) + tSec * (0.015 + hash01(i, 37) * 0.02)) % 1.0) * W;
        const py = ((hash01(i, 41) - tSec * (0.02 + hash01(i, 43) * 0.025) + 10.0) % 1.0) * H;
        const r = 2.5 + hash01(i, 47) * 4.5;
        ctx.fillStyle = `rgba(255, 251, 235, ${(0.28 + hash01(i, 53) * 0.35).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    } else if (vfx.type === 'burst') {
      const start = vfx.startSec ?? cutStartSec;
      const dur = vfx.durSec ?? 0.55;
      const dt = tSec - start;
      if (dt >= 0 && dt <= dur) {
        const alpha = (1 - dt / dur) * 0.85;
        ctx.save();
        const cx = (vfx.cx ?? 0.5) * W;
        const cy = (vfx.cy ?? 0.44) * H;
        const count = vfx.count ?? 28;
        ctx.strokeStyle = vfx.color || `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        ctx.lineCap = 'round';
        for (let i = 0; i < count; i++) {
          const ang = (i / count) * Math.PI * 2;
          const r0 = Math.min(W, H) * (0.28 + hash01(i, 7) * 0.14);
          const r1 = Math.max(W, H) * (0.68 + hash01(i, 13) * 0.28);
          ctx.lineWidth = 4 + hash01(i, 19) * 8;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * r0, cy + Math.sin(ang) * r0);
          ctx.lineTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
          ctx.stroke();
        }
        ctx.restore();
      }
    } else if (vfx.type === 'whip_blur') {
      const start = vfx.startSec ?? cutStartSec;
      const dur = vfx.durSec ?? 0.22;
      const dt = tSec - start;
      if (dt >= 0 && dt <= dur) {
        const alpha = (1 - dt / dur) * 0.28;
        ctx.save();
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
        for (let y = 0; y < H; y += 28) {
          ctx.fillRect(0, y, W, 6);
        }
        ctx.restore();
      }
    }
  }
}

export function getCameraShakeOffset(vfxList = [], tSec = 0, extraShake = null) {
  let amp = 0;
  let dt = 0;
  if (Array.isArray(vfxList)) {
    const sh = vfxList.find(
      (v) =>
        v.type === 'camera_shake' &&
        (v.startSec === undefined || tSec >= v.startSec) &&
        (v.endSec === undefined || tSec <= v.endSec)
    );
    if (sh) {
      amp = sh.intensity ?? 0.025;
      dt = Math.max(0, tSec - (sh.startSec ?? tSec));
    }
  }
  if (extraShake && extraShake.intensity > 0) {
    const eDt = Math.max(0, tSec - (extraShake.startSec ?? tSec));
    if (eDt <= (extraShake.durSec ?? 0.45)) {
      const eAmp = extraShake.intensity * Math.exp(-eDt * 6.5);
      if (eAmp > amp) {
        amp = eAmp;
        dt = eDt;
      }
    }
  }
  if (amp <= 1e-5) return [0, 0, 0];
  const decay = dt > 0 ? Math.exp(-dt * 4.5) : 1.0;
  const eff = amp * Math.max(0.25, decay);
  return [
    (Math.sin(tSec * 47.0) + Math.sin(tSec * 83.0) * 0.45) * eff,
    (Math.cos(tSec * 53.0) + Math.cos(tSec * 97.0) * 0.45) * eff * 0.8,
    0,
  ];
}

/**
 * Soft-blurred 2.5D foreground depth silhouette with horizontal parallax driven by `u`.
 * Supports: 'doorframe' | 'plant' | 'shoulder' | 'lamp' | 'curtain' | 'chair' | 'auto' | 'none'.
 */
export const VALID_FOREGROUND_KINDS = Object.freeze(['doorframe', 'plant', 'shoulder', 'lamp', 'curtain', 'chair', 'auto', 'none']);

export function drawForegroundDepth2D(ctx, kind, u = 0, W = 1080, H = 1920, seed = 0) {
  if (!kind || kind === 'none') return;
  const resolved = kind === 'auto'
    ? ['doorframe', 'plant', 'shoulder'][Math.abs(Number(seed) || 0) % 3]
    : kind;
  if (!['doorframe', 'plant', 'shoulder', 'lamp', 'curtain', 'chair'].includes(resolved)) return;

  const shift = (u - 0.5) * W * 0.045;
  ctx.save();
  try {
    if ('filter' in ctx) ctx.filter = 'blur(14px)';
    if (resolved === 'doorframe') {
      ctx.fillStyle = 'rgba(12, 14, 22, 0.34)';
      const w = W * 0.085;
      ctx.fillRect(-20 - shift, -20, w + 20, H + 40);
    } else if (resolved === 'plant') {
      ctx.fillStyle = 'rgba(16, 28, 20, 0.32)';
      const bx = W * 0.96 - shift;
      const by = H * 0.86;
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.translate(bx, by - i * H * 0.04);
        ctx.rotate(-0.45 - i * 0.22);
        ctx.beginPath();
        ctx.ellipse(0, 0, W * 0.14, W * 0.045, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else if (resolved === 'shoulder') {
      ctx.fillStyle = 'rgba(14, 16, 26, 0.36)';
      ctx.beginPath();
      ctx.ellipse(W * 0.06 - shift, H * 0.92, W * 0.26, H * 0.18, -0.25, 0, Math.PI * 2);
      ctx.fill();
    } else if (resolved === 'curtain') {
      ctx.fillStyle = 'rgba(18, 20, 34, 0.30)';
      ctx.beginPath();
      ctx.moveTo(W + 20 - shift, -20);
      ctx.lineTo(W * 0.86 - shift, -20);
      ctx.quadraticCurveTo(W * 0.93 - shift, H * 0.45, W * 0.82 - shift, H + 20);
      ctx.lineTo(W + 20 - shift, H + 20);
      ctx.closePath();
      ctx.fill();
    } else if (resolved === 'lamp') {
      ctx.fillStyle = 'rgba(18, 16, 22, 0.34)';
      const lx = W * 0.92 - shift;
      ctx.fillRect(lx, H * 0.22, W * 0.025, H * 0.85);
      ctx.beginPath();
      ctx.moveTo(lx - W * 0.11, H * 0.26);
      ctx.lineTo(lx + W * 0.12, H * 0.26);
      ctx.lineTo(lx + W * 0.07, H * 0.12);
      ctx.lineTo(lx - W * 0.06, H * 0.12);
      ctx.closePath();
      ctx.fill();
    } else if (resolved === 'chair') {
      ctx.fillStyle = 'rgba(18, 16, 24, 0.32)';
      ctx.beginPath();
      ctx.roundRect ? ctx.roundRect(W * 0.78 - shift, H * 0.74, W * 0.28, H * 0.32, 28) : ctx.rect(W * 0.78 - shift, H * 0.74, W * 0.28, H * 0.32);
      ctx.fill();
    }
  } finally {
    ctx.restore();
  }
}

/**
 * Kinetic cut-entry transitions ('whip' | 'whip-left' | 'whip-right' | 'flash' | 'fade' | 'glitch' | 'blackout').
 */
export function drawCutTransition2D(ctx, transition, tSec = 0, cutStartSec = 0, W = 1080, H = 1920) {
  if (!transition) return;
  const spec = typeof transition === 'string' ? { type: transition } : transition;
  const type = String(spec?.type || '').toLowerCase();
  if (!type || type === 'cut' || type === 'none') return;
  const dur = Math.max(0.08, Number(spec.durSec ?? (type === 'fade' ? 0.28 : 0.20)));
  const dt = tSec - cutStartSec;
  if (dt < 0 || dt > dur) return;
  const k = 1 - dt / dur;

  ctx.save();
  try {
    if (type === 'flash') {
      ctx.fillStyle = spec.color || `rgba(255, 255, 255, ${(k * 0.78).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    } else if (type === 'fade' || type === 'blackout') {
      ctx.fillStyle = spec.color || `rgba(8, 10, 18, ${(k * (type === 'blackout' ? 0.96 : 0.85)).toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    } else if (type === 'whip' || type === 'whip-left' || type === 'whip-right') {
      const dir = type === 'whip-left' ? -1 : 1;
      const alpha = k * 0.36;
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
      for (let y = 0; y < H; y += 22) {
        const w = W * (0.45 + hash01(y, 17) * 0.55);
        const x = dir > 0 ? (1 - k) * W * 0.3 : W - w - (1 - k) * W * 0.3;
        ctx.fillRect(x, y, w, 6);
      }
    } else if (type === 'glitch') {
      for (let i = 0; i < 9; i++) {
        const y = hash01(i, Math.floor(tSec * 30)) * H;
        const bh = 8 + hash01(i, 73) * 34;
        ctx.fillStyle = i % 2 === 0
          ? `rgba(244, 63, 94, ${(k * 0.38).toFixed(3)})`
          : `rgba(56, 189, 248, ${(k * 0.38).toFixed(3)})`;
        ctx.fillRect(0, y, W, bh);
      }
    }
  } finally {
    ctx.restore();
  }
}
