// Step 3: which way does each piece of furniture face? A CozyClay box has no front, so it is deduced, from the strongest
// evidence first:
//   1. its own parts   a tall thin slab at one end of a seat (a chair back) -> the front is the other end
//   2. its user        a character sits on it, rests hands on it, looks at it -> it faces that character
//   3. its host        a small thing standing on a piece of furniture faces as the host does (screen on a desk)
//   4. the walls       furniture stands with its back to the nearest wall (a bed: its head); a corner or a squarish
//                      piece can be read two ways -> low confidence, with the alternative listed for the agent
// The front is a unit vector on the floor in CozyClay's frame (x right, z forward); yawDeg uses CozyClay's heading
// convention (atan2(x, z): 0 faces +z, 90 faces +x). Furniture is squared to the room: fronts are snapped to an axis.
import { readCozyClayScene } from './read-scene.mjs';

const AXES = [[0, 1], [1, 0], [0, -1], [-1, 0]];                         // +z, +x, -z, -x
const r2 = (v) => Math.round(v * 100) / 100;
const strip = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const headingOf = ([x, z]) => Math.round((Math.atan2(x, z) * 180) / Math.PI + 360) % 360;
const snap = ([x, z]) => AXES.reduce((b, a) => (a[0] * x + a[1] * z > b[0] * x + b[1] * z ? a : b));
const opposite = ([x, z]) => [x ? -x : 0, z ? -z : 0];                 // no -0 in the sheet
const key = (a) => a.join(',');

/** Gap (m) from the group's box to the nearest wall face behind each of the four directions, walls seen in plan. */
function wallGaps(box, walls) {
  const gaps = {};
  for (const dir of AXES) {
    const ax = dir[0] !== 0 ? 0 : 2, other = ax === 0 ? 2 : 0, sign = dir[0] || dir[1];
    let best = Infinity, wall = null;
    for (const w of walls) {
      if (Math.min(box.max[other], w.box.max[other]) - Math.max(box.min[other], w.box.min[other]) <= 0.05) continue;   // not alongside
      const gap = sign > 0 ? w.box.min[ax] - box.max[ax] : box.min[ax] - w.box.max[ax];
      if (gap >= -0.05 && gap < best) { best = gap; wall = w.id; }
    }
    gaps[key(dir)] = { gap: best, wall };
  }
  return gaps;
}

function backSlab(group, byId) {
  const members = group.members.map((id) => byId[id]).filter(Boolean);
  if (members.length < 2) return null;
  const slab = members.find((m) => m.box.size[1] >= 0.4 && Math.min(m.box.size[0], m.box.size[2]) <= 0.15 && Math.max(m.box.size[0], m.box.size[2]) >= 0.25);
  if (!slab) return null;
  const thinAxis = slab.box.size[0] < slab.box.size[2] ? 0 : 2;
  const others = members.filter((m) => m !== slab && m.box.size[1] < slab.box.size[1]);
  if (!others.length) return null;
  const toward = Math.sign(slab.box.center[thinAxis] - (others.reduce((a, m) => a + m.box.center[thinAxis], 0) / others.length));
  if (!toward) return null;
  return thinAxis === 0 ? [-toward, 0] : [0, -toward];                    // the front is away from the back
}

export function orientSheet(sheet) {
  const byId = Object.fromEntries(sheet.objects.map((o) => [o.id, o]));
  const byName = Object.fromEntries(sheet.objects.map((o) => [o.name, o]));
  const groupOfName = (n) => sheet.groups.find((g) => g.memberNames.includes(n));
  const chars = Object.fromEntries((sheet.contacts.characters || []).map((c) => [c.id, c]));
  const walls = sheet.room.walls;
  const center = sheet.room.bounds.center;
  const faceTo = (g, p) => snap([p[0] - g.box.center[0], p[1] - g.box.center[2]]);
  const fronts = new Map();

  // 2. users: a character sits on / rests hands on / looks at a member of the group
  const userEvidence = new Map();
  const note = (g, who, why) => { if (g && chars[who]) (userEvidence.get(g.id) || userEvidence.set(g.id, []).get(g.id)).push({ who, why, at: chars[who].at }); };
  for (const s of sheet.contacts.sit) note(groupOfName(s.prop), s.who, 'sits on it');
  for (const h of sheet.contacts.hands) note(groupOfName(h.prop), h.who, 'hands on it');
  for (const l of sheet.contacts.looks) if (typeof l.target === 'string' && byName[l.target]) note(groupOfName(l.target), l.who, 'looks at it');

  const out = sheet.groups.map((g) => {
    const evidence = []; let front = null, confidence = 0, alternatives = [];
    const slabFront = backSlab(g, byId);
    const users = userEvidence.get(g.id) || [];
    const isBed = /\b(lit|bed)\b/.test(strip(g.memberNames.join(' ')));
    const [sx, , sz] = g.box.size, long = Math.max(sx, sz) / Math.max(0.01, Math.min(sx, sz));
    if (slabFront) { front = slabFront; confidence = 0.9; evidence.push('a back slab at one end: the front is the other end'); }
    if (users.length) {
      const u = users[0], uf = faceTo(g, u.at);
      if (!front) { front = uf; confidence = 0.8; }
      else if (key(uf) === key(front)) confidence = 0.97;
      evidence.push(`${u.who} ${u.why}, standing at (${u.at.join(', ')})`);
    }
    if (!front) {
      const gaps = wallGaps(g.box, walls);
      const ranked = Object.entries(gaps).filter(([, v]) => v.wall).sort((a, b) => a[1].gap - b[1].gap);
      if (isBed && long > 1.5) {                                          // head against the nearest wall along the long axis
        const along = sx > sz ? [[1, 0], [-1, 0]] : [[0, 1], [0, -1]];
        const cand = along.map((d) => ({ d, ...gaps[key(d)] })).filter((c) => c.wall).sort((a, b) => a.gap - b.gap);
        if (cand.length) { front = opposite(cand[0].d); confidence = cand[1] && cand[1].gap - cand[0].gap < 0.2 ? 0.5 : 0.85; evidence.push(`bed head toward ${cand[0].wall} (${r2(cand[0].gap)} m), foot is the front`); }
      }
      if (!front && ranked.length) {
        const [d0, w0] = ranked[0], second = ranked.find(([k]) => k !== d0 && k !== key(opposite(d0.split(',').map(Number))));
        const squarish = Math.max(sx, sz) / Math.max(0.01, Math.min(sx, sz)) < 1.15;
        // a piece wider than deep puts its back to a wall running along its width
        const widthAxis = sx >= sz ? 'x' : 'z', wallRunsAlong = d0.split(',').map(Number)[1] !== 0 ? 'x' : 'z';
        front = opposite(d0.split(',').map(Number));
        const tie = second && second[1].gap - w0.gap < 0.05;
        confidence = w0.gap > 0.5 ? 0.3 : tie ? (squarish ? 0.4 : widthAxis === wallRunsAlong ? 0.7 : 0.5) : 0.85;
        evidence.push(`back to ${w0.wall} (${r2(w0.gap)} m)`);
        if (tie) { alternatives.push({ front: opposite(second[0].split(',').map(Number)), because: `back to ${second[1].wall} (${r2(second[1].gap)} m)` }); evidence.push('a corner: two walls are as close'); }
        if (tie && !squarish && widthAxis !== wallRunsAlong) { const alt = alternatives.pop(); alternatives.push({ front, because: evidence[0] }); front = alt.front; evidence[0] = alt.because; evidence.splice(1, 0, 'back to the wall that runs along its width'); confidence = 0.7; }
      }
      if (!front) { front = faceTo(g, [center[0], center[2]]); confidence = 0.2; evidence.push('free-standing: faces the room centre'); }
    }
    fronts.set(g.id, { front, confidence });
    return { id: g.id, front, yawDeg: headingOf(front), confidence: r2(confidence), evidence, alternatives: alternatives.map((a) => ({ ...a, yawDeg: headingOf(a.front) })) };
  });

  // 3. host: a small thing on a piece of furniture with no user of its own faces as the host does
  for (const o of out) {
    const g = sheet.groups.find((x) => x.id === o.id);
    if (o.confidence >= 0.8 || g.category !== 'small') continue;
    const host = sheet.groups.find((h) => h !== g && h.category === 'furniture' && g.box.min[1] >= h.box.max[1] - 0.03 && g.box.min[1] <= h.box.max[1] + 0.05 &&
      g.box.center[0] >= h.box.min[0] && g.box.center[0] <= h.box.max[0] && g.box.center[2] >= h.box.min[2] && g.box.center[2] <= h.box.max[2]);
    const hf = host && out.find((x) => x.id === host.id);
    if (hf) { o.front = hf.front; o.yawDeg = hf.yawDeg; o.confidence = r2(Math.min(0.6, hf.confidence)); o.evidence.push(`stands on ${host.id}: faces as it does`); }
  }

  const openings = sheet.room.openings.map((op) => ({ id: op.id, front: op.interiorDir, yawDeg: headingOf(op.interiorDir), confidence: 1, evidence: ['an opening faces into the room'] }));
  const warnings = [];
  for (const op of sheet.room.openings) if (op.hinge?.swing?.side === 'outside') warnings.push({ code: 'DOOR_OPENS_OUTWARD', opening: op.id, message: `the take turns "${op.id}" ${op.hinge.deg}° about (${op.hinge.pivot[0]}, ${op.hinge.pivot[2]}): the leaf ends outside the room, where the character comes from. Dress it as the take says, or flip the hinge side.` });
  for (const o of out) if (o.confidence < 0.6) warnings.push({ code: 'FRONT_UNCERTAIN', group: o.id, message: `${o.id}: ${o.evidence.join('; ')} (confidence ${o.confidence}); alternatives: ${o.alternatives.map((a) => `${a.yawDeg}° (${a.because})`).join(', ') || 'none'}` });
  return { ...sheet, orientation: { groups: out, openings, warnings } };
}

if (process.argv[1] === import.meta.filename && process.argv[2]) {
  const o = orientSheet(readCozyClayScene(process.argv[2])).orientation;
  for (const g of o.groups) console.log(g.id.padEnd(8), 'yaw', String(g.yawDeg).padStart(3), 'conf', g.confidence, '|', g.evidence.join('; '), g.alternatives.length ? `| alt ${g.alternatives.map((a) => a.yawDeg)}` : '');
  for (const w of o.warnings) console.log('!', w.code, w.message);
}
