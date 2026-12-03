import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  inferPropFoley,
  selectRoomAmbience,
  extractDerivedSfxEvents,
  dedupeSfxEvents,
  auditAudioDensity,
} from '../studio-3d/src/audio-qa.mjs';
import { buildQaFixHint } from '../studio-3d/src/qa-hints.js';
import { SPECIALISTS, classifyReviewSpecialists } from '../dist/orchestrator/studio3d-crew.js';

const REPO_ROOT = path.resolve(new URL('..', import.meta.url).pathname);
const MIX_PY = path.join(REPO_ROOT, 'studio-3d', 'src', 'mix-episode-audio.py');
const PYTHON = process.env.WHATIF_3D_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');

function runMixPyHelper(expr, payload = {}) {
  const code = [
    'import importlib.util, json, pathlib, sys',
    `spec = importlib.util.spec_from_file_location("mix_ep", ${JSON.stringify(MIX_PY)})`,
    'mod = importlib.util.module_from_spec(spec)',
    'spec.loader.exec_module(mod)',
    `payload = json.loads(${JSON.stringify(JSON.stringify(payload))})`,
    `result = (${expr})`,
    'print(json.dumps(result))',
  ].join('\n');
  const out = execFileSync(PYTHON, ['-c', code], { encoding: 'utf8', timeout: 20000 });
  return JSON.parse(out.trim());
}

test('material-based prop foley inference (Python & JS parity)', () => {
  const cases = [
    ['ceramic_plate', { label: 'Assiette en porcelaine' }, 'grab', '', 'clink'],
    ['coffee_mug', { kind: 'glass' }, 'place', 'drink_handle', 'clink'],
    ['paper_letter', { preset: 'envelope' }, 'grab', 'pick_thin_pinch', 'paper_land'],
    ['bill_receipt', { label: 'Facture papier' }, 'place', '', 'paper_land'],
    ['smartphone_01', { preset: 'smartphone_glow' }, 'grab', 'call_ear', 'copy_click'],
    ['tpe_terminal', { label: 'Terminal CB' }, 'grab', 'press_button', 'cash_beep'],
    ['canvas_bag', { label: 'Sac en tissu' }, 'grab', 'carry_body', 'fabric_rustle'],
    ['oak_drawer', { material: 'wood' }, 'grab', '', 'wood_thud'],
    ['front_door', { label: 'Porte entree' }, 'grab', '', 'door_creak'],
    ['mystery_orb', {}, 'grab', '', 'soft_thud'],
    ['mystery_orb', {}, 'place', '', 'land'],
  ];

  const pyResults = runMixPyHelper(
    '[mod.infer_prop_foley(c[0], c[1], mode=c[2], action=c[3])["clip"] for c in payload["cases"]]',
    { cases },
  );

  cases.forEach(([propId, propInfo, mode, action, expected], idx) => {
    const jsRes = inferPropFoley(propId, propInfo, { mode, action });
    assert.equal(jsRes.clip, expected, `JS prop ${propId} (${mode})`);
    assert.equal(pyResults[idx], expected, `Python prop ${propId} (${mode})`);
    assert.ok(jsRes.vol >= 0.30 && jsRes.vol <= 0.50, `balanced audible vol for ${propId}: ${jsRes.vol}`);
  });
});

test('3D scene event SFX derivation: grasp/place, sit/stand, handover, door, footsteps, whip/snap, stamps & reversals', () => {
  const words = [
    { w: 'Il', s: 0.1, e: 0.3 },
    { w: 'pose', s: 1.2, e: 1.5 },
    { w: 'passe', s: 4.6, e: 4.9 },
    { w: 'porte', s: 6.2, e: 6.5 },
    { w: 'erreur', s: 12.1, e: 12.5 },
  ];
  const ep = {
    slug: 'lotc-test',
    durationSec: 15.0,
    cuts: [
      {
        id: 'C01',
        room: 'kitchen',
        lighting: 'day',
        startSec: 0.0,
        endSec: 2.5,
        camera: { cam: 'medium', move: 'whip_pan' },
        pieces: [{ id: 'plate_1', kind: 'recipe', label: 'Assiette' }],
        actors: [
          {
            id: 'lea',
            pos: [0, 0, 0],
            action: 'drink_handle',
            holdPropId: 'plate_1',
            releaseAt: { atWord: 1 },
          },
        ],
      },
      {
        id: 'C02',
        room: 'kitchen',
        lighting: 'day',
        startSec: 2.5,
        endSec: 5.5,
        camera: { cam: 'wide', move: 'snap_zoom' },
        pieces: [{ id: 'note_1', kind: 'recipe', preset: 'envelope' }],
        handover: { donor: 'lea', receiver: 'hugo', propId: 'note_1', atWord: 2 },
        actors: [
          { id: 'lea', pos: [0, 0, 0], action: 'sit_down', seatItem: 'chair_1' },
          { id: 'hugo', pos: [0.8, 0, 0], action: 'stand', holdPropId: 'note_1' },
        ],
      },
      {
        id: 'C03',
        room: 'corridor',
        lighting: 'interior',
        startSec: 5.5,
        endSec: 8.5,
        camera: { cam: 'medium', move: 'push' },
        actors: [
          {
            id: 'hugo',
            pos: [0, 0, 0],
            action: 'walk_to',
            walkTo: 'front_door',
            plantFeet: false,
            ik: { rightArm: { target: 'phone_1', carryProp: 'phone_1' } },
          },
        ],
      },
      {
        id: 'C04',
        room: 'corridor',
        lighting: 'interior',
        startSec: 8.5,
        endSec: 11.5,
        camera: { cam: 'close', move: 'still' },
        vfx: [{ type: 'whip_blur', atSec: 8.5 }, { type: 'impact_flash', atSec: 9.5 }],
        actors: [
          {
            id: 'hugo',
            pos: [0, 0, 0],
            action: 'stand_up',
            charFx: [{ type: 'shock_excl', startSec: 10.2 }],
          },
        ],
      },
      {
        id: 'C05',
        room: 'bedroom',
        lighting: 'night',
        startSec: 11.5,
        endSec: 15.0,
        reversal: true,
        camera: { cam: 'close', move: 'crash_zoom' },
        overlay: { type: 'stamp', text: 'À ÉVITER', sub: 'ERREUR', atSec: 12.1 },
        overlays: [{ type: 'verdict', text: 'FAUX', atSec: 13.5 }, { type: 'counter', text: '3/3', atSec: 14.2 }],
        actors: [{ id: 'lea', pos: [0, 0, 0], action: 'stand' }],
      },
    ],
  };

  const [pySpots] = runMixPyHelper('mod.extract_auto_sfx_events(payload["ep"], payload["words"])', { ep, words });
  const { spots: jsSpots } = extractDerivedSfxEvents(ep, { words });

  for (const [label, spots] of [['Python', pySpots], ['JS', jsSpots]]) {
    const byClip = (clip) => spots.filter((s) => s.clip === clip);
    assert.ok(byClip('clink').length >= 2, `${label}: plate grab + releaseAt clink`);
    assert.ok(byClip('paper_land').length >= 1, `${label}: envelope paper_land`);
    assert.ok(byClip('copy_click').length >= 1, `${label}: IK phone_1 copy_click`);
    assert.ok(byClip('chair_scrape').length >= 2, `${label}: sit_down + stand_up chair_scrape`);
    assert.ok(byClip('catch').length >= 1, `${label}: handover catch`);
    assert.ok(byClip('door_creak').length >= 1, `${label}: walkTo front_door door_creak`);
    assert.ok(byClip('step').length >= 4, `${label}: walk_to rhythmic footsteps`);
    assert.ok(byClip('whoosh_fast').length >= 2, `${label}: whip_pan / snap_zoom / whip_blur whoosh_fast`);
    assert.ok(byClip('whoosh_heavy').length >= 1, `${label}: crash_zoom whoosh_heavy`);
    assert.ok(byClip('boom_impact').length >= 2, `${label}: impact_flash + stamp boom_impact`);
    assert.ok(byClip('gavel_hit').length >= 1, `${label}: verdict gavel_hit`);
    assert.ok(byClip('counter_tick').length >= 1, `${label}: counter counter_tick`);
    assert.ok(byClip('gasp').length >= 1, `${label}: shock_excl gasp`);
    // Volumes should be audible (>= 0.24) and bounded (<= 0.60)
    for (const s of spots) {
      assert.ok(s.vol >= 0.24 && s.vol <= 0.60, `${label}: balanced vol on ${s.clip} (${s.vol})`);
    }
  }

  // Deduplication prevents stacking identical clips at exact timestamp and respects explicit SFX priority
  const explicit = [{ clip: 'title_boom', atSec: 0.0, vol: 0.50 }];
  const dupAuto = [
    { clip: 'whoosh_fast', atSec: 0.05, vol: 0.38 },
    { clip: 'clink', atSec: 1.0, vol: 0.40 },
    { clip: 'clink', atSec: 1.10, vol: 0.38 },
    { clip: 'clink', atSec: 1.80, vol: 0.40 },
  ];
  const pyDedup = runMixPyHelper('mod.dedupe_sfx_events(payload["explicit"], payload["dupAuto"])', { explicit, dupAuto });
  const jsDedup = dedupeSfxEvents(explicit, dupAuto);
  for (const dedup of [pyDedup, jsDedup]) {
    assert.equal(dedup.filter((e) => e.clip === 'whoosh_fast').length, 0, 'auto within 0.25s of explicit is skipped');
    assert.equal(dedup.filter((e) => e.clip === 'clink').length, 2, 'duplicate clink within cooldown collapsed');
  }
});

test('location- and time-aware ambiences + separate voice ducking buses + graceful synthesis fallback', () => {
  const scenes = {
    courtyard_custom: { shell: { type: 'exterior' }, items: [] },
    bedroom: { shell: { type: 'interior' }, items: [] },
  };
  const probes = [
    { room: 'dining_room', lighting: 'golden', expectProfile: 'dinner_evening', expectClip: 'amb_dinner' },
    { room: 'bedroom', lighting: 'night', expectProfile: 'bedroom_night', expectClip: 'amb_night_bedroom' },
    { room: 'bedroom', lighting: 'day', expectProfile: 'bedroom_day', expectClip: 'room_tone' },
    { room: 'street', lighting: 'day', expectProfile: 'street_day', expectClip: 'amb_street' },
    { room: 'courtyard_custom', lighting: 'night', expectProfile: 'street_night', expectClip: 'amb_street_night' },
    { room: 'cafe', lighting: 'interior', expectProfile: 'cafe_restaurant', expectClip: 'amb_restaurant' },
    { room: 'kitchen', lighting: 'day', expectProfile: 'kitchen', expectClip: 'amb_kitchen' },
    { room: 'office', lighting: 'day', expectProfile: 'office_indoor', expectClip: 'amb_office' },
    { room: 'classroom', lighting: 'day', expectProfile: 'classroom', expectClip: 'amb_classroom' },
    { room: 'living_room', lighting: 'dusk', expectProfile: 'living_evening', expectClip: 'amb_living_evening' },
  ];

  const pyAmbs = runMixPyHelper(
    '[mod.select_room_ambience({"room": p["room"], "lighting": p["lighting"]}, scenes=payload["scenes"]) for p in payload["probes"]]',
    { probes, scenes },
  );

  probes.forEach((p, idx) => {
    const jsAmb = selectRoomAmbience({ room: p.room, lighting: p.lighting }, { scenes });
    const pyAmb = pyAmbs[idx];
    assert.equal(jsAmb.profile, p.expectProfile, `JS profile for ${p.room}/${p.lighting}`);
    assert.equal(pyAmb.profile, p.expectProfile, `Python profile for ${p.room}/${p.lighting}`);
    assert.equal(jsAmb.clip, p.expectClip);
    assert.equal(pyAmb.clip, p.expectClip);
    assert.ok(pyAmb.vol >= 0.18 && pyAmb.vol <= 0.24, `presence baseline vol for ${p.room}: ${pyAmb.vol}`);
  });

  // Verify real ffmpeg mixing with NO SFX files on disk falls back to synthesized ambience cleanly & ducks under voice
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lotc-mix-synth-'));
  const emptyRepo = path.join(tmpDir, 'empty-repo');
  const epDir = path.join(tmpDir, 'ep');
  fs.mkdirSync(emptyRepo, { recursive: true });
  fs.mkdirSync(epDir, { recursive: true });
  try {
    const voiceWav = path.join(epDir, 'audio.wav');
    execFileSync('ffmpeg', [
      '-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=44100:duration=4',
      '-c:a', 'pcm_s16le', voiceWav,
    ]);
    const ep = {
      slug: 'synth-test',
      durationSec: 4.0,
      cuts: [
        { id: 'C01', room: 'bedroom', lighting: 'night', startSec: 0.0, endSec: 2.0, actors: [{ id: 'a', action: 'stand' }] },
        { id: 'C02', room: 'street', lighting: 'day', startSec: 2.0, endSec: 4.0, actors: [{ id: 'a', action: 'stand' }] },
      ],
    };
    fs.writeFileSync(path.join(epDir, 'episode_3d.json'), JSON.stringify(ep, null, 2));
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([]));

    // Verify filter graph ducking parameters directly
    const plan = runMixPyHelper(
      'mod.build_ffmpeg_mix_plan(pathlib.Path(payload["voice"]), [{"clip":"clink","atSec":0.5,"vol":0.4}], [{"clip":"amb_night_bedroom","profile":"bedroom_night","startSec":0,"durSec":2,"vol":0.20,"synthFilter":"lowpass=f=260,highpass=f=45"}], [])',
      { voice: voiceWav },
    );
    const graphStr = plan.filterParts.join(';');
    const inputsStr = plan.inputs.join(' ');
    assert.match(graphStr, /\[amb_bus\]\[v_sc_amb\]sidechaincompress=threshold=0\.02:ratio=6\.0/, 'ambience bus ducks cleanly under voice');
    assert.match(inputsStr, /anoisesrc=color=pink/, 'missing ambience synthesizes procedural pink noise bed');
    assert.match(graphStr, /alimiter=limit=0\.95/, 'final bus peak-limited against clipping');

    // Execute mix-episode-audio.py end-to-end with isolated empty repo + cleared env vars
    const cleanEnv = { ...process.env, WHATIF_SFX_LIB_DIR: '', WHATIF_SKILL_DIR: '', WHATIF_DATA: emptyRepo };
    const stdout = execFileSync(
      PYTHON,
      [MIX_PY, '--episode-dir', epDir, '--repo-root', emptyRepo],
      { encoding: 'utf8', env: cleanEnv, timeout: 30000 },
    );
    const res = JSON.parse(stdout.trim());
    assert.equal(res.ok, true);
    assert.equal(res.mixed, true);
    assert.ok(fs.existsSync(path.join(epDir, 'audio_mixed.wav')));
    assert.ok(fs.statSync(path.join(epDir, 'audio_mixed.wav')).size > 10000);
    assert.ok(fs.existsSync(path.join(epDir, 'audio_mix_report.json')));
    assert.ok(res.synthesizedAmbiences.includes('amb_night_bedroom'));
    assert.ok(res.synthesizedAmbiences.includes('amb_street'));
    assert.ok(Array.isArray(res.audioQa.issues));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('audio density QA: flags LOW_AUDIO_DENSITY, NO_HOOK_SOUND, MISSING_REVERSAL_RISER and passes dense episodes', () => {
  // 1. Sparse episode: 5 cuts, no SFX in first second, <50% covered, stamp reversal on C04 with no riser before it
  const sparseEp = {
    slug: 'sparse',
    durationSec: 12.5,
    sfx: [],
    cuts: [
      { id: 'C01', room: 'bedroom', lighting: 'day', startSec: 0.0, endSec: 2.5, actors: [{ id: 'a', action: 'stand' }] },
      { id: 'C02', room: 'bedroom', lighting: 'day', startSec: 2.5, endSec: 5.0, actors: [{ id: 'a', action: 'stand' }] },
      { id: 'C03', room: 'bedroom', lighting: 'day', startSec: 5.0, endSec: 7.5, actors: [{ id: 'a', action: 'stand' }] },
      {
        id: 'C04',
        room: 'bedroom',
        lighting: 'night',
        startSec: 7.5,
        endSec: 10.0,
        overlay: { type: 'stamp', text: 'À ÉVITER', atSec: 7.6 },
        actors: [{ id: 'a', action: 'stand' }],
      },
      { id: 'C05', room: 'bedroom', lighting: 'night', startSec: 10.0, endSec: 12.5, actors: [{ id: 'a', action: 'stand' }] },
    ],
  };

  const pySparse = runMixPyHelper('mod.audit_audio_density(payload["ep"], [])', { ep: sparseEp });
  const jsSparse = auditAudioDensity(sparseEp, { words: [] });

  for (const [label, qa] of [['Python', pySparse], ['JS', jsSparse]]) {
    const codes = qa.issues.map((i) => i.code);
    assert.equal(qa.ok, false, `${label}: sparse episode fails density QA`);
    assert.ok(codes.includes('LOW_AUDIO_DENSITY'), `${label}: flags LOW_AUDIO_DENSITY (${JSON.stringify(codes)})`);
    assert.ok(codes.includes('NO_HOOK_SOUND'), `${label}: flags NO_HOOK_SOUND (${JSON.stringify(codes)})`);
    assert.ok(codes.includes('MISSING_REVERSAL_RISER'), `${label}: flags MISSING_REVERSAL_RISER (${JSON.stringify(codes)})`);
    const low = qa.issues.find((i) => i.code === 'LOW_AUDIO_DENSITY');
    assert.ok(low.silentCuts.includes('C01') && low.silentCuts.includes('C02'), `${label}: names silent cuts`);
    assert.match(low.hint, /studio3d_set_sfx/, `${label}: actionable French hint`);
  }

  // 2. Dense episode: hook sound at 0.2s, >= 50% cuts covered via derived + explicit SFX, riser_tension leading into C04
  const denseEp = {
    slug: 'dense',
    durationSec: 12.5,
    sfx: [
      { clip: 'whoosh_fast', atSec: 0.2, vol: 0.40 },
      { clip: 'riser_tension', atSec: 6.0, vol: 0.42 },
    ],
    cuts: [
      { id: 'C01', room: 'dining_room', lighting: 'golden', startSec: 0.0, endSec: 2.5, actors: [{ id: 'a', action: 'stand' }] },
      {
        id: 'C02',
        room: 'dining_room',
        lighting: 'golden',
        startSec: 2.5,
        endSec: 5.0,
        pieces: [{ id: 'mug_1', kind: 'recipe', preset: 'coffee_cup' }],
        actors: [{ id: 'a', action: 'drink_handle', holdPropId: 'mug_1' }],
      },
      { id: 'C03', room: 'dining_room', lighting: 'golden', startSec: 5.0, endSec: 7.5, actors: [{ id: 'a', action: 'sit_down', seatItem: 'chair_1' }] },
      {
        id: 'C04',
        room: 'bedroom',
        lighting: 'night',
        startSec: 7.5,
        endSec: 10.0,
        overlay: { type: 'stamp', text: 'ERREUR', atSec: 7.6 },
        actors: [{ id: 'a', action: 'stand' }],
      },
      { id: 'C05', room: 'bedroom', lighting: 'night', startSec: 10.0, endSec: 12.5, actors: [{ id: 'a', action: 'stand' }] },
    ],
  };

  const pyDense = runMixPyHelper('mod.audit_audio_density(payload["ep"], [])', { ep: denseEp });
  const jsDense = auditAudioDensity(denseEp, { words: [] });
  for (const [label, qa] of [['Python', pyDense], ['JS', jsDense]]) {
    assert.equal(qa.ok, true, `${label}: dense episode passes (${JSON.stringify(qa.issues)})`);
    assert.deepEqual(qa.issues, []);
    assert.equal(qa.hasHookSound, true);
    assert.ok(qa.coverageRatio >= 0.5);
  }

  // QA hints & review routing
  for (const code of ['LOW_AUDIO_DENSITY', 'NO_HOOK_SOUND', 'MISSING_REVERSAL_RISER']) {
    const built = buildQaFixHint({ code, cutId: 'C01' });
    assert.ok(built && built.hint.length > 20, `buildQaFixHint supports ${code}`);
    assert.ok(
      classifyReviewSpecialists({ blocking: [`${code} (C01): audio issue`] }).includes('sound_designer'),
      `classifyReviewSpecialists routes ${code} to sound_designer`,
    );
  }
});

test('sound_designer brief drops the 3-to-6 cap and enforces audio density targets', () => {
  const prompt = SPECIALISTS.sound_designer.systemPrompt;
  assert.doesNotMatch(prompt, /3\s*[àa-]\s*6/i, 'systemPrompt must not cap SFX at 3 à 6');
  assert.match(prompt, /50\s*%/, 'mentions >= 50% cut coverage');
  assert.match(prompt, /première seconde|0\.0.*1\.0/i, 'mentions first-second hook sound');
  assert.match(prompt, /riser|montée/i, 'mentions risers before reversals');
  assert.match(prompt, /foley|déduit automatiquement/i, 'mentions auto-derived 3D foley');

  const crewSrc = fs.readFileSync(path.join(REPO_ROOT, 'src', 'orchestrator', 'studio3d-crew.ts'), 'utf8');
  assert.doesNotMatch(crewSrc, /3\s*à\s*6\s*(événements|SFX)/i, 'no 3 à 6 SFX cap anywhere in studio3d-crew.ts');
});

test('end-to-end mix-episode-audio.py resolves real + aliased clips with dual ducked buses and writes report', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lotc-mix-real-'));
  const fakeRepo = path.join(tmpDir, 'repo');
  const sfxDir = path.join(fakeRepo, 'data', 'library', 'sfx');
  const epDir = path.join(tmpDir, 'ep');
  fs.mkdirSync(sfxDir, { recursive: true });
  fs.mkdirSync(epDir, { recursive: true });
  try {
    const mkWav = (dest, dur = 0.4, freq = 330) => {
      execFileSync('ffmpeg', [
        '-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=${freq}:sample_rate=44100:duration=${dur}`,
        '-c:a', 'pcm_s16le', dest,
      ]);
    };
    mkWav(path.join(epDir, 'audio.wav'), 6.0, 220);
    mkWav(path.join(sfxDir, 'clink-11111111.wav'), 0.4, 880);
    mkWav(path.join(sfxDir, 'paper_land-22222222.wav'), 0.4, 520);
    mkWav(path.join(sfxDir, 'chair_scrape-33333333.wav'), 0.5, 180);
    mkWav(path.join(sfxDir, 'whoosh_fast-44444444.wav'), 0.4, 600);
    mkWav(path.join(sfxDir, 'boom_impact-55555555.wav'), 0.5, 90);
    mkWav(path.join(sfxDir, 'riser_tension-66666666.wav'), 1.2, 400);
    mkWav(path.join(sfxDir, 'amb_restaurant-77777777.wav'), 1.5, 140);
    mkWav(path.join(sfxDir, 'amb_night_tension-88888888.wav'), 1.5, 110);

    const ep = {
      slug: 'real-mix',
      durationSec: 6.0,
      sfx: [
        { clip: 'whoosh_fast', atSec: 0.15, vol: 0.40 },
        { clip: 'riser_tension', atSec: 2.8, vol: 0.42 },
      ],
      cuts: [
        {
          id: 'C01',
          room: 'dining_room',
          lighting: 'golden',
          startSec: 0.0,
          endSec: 2.0,
          pieces: [{ id: 'plate_1', kind: 'recipe', label: 'Assiette' }],
          actors: [{ id: 'a', action: 'drink_handle', holdPropId: 'plate_1' }],
        },
        {
          id: 'C02',
          room: 'dining_room',
          lighting: 'golden',
          startSec: 2.0,
          endSec: 4.0,
          pieces: [{ id: 'bag_1', kind: 'recipe', label: 'Sac tissu' }],
          actors: [{ id: 'a', action: 'sit_down', seatItem: 'chair_1', holdPropId: 'bag_1' }],
        },
        {
          id: 'C03',
          room: 'bedroom',
          lighting: 'night',
          startSec: 4.0,
          endSec: 6.0,
          overlay: { type: 'stamp', text: 'ERREUR', atSec: 4.1 },
          actors: [{ id: 'a', action: 'stand' }],
        },
      ],
    };
    fs.writeFileSync(path.join(epDir, 'episode_3d.json'), JSON.stringify(ep, null, 2));
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([]));

    const cleanEnv = { ...process.env, WHATIF_SFX_LIB_DIR: '', WHATIF_SKILL_DIR: '', WHATIF_DATA: '' };
    const stdout = execFileSync(
      PYTHON,
      [MIX_PY, '--episode-dir', epDir, '--repo-root', fakeRepo],
      { encoding: 'utf8', env: cleanEnv, timeout: 30000 },
    );
    const res = JSON.parse(stdout.trim());
    assert.equal(res.ok, true);
    assert.equal(res.mixed, true);
    assert.deepEqual(res.missingClips, []);
    assert.deepEqual(res.synthesizedAmbiences, []);
    assert.equal(res.audioQa.ok, true, JSON.stringify(res.audioQa));
    assert.ok(res.clips.some((c) => c.clip === 'amb_dinner' && c.file === 'amb_restaurant-77777777.wav'));
    assert.ok(res.clips.some((c) => c.clip === 'amb_night_bedroom' && c.file === 'amb_night_tension-88888888.wav'));
    assert.ok(res.clips.some((c) => c.clip === 'fabric_rustle' && c.file === 'paper_land-22222222.wav'));
    assert.ok(res.clips.some((c) => c.clip === 'clink' && c.file === 'clink-11111111.wav'));
    assert.ok(res.clips.some((c) => c.clip === 'chair_scrape' && c.file === 'chair_scrape-33333333.wav'));
    assert.ok(fs.existsSync(path.join(epDir, 'audio_mixed.wav')));
    const report = JSON.parse(fs.readFileSync(path.join(epDir, 'audio_mix_report.json'), 'utf8'));
    assert.equal(report.audioQa.ok, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
