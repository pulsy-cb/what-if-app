// Step 7: supports and contacts. A placed model stands where its box stood, but the motion was written against heights
// (a seat at 0.49 m, hands on a keyboard at 0.765 m) that a real model has its own idea of. Here the placed models are
// measured in the world (rays down onto the real geometry) and brought back to what the motion relies on:
//   supports   what stands on a piece of furniture is set on the real surface under it (keyboard, screen on the desk top)
//   seat       the chair's seat is brought to the height the character sits at: a seat knob first, else a bounded y scale
//   hands      the surface the hands rest on is compared with the recipe's height (reported: the retarget fixes the hands)
//   checks     nothing floats, sinks, crosses another piece (boxes, approximate) or leaves the room
// The walking level is y = 0 everywhere (CozyClay: "floor y = 0").
import * as THREE from 'three';
import { buildPlaced } from './place.mjs';

const r3 = (v) => Math.round(v * 1000) / 1000;
const ray = new THREE.Raycaster(); const DOWN = new THREE.Vector3(0, -1, 0);
const SEAT_TOL_M = 0.01, HANDS_TOL_M = 0.015, SEAT_SCALE = [0.85, 1.15], GAP_TOL_M = 0.012, OVERLAP_M = 0.03, GROUND_SNAP_M = 0.15;

const worldBox = (holder) => { holder.updateMatrixWorld(true); return new THREE.Box3().setFromObject(holder); };
function heightsIn(holder, [x0, x1], [z0, z1], n = 5) {
  const top = worldBox(holder).max.y + 0.2, hs = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    ray.set(new THREE.Vector3(x0 + ((x1 - x0) * (i + 0.5)) / n, top, z0 + ((z1 - z0) * (j + 0.5)) / n), DOWN);
    const hit = ray.intersectObject(holder, true)[0]; if (hit) hs.push(hit.point.y);
  }
  return hs.sort((a, b) => a - b);
}
const median = (a) => (a.length ? a[Math.floor(a.length / 2)] : null);

/** Which group stands on which: its base on the other's top (CozyClay boxes), its centre over the other's footprint. */
function supportsOf(groups) {
  const out = new Map();
  for (const g of groups) {
    if (g.box.min[1] < 0.1) continue;
    const hosts = groups.filter((h) => h !== g && Math.abs(g.box.min[1] - h.box.max[1]) <= 0.04 && g.box.center[0] >= h.box.min[0] && g.box.center[0] <= h.box.max[0] && g.box.center[2] >= h.box.min[2] && g.box.center[2] <= h.box.max[2]);
    if (hosts.length) out.set(g.id, hosts.sort((a, b) => a.box.size[0] * a.box.size[2] - b.box.size[0] * b.box.size[2])[0].id);
  }
  return out;
}

async function seatHeight(holder, p) {
  const b = worldBox(holder), f = [Math.sin((p.yawDeg * Math.PI) / 180), Math.cos((p.yawDeg * Math.PI) / 180)];
  const alongZ = Math.abs(f[1]) >= Math.abs(f[0]);
  const d = alongZ ? b.max.z - b.min.z : b.max.x - b.min.x, w = alongZ ? b.max.x - b.min.x : b.max.z - b.min.z;
  const c = [(b.min.x + b.max.x) / 2 + f[0] * d * 0.12, (b.min.z + b.max.z) / 2 + f[1] * d * 0.12];     // the seat is a little forward of the middle
  const hx = (alongZ ? w : d) * 0.2, hz = (alongZ ? d : w) * 0.2;
  return median(heightsIn(holder, [c[0] - hx, c[0] + hx], [c[1] - hz, c[1] + hz], 5));
}

export async function settleScene(sheet, run, { index = null } = {}) {
  const groups = sheet.groups, byId = Object.fromEntries(groups.map((g) => [g.id, g]));
  const placements = Object.fromEntries(run.filter((r) => r.chosen && !r.fallback).map((r) => [r.group, JSON.parse(JSON.stringify(r.chosen))]));
  const holders = {}; for (const [id, p] of Object.entries(placements)) holders[id] = await buildPlaced(p);
  const supports = supportsOf(groups), report = { supports: [], contacts: [], issues: [] };
  const depth = (id) => (supports.has(id) ? 1 + depth(supports.get(id)) : 0);
  const move = (id, dy) => { placements[id].pos[1] = r3(placements[id].pos[1] + dy); holders[id].position.y = placements[id].pos[1]; holders[id].updateMatrixWorld(true); };

  // seats first: a chair's height is settled before anything is judged against it
  for (const s of sheet.contacts.sit) {
    const g = groups.find((x) => x.memberNames.includes(s.prop)); const p = g && placements[g.id]; if (!p || s.seatTopY == null) continue;
    const before = await seatHeight(holders[g.id], p);
    let after = before, fix = 'none';
    if (before != null && Math.abs(s.seatTopY - before) > SEAT_TOL_M) {
      const base = holders[g.id].position.y;
      const ratio = (s.seatTopY - base) / (before - base), ns = p.scale[1] * ratio;
      if (ns / p.scale[1] >= SEAT_SCALE[0] && ns / p.scale[1] <= SEAT_SCALE[1]) {
        p.scale[1] = r3(ns); holders[g.id].scale.y = p.scale[1]; holders[g.id].updateMatrixWorld(true); after = await seatHeight(holders[g.id], p); fix = `y scale ×${r3(ratio)}`;
      } else fix = `FAILED: seat ${r3(before)} m, wanted ${s.seatTopY} m would need y ×${r3(ratio)} (limit ${SEAT_SCALE.join('–')})`;
    }
    report.contacts.push({ kind: 'sit', who: s.who, prop: s.prop, group: g.id, target: s.seatTopY, before: r3(before), after: r3(after), fix, ok: after != null && Math.abs(after - s.seatTopY) <= SEAT_TOL_M });
  }

  // supports, hosts before what stands on them
  for (const id of Object.keys(placements).sort((a, b) => depth(a) - depth(b))) {
    const host = supports.get(id); if (!host || !holders[host]) continue;
    const b = worldBox(holders[id]);
    const tops = heightsIn(holders[host], [b.min.x, b.max.x], [b.min.z, b.max.z], 5);
    if (!tops.length) { report.issues.push({ code: 'NO_SURFACE', group: id, message: `${id}: nothing of ${host} under it` }); continue; }
    const surface = tops[tops.length - 1];                                                   // the highest real surface under its footprint
    const gap = b.min.y - surface;
    if (Math.abs(gap) > 0.002) move(id, -gap);
    report.supports.push({ group: id, on: host, surfaceY: r3(surface), boxBaseY: byId[id].box.min[1], gapBefore: r3(gap), moved: Math.abs(gap) > 0.002 });
  }

  // hands: the surface the recipe rests hands on
  for (const h of sheet.contacts.hands) {
    const g = groups.find((x) => x.memberNames.includes(h.prop)); if (!g || !holders[g.id] || h.surfaceTopY == null) continue;
    const top = worldBox(holders[g.id]).max.y;
    report.contacts.push({ kind: 'hand', who: h.who, side: h.side, prop: h.prop, group: g.id, target: h.surfaceTopY, after: r3(top), delta: r3(top - h.surfaceTopY), ok: Math.abs(top - h.surfaceTopY) <= HANDS_TOL_M, fix: Math.abs(top - h.surfaceTopY) <= HANDS_TOL_M ? 'none' : 'reported: the retarget corrects the hand height' });
  }

  // the ground under a free-standing piece: y = 0 in a room (its slab goes below), the slab's top outside (a kerb, a lawn)
  const slabs = sheet.room.floor.filter((f) => sheet.kind !== 'interior' || f.walkedOn || f.outside).map((f) => f.box);
  const groundAt = (x, z) => slabs.reduce((t, s) => (x >= s.min[0] && x <= s.max[0] && z >= s.min[2] && z <= s.max[2] ? Math.max(t, s.max[1]) : t), 0);

  // a piece standing on nothing a little above the ground was drawn as a shell without what touches the ground (a car's box
  // without wheels at 0.1 m): the real model has it, so it goes down onto the ground. A larger gap is reported, not hidden.
  for (const id of Object.keys(placements)) {
    if (supports.has(id)) continue;
    const b = worldBox(holders[id]), ground = groundAt((b.min.x + b.max.x) / 2, (b.min.z + b.max.z) / 2), gap = b.min.y - ground;
    if (gap > GAP_TOL_M && gap <= GROUND_SNAP_M) { move(id, -gap); report.supports.push({ group: id, on: 'ground', surfaceY: r3(ground), boxBaseY: byId[id].box.min[1], gapBefore: r3(gap), moved: true }); }
  }

  // checks
  const boxes = Object.fromEntries(Object.keys(placements).map((id) => [id, worldBox(holders[id])]));
  const inside = sheet.room.floor.filter((f) => !f.outside).map((f) => f.box);
  const inner = inside.length ? { min: [0, 1, 2].map((k) => Math.min(...inside.map((b) => b.min[k]))), max: [0, 1, 2].map((k) => Math.max(...inside.map((b) => b.max[k]))) } : null;
  const FAR = 1.5;   // the scenery outside (a building across the street, seen through a window), not a piece pushed through a wall
  const beyond = (b) => b.max.x < inner.min[0] - FAR || b.min.x > inner.max[0] + FAR || b.max.z < inner.min[2] - FAR || b.min.z > inner.max[2] + FAR;
  for (const id of Object.keys(placements)) {
    const b = boxes[id], host = supports.get(id), base = host ? (heightsIn(holders[host], [b.min.x, b.max.x], [b.min.z, b.max.z]).slice(-1)[0] ?? 0) : groundAt((b.min.x + b.max.x) / 2, (b.min.z + b.max.z) / 2);
    if (b.min.y - base > GAP_TOL_M) report.issues.push({ code: 'FLOATING', group: id, message: `${id} floats ${r3(b.min.y - base)} m above ${host || 'the floor'}` });
    if (base - b.min.y > GAP_TOL_M) report.issues.push({ code: 'SUNK', group: id, message: `${id} sinks ${r3(base - b.min.y)} m into ${host || 'the floor'}` });
    if (sheet.kind === 'interior' && inner && !beyond(b) && (b.min.x < inner.min[0] - 0.02 || b.max.x > inner.max[0] + 0.02 || b.min.z < inner.min[2] - 0.02 || b.max.z > inner.max[2] + 0.02)) report.issues.push({ code: 'OUTSIDE_ROOM', group: id, message: `${id} leaves the room` });
  }
  const ids = Object.keys(placements);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
    const [a, b] = [ids[i], ids[j]]; if (supports.get(a) === b || supports.get(b) === a) continue;
    const ov = ['x', 'y', 'z'].map((k) => Math.min(boxes[a].max[k], boxes[b].max[k]) - Math.max(boxes[a].min[k], boxes[b].min[k]));
    if (ov.every((v) => v > OVERLAP_M)) report.issues.push({ code: 'OVERLAP', group: `${a}+${b}`, message: `${a} and ${b} overlap by ${ov.map(r3).join(' × ')} m (boxes, approximate)` });
  }
  for (const id of ids) placements[id].settledWorld = { min: boxes[id].min.toArray().map(r3), max: boxes[id].max.toArray().map(r3) };
  return { placements: run.map((r) => ({ ...r, chosen: placements[r.group] || r.chosen })), ...report };
}

if (process.argv[1] === import.meta.filename && process.argv[2]) {
  const { readCozyClayScene } = await import('./read-scene.mjs'); const { orientSheet } = await import('./orient.mjs'); const { loadIndex } = await import('./polyfork-index.mjs'); const { placeScene } = await import('./place.mjs');
  const sheet = orientSheet(readCozyClayScene(process.argv[2])), t = performance.now();
  const s = await settleScene(sheet, await placeScene(sheet, loadIndex()));
  for (const c of s.contacts) console.log(c.kind, c.prop, 'target', c.target, 'after', c.after, c.ok ? 'ok' : 'OFF', '|', c.fix);
  for (const x of s.supports) console.log('support', x.group, 'on', x.on, 'surface', x.surfaceY, 'box base', x.boxBaseY, 'gap', x.gapBefore, x.moved ? 'moved' : '');
  for (const i of s.issues) console.log('!', i.code, i.message);
  console.log(`settled in ${(performance.now() - t).toFixed(0)} ms`);
}
