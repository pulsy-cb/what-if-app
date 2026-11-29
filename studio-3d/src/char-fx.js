import * as THREE from 'three';

function makeFxCanvas(w = 128, h = 128) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')];
}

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
  } else if (type === 'gloom_shadow') {
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(15, 23, 42, 0.92)');
    g.addColorStop(0.65, 'rgba(15, 23, 42, 0.55)');
    g.addColorStop(1, 'rgba(15, 23, 42, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.lineWidth = 3;
    for (let x = 8; x < 128; x += 10) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 100); ctx.stroke();
    }
  } else if (type === 'sweat_drop') {
    ctx.fillStyle = '#38BDF8';
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(64, 12);
    ctx.bezierCurveTo(96, 54, 100, 96, 64, 114);
    ctx.bezierCurveTo(28, 96, 32, 54, 64, 12);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath(); ctx.ellipse(52, 74, 8, 16, -0.2, 0, Math.PI * 2); ctx.fill();
  } else if (type === 'anger_vein') {
    ctx.strokeStyle = '#DC2626';
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    for (const [sx, sy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) {
      ctx.beginPath();
      ctx.moveTo(64 + sx * 12, 64 + sy * 44);
      ctx.quadraticCurveTo(64 + sx * 14, 64 + sy * 14, 64 + sx * 44, 64 + sy * 12);
      ctx.stroke();
    }
  } else if (type === 'smudge' || type === 'stain' || type === 'splatter') {
    // Organic clue/stain on face or clothes (e.g. chocolate near mouth, slime splatter on sweater!)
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
  } else if (type === 'shock_excl' || type === 'question_mark' || type === 'sparkles') {
    ctx.font = '900 84px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 10;
    ctx.strokeStyle = '#0F172A';
    const sym = type === 'shock_excl' ? '!' : type === 'question_mark' ? '?' : '✦';
    ctx.strokeText(sym, 64, 66);
    ctx.fillStyle = type === 'shock_excl' ? '#EF4444' : type === 'question_mark' ? '#F59E0B' : '#FDE047';
    ctx.fillText(sym, 64, 66);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

const DEFAULT_FX_PRESETS = {
  blush: { bone: 'head', pairs: [[-0.042, 0.055, 0.115], [0.042, 0.055, 0.115]], scale: 0.055 },
  tears: { bone: 'head', pairs: [[-0.036, 0.052, 0.118], [0.036, 0.052, 0.118]], scale: 0.052 },
  gloom_shadow: { bone: 'head', offset: [0, 0.115, 0.115], scale: 0.14 },
  sweat_drop: { bone: 'head', offset: [0.072, 0.125, 0.085], scale: 0.048 },
  anger_vein: { bone: 'head', offset: [0.058, 0.138, 0.095], scale: 0.045 },
  shock_excl: { bone: 'head', offset: [0.14, 0.24, 0.02], scale: 0.12, billboard: true },
  question_mark: { bone: 'head', offset: [0.14, 0.24, 0.02], scale: 0.12, billboard: true },
  sparkles: { bone: 'head', offset: [-0.13, 0.22, 0.04], scale: 0.11, billboard: true },
  smudge: { bone: 'head', offset: [0.022, 0.032, 0.118], scale: 0.036, color: '#4A2511' },
  bandage: { bone: 'head', offset: [-0.042, 0.052, 0.118], scale: 0.045, rotZ: -0.22 },
  bruise: { bone: 'head', offset: [0.038, 0.058, 0.116], scale: 0.046 },
  splatter: { bone: 'chest', offset: [0.02, 0.08, 0.135], scale: 0.16, color: '#22C55E' },
  stain: { bone: 'chest', offset: [-0.02, 0.06, 0.135], scale: 0.12, color: '#78350F' },
};

/**
 * Attach & animate emotional anime FX + arbitrary face/body clue decals (chocolate smudge,
 * slime splatter, bandage, blush, tears, gloom_shadow, sweat_drop, anger_vein) on any VRM bone.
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
    if (fx.type === 'sweat_drop') {
      entry.group.position.y = -((tSec * 0.03) % 0.025);
    } else if (fx.type === 'tears') {
      entry.group.position.y = -((tSec * 0.04) % 0.022);
    } else if (fx.type === 'shock_excl' || fx.type === 'sparkles') {
      const pulse = 1 + Math.sin(tSec * 10) * 0.08;
      entry.group.scale.setScalar(pulse);
    }
  });
}
