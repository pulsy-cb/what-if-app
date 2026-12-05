import assert from 'node:assert/strict';
import test from 'node:test';
process.env.FILM_JEV = 'off';
const { kindOf, fxSpan, anchorOf, pieceNamed, layoutOf, linesOf, accentOf, screenPiece, phoneHolder, checkEffets, colorOf, report, PARTICLE_KINDS, FX_KINDS, LAYOUTS } = await import('../studio-3d/film/vfx.mjs');

test('effect names are read leniently and unknown ones are refused', () => {
  assert.equal(kindOf('vignette-pulse', FX_KINDS), 'vignette_pulse');
  assert.equal(kindOf('Zoom punch', FX_KINDS), 'zoom_punch');
  assert.equal(kindOf('FLASH', FX_KINDS), 'flash');
  assert.equal(kindOf('boom', FX_KINDS), null);
  assert.equal(kindOf('Vapeur', PARTICLE_KINDS), null);
  assert.equal(kindOf('steam', PARTICLE_KINDS), 'steam');
});

test('post effects: the frames each one plays in the shot', () => {
  const shot = { from: 100, to: 160 };
  assert.deepEqual(fxSpan('punch', shot), { from: 100, to: 107 });
  assert.deepEqual(fxSpan('zoom_punch', shot), { from: 100, to: 109 });
  assert.deepEqual(fxSpan('flash', shot), { from: 100, to: 107 });
  assert.deepEqual(fxSpan('shake', shot), { from: 100, to: 111 });
  assert.deepEqual(fxSpan('glitch', shot), { from: 100, to: 105 });
  assert.deepEqual(fxSpan('chromatic', shot), { from: 100, to: 107 });
  assert.deepEqual(fxSpan('vignette_pulse', shot), { from: 100, to: 160, pulses: 3 });
  assert.deepEqual(fxSpan('blackout', shot), { from: 151, to: 160 });
  assert.deepEqual(fxSpan('freeze', shot), { from: 130, to: 160 });             // the middle frame, held to the end
  assert.deepEqual(fxSpan('flash', { from: 0, to: 3 }), { from: 0, to: 3 });    // never past the shot
  assert.deepEqual(fxSpan('blackout', { from: 5, to: 8 }), { from: 5, to: 8 });
  assert.equal(fxSpan('punch', shot, 48).to, 115);                              // 48 fps: twice the frames
});

const pieces = ['bureau', 'ecran_pc', 'tour_pc', 'tasse_de_tisane', 't_l_phone', 'terminal_de_paiement', 'ring_light', 'feu_de_camp'];
const cast = [{ id: 'c-m', role: 'mathis', does: 'boit', hands: 'tasse main gauche' }, { id: 'c-p', role: 'pere', does: 'parle' }];
const ctx = { cast, pieces, charsByRole: { mathis: 'c-m', pere: 'c-p' } };

test('names find pieces whose accents became dashes', () => {
  assert.equal(pieceNamed('téléphone', pieces), 't_l_phone');
  assert.equal(pieceNamed('terminal de paiement', pieces), 'terminal_de_paiement');
  assert.equal(pieceNamed('la tasse de tisane', pieces), 'tasse_de_tisane');
  assert.equal(pieceNamed('licorne', pieces), null);
});

test('a particle effect hangs on the person, the bone or the piece the words say', () => {
  assert.deepEqual(anchorOf('exhale', 'sa bouche', ctx), { char: 'c-m', bone: 'mouth' });
  assert.deepEqual(anchorOf('exhale', '', ctx), { char: 'c-m', bone: 'mouth' });                  // default: the shot's first person
  assert.deepEqual(anchorOf('smoke', 'bouche du père', ctx), { char: 'c-p', bone: 'mouth' });
  assert.deepEqual(anchorOf('sparks', 'main gauche de Mathis', ctx), { char: 'c-m', bone: 'leftHand' });
  assert.deepEqual(anchorOf('sparks', '', { ...ctx, cast: [{ ...cast[0], hands: '' }, cast[1]] }), { char: 'c-m', bone: 'rightHand' });
  assert.deepEqual(anchorOf('sparks', '', ctx), { char: 'c-m', bone: 'leftHand' });   // he holds the cup in his left: that is the hand
  assert.deepEqual(anchorOf('steam', 'la tasse de tisane', ctx), { piece: 'tasse_de_tisane', at: 'top' });
  assert.deepEqual(anchorOf('steam', '', ctx), { piece: 'tasse_de_tisane', at: 'top' });          // the cup of the place
  assert.deepEqual(anchorOf('steam', '', { ...ctx, pieces: ['bureau'] }), { char: 'c-m', bone: 'leftHand' });   // the cup in his hand
  assert.deepEqual(anchorOf('fire', 'feu de camp', ctx), { piece: 'feu_de_camp', at: 'base' });
  assert.deepEqual(anchorOf('rain', '', ctx), { volume: 'room' });
  assert.deepEqual(anchorOf('snow', 'partout', ctx), { volume: 'room' });
  assert.deepEqual(anchorOf('dust', '', ctx), { volume: 'subjects' });
  assert.deepEqual(anchorOf('trail', 'main droite', ctx), { char: 'c-m', bone: 'rightHand' });
  assert.deepEqual(anchorOf('exhale', '', { ...ctx, cast: [], charsByRole: {} }), { volume: 'subjects' });
});

test('the layout comes from the show text', () => {
  assert.equal(layoutOf('appel « Patron » 02:14, bouton rouge raccrocher', 'phone').layout, 'call');
  assert.equal(layoutOf('interface de live, compteur « 1 spectateur »').layout, 'stream');
  assert.equal(layoutOf('chat du live « anonyme a rejoint », horloge 02:00').layout, 'chat');
  assert.equal(layoutOf('chat du live, pseudo « anonyme » avec badge vert MODÉRATEUR').layout, 'chat');
  assert.equal(layoutOf('TikTok, clip de Mathis, vues 12 k → 2,4 M', 'phone').layout, 'social_video');
  assert.equal(layoutOf('terminal de paiement, écran rouge « PAIEMENT REFUSÉ »', 'object').layout, 'payment');
  assert.equal(layoutOf('SMS de maman : « Bon courage »').layout, 'message');
  assert.equal(layoutOf('notification « Nouveau message »').layout, 'notification');
  assert.equal(layoutOf('un panneau blanc').layout, 'text');
  assert.ok(LAYOUTS.includes(layoutOf('n’importe quoi').layout));
});

test('lines keep the quotes and the decimals', () => {
  assert.deepEqual(linesOf('TikTok, clip de Mathis, vues 12 k → 2,4 M'), ['TikTok', 'clip de Mathis', 'vues 12 k → 2,4 M']);
  assert.deepEqual(linesOf('appel « Patron, chef » 02:14; bouton rouge'), ['appel « Patron, chef » 02:14', 'bouton rouge']);
  assert.deepEqual(linesOf(''), []);
});

test('accent: red for refusals and errors, green for badges and validations', () => {
  assert.equal(accentOf('écran rouge « PAIEMENT REFUSÉ »', 'payment'), '#e5383b');
  assert.equal(accentOf('erreur 404', 'text'), '#e5383b');
  assert.equal(accentOf('pseudo avec badge vert MODÉRATEUR', 'chat'), '#2ecc71');
  assert.equal(accentOf('paiement validé', 'payment'), '#2ecc71');
  assert.equal(accentOf('appel « Patron », bouton rouge raccrocher', 'call'), '#2ecc71');   // the call's own colour: a red button is part of the layout
  assert.equal(accentOf('chat du live', 'chat'), '#9146ff');
  assert.equal(colorOf('red'), '#e5383b');
  assert.equal(colorOf('#123456'), '#123456');
});

test('the piece a screen is drawn on: the monitor, the phone, the object; null when the place has none', () => {
  assert.equal(screenPiece('screen', { pieces }), 'ecran_pc');                                   // not the tower
  assert.equal(screenPiece('screen', { pieces: ['tour_pc', 'bureau'] }), null);
  assert.equal(screenPiece('screen', { pieces: ['tour_pc', 'pc_gamer'] }), 'pc_gamer');
  assert.equal(screenPiece('screen', { pieces: ['moniteur_27', 'bureau'] }), 'moniteur_27');
  assert.equal(screenPiece('phone', { pieces }), 't_l_phone');
  assert.equal(screenPiece('phone', { pieces: ['bureau', 'ecran_pc'] }), null);
  assert.equal(screenPiece('object', { pieces, props: ['carte bancaire', 'terminal de paiement'], show: '' }), 'terminal_de_paiement');
  assert.equal(screenPiece('object', { pieces, props: [], show: 'terminal de paiement, écran rouge' }), 'terminal_de_paiement');
  assert.equal(screenPiece('object', { pieces: ['bureau'], props: ['licorne'], show: 'un truc' }), null);
});

test('a phone with no piece is held by whoever has one in hand in the nearest shots', () => {
  const script = { S4: { cast: [{ id: 'mathis', does: 'garde le téléphone à l’oreille', hands: 'téléphone main gauche' }] }, S5: { cast: [] }, S6: { cast: [{ id: 'pere', does: 'boit' }] } };
  assert.deepEqual(phoneHolder('S5', ['S4', 'S5', 'S6'], script, { mathis: 'c-m', pere: 'c-p' }), { char: 'c-m', hand: 'left' });
  assert.deepEqual(phoneHolder('S5', ['S5', 'S6'], { S5: { cast: [] }, S6: script.S6 }, { pere: 'c-p' }), { char: 'c-p', hand: 'right' });
  assert.equal(phoneHolder('S5', ['S5'], { S5: { cast: [] } }, {}), null);
});

test('effets.json is checked: shots, kinds, layouts, colours', () => {
  const ids = ['S1', 'S3', 'S10'];
  assert.deepEqual(checkEffets({ shots: { S10: { screen: { layout: 'payment', lines: ['REFUSÉ'], accent: 'red' }, fx: [{ kind: 'flash' }, 'shake'], vfx: [{ kind: 'sparks', where: 'main' }], why: 'x' }, S3: { screen: false } } }, ids).errors, []);
  const e = checkEffets({ shots: { S99: {}, S1: { screen: { layout: 'tv', lines: 'x', accent: 'rouge', color: 1 }, fx: [{ kind: 'boom' }], vfx: [{ kind: 'lava' }], extra: 1 }, S3: { fx: 'flash' } } }, ids).errors.join('\n');
  assert.match(e, /S99: no such shot \(shots: S1, S3, S10\)/);
  assert.match(e, /screen\.layout: « tv » is not a layout \(call, chat/);
  assert.match(e, /screen\.lines: a list of strings/);
  assert.match(e, /screen\.accent: a #rrggbb colour/);
  assert.match(e, /screen\.color: unknown/);
  assert.match(e, /fx: « boom » is not an effect/);
  assert.match(e, /vfx: « lava » is not a particle effect/);
  assert.match(e, /S1\.extra: unknown/);
  assert.match(e, /S3\.fx: a list/);
  assert.deepEqual(checkEffets(undefined, ids).errors, []);
});

test('the report lists screens, particles, effects and warnings', () => {
  assert.match(report({ ok: false, errors: ['shots.S9: no such shot'] }), /NOT DONE — 1 error/);
  const txt = report({ ok: true, errors: [], warnings: ['S3: no screen'], notes: [], images: ['out/vfx-shots.png'], summary: {
    screens: [{ shot: 'S10', layout: 'payment', piece: 'terminal_de_paiement', kind: 'object', accent: '#e5383b', lines: ['terminal', '« REFUSÉ »'] }, { shot: 'S5', layout: 'call', piece: null, holder: { char: 'c-m' }, kind: 'phone', accent: '#2ecc71', lines: [] }, { shot: 'S3', layout: 'stream', piece: null, holder: null, kind: 'screen', accent: '#eb0400', lines: [] }],
    particles: [{ shot: 'S21', kind: 'steam', anchor: { piece: 'tasse', at: 'top' }, from: 0, to: 63 }, { shot: 'S2', kind: 'exhale', anchor: { char: 'c-m', bone: 'mouth' }, from: 1, to: 5 }, { shot: 'S6', kind: 'rain', anchor: { volume: 'room' }, from: 1, to: 5 }],
    post: [{ shot: 'S10', kind: 'flash', from: 42, to: 49 }] } });
  assert.match(txt, /OK — 3 screen\(s\), 3 particle effect\(s\), 1 post effect\(s\)/);
  assert.match(txt, /screen S10: payment on « terminal_de_paiement »/);
  assert.match(txt, /screen S5: call on the phone in the hand of c-m/);
  assert.match(txt, /screen S3: stream on the whole frame/);
  assert.match(txt, /steam S21: on « tasse » \(top\), frames 0–63/);
  assert.match(txt, /exhale S2: at c-m mouth/);
  assert.match(txt, /rain S6: around room/);
  assert.match(txt, /flash S10: frames 42–49/);
  assert.match(txt, /--frames S10\+1/);
});
