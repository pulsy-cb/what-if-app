import assert from 'node:assert/strict';
import test from 'node:test';
import { frameOf, propId, checkJeu, specOf, readable } from '../studio-3d/film/motion.mjs';

// a place built at stage 2: its scene in cozy.json, its shots on its own timeline
const cozy = {
  aspect: '9:16',
  scenes: {
    cuisine: {
      index: 0, frames: 120, cast: { mere: 'character-a-1', fils: 'character-b-2' },
      objects: [{ id: 'cube-1', name: 'table' }, { id: 'cube-2', name: 'chaise 1' }, { id: 'cube-3', name: 'chaise 1 dossier' }, { id: 'cube-4', name: 'immeuble 1', shell: true }],
    },
    rue: { index: 1, frames: 48, cast: { fils: 'character-c-3' }, objects: [] },
  },
  shots: [
    { shot: 'S1', scene: 'cuisine', startFrame: 0, endFrame: 59 },
    { shot: 'S2', scene: 'cuisine', startFrame: 60, endFrame: 119 },
    { shot: 'S3', scene: 'rue', startFrame: 0, endFrame: 47 },
  ],
};
const plateau = { places: {
  cuisine: { room: { w: 4, d: 3, h: 2.5 }, objects: [{ name: 'table', at: [0, 0.2], size: [1.2, 0.75, 0.8] }, { name: 'chaise 1', at: [0, -0.6], size: [0.45, 0.46, 0.45] }], cast: { mere: { at: [0, -0.6], on: 'chaise 1' }, fils: { at: [1, 0.5] } } },
  rue: { ground: { w: 10, d: 10 }, objects: [], cast: { fils: { at: [0, 0] } } },
} };
const script = { cast: [{ id: 'mere' }, { id: 'fils' }], shots: [
  { id: 'S1', place: 'cuisine', cast: [{ id: 'mere', does: 'prend la tasse' }] },
  { id: 'S2', place: 'cuisine', cast: [{ id: 'fils', does: 'entre en courant' }] },
  { id: 'S3', place: 'rue', cast: [{ id: 'fils', does: 'court' }] },
] };

test('a key is placed by its shot: "S2", "S2+12" frames, "S2+0.5s", or a frame of the place', () => {
  const t = { S1: [0, 60], S2: [60, 120] };
  assert.deepEqual(frameOf('S2', t), { frame: 60, shot: 'S2' });
  assert.equal(frameOf('S2+12', t).frame, 72);
  assert.equal(frameOf('S2+0.5s', t).frame, 72);
  assert.equal(frameOf('S2-6', t).frame, 54);
  assert.equal(frameOf(30, t).frame, 30);
  assert.match(frameOf('S3', t).error, /not a shot of this place/);
  assert.match(frameOf('demain', t).error, /a frame, or a shot/);
  assert.equal(propId('Chaise de gamer dossier'), 'chaise_de_gamer_dossier');
});

test('jeu.json is refused with what is unknown or out of place, and says who the script has acting with nothing keyed', () => {
  const jeu = { places: {
    cuisine: { cast: {
      mere: [['S1+4', 'hold', { prop: 'tasse', hand: 'R' }], ['S1', 'sit', {}]],
      voisin: [['S1', 'idle']],
    } },
    grenier: { cast: {} },
  } };
  const { errors, warnings } = checkJeu(jeu, { script, cozy, plateau });
  assert.ok(errors.some((e) => /prop: "tasse" is neither someone here nor a thing of the set/.test(e)));
  assert.ok(errors.some((e) => /sit needs \{ on/.test(e)));
  assert.ok(errors.some((e) => /cast\.voisin: not in this place/.test(e)));
  assert.ok(errors.some((e) => /places\.grenier: no such place/.test(e)));
  // once the cup is a prop of the place, the same keys pass
  const ok = { places: { cuisine: { props: [{ name: 'tasse', size: [0.08, 0.1, 0.08], at: [0.1, 0.8, 0.1] }], cast: { mere: [['S1+4', 'hold', { prop: 'tasse', hand: 'R' }]] } } } };
  const r = checkJeu(ok, { script, cozy, plateau });
  assert.deepEqual(r.errors, []);
  assert.ok(r.warnings.some((w) => /S2: fils "entre en courant" — nothing keyed/.test(w)));
  assert.ok(r.warnings.some((w) => /rue: no acting/.test(w)));
  assert.ok(checkJeu({ places: { cuisine: { cast: { mere: [['S2+80', 'idle']] } } } }, { script, cozy, plateau }).errors.some((e) => /outside cuisine's 120 frames/.test(e)));
});

test('the engine gets ids for names, the seated start on their seat, turned boxes squared, and no surroundings', () => {
  const scene = { characters: [{ id: 'character_a_1', at: [0, -0.6] }, { id: 'character_b_2', at: [1, 0.5] }], props: [
    { id: 'table', size: [1.2, 0.75, 0.8], at: [0, 0.375, 0.2] }, { id: 'chaise_1', size: [0.45, 0.46, 0.45], at: [0, 0.23, -0.6] },
    { id: 'chaise_1_dossier', size: [0.45, 0.45, 0.05], at: [0, 0.68, -0.8], turn: 90 }, { id: 'immeuble_1', size: [10, 20, 8], at: [30, 10, 0] },
  ] };
  const P = { props: [{ name: 'tasse', size: [0.08, 0.1, 0.08], at: [0.1, 0.8, 0.1] }], cast: { mere: [['S1+4', 'pose', { look: 'fils', R: { prop: 'tasse' } }]], fils: [['S2', 'walk', { to: [0, 0.8] }]] } };
  const { scene: sc, spec } = specOf('cuisine', P, { scene, cozy, plan: { ...plateau.places.cuisine } });
  assert.equal(sc.frames, 120);
  assert.deepEqual(spec.character_a_1[0], [0, 'sit', { on: 'chaise_1', over: 0 }]);
  assert.deepEqual(spec.character_a_1[1], [4, 'pose', { look: 'character_b_2', R: { prop: 'tasse' } }]);
  assert.deepEqual(spec.character_b_2, [[60, 'walk', { to: [0, 0.8] }]]);
  const back = sc.props.find((p) => p.id === 'chaise_1_dossier');
  assert.equal(back.turn, undefined);
  assert.deepEqual(back.size, [0.05, 0.45, 0.45]);
  assert.ok(!sc.props.some((p) => p.id === 'immeuble_1'));
  assert.deepEqual(sc.props.find((p) => p.id === 'tasse'), { id: 'tasse', size: [0.08, 0.1, 0.08], at: [0.1, 0.8, 0.1], moves: true });
  // run again on a project where the last install left the cup as a stand-in: ours replaces it, once
  const again = specOf('cuisine', P, { scene: { ...scene, props: [...scene.props, { id: 'tasse', size: [0.1, 0.1, 0.1], at: [0, 0, 0] }] }, cozy, plan: plateau.places.cuisine });
  assert.deepEqual(again.scene.props.filter((p) => p.id === 'tasse').map((p) => p.size), [[0.08, 0.1, 0.08]]);
  // the engine's words come back with the names
  assert.equal(readable('- character_a_1 inside chaise_1_dossier', [['character_a_1', 'mere'], ['chaise_1', 'chaise 1'], ['chaise_1_dossier', 'chaise 1 dossier']]), '- "mere" inside "chaise 1 dossier"');
});
