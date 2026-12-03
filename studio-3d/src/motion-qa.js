// Pure Mechanical QA Checks: IK Reach Gap, Foot Support Gap & Actor-Furniture Penetration (browser/Node-safe)

const round = (v, digits = 3) => Number(Number(v).toFixed(digits));

/**
 * Audit distance between solved end-effector and requested target.
 */
export function auditReachError(actualPos, targetPos, { maxWarnM = 0.08, maxErrM = 0.25, label = 'hand' } = {}) {
  if (!Array.isArray(actualPos) || !Array.isArray(targetPos)) {
    return { ok: true, gapM: 0, issue: null };
  }
  const gapM = round(
    Math.hypot(actualPos[0] - targetPos[0], actualPos[1] - targetPos[1], actualPos[2] - targetPos[2]),
    3
  );
  if (gapM > maxErrM) {
    return {
      ok: false,
      gapM,
      issue: { code: 'IK_REACH_GAP', severity: 'error', detail: `${label} ${Math.round(gapM * 100)}cm off target`, measure: { gapM, targetPos: [...targetPos], endPos: [...actualPos] } },
    };
  }
  if (gapM > maxWarnM) {
    return {
      ok: true,
      gapM,
      issue: { code: 'IK_REACH_GAP', severity: 'warning', detail: `${label} ${Math.round(gapM * 100)}cm off target`, measure: { gapM, targetPos: [...targetPos], endPos: [...actualPos] } },
    };
  }
  return { ok: true, gapM, issue: null };
}

/**
 * Audit whether standing/walking actor feet float above or sink below the floor.
 */
export function auditFootSupportGap(
  leftFootY,
  rightFootY,
  { floorY = 0, soleOffset = 0.085, skip = false, actorId = 'actor' } = {}
) {
  if (skip || !Number.isFinite(leftFootY) || !Number.isFinite(rightFootY)) {
    return { ok: true, minGapM: 0, issue: null };
  }
  const minFootY = Math.min(leftFootY, rightFootY);
  const gapM = round(minFootY - (floorY + soleOffset), 3);

  if (gapM > 0.20) {
    return {
      ok: false,
      minGapM: gapM,
      issue: { code: 'FOOT_FLOATING', severity: 'error', actorId, detail: `${actorId} feet ${Math.round(gapM * 100)}cm above floor`, measure: { gapM } },
    };
  }
  if (gapM > 0.08) {
    return {
      ok: true,
      minGapM: gapM,
      issue: { code: 'FOOT_FLOATING', severity: 'warning', actorId, detail: `${actorId} feet ${Math.round(gapM * 100)}cm above floor`, measure: { gapM } },
    };
  }
  if (gapM < -0.09) {
    return {
      ok: true,
      minGapM: gapM,
      issue: { code: 'FOOT_SINKING', severity: 'warning', detail: `${actorId} feet ${Math.round(Math.abs(gapM) * 100)}cm below floor` },
    };
  }
  return { ok: true, minGapM: gapM, issue: null };
}

/**
 * Audit 3D AABB overlap between an actor body cylinder/box and solid room furniture.
 */
export function auditActorFurniturePenetration(
  actorPos,
  roomItems = [],
  { actorRadius = 0.19, actorHeight = 1.65, ignorePropIds = [], actorId = 'actor' } = {}
) {
  if (!Array.isArray(actorPos) || actorPos.length < 3) {
    return { ok: true, penetrations: [], issues: [] };
  }
  const ignore = new Set(ignorePropIds);
  const [ax, ay, az] = actorPos;
  const aMinX = ax - actorRadius;
  const aMaxX = ax + actorRadius;
  const aMinY = ay + 0.15;
  const aMaxY = ay + actorHeight;
  const aMinZ = az - actorRadius;
  const aMaxZ = az + actorRadius;

  const penetrations = [];
  const issues = [];

  for (const it of roomItems) {
    if (!it || it.isFloorFlat || it.isWallFixture || it.dynamic || ignore.has(it.id) || !it.fp) continue;
    const ox = Math.min(aMaxX, it.fp.maxX) - Math.max(aMinX, it.fp.minX);
    const oz = Math.min(aMaxZ, it.fp.maxZ) - Math.max(aMinZ, it.fp.minZ);
    const oy = Math.min(aMaxY, it.worldMaxY ?? 2.0) - Math.max(aMinY, it.worldMinY ?? 0);
    if (ox > 0.10 && oz > 0.10 && oy > 0.15) {
      const pen = round(Math.min(ox, oz), 3);
      penetrations.push({ propId: it.id, pen });
      issues.push({
        code: 'ACTOR_PROP_PENETRATION',
        severity: pen > 0.24 ? 'error' : 'warning',
        detail: `${actorId} overlaps ${it.id} by ${Math.round(pen * 100)}cm`,
        actorId,
        propId: it.id,
        measure: { propId: it.id, penM: pen, itemCenter: [(it.fp.minX + it.fp.maxX) / 2, 0, (it.fp.minZ + it.fp.maxZ) / 2] },
      });
    }
  }

  return {
    ok: !issues.some((i) => i.severity === 'error'),
    penetrations,
    issues,
  };
}

/**
 * Audit minimum XZ separation between active actors in the same cut so characters do not merge at [0,0,0].
 */
export function auditActorOverlap(actorsList = [], { minWarnM = 0.42, minErrM = 0.28 } = {}) {
  const overlaps = [];
  const issues = [];
  for (let i = 0; i < actorsList.length; i++) {
    const a = actorsList[i];
    if (!a?.pos || a.pos.length < 3) continue;
    for (let j = i + 1; j < actorsList.length; j++) {
      const b = actorsList[j];
      if (!b?.pos || b.pos.length < 3) continue;
      if (Math.abs((a.pos[1] ?? 0) - (b.pos[1] ?? 0)) > 1.2) continue;
      const dist = round(Math.hypot(a.pos[0] - b.pos[0], a.pos[2] - b.pos[2]), 3);
      if (dist < minWarnM) {
        const severity = dist < minErrM ? 'error' : 'warning';
        overlaps.push({ a: a.id, b: b.id, distM: dist, severity });
        issues.push({
          code: 'ACTOR_ACTOR_OVERLAP',
          severity,
          detail: `${a.id} & ${b.id} only ${Math.round(dist * 100)}cm apart`,
          actorId: b.id,
          measure: { a: a.id, b: b.id, distM: dist, posA: [...a.pos], posB: [...b.pos] },
        });
      }
    }
  }
  return {
    ok: !issues.some((i) => i.severity === 'error'),
    overlaps,
    issues,
  };
}

/**
 * Audit horizontal foot sliding during grounded stance windows across consecutive frames.
 * footSamples: [{ tSec, left: [x,y,z], right: [x,y,z] }]
 */
export function auditFootSliding(
  footSamples = [],
  {
    actorId = 'actor',
    floorY = 0,
    soleOffset = 0.085,
    stanceBandM = 0.055,
    warnSlideM = 0.075,
    errSlideM = 0.145,
  } = {}
) {
  if (!Array.isArray(footSamples) || footSamples.length < 2) {
    return { ok: true, maxSlideM: 0, worstFoot: null, worstWindow: null, issues: [] };
  }
  const stanceCeilingY = floorY + soleOffset + stanceBandM;
  let maxSlideM = 0;
  let worstFoot = null;
  let worstWindow = null;

  for (const foot of ['left', 'right']) {
    let anchorPos = null;
    let windowStartSec = null;
    let windowMaxSlide = 0;
    let windowEndSec = null;

    const flushWindow = () => {
      if (anchorPos && windowMaxSlide > maxSlideM) {
        maxSlideM = windowMaxSlide;
        worstFoot = foot;
        worstWindow = {
          startSec: round(windowStartSec ?? 0, 3),
          endSec: round(windowEndSec ?? windowStartSec ?? 0, 3),
          slideM: round(windowMaxSlide, 3),
        };
      }
      anchorPos = null;
      windowStartSec = null;
      windowMaxSlide = 0;
      windowEndSec = null;
    };

    for (const sample of footSamples) {
      const p = sample?.[foot];
      if (!Array.isArray(p) || p.length < 3 || !p.every(Number.isFinite)) {
        flushWindow();
        continue;
      }
      if (p[1] <= stanceCeilingY) {
        if (!anchorPos) {
          anchorPos = [p[0], p[2]];
          windowStartSec = sample.tSec ?? 0;
          windowEndSec = windowStartSec;
          windowMaxSlide = 0;
        } else {
          const d = Math.hypot(p[0] - anchorPos[0], p[2] - anchorPos[1]);
          if (d > windowMaxSlide) windowMaxSlide = d;
          windowEndSec = sample.tSec ?? windowEndSec;
        }
      } else {
        flushWindow();
      }
    }
    flushWindow();
  }

  maxSlideM = round(maxSlideM, 3);
  const issues = [];
  if (maxSlideM > errSlideM) {
    issues.push({
      code: 'FOOT_SLIDING',
      severity: 'error',
      actorId,
      detail: `${actorId} ${worstFoot} foot slid ${Math.round(maxSlideM * 100)}cm while planted`,
      evidence: { actorId, worstFoot, maxSlideM, worstWindow },
    });
  } else if (maxSlideM > warnSlideM) {
    issues.push({
      code: 'FOOT_SLIDING',
      severity: 'warning',
      actorId,
      detail: `${actorId} ${worstFoot} foot slid ${Math.round(maxSlideM * 100)}cm while planted`,
      evidence: { actorId, worstFoot, maxSlideM, worstWindow },
    });
  }
  return {
    ok: !issues.some((i) => i.severity === 'error'),
    maxSlideM,
    worstFoot,
    worstWindow,
    issues,
  };
}
