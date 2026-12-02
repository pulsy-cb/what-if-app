const SIDES = ['left', 'right'];
const SEGMENTS = {
  forearm: ['LowerArm', 'Hand'],
  shin: ['LowerLeg', 'Foot'],
};

const BONE_NAMES = ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head',
  ...SIDES.flatMap((side) => Object.values(SEGMENTS).flat().map((name) => side + name))];

export function readCollisionBones(actor, scratch) {
  const humanoid = actor.vrm.humanoid;
  const bones = {};
  for (const name of BONE_NAMES) {
    const node = humanoid?.getRawBoneNode?.(name) || humanoid?.getNormalizedBoneNode?.(name);
    if (node) bones[name] = node.getWorldPosition(scratch).toArray();
  }
  return bones;
}

function interpolate(a, b, t) {
  return a.map((v, i) => v + (b[i] - v) * t);
}

function distance(a, b) {
  return Math.hypot(...a.map((v, i) => v - b[i]));
}

function segmentDistance(point, a, b) {
  const delta = b.map((v, i) => v - a[i]);
  const lengthSquared = delta.reduce((sum, v) => sum + v * v, 0);
  const projection = delta.reduce((sum, v, i) => sum + v * (point[i] - a[i]), 0);
  return distance(point, interpolate(a, b, lengthSquared ? Math.max(0, Math.min(1, projection / lengthSquared)) : 0));
}

function rotateIntoProp(point, item) {
  const dx = point[0] - item.x;
  const dz = point[2] - item.z;
  const sin = Math.sin(item.rotY || 0);
  const cos = Math.cos(item.rotY || 0);
  return [dx * cos - dz * sin, point[1] - item.y, dx * sin + dz * cos];
}

/** Approximate deep intersections of the posed skeleton. Intended contacts stay below the depth tolerances. */
export function auditLimbCollisions(bones, roomItems, { actorId, heightM = 1.65, ignorePropIds = [] }) {
  const scale = heightM / 1.65;
  const torsoTop = bones.upperChest || bones.chest;
  const torsoBase = bones.spine || bones.hips;
  const issues = [];
  const ignored = new Set(ignorePropIds);
  const report = (code, limb, obstacle, depth, extra = {}) => {
    issues.push({
      code, severity: 'warning', actorId, limb, ...extra,
      obstacle, depthM: depth,
      detail: `${actorId} ${limb} intersects ${obstacle} by about ${Math.round(depth * 100)} cm`,
    });
  };

  for (const side of SIDES) {
    for (const [part, [start, end]] of Object.entries(SEGMENTS)) {
      const a = bones[side + start];
      const b = bones[side + end];
      if (!a || !b) continue;
      const limb = `${side} ${part}`;
      const samples = [0, 0.25, 0.5, 0.75, 1].map((t) => interpolate(a, b, t));
      if (part === 'forearm' && torsoTop && torsoBase) {
        const depth = 0.135 * scale - Math.min(...samples.map((p) => segmentDistance(p, torsoBase, torsoTop)));
        if (depth > 0.055 * scale) report('LIMB_SELF_INTERSECTION', limb, 'torso', depth);
      }
      if (part === 'forearm' && bones.head && bones.neck) {
        const head = interpolate(bones.neck, bones.head, 1.3);
        const depth = 0.085 * scale - Math.min(...samples.map((p) => distance(p, head)));
        if (depth > 0.045 * scale) report('LIMB_SELF_INTERSECTION', limb, 'head', depth);
      }

      for (const item of roomItems) {
        if (ignored.has(item.id) || item.dynamic || item.isFloorFlat || item.isWallFixture) continue;
        const bounds = item.localBounds;
        if (!bounds) continue;
        const min = [bounds.minX, bounds.minY, bounds.minZ];
        const max = [bounds.maxX, bounds.maxY, bounds.maxZ];
        const depth = Math.max(...samples.map((sample) => {
          const point = rotateIntoProp(sample, item);
          return Math.min(...point.flatMap((v, i) => [v - min[i], max[i] - v]));
        }));
        if (depth > 0.06) report('LIMB_PROP_INTERSECTION', limb, item.id, depth, { propId: item.id });
      }
    }
  }

  for (const [part, [start, end]] of Object.entries(SEGMENTS)) {
    const [a, b, c, d] = [bones['left' + start], bones['left' + end], bones['right' + start], bones['right' + end]];
    if (!a || !b || !c || !d) continue;
    // Ignore touching hands and feet. Compare the inner portions of both bones.
    const right = [interpolate(c, d, 0.15), interpolate(c, d, 0.85)];
    const nearest = Math.min(...[0.15, 0.325, 0.5, 0.675, 0.85].map((t) =>
      segmentDistance(interpolate(a, b, t), ...right)));
    const clearance = (part === 'forearm' ? 0.035 : 0.045) * scale;
    if (nearest < clearance) report('LIMB_SELF_INTERSECTION', `left ${part}`, `right ${part}`, clearance - nearest);
  }
  return issues;
}
