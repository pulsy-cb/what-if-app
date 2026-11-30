import * as THREE from 'three';

function makeFxCanvas(w = 128, h = 128) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

const SCREEN_SPACE_FX = new Set([
  'shock_excl',
  'question_mark',
  'sparkles',
  'sweat_drop',
  'anger_vein',
  'gloom_shadow',
  'dizzy',
  'focus',
  'thought',
]);

function createFxTexture(type, color = '#7C3AED', seed = 1) {
  const [c, ctx] = makeFxCanvas(128, 128);

  if (type === 'blush') {
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 58);
    g.addColorStop(0, 'rgba(244, 63, 94, 0.72)');
    g.addColorStop(0.55, 'rgba(244, 63, 94, 0.35)');
    g.addColorStop(1, 'rgba(244, 63, 94, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(225, 29, 72, 0.55)';
    ctx.lineWidth = 4;
    for (const x of [36, 56, 76, 96]) {
      ctx.beginPath(); ctx.moveTo(x - 6, 84); ctx.lineTo(x + 8, 44); ctx.stroke();
    }
  } else if (type === 'tears') {
    const g = ctx.createLinearGradient(0, 10, 0, 120);
    g.addColorStop(0, 'rgba(125, 211, 252, 0.92)');
    g.addColorStop(0.7, 'rgba(56, 189, 248, 0.78)');
    g.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(64, 64, 24, 52, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.85)';
    ctx.beginPath();
    ctx.ellipse(58, 38, 6, 14, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (type === 'smudge' || type === 'stain' || type === 'splatter') {
    ctx.fillStyle = color;
    const blobs = type === 'splatter' ? 11 : 6;
    for (let i = 0; i < blobs; i++) {
      const a = (i * 2.399 + seed * 1.1) % (Math.PI * 2);
      const dist = type === 'splatter' ? (i === 0 ? 0 : 18 + (i * 7) % 34) : (i === 0 ? 0 : 12 + (i * 5) % 20);
      const r = i === 0 ? 28 : 8 + ((i * 11 + seed * 3) % 16);
      ctx.beginPath();
      ctx.ellipse(64 + Math.cos(a) * dist, 64 + Math.sin(a) * dist, r * 1.15, r * 0.85, a, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.beginPath(); ctx.ellipse(54, 52, 10, 6, -0.4, 0, Math.PI * 2); ctx.fill();
  } else if (type === 'bandage') {
    ctx.fillStyle = '#F3E5AB';
    ctx.strokeStyle = '#92400E';
    ctx.lineWidth = 4;
    ctx.fillRect(14, 42, 100, 44);
    ctx.strokeRect(14, 42, 100, 44);
    ctx.fillStyle = '#E5D38E';
    ctx.fillRect(42, 44, 44, 40);
  } else if (type === 'bruise') {
    const g = ctx.createRadialGradient(64, 64, 8, 64, 64, 54);
    g.addColorStop(0, 'rgba(88, 28, 135, 0.72)');
    g.addColorStop(0.6, 'rgba(109, 40, 217, 0.35)');
    g.addColorStop(1, 'rgba(109, 40, 217, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const DEFAULT_FX_PRESETS = {
  blush: { bone: 'head', pairs: [[-0.042, 0.055, 0.115], [0.042, 0.055, 0.115]], scale: 0.055 },
  tears: { bone: 'head', pairs: [[-0.036, 0.052, 0.118], [0.036, 0.052, 0.118]], scale: 0.052 },
  smudge: { bone: 'head', offset: [0.022, 0.032, 0.118], scale: 0.036, color: '#4A2511' },
  bandage: { bone: 'head', offset: [-0.042, 0.052, 0.118], scale: 0.045, rotZ: -0.22 },
  bruise: { bone: 'head', offset: [0.038, 0.058, 0.116], scale: 0.046 },
  splatter: { bone: 'chest', offset: [0.02, 0.08, 0.135], scale: 0.16, color: '#22C55E' },
  stain: { bone: 'chest', offset: [-0.02, 0.06, 0.135], scale: 0.12, color: '#78350F' },
};

/**
 * Physical 3D bone-attached decals ONLY (smudge, stain, splatter, bandage, bruise, blush, tears).
 * Comic/anime head accents (sweat_drop, gloom_shadow, shock_excl, etc.) are drawn cleanly in 2D screen-space.
 */
export function applyCharacterFx(actor, fxList = [], tSec = 0) {
  const root = actor?.vrm?.scene;
  const hum = actor?.vrm?.humanoid;
  if (!root || !hum) return;

  const cache = (root.userData.__charFxCache ??= new Map());
  for (const entry of cache.values()) {
    entry.group.visible = false;
  }
  if (!Array.isArray(fxList) || !fxList.length) return;

  fxList.forEach((fx, idx) => {
    if (SCREEN_SPACE_FX.has(fx.type)) return;
    if (fx.startSec !== undefined && tSec < fx.startSec) return;
    if (fx.endSec !== undefined && tSec > fx.endSec) return;

    const preset = DEFAULT_FX_PRESETS[fx.type] || { bone: 'head', offset: [0, 0.06, 0.12], scale: 0.06 };
    const boneName = fx.bone || preset.bone || 'head';
    const key = `${idx}_${fx.type}_${boneName}_${fx.color || ''}_${fx.seed || 1}`;

    let entry = cache.get(key);
    if (!entry) {
      const boneNode = hum.getRawBoneNode(boneName) || hum.getNormalizedBoneNode(boneName) || root;
      const tex = createFxTexture(fx.type, fx.color || preset.color || '#7C3AED', fx.seed ?? idx + 1);
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: fx.opacity ?? 0.94,
        depthWrite: false,
        depthTest: true,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        side: THREE.DoubleSide,
      });
      const grp = new THREE.Group();
      const sc = fx.scale ?? preset.scale ?? 0.06;
      const offsets = preset.pairs && !fx.offset ? preset.pairs : [fx.offset || preset.offset || [0, 0.06, 0.12]];
      for (const off of offsets) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(sc, sc), mat);
        m.position.set(off[0], off[1], off[2]);
        m.rotation.z = fx.rotZ ?? preset.rotZ ?? 0;
        m.renderOrder = 10;
        grp.add(m);
      }
      boneNode.add(grp);
      entry = { group: grp, fx, preset };
      cache.set(key, entry);
    }

    entry.group.visible = true;
    if (fx.type === 'tears') {
      entry.group.position.y = -((tSec * 0.04) % 0.022);
    }
  });
}

/**
 * Screen-space 2D anime/comic character accents anchored to each actor's projected 3D head.
 * Eliminates hair-clipping / black-rectangle artifacts completely.
 */
export function drawCharacterFx2D(ctx, activeActors, camera, tSec = 0, W = 1080, H = 1920) {
  if (!Array.isArray(activeActors) || !activeActors.length || !camera) return;

  for (const { actor, sp } of activeActors) {
    const fxList = sp.charFx || [];
    if (!fxList.length) continue;

    const headNode = actor.vrm?.humanoid?.getNormalizedBoneNode('head');
    const headW = new THREE.Vector3();
    if (headNode) headNode.getWorldPosition(headW);
    else headW.copy(actor.vrm.scene.position).add(new THREE.Vector3(0, (actor.heightM || 1.65) * 0.88, 0));

    const topW = headW.clone().add(new THREE.Vector3(0, 0.20, 0));
    const projHead = headW.clone().project(camera);
    const projTop = topW.clone().project(camera);
    if (projHead.z > 1) continue;

    const hx = (projHead.x * 0.5 + 0.5) * W;
    const hy = (-projHead.y * 0.5 + 0.5) * H;
    const ty = (-projTop.y * 0.5 + 0.5) * H;
    const headPx = Math.max(44, Math.min(240, Math.abs(hy - ty) * 1.45));

    for (const fx of fxList) {
      if (!SCREEN_SPACE_FX.has(fx.type)) continue;
      if (fx.startSec !== undefined && tSec < fx.startSec) continue;
      if (fx.endSec !== undefined && tSec > fx.endSec) continue;

      const dt = Math.max(0, tSec - (fx.startSec ?? 0));
      const pop = Math.min(1, dt / 0.14);
      const scalePop = 0.7 + 0.3 * Math.sin(pop * Math.PI * 0.5);

      ctx.save();
      if (fx.type === 'shock_excl' || fx.type === 'question_mark' || fx.type === 'sparkles') {
        const px = hx + (fx.type === 'sparkles' ? -headPx * 0.85 : headPx * 0.78);
        const py = hy - headPx * 0.75;
        const pulse = (1 + Math.sin(tSec * 10) * 0.08) * scalePop;
        ctx.translate(px, py);
        ctx.scale(pulse, pulse);
        ctx.font = `900 ${Math.round(headPx * 0.72)}px sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = Math.max(6, headPx * 0.09);
        ctx.strokeStyle = '#0F172A';
        ctx.lineJoin = 'round';
        const sym = fx.type === 'shock_excl' ? '!' : fx.type === 'question_mark' ? '?' : '✦';
        ctx.strokeText(sym, 0, 0);
        ctx.fillStyle = fx.type === 'shock_excl' ? '#EF4444' : fx.type === 'question_mark' ? '#F59E0B' : '#FDE047';
        ctx.fillText(sym, 0, 0);
      } else if (fx.type === 'sweat_drop') {
        const dropY = (tSec * 28) % (headPx * 0.28);
        const px = hx + headPx * 0.56;
        const py = hy - headPx * 0.32 + dropY;
        const r = headPx * 0.17;
        ctx.translate(px, py);
        ctx.scale(scalePop, scalePop);
        ctx.fillStyle = '#38BDF8';
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(0, -r * 1.35);
        ctx.bezierCurveTo(r * 0.95, -r * 0.2, r * 1.0, r * 0.9, 0, r * 1.1);
        ctx.bezierCurveTo(-r * 1.0, r * 0.9, -r * 0.95, -r * 0.2, 0, -r * 1.35);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.ellipse(-r * 0.22, r * 0.25, r * 0.16, r * 0.34, -0.2, 0, Math.PI * 2);
        ctx.fill();
      } else if (fx.type === 'anger_vein') {
        const px = hx + headPx * 0.45;
        const py = hy - headPx * 0.48;
        const r = headPx * 0.16 * (1 + Math.sin(tSec * 12) * 0.08);
        ctx.translate(px, py);
        ctx.strokeStyle = '#DC2626';
        ctx.lineWidth = Math.max(4, headPx * 0.055);
        ctx.lineCap = 'round';
        for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
          ctx.beginPath();
          ctx.moveTo(sx * r * 0.25, sy * r);
          ctx.quadraticCurveTo(sx * r * 0.28, sy * r * 0.28, sx * r, sy * r * 0.25);
          ctx.stroke();
        }
      } else if (fx.type === 'gloom_shadow') {
        const px = hx;
        const py = hy - headPx * 1.38;
        const w = headPx * 0.95;
        const h = headPx * 0.42;
        ctx.strokeStyle = 'rgba(30, 41, 59, 0.85)';
        ctx.lineWidth = Math.max(3, headPx * 0.04);
        ctx.lineCap = 'round';
        for (let i = -3; i <= 3; i++) {
          const lx = px + i * (w / 7);
          const sway = Math.sin(tSec * 3 + i) * 3;
          ctx.beginPath();
          ctx.moveTo(lx, py);
          ctx.lineTo(lx + sway, py + h);
          ctx.stroke();
        }
      } else if (fx.type === 'dizzy') {
        const px = hx;
        const py = hy - headPx * 0.82;
        ctx.translate(px, py);
        for (let i = 0; i < 3; i++) {
          const ang = tSec * 4.5 + (i * Math.PI * 2) / 3;
          const sx = Math.cos(ang) * headPx * 0.48;
          const sy = Math.sin(ang) * headPx * 0.14;
          ctx.font = `900 ${Math.round(headPx * 0.28)}px sans-serif`;
          ctx.fillStyle = '#FACC15';
          ctx.strokeStyle = '#0F172A';
          ctx.lineWidth = 4;
          ctx.strokeText('★', sx, sy);
          ctx.fillText('★', sx, sy);
        }
      } else if (fx.type === 'focus') {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.lineWidth = 3;
        for (let i = 0; i < 16; i++) {
          const ang = (i / 16) * Math.PI * 2 + tSec * 0.4;
          const r0 = headPx * 0.85;
          const r1 = headPx * 1.45;
          ctx.beginPath();
          ctx.moveTo(hx + Math.cos(ang) * r0, hy + Math.sin(ang) * r0);
          ctx.lineTo(hx + Math.cos(ang) * r1, hy + Math.sin(ang) * r1);
          ctx.stroke();
        }
      } else if (fx.type === 'thought') {
        const px = hx + headPx * 0.85;
        const py = hy - headPx * 0.82;
        ctx.fillStyle = '#FFFFFF';
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 3;
        for (const [dx, dy, rad] of [[-headPx * 0.25, headPx * 0.22, headPx * 0.06], [-headPx * 0.12, headPx * 0.11, headPx * 0.09], [0, 0, headPx * 0.22]]) {
          ctx.beginPath();
          ctx.arc(px + dx, py + dy, rad, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
        if (fx.label) {
          ctx.font = `bold ${Math.round(headPx * 0.20)}px sans-serif`;
          ctx.fillStyle = '#0F172A';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(fx.label).slice(0, 6), px, py);
        }
      }
      ctx.restore();
    }
  }
}
