import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { chromePath } from '../studio-3d/film/cozy-editor.mjs';
import { checkPlateau, intoRoom, clearLine, seatedDrop, buildCozy, report, RIG_STAND_M } from '../studio-3d/film/cozy.mjs';
import { buildMotion, report as motionReport } from '../studio-3d/film/motion.mjs';
import { cozyDir } from '../studio-3d/film/cozy-mcp.mjs';
import { checkScript } from '../studio-3d/film/script.mjs';
import { readCozyClayScene } from '../studio-3d/dressing/read-scene.mjs';

// the two-place episode of the app test: a living room and a street
const WORDS = 'Il ouvre la porte. Elle sursaute, renverse sa tasse, puis rit. Dehors il pleut fort. Ils sortent ensemble sous la pluie et courent vite.'.split(' ');
const SOURCE = { schema: 'whatif.source.v1', voice: { duration: 11.9 }, proposal: { title: 'La pluie' }, words: WORDS.map((w, i) => ({ i, w, start: i * 0.5, end: i * 0.5 + 0.45 })) };
const who = (id, is = 'happy') => ({ id, does: 'pousse la porte du plat de la main', face: { is, amount: 0.5 } });
const SCRIPT = {
  aspect: '9:16',
  cast: [{ id: 'leo', name: 'Léo', age: 30, heightM: 1.8, build: 'slim', look: { hair: 'brun', outfit: 'veste' } }, { id: 'ana', name: 'Ana', age: 28, heightM: 1.65, build: 'average', look: { hair: 'roux', outfit: 'robe' } }],
  places: [{ id: 'salon', name: 'salon', interior: true, time: 'day', light: 'fenêtre', set: ['mur avec fenêtre', 'canapé', 'table basse', 'porte'] }, { id: 'rue', name: 'rue', interior: false, time: 'day', light: 'ciel gris', sky: 'builtin:overcast-field', set: ['trottoir', 'immeubles', 'lampadaire', 'voiture garée'] }],
  shots: [
    { fromWord: 0, place: 'salon', size: 'close', angle: 'low', view: 'front', move: 'snap', fx: [{ kind: 'punch' }], cast: [who('leo')], sfx: [{ what: 'porte' }] },
    { fromWord: 4, place: 'salon', size: 'medium', angle: 'eye', view: '3/4-left', move: 'still', cast: [who('ana', 'surprised')], sfx: [{ what: 'cri' }] },
    { fromWord: 6, place: 'salon', size: 'insert', angle: 'high', move: 'still', insert: { kind: 'object', show: 'la tasse' }, sfx: [{ what: 'tasse' }] },
    { fromWord: 9, place: 'salon', size: 'wide', angle: 'eye', view: 'front', move: 'push', cast: [who('ana'), who('leo')] },
    { fromWord: 11, place: 'rue', size: 'establishing', angle: 'high', view: 'front', move: 'pan', transition: 'whip', cast: [who('leo')], sfx: [{ what: 'pluie' }] },
    { fromWord: 15, place: 'rue', size: 'medium', angle: 'eye', view: 'back', move: 'track', cast: [who('leo'), who('ana')] },
    { fromWord: 18, place: 'rue', size: 'close', angle: 'low', view: '3/4-right', move: 'push', cast: [who('ana')], sfx: [{ what: 'flaques' }] },
    { fromWord: 21, place: 'rue', size: 'wide', angle: 'top', view: 'front', move: 'pull', cast: [who('leo'), who('ana')] },
  ].map((s, k) => ({ id: `S${k + 1}`, see: 'ce que montre clairement cette image du film', ...s })),
};
const PLATEAU = {
  places: {
    salon: {
      room: { w: 5, d: 4.5, h: 2.5 },
      objects: [
        { name: 'fenêtre', for: 'mur avec fenêtre', at: [-1, -2.22], y: 0.9, size: [1.4, 1.2, 0.05] },
        { name: 'canapé', for: 'canapé', at: [0, -1.6], size: [2, 0.85, 0.9], color: '#7a5c45' },
        { name: 'table basse', for: 'table basse', at: [0, -0.5], size: [1, 0.4, 0.6] },
        { name: 'tasse', for: 'table basse', at: [0.2, -0.5], y: 0.4, size: [0.08, 0.1, 0.08], shape: 'cylinder' },
        { name: 'porte', for: 'porte', at: [2.47, 1], facing: -90, size: [0.9, 2.05, 0.05] },
      ],
      cast: { leo: { at: [1.6, 1], facing: -90 }, ana: { at: [-0.4, -1.6], facing: 0, on: 'canapé' } },
    },
    rue: {
      ground: { w: 24, d: 16, name: 'trottoir' },
      objects: [
        { name: 'trottoir', for: 'trottoir', at: [0, -2], size: [24, 0.15, 3] },
        { name: 'immeuble 1', for: 'immeubles', at: [-6, -6], size: [8, 12, 4] },
        { name: 'immeuble 2', for: 'immeubles', at: [5, -6], size: [9, 15, 4] },
        { name: 'lampadaire', for: 'lampadaire', at: [2, -0.8], size: [0.2, 4, 0.2], shape: 'cylinder' },
        { name: 'voiture', for: 'voiture garée', at: [-3, 0.5], facing: 90, size: [1.8, 1.5, 4.2] },
      ],
      cast: { leo: { at: [0, 2], facing: 0 }, ana: { at: [0.8, 2], facing: 0 } },
    },
  },
};
const clone = (v) => JSON.parse(JSON.stringify(v));

test('the plan passes when every place, set item and actor is there', () => {
  const r = checkPlateau(PLATEAU, SCRIPT);
  assert.deepEqual(r.errors, []);
});

test('the plan is refused with what is missing or does not fit', () => {
  const p = clone(PLATEAU);
  p.places.salon.objects = p.places.salon.objects.filter((o) => o.name !== 'porte');   // a set item not built
  p.places.salon.objects[1].at = [4, -1.6];                                           // the sofa through the wall
  delete p.places.rue.cast.ana;                                                       // Ana plays in the street, stands nowhere
  p.places.salon.objects = p.places.salon.objects.filter((o) => o.name !== 'tasse');  // the insert shows nothing
  const { errors } = checkPlateau(p, SCRIPT);
  const all = errors.join('\n');
  assert.match(all, /nothing is "for" the set item "porte"/);
  assert.match(all, /canapé.*out of the room/);
  assert.match(all, /rue\.cast\.ana: plays in rue/);
  assert.match(all, /S3 \(insert\) looks at nothing/);
});

test('someone standing inside a piece of furniture is flagged, unless they sit on it', () => {
  const p = clone(PLATEAU);
  delete p.places.salon.cast.ana.on;
  assert.match(checkPlateau(p, SCRIPT).warnings.join('\n'), /ana: stands inside "canapé"/);
});

test('a camera behind a wall comes back in on the same line, the lens widened as much', () => {
  const cam = { pos: { x: 0, y: 1.6, z: -4 }, mm: 35, aim: { x: 0, y: 1.3, z: 0 } };
  const r = intoRoom(cam, { w: 4, d: 4, h: 2.5 }, 0.25);
  assert.ok(Math.abs(r.pos.z + 1.75) < 1e-9);
  assert.ok(Math.abs(r.mm - 35 * (1.75 / 4)) < 1e-9);
  assert.equal(intoRoom({ ...cam, pos: { x: 0, y: 1.6, z: 1 } }, { w: 4, d: 4, h: 2.5 }), null);
});

test('the line of sight: the camera steps in front of what is in the way, or says it cannot', () => {
  const desk = { name: 'bureau', c: [0, 0.375, 1], h: [0.7, 0.375, 0.35], yaw: 0 };
  // a seated person's chest at z 0, the camera 3 m away at eye height: the desk at 1 m is under the line
  assert.equal(clearLine({ pos: { x: 0, y: 1.2, z: 3 }, mm: 35, aim: { x: 0, y: 0.95, z: 0 } }, [desk]), null);
  // a low camera looks through the desk; 3 m away it can come in front of it (to ~1.25 m: under 60 %, so it says so)
  const low = clearLine({ pos: { x: 0, y: 0.5, z: 3 }, mm: 35, aim: { x: 0, y: 0.95, z: 0 } }, [desk]);
  assert.equal(low.blocked, 'bureau');
  // a cabinet just in front of the camera: it comes forward past it, the lens widened as much
  const cab = { name: 'armoire', c: [0, 1, 2.8], h: [0.5, 1, 0.3], yaw: 0 };
  const r = clearLine({ pos: { x: 0, y: 1.2, z: 3 }, mm: 35, aim: { x: 0, y: 1.2, z: 0 } }, [cab]);
  assert.equal(r.by, 'armoire');
  assert.ok(r.cam.pos.z < 2.5 && r.cam.pos.z > 2.3 && r.cam.mm < 35);
  // a box holding the aim (the chair someone sits in) is never in the way
  assert.equal(clearLine({ pos: { x: 0, y: 1.2, z: 3 }, mm: 35, aim: { x: 0, y: 0.9, z: 0 } }, [{ name: 'fauteuil', c: [0, 0.6, 0], h: [0.4, 0.6, 0.4], yaw: 0 }]), null);
});

test('a seated body is framed lower than CozyClay\'s standing figure, and a seat that swallows it is flagged', () => {
  assert.ok(Math.abs(seatedDrop(1.78, 0.5) - (0.52 * 1.78 - 0.58)) < 1e-9);
  assert.equal(seatedDrop(1.78, null), 0);
  const p = clone(PLATEAU);
  p.places.salon.objects[1].size = [2, 1.2, 0.9];
  assert.match(checkPlateau(p, SCRIPT).warnings.join('\n'), /ana: sits in "canapé", a block 1.2 m tall/);
});

test('built live in CozyClay\'s editor: a scene per place, closed and lit, the shots timed, keyed and pictured, read back by the dressing', { skip: (!fs.existsSync(path.join(cozyDir(), 'mcp', 'server.mjs')) && 'CozyClay is not installed here') || (!chromePath() && 'no Chrome here'), timeout: 900_000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'film-cozy-'));
  const env = process.env.STUDIO_EPISODES_DIR;
  process.env.STUDIO_EPISODES_DIR = dir;
  try {
    const ep = path.join(dir, 'pluie');
    fs.mkdirSync(ep);
    const timed = checkScript(SCRIPT, SOURCE);
    assert.deepEqual(timed.errors, []);
    for (const [f, v] of [['tournage.json', SCRIPT], ['shots.json', { shots: timed.shots, total: timed.total }], ['plateau.json', PLATEAU]]) fs.writeFileSync(path.join(ep, f), JSON.stringify(v));
    const r = await buildCozy('pluie');
    assert.equal(r.ok, true, report(r));
    const project = JSON.parse(fs.readFileSync(path.join(ep, 'pluie.cclayproject'), 'utf8'));
    const scenes = project.scenes.scenes;
    assert.deepEqual(scenes.map((s) => s.name), ['salon', 'rue']);
    const salon = scenes[0];
    assert.deepEqual(salon.shotDocument.shots.map((s) => s.name), ['S1', 'S2', 'S3', 'S4']);
    assert.equal(salon.stage.shotAspect, '9:16');
    // the frames follow the voice: S1 is words 0-3, 2 s at 24 fps
    assert.equal(salon.shotDocument.shots[0].startFrame, 0);
    assert.equal(salon.shotDocument.shots[1].startFrame, Math.round(timed.shots[1].start * 24) - Math.round(timed.shots[0].start * 24));
    // heights: Léo 1.8 m on the rig
    const leo = salon.stage.characters.find((c) => c.subject === 'Léo');
    assert.ok(leo, `Léo in ${JSON.stringify(salon.stage.characters.map((c) => [c.id, c.subject, c.model]))}`);
    assert.ok(Math.abs(leo.scale - 1.8 / RIG_STAND_M) < 0.002);
    // objects keep their height and size
    const window = salon.objects.find((o) => o.name === 'fenêtre');
    assert.equal(window.y, 0.9);
    assert.deepEqual([window.scaleX, window.scaleY, window.scaleZ], [1.4, 1.2, 0.05]);
    // every camera inside the room
    for (const s of salon.shotDocument.shots) {
      const p = s.cameraKeys[0].framing.pos;
      assert.ok(Math.abs(p.x) <= 2.5 && Math.abs(p.z) <= 2.25, `${s.name} camera at ${JSON.stringify(p)}`);
    }
    // the dressing understands the set: floor, four walls, the window and the door as openings, the furniture
    const sheet = readCozyClayScene(path.join(ep, 'pluie.cclayproject'), { sceneIndex: 0 });
    assert.equal(sheet.room.walls.length, 4);
    assert.equal(sheet.room.openings.length, 2);
    assert.equal(sheet.objects.find((o) => o.name === 'canapé').category, 'furniture');
    const cozy = JSON.parse(fs.readFileSync(path.join(ep, 'cozy.json'), 'utf8'));
    assert.deepEqual(cozy.shots.map((s) => s.shot), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8']);
    assert.equal(JSON.parse(fs.readFileSync(path.join(ep, 'studio.json'), 'utf8')).stages.cozy.files[0], 'pluie.cclayproject');
    // nothing open to the void: the room has its ceiling (and the dressing builds it), the street what stands around it
    assert.equal(sheet.room.ceilings.length, 1);
    assert.ok(cozy.scenes.rue.objects.filter((o) => o.shell).length >= 8, 'the street has its surroundings');
    assert.ok(!cozy.scenes.rue.objects.some((o) => /plafond/.test(o.name)), 'no ceiling outdoors');
    assert.ok(cozy.scenes.salon.look.time && cozy.scenes.rue.look.preset);
    // the editor keyed each shot where we framed it, and pictured it
    for (const f of ['out/cozy-plan.png', 'out/cozy-shots.png', ...cozy.shots.map((s) => `out/cozy/${s.shot}.png`)]) assert.ok(fs.statSync(path.join(ep, f)).size > 1000, f);
    assert.deepEqual(r.images, ['out/cozy-plan.png', 'out/cozy-shots.png']);

    // stage 3 on top: Ana sits on the sofa from the start (the seat at stage 2), looks at Léo who comes in; outside they walk
    fs.writeFileSync(path.join(ep, 'jeu.json'), JSON.stringify({ places: {
      salon: { cast: { leo: [['S1+2', 'pose', { R: { on: 'porte' }, over: 8 }], ['S2', 'walk', { to: [0.6, 0.4], heading: 180 }]], ana: [['S2', 'pose', { look: 'leo', over: 6 }]] } },
      rue: { cast: { leo: [['S6', 'walk', { to: [0, -0.5] }]], ana: [['S6', 'walk', { to: [0.8, -0.5] }]] } },
    } }));
    const m = await buildMotion('pluie');
    assert.equal(m.ok, true, motionReport(m));
    const played = JSON.parse(fs.readFileSync(path.join(ep, 'pluie.cclayproject'), 'utf8')).scenes.scenes;
    for (const sc of played) for (const c of sc.stage.characters) assert.ok(c.motionTake, `${sc.name} ${c.subject} has a take`);
    assert.ok(fs.statSync(path.join(ep, 'out/motion-shots.png')).size > 1000);
    assert.equal(m.images[0], 'out/motion-shots.png');
    assert.ok(JSON.parse(fs.readFileSync(path.join(ep, 'studio.json'), 'utf8')).stages.motion);
  } finally {
    process.env.STUDIO_EPISODES_DIR = env;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
