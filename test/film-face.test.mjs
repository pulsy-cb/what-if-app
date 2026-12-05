import assert from 'node:assert/strict';
import test from 'node:test';
process.env.FILM_JEV = 'off';
const { frameToTime, timeToFrame, emotionOf, exprMix, eyesWide, speakingByKeyword, speakingOf, seeded, blinkTimes, exprTrack, envelopeOf, wordsEnvelope, mouthTrack, checkVisage, resolveLook, report, RAMP, BLINK_FRAMES } = await import('../studio-3d/film/face.mjs');

test('a preview frame is the shot\'s start plus the frames since it began, and back', () => {
  const sc = { start: 12.5 }, ps = { from: 100, to: 150 };
  assert.equal(frameToTime(sc, ps, 100), 12.5);
  assert.equal(frameToTime(sc, ps, 124), 13.5);
  assert.equal(timeToFrame(sc, ps, 13.5), 124);
});

test('emotions: known words, aliases, fear and disgust are mixes, amount is clamped', () => {
  assert.equal(emotionOf('angry'), 'angry');
  assert.equal(emotionOf('Colère'), 'angry');
  assert.equal(emotionOf('joy'), 'happy');
  assert.equal(emotionOf('blorp'), null);
  assert.deepEqual(exprMix('happy', 0.85), { happy: 0.85 });
  assert.deepEqual(exprMix('happy', 3), { happy: 1 });
  assert.deepEqual(exprMix('sad', -1), { sad: 0 });
  assert.deepEqual(exprMix('neutral', 0.9), {});
  const fear = exprMix('fear', 0.8);
  assert.ok(fear.surprised > fear.sad && fear.sad > 0);
  const dis = exprMix('disgust', 0.8);
  assert.ok(dis.angry > 0 && dis.sad > dis.angry && dis.angry < 0.4);
  assert.deepEqual(exprMix('nonsense', 1), {});
});

test('wide eyes: strong surprise or fear, or the script\'s own words', () => {
  assert.ok(eyesWide('surprised', 0.9));
  assert.ok(eyesWide('fear', 0.85));
  assert.ok(!eyesWide('surprised', 0.6));
  assert.ok(!eyesWide('happy', 1));
  assert.ok(eyesWide('angry', 0.5, 'mâchoire serrée, les yeux grands ouverts'));
});

test('speaking by keyword (Jev off): verbs of speech and quotes, not the silences', () => {
  assert.ok(speakingByKeyword('plaque le téléphone contre sa bouche et se penche en avant en criant'));
  assert.ok(speakingByKeyword('pointe l’index vers le torse de son fils en parlant'));
  assert.ok(speakingByKeyword('murmure à son oreille'));
  assert.ok(speakingByKeyword('chuchote en regardant la porte'));
  assert.ok(speakingByKeyword('répond sèchement'));
  assert.ok(speakingByKeyword('lève le poing : « Dehors ! »'));
  assert.ok(!speakingByKeyword('pose la tête sur ses avant-bras croisés et soupire'));
  assert.ok(!speakingByKeyword('croise les bras et tape du pied en soupirant'));
  assert.ok(!speakingByKeyword('fige sa main au-dessus du terminal'));
  assert.ok(!speakingByKeyword('ne dit rien et fixe l’écran'));
  assert.ok(!speakingByKeyword('reste muet, la bouche ouverte'));
  assert.ok(!speakingByKeyword(''));
});

test('Jev wins when it is sure (> 0.7 or < 0.3); the keywords decide otherwise', () => {
  assert.deepEqual(speakingOf('soupire', 0.95), { speaks: true, by: 'jev', keyword: false });
  assert.deepEqual(speakingOf('crie', 0.1), { speaks: false, by: 'jev', keyword: true });
  assert.equal(speakingOf('crie', 0.5).by, 'keywords');
  assert.equal(speakingOf('crie', 0.5).speaks, true);
  assert.equal(speakingOf('soupire', null).speaks, false);
});

test('blinks: seeded, 2–5 s apart, none inside a wide-eyes interval', () => {
  const a = blinkTimes('ep/chambre/mathis', 1000), b = blinkTimes('ep/chambre/mathis', 1000), c = blinkTimes('ep/chambre/pere', 1000);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok(a.length >= 5);
  for (let i = 1; i < a.length; i++) { const gap = a[i] - a[i - 1]; assert.ok(gap >= 2 * 24 - 1 && gap <= 5 * 24 + 1, `gap ${gap}`); }
  assert.ok(a.every((f) => f + BLINK_FRAMES <= 1000));
  const quiet = blinkTimes('ep/chambre/mathis', 1000, 24, [[100, 400]]);
  assert.ok(quiet.every((f) => !(f + BLINK_FRAMES > 100 && f <= 400)));
  const r1 = seeded('x'), r2 = seeded('x');
  assert.equal(r1(), r2());
});

test('expression keys: ramp in over RAMP frames, hold, ease to the next shot, back to 0 for a shot without the preset', () => {
  const keys = exprTrack([{ from: 0, to: 28, mix: { angry: 0.75 } }, { from: 29, to: 78, mix: { angry: 0.5 } }, { from: 79, to: 100, mix: {} }, { from: 101, to: 130, mix: { sad: 0.6 } }]);
  const angry = keys.filter((k) => k[1] === 'angry');
  assert.deepEqual(angry[0], [0, 'angry', 0]);
  assert.deepEqual(angry[1], [RAMP, 'angry', 0.75]);
  assert.ok(angry.some((k) => k[0] === 29 && k[2] === 0.75));          // held up to the cut
  assert.ok(angry.some((k) => k[0] === 29 + RAMP && k[2] === 0.5));
  assert.ok(angry.some((k) => k[0] === 79 + RAMP && k[2] === 0));
  const sad = keys.filter((k) => k[1] === 'sad');
  assert.deepEqual(sad.map((k) => k[2]), [0, 0.6]);                    // no key before its shot: it starts from 0
  assert.deepEqual(keys, [...keys].sort((x, y) => x[0] - y[0] || (x[1] < y[1] ? -1 : 1)));
  assert.deepEqual(exprTrack([{ from: 0, to: 10, mix: {} }]), []);
});

test('the mouth follows the voice: loud frames open, silence closes, round vowels lean to oh', () => {
  const rate = 8000, n = rate * 2, s = new Float32Array(n);
  for (let i = rate / 2; i < rate; i++) s[i] = 0.4 * Math.sin((2 * Math.PI * 150 * i) / rate);     // a low tone: a round vowel
  for (let i = rate; i < rate * 1.5; i++) s[i] = 0.4 * Math.sin((2 * Math.PI * 3000 * i) / rate);  // a high one: a hiss
  const env = envelopeOf(s, rate, 24);
  assert.equal(env.fps, 24);
  assert.ok(env.rms[0] < 0.05 && env.rms[18] > 0.9 && env.rms[40] < 0.05);
  assert.ok(env.zcr[18] < env.zcr[30]);
  const m = mouthTrack(env, { start: 0 }, { from: 0, to: 47 }, 24);
  assert.equal(m.length, 48);
  assert.equal(m[2][1], 0);
  assert.ok(m[18][1] > 0.5 && m[18][1] <= 0.9);
  assert.ok(m[18][2] > m[30][2]);
  const shifted = mouthTrack(env, { start: 0.5 }, { from: 100, to: 120 }, 24);       // frame 100 is the episode's 0.5 s
  assert.equal(shifted[0][0], 100);
  assert.ok(shifted[4][1] > 0.4);
  const w = wordsEnvelope([{ w: 'bonjour', start: 1, end: 1.5 }], 3, 24);
  assert.ok(w.rms[30] > 0.4 && w.rms[0] === 0 && w.rms[60] === 0);
});

test('visage.json is checked: shots, roles, keys, values', () => {
  const shots = ['S1', 'S4'], roles = ['mathis', 'pere'];
  assert.deepEqual(checkVisage({ shots: { S4: { pere: { is: 'sad', amount: 0.5, speaks: false, look: 'mathis', why: 'x' } } } }, shots, roles).errors, []);
  const e = checkVisage({ shots: { S9: {}, S1: { mathis: { is: 'zen', amount: 2, speaks: 'oui', look: 3, bonus: 1 }, jean: { is: 'sad' } } } }, shots, roles).errors.join('\n');
  assert.match(e, /S9: no such shot \(shots: S1, S4\)/);
  assert.match(e, /S1\.jean: no such role \(roles: mathis, pere\)/);
  assert.match(e, /is: « zen » is not an emotion/);
  assert.match(e, /amount: a number from 0 to 1/);
  assert.match(e, /speaks: true or false/);
  assert.match(e, /look: a role/);
  assert.match(e, /bonus: unknown/);
  assert.deepEqual(checkVisage(null, shots, roles).errors, []);
});

test('a look target is a person (by role), a piece (accent-tolerant) or the hand that holds the thing', () => {
  const ctx = { selfId: 'c-1', charsByRole: { mathis: 'c-1', pere: 'c-2' }, charIds: ['c-1', 'c-2'], pieces: ['bureau', 'ecran_pc', 'tour_pc', 't_l_phone', 'micro_sur_pied'] };
  assert.deepEqual(resolveLook('père', ctx), { target: 'c-2' });
  assert.deepEqual(resolveLook('mathis', ctx), { target: null, why: 'itself' });
  assert.deepEqual(resolveLook('bureau', ctx), { target: 'bureau' });
  assert.deepEqual(resolveLook('téléphone', ctx), { target: 't_l_phone' });
  assert.deepEqual(resolveLook('PC', ctx), { target: 'ecran_pc' });             // the screen, not the tower
  assert.deepEqual(resolveLook('micro', ctx), { target: 'micro_sur_pied' });
  assert.deepEqual(resolveLook('téléphone', { ...ctx, pieces: ['bureau'], hands: 'téléphone main droite, main gauche sur le bureau' }), { target: 'c-1#rightHand' });
  assert.equal(resolveLook('tapis', ctx).target, null);
  assert.deepEqual(resolveLook(null, ctx), { target: null });
});

test('the report lists faces, warnings and the picture', () => {
  assert.match(report({ ok: false, errors: ['shots.S9: no such shot'] }), /NOT DONE — 1 error.*S9/s);
  const txt = report({ ok: true, errors: [], warnings: ['S9 x: looks at « tapis »'], notes: ['Jev: 10 input tokens'], images: ['out/face-shots.png'], summary: [{ shot: 'S1', place: 'chambre', role: 'mathis', is: 'angry', amount: 0.75, speaks: true, by: 'jev', look: 'ecran_pc' }] });
  assert.match(txt, /OK — 1 face\(s\) in 1 shot/);
  assert.match(txt, /S1 mathis \(chambre\): angry 0.75, speaks \[jev\], looks at ecran_pc/);
  assert.match(txt, /picture: out\/face-shots.png/);
  assert.match(txt, /warnings:\n- S9/);
});
