import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

test('Lot 4 (MIN-01 & GF-03): standalone narrative episodes pass episodeAudit without science, and dead step "script" reference is gone', async () => {
  const { episodeAudit } = await import('../dist/tools/whatif.js');
  const standaloneStory = {
    title: ['LE SECRET', 'DU GRENIER'],
    script: [
      { beat: '1', text: 'Hier soir j ai ouvert la vieille malle au fond du grenier poussiéreux.' },
      { beat: '2', text: 'À l intérieur il y avait un carnet bleu couvert d écriture serrée.' },
      { beat: '3', text: 'Chaque page racontait une visite nocturne devant ma propre porte.' },
      { beat: '4', text: 'Et la dernière date était celle de ce soir même.' },
    ],
    science: [],
  };
  assert.equal(
    episodeAudit(standaloneStory, 'grenier'),
    null,
    'standalone narrative episode without science facts must pass episodeAudit',
  );

  // Dead step "script" reference must not appear in episodeAudit error message
  const shortened = {
    title: ['HISTOIRE', 'COURTE'],
    source: { provider: 'nouveau', videoId: 'vid-dead', words: 200 },
    script: [{ text: 'Trop court pour le texte source.' }],
  };
  const err = episodeAudit(shortened, 'short') ?? '';
  assert.doesNotMatch(err, /step:\s*["']script["']/, `dead step "script" must not be suggested: ${err}`);
});

test('Lot 4 (ERG-01): ToolRegistry coerces valid JSON-stringified arrays/objects for plan_shots and stage_shots, while rejecting malformed JSON', async () => {
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot4-coerce-'));
  try {
    const slug = 'json-str';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({ id: slug, aspect: '9:16', script: [{ text: 'Un matin calme je suis entré dans la pièce.' }] }),
    );
    const words = [
      { w: 'Un', s: 0.0, e: 0.3 }, { w: 'matin', s: 0.3, e: 0.7 }, { w: 'calme.', p: 'calme.', s: 0.7, e: 1.2 },
      { w: 'Je', s: 1.2, e: 1.5 }, { w: 'suis', s: 1.5, e: 1.9 }, { w: 'entré', s: 1.9, e: 2.4 },
      { w: 'ici.', p: 'ici.', s: 2.4, e: 3.0 },
    ];
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words));

    const reg = defaultRegistry();
    const ctx = {
      projectId: 'p1',
      projectRoot: dir,
      dataRoot: dir,
      skillDir: dir,
      log: () => {},
      signal: new AbortController().signal,
    };

    // 1. Pass `shots` and `opening` as JSON-encoded strings to plan_shots
    const resPlan = await reg.run(
      'plan_shots',
      {
        episode: slug,
        mood: 'mystery',
        time: 'day',
        opening: JSON.stringify({ type: 'situation', note: 'entrée dans le salon' }),
        shots: JSON.stringify([
          { fromWord: 0, set: 'living', size: 'wide', move: 'snap', fx: 'punch', sfx: ['whoosh_fast'] },
          { fromWord: 3, set: 'living', size: 'close', move: 'still', sfx: ['soft_thud'] },
        ]),
      },
      ctx,
    );
    assert.equal(resPlan.ok, true, `plan_shots with JSON-stringified shots/opening must succeed: ${resPlan.summary}`);

    // 2. Pass `cards` as a JSON-encoded string to stage_shots
    const resStage = await reg.run(
      'stage_shots',
      {
        episode: slug,
        cards: JSON.stringify([
          {
            id: 'S1',
            subject: 'Léo',
            see: 'Léo pousse doucement la porte du salon baigné de lumière matinale.',
            people: [{ who: 'LEO', where: 'door', does: 'pousse la porte avec sa main droite' }],
            objects: ['keys'],
            angle: 'level',
            view: 'front',
            moves: false,
            change: 'ouverture',
          },
          {
            id: 'S2',
            subject: 'Léo',
            see: 'Léo s arrête net au milieu de la pièce en serrant ses clés dans son poing.',
            people: [{ who: 'LEO', where: 'sofa', does: 'serre les clés contre sa poitrine' }],
            objects: ['keys'],
            angle: 'low',
            view: '3/4-left',
            moves: false,
            change: 'plan serré contre-plongée',
          },
        ]),
      },
      ctx,
    );
    assert.equal(resStage.ok, true, `stage_shots with JSON-stringified cards must succeed: ${resStage.summary}`);

    // 3. Malformed JSON string is still rejected cleanly
    const resBad = await reg.run('plan_shots', { episode: slug, shots: '{not-valid-json' }, ctx);
    assert.equal(resBad.ok, false, 'malformed JSON string must still be rejected');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 4 (BUG-09): re-running plan_shots without append refuses to wipe already-staged cards unless force: true is passed', async () => {
  const { planShots } = await import('../dist/tools/plan-shots.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot4-reset-'));
  try {
    const slug = 'staged-guard';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(epDir, { recursive: true });
    const words = [
      { w: 'Un', s: 0.0, e: 0.4 }, { w: 'jour.', p: 'jour.', s: 0.4, e: 1.0 },
      { w: 'Deux', s: 1.0, e: 1.5 }, { w: 'mots.', p: 'mots.', s: 1.5, e: 2.2 },
    ];
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words));
    const existingStage = {
      subject: 'Léo',
      see: 'Léo tient une lettre pliée près de la fenêtre du salon.',
      people: [{ who: 'LEO', where: 'window', does: 'tient la lettre' }],
      objects: ['paper'],
      angle: 'level',
      view: 'front',
      moves: false,
      change: 'ouverture',
    };
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: slug,
        aspect: '9:16',
        shots: [
          { id: 'S1', set: 'living', size: 'wide', fromWord: 0, note: 'Un jour.', stage: existingStage },
          { id: 'S2', set: 'living', size: 'close', fromWord: 2, note: 'Deux mots.', stage: existingStage },
        ],
        sound: { auto: true, levels: { sfx_lu: -6.0 } },
      }),
    );

    const ctx = { projectRoot: dir, skillDir: dir, emit: () => {}, signal: new AbortController().signal };

    // 1. Without force: true -> MUST refuse and preserve existing staging
    const refused = await planShots.run(
      {
        episode: slug,
        mood: 'mystery',
        time: 'day',
        shots: [
          { fromWord: 0, set: 'bedroom', size: 'wide', move: 'snap', fx: 'punch', sfx: ['whoosh_fast'] },
          { fromWord: 2, set: 'bedroom', size: 'close', move: 'still', sfx: ['soft_thud'] },
        ],
      },
      ctx,
    );
    assert.equal(refused.ok, false, 'plan_shots without force must refuse when episode already has staged cards');
    assert.match(refused.summary, /stage|force/i);
    const epUnchanged = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    assert.deepEqual(epUnchanged.shots[0].stage, existingStage, 'existing stage cards must remain untouched');

    // 2. With force: true -> succeeds explicitly
    const forced = await planShots.run(
      {
        episode: slug,
        force: true,
        mood: 'mystery',
        time: 'day',
        shots: [
          { fromWord: 0, set: 'bedroom', size: 'wide', move: 'snap', fx: 'punch', sfx: ['whoosh_fast'] },
          { fromWord: 2, set: 'bedroom', size: 'close', move: 'still', sfx: ['soft_thud'] },
        ],
      },
      ctx,
    );
    assert.equal(forced.ok, true, `plan_shots with force: true must succeed: ${forced.summary}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
