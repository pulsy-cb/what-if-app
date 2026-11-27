import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const NEEDS_NUMPY = (() => {
  try {
    execFileSync('python3', ['-c', 'import numpy'], { stdio: 'ignore' });
    return {};
  } catch {
    return { skip: 'numpy not installed' };
  }
})();

function makeWav(filePath, freqHz, durSec, amp = 0.25, sr = 48000) {
  const n = Math.floor(sr * durSec);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    const sample = Math.max(-1, Math.min(1, amp * Math.sin((2 * Math.PI * freqHz * i) / sr)));
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function makeMp3(filePath, freqHz, durSec, amp = 0.25) {
  const wav = filePath + '.tmp.wav';
  makeWav(wav, freqHz, durSec, amp);
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', wav, '-c:a', 'libmp3lame', '-b:a', '96k', filePath]);
  fs.unlinkSync(wav);
}

test('Lot 3 (BUG-03): stage_shots / syncEpisodeTimeline preserves timeline.json subtitles and audio volumes', async () => {
  const { stageShots } = await import('../dist/tools/staging.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot3-tl-'));
  try {
    const slug = 'keep-subs';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const pubDir = path.join(dir, 'public', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(pubDir, { recursive: true });
    makeWav(path.join(pubDir, 'voice.wav'), 220, 3.0, 0.25);
    makeWav(path.join(pubDir, 'sfx.wav'), 110, 3.0, 0.15);

    const words = [
      { w: 'Premier', s: 0.0, e: 0.5 }, { w: 'plan', s: 0.5, e: 1.0 },
      { w: 'ici.', p: 'ici.', s: 1.0, e: 1.4 }, { w: 'Second', s: 1.5, e: 2.0 },
      { w: 'plan', s: 2.0, e: 2.5 }, { w: 'là.', p: 'là.', s: 2.5, e: 3.0 },
    ];
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words));
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: slug,
        aspect: '9:16',
        music: false,
        shots: [
          { id: 'S1', set: 'living', size: 'wide', fromWord: 0, note: 'Premier plan ici.', stage: null },
          { id: 'S2', set: 'living', size: 'medium', fromWord: 3, note: 'Second plan là.', stage: null },
        ],
        edit: [
          { shot: 'S1', at: 'f:0' },
          { shot: 'S2', at: 'f:43' },
        ],
      }),
    );
    const prevSubtitles = [
      { a: 0, b: 42, words: [{ w: 'Premier', a: 0, b: 15 }, { w: 'plan', a: 15, b: 30 }, { w: 'ici.', a: 30, b: 42 }] },
      { a: 45, b: 90, words: [{ w: 'Second', a: 45, b: 60 }, { w: 'plan', a: 60, b: 75 }, { w: 'là.', a: 75, b: 90 }] },
    ];
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({
        slug,
        fps: 30,
        total: 98,
        segments: [
          { shot: 'S1', a: 0, b: 43 },
          { shot: 'S2', a: 43, b: 98 },
        ],
        shots: [
          { id: 'S1', len: 43, size: 'wide' },
          { id: 'S2', len: 55, size: 'medium' },
        ],
        fx: [],
        audio: { voice: `${slug}/voice.wav`, sfx: `${slug}/sfx.wav`, voiceVol: 1, sfxVol: 0.24 },
        subtitles: prevSubtitles,
      }),
    );

    const ctx = { projectRoot: dir, skillDir: dir, emit: () => {}, signal: new AbortController().signal };
    const res = await stageShots.run(
      {
        episode: slug,
        cards: [
          {
            id: 'S1',
            subject: 'Alice',
            see: 'Alice pose doucement sa tasse fumante sur la table basse du salon lumineux.',
            people: [{ who: 'ALICE', where: 'sofa', does: 'pose sa tasse avec la main droite' }],
            objects: ['cup'],
            angle: 'level',
            view: 'front',
            moves: false,
            change: 'ouverture',
            size: 'medium',
            look: 'drama',
          },
          {
            id: 'S2',
            subject: 'Alice',
            see: 'Alice recule vers la porte d entree en serrant son telephone contre sa poitrine.',
            people: [{ who: 'ALICE', where: 'door', does: 'recule d un pas en tenant le téléphone' }],
            objects: ['phone'],
            angle: 'low',
            view: '3/4-left',
            moves: false,
            change: 'contre-champ serré',
            size: 'close',
          },
        ],
      },
      ctx,
    );
    assert.equal(res.ok, true, res.summary);
    const tlAfter = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    assert.deepEqual(tlAfter.subtitles, prevSubtitles, 'subtitles must survive stage_shots timeline resync');
    assert.equal(tlAfter.audio.voiceVol, 1, 'voiceVol must survive stage_shots timeline resync');
    assert.equal(tlAfter.audio.sfxVol, 0.24, 'sfxVol must survive stage_shots timeline resync');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 3 (BUG-05): transient :8005 HTTP 503 errors NEVER trigger paid TTS or paid transcription/translation', async () => {
  let paidTtsCalls = 0;
  let paidTranscribeCalls = 0;
  let paidTranslateCalls = 0;

  const srv = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    res.setHeader('Content-Type', 'application/json');
    if (/\/videos\/[^/]+$/.test(url.pathname)) {
      res.end(JSON.stringify({ id: 'vid503', title: 'Test 503', duration_seconds: 30 }));
      return;
    }
    if (/\/tts\/check/.test(url.pathname)) {
      res.statusCode = 503;
      res.end(JSON.stringify({ detail: 'temporary upstream error' }));
      return;
    }
    if (/\/translations$/.test(url.pathname)) {
      res.statusCode = 503;
      res.end(JSON.stringify({ detail: 'temporary db lock' }));
      return;
    }
    if (/\/tts\/(elevenlabs|fish)/.test(url.pathname)) {
      paidTtsCalls++;
      res.end(JSON.stringify({ id: 1, audioPath: '/audio/fake.mp3' }));
      return;
    }
    if (/\/transcribe/.test(url.pathname)) {
      paidTranscribeCalls++;
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (/\/translate\/generate/.test(url.pathname)) {
      paidTranslateCalls++;
      res.end(JSON.stringify({ proposals: [] }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot3-503-'));
  try {
    const slug = 'transient-err';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: slug,
        source: { videoId: 'vid503' },
        script: [{ text: 'Un texte français de test pour vérifier les erreurs réseau.' }],
      }),
    );
    const env = { ...process.env, WHATIF_NOUVEAU_URL: `http://127.0.0.1:${port}` };

    // 1. source_import.py must fail on HTTP 503 from /translations WITHOUT calling /transcribe or /translate/generate
    const srcErr = await execFileAsync('python3', [path.resolve('pipeline/source_import.py'), slug, '--video', 'vid503'], {
      cwd: dir,
      env,
      encoding: 'utf8',
    }).catch((e) => e);
    assert.ok(srcErr instanceof Error && srcErr.code !== 0, 'source_import.py must fail on HTTP 503');
    assert.equal(paidTranscribeCalls, 0, 'must NEVER call transcribe on transient 503');
    assert.equal(paidTranslateCalls, 0, 'must NEVER call translate/generate on transient 503');

    // 2. voice_fish.py must fail on HTTP 503 from /tts/check WITHOUT calling /tts/elevenlabs
    const vErr = await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug], {
      cwd: dir,
      env,
      encoding: 'utf8',
    }).catch((e) => e);
    assert.ok(vErr instanceof Error && vErr.code !== 0, 'voice_fish.py must fail on HTTP 503 from tts_check');
    assert.equal(paidTtsCalls, 0, 'must NEVER call paid ElevenLabs TTS after transient 503 on tts_check');
  } finally {
    srv.closeAllConnections?.();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 3 (BUG-06 & BUG-07): master_run.py --remix-audio fails loudly when remix fails, and preserves full video+tail duration when voice is shorter', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot3-remix-'));
  try {
    const slug = 'rmx';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const pubDir = path.join(dir, 'public', slug);
    const outDir = path.join(dir, 'out', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(pubDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ id: slug }));

    const rawMp4 = path.join(outDir, `${slug}-raw.mp4`);
    // 6.0 second video track
    execFileSync('ffmpeg', [
      '-y', '-v', 'error',
      '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=30:d=6',
      '-f', 'lavfi', '-i', 'sine=f=220:d=6:r=48000',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
      rawMp4,
    ]);

    // 1. Missing stems on --remix-audio MUST fail with non-zero exit (BUG-06)
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify({ fps: 30, total: 180, audio: { voice: `${slug}/missing.wav` } }));
    let remixFailed = false;
    try {
      execFileSync('python3', [path.resolve('pipeline/master_run.py'), slug, '--skip-render', '--remix-audio', '--force'], {
        cwd: dir,
        encoding: 'utf8',
        stdio: 'pipe',
      });
    } catch {
      remixFailed = true;
    }
    assert.equal(remixFailed, true, '--remix-audio must exit non-zero when remix fails (no silent fallback to raw.mp4)');

    // 2. Voice is 3.0s while video+SFX tail is 6.0s -> remix MUST keep full ~6.0s duration (BUG-07)
    makeWav(path.join(pubDir, 'voice.wav'), 240, 3.0, 0.25);
    makeWav(path.join(pubDir, 'sfx.wav'), 120, 6.0, 0.12);
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({ fps: 30, total: 180, audio: { voice: `${slug}/voice.wav`, voiceVol: 1, sfx: `${slug}/sfx.wav`, sfxVol: 0.2 } }),
    );
    execFileSync('python3', [path.resolve('pipeline/master_run.py'), slug, '--skip-render', '--remix-audio', '--force'], {
      cwd: dir,
      encoding: 'utf8',
    });
    const rep = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
    assert.ok(rep.seconds >= 5.7, `remix must preserve full 6.0s video+tail duration (got ${rep.seconds}s, truncated to voice length!)`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 3 (BUG-08 & MIN-03): sfx: [] suppresses code_events on that shot, and sfx_run.py has no hardcoded /home/azy path', NEEDS_NUMPY, async () => {
  const sfxSrc = fs.readFileSync(path.resolve('pipeline/sfx_run.py'), 'utf8');
  assert.doesNotMatch(sfxSrc, /\/home\/azy\//, 'pipeline/sfx_run.py must not hardcode developer path /home/azy/...');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot3-silence-'));
  try {
    const slug = 'forced-silence';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    // S1 has burst + slam which normally trigger code_events, AND director explicitly set sfx: [] (directorShots=['S1'], directorEvents=[])
    // S2 has burst and director set sfx: ['whoosh_fast'] (not silent -> code_events non-duplicates still allowed)
    fs.writeFileSync(
      path.join(epDir, 'shots', 'S1.tsx'),
      `export const S1 = shot({ place: R, burst: { at: 10 }, people: [{ who: A, act: 'slam', from: 20 }] });`,
    );
    fs.writeFileSync(
      path.join(epDir, 'shots', 'S2.tsx'),
      `export const S2 = shot({ place: R, burst: { at: 10 }, people: [{ who: A, act: 'talk' }] });`,
    );
    const out = execFileSync(
      'python3',
      [
        '-c',
        `
import sys, pathlib, json
sys.path.insert(0, ${JSON.stringify(path.resolve('pipeline'))})
import sfx_run as sfx
ep_dir = pathlib.Path(${JSON.stringify(epDir)})
ep = {
  "plannedBy": "agent",
  "music": False,
  "shots": [{"id": "S1", "set": "living", "size": "medium"}, {"id": "S2", "set": "living", "size": "medium"}],
  "sound": {"auto": True, "directorShots": ["S1", "S2"], "directorEvents": [["S2+4", "whoosh_fast", 0.3]]},
}
tl = {"segments": [{"shot": "S1", "a": 0, "b": 60}, {"shot": "S2", "a": 60, "b": 120}], "shots": [{"id": "S1", "len": 60}, {"id": "S2", "len": 60}]}
snd = sfx.auto_sound(ep, tl, ep_dir, ep["shots"], -1)
spot_s1 = [e for e in snd["events"] if len(e) < 5 and str(e[0]).split("+")[0].split("-")[0].upper() == "S1"]
spot_s2 = [e for e in snd["events"] if len(e) < 5 and str(e[0]).split("+")[0].split("-")[0].upper() == "S2"]
print(json.dumps({"spot_s1": spot_s1, "spot_s2": spot_s2}))
`,
      ],
      { encoding: 'utf8' },
    );
    const parsed = JSON.parse(out.trim());
    assert.deepEqual(parsed.spot_s1, [], `S1 with explicit sfx: [] must have zero spot/code_events (got ${JSON.stringify(parsed.spot_s1)})`);
    assert.ok(parsed.spot_s2.length >= 1, 'S2 with non-empty sfx keeps its events');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 3 (GF-02): voice_fish.py fails when spoken ASR mismatches script and surfaces clear warning when ASR is missing', NEEDS_NUMPY, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot3-asr-'));
  const mp3Path = path.join(dir, 'sample.mp3');
  makeMp3(mp3Path, 220, 2.5, 0.25);
  const mp3Bytes = fs.readFileSync(mp3Path);

  let mode = 'mismatch';
  const srv = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname === '/audio/reused.mp3') {
      res.setHeader('Content-Type', 'audio/mpeg');
      res.end(mp3Bytes);
      return;
    }
    res.setHeader('Content-Type', 'application/json');
    if (/\/tts\/check/.test(url.pathname)) {
      res.end(JSON.stringify({ exists: true, file_exists: true, path: '/audio/reused.mp3', voice: 'upload', id: 42 }));
      return;
    }
    if (/\/tts\/transcribe/.test(url.pathname)) {
      if (mode === 'mismatch') {
        res.end(
          JSON.stringify({
            transcript: [
              {
                words: [
                  { word: 'banane', start: 0.1, end: 0.4 },
                  { word: 'éléphant', start: 0.4, end: 0.8 },
                  { word: 'chocolat', start: 0.8, end: 1.2 },
                  { word: 'guitare', start: 1.2, end: 1.6 },
                  { word: 'volcan', start: 1.6, end: 2.0 },
                  { word: 'fusée', start: 2.0, end: 2.4 },
                  { word: 'cascade', start: 2.4, end: 2.8 },
                ],
              },
            ],
          }),
        );
      } else {
        res.statusCode = 502;
        res.end(JSON.stringify({ detail: 'deepgram down' }));
      }
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  try {
    const env = { ...process.env, WHATIF_NOUVEAU_URL: `http://127.0.0.1:${port}` };

    // 1. Severe ASR/script mismatch (reused wrong audio) MUST fail loudly
    const slug1 = 'asr-mismatch';
    fs.mkdirSync(path.join(dir, 'src', 'episodes', slug1), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'episodes', slug1, 'episode.json'),
      JSON.stringify({
        id: slug1,
        source: { videoId: 'vid-asr' },
        script: [{ text: 'Hier soir mon voisin a frappé à ma porte pour rendre mes clés de voiture.' }],
      }),
    );
    const err1 = await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug1], {
      cwd: dir,
      env,
      encoding: 'utf8',
    }).catch((e) => e);
    assert.ok(err1 instanceof Error && err1.code !== 0, 'voice_fish.py must fail when spoken ASR completely mismatches episode script');
    assert.match(`${err1.stdout ?? ''}\n${err1.stderr ?? ''}`, /mismatch|ne correspond|voice_script_mismatch/i);

    // 2. Missing ASR (Deepgram error -> proportional fallback) MUST emit explicit asrWarning in RESULT_JSON
    mode = 'missing';
    const slug2 = 'asr-missing';
    fs.mkdirSync(path.join(dir, 'src', 'episodes', slug2), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'src', 'episodes', slug2, 'episode.json'),
      JSON.stringify({
        id: slug2,
        source: { videoId: 'vid-asr' },
        script: [{ text: 'Hier soir mon voisin a frappé à ma porte pour rendre mes clés de voiture.' }],
      }),
    );
    const ok2 = await execFileAsync('python3', [path.resolve('pipeline/voice_fish.py'), slug2], {
      cwd: dir,
      env,
      encoding: 'utf8',
    });
    const resLine = ok2.stdout.split('\n').find((l) => l.startsWith('RESULT_JSON:'));
    assert.ok(resLine, 'missing RESULT_JSON');
    const payload = JSON.parse(resLine.slice('RESULT_JSON:'.length));
    assert.ok(typeof payload.asrWarning === 'string' && payload.asrWarning.length > 0, `expected explicit asrWarning on proportional fallback, got ${JSON.stringify(payload)}`);
  } finally {
    srv.closeAllConnections?.();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 3 (BUG-04): stills/render does NOT silently overwrite existing project engine; explicit applyEngineOverlay backs up replaced/patched files', async () => {
  const { applyEngineOverlay } = await import('../dist/tools/engine-overlay.js');
  const whatifSrc = fs.readFileSync(path.resolve('src/tools/whatif.ts'), 'utf8');
  assert.doesNotMatch(
    whatifSrc,
    /\(input\.step === 'stills' \|\| input\.step === 'render'\)[\s\S]{0,400}applyEngineOverlay\(ctx\.projectRoot\)/,
    'whatif_run stills/render must not silently overwrite existing project engine files',
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot3-backup-'));
  try {
    const eng = path.join(dir, 'src', 'engine');
    fs.mkdirSync(eng, { recursive: true });
    const origShot = '// custom project engine version\nexport const sentinel = "OLD_PROJECT_ENGINE";\n';
    fs.writeFileSync(path.join(eng, 'shot.tsx'), origShot);

    const rep = applyEngineOverlay(dir);
    assert.ok(rep.replaced.includes('src/engine/shot.tsx'), 'shot.tsx was replaced');
    assert.ok(typeof rep.backupDir === 'string' && rep.backupDir.length > 0, `expected backupDir in OverlayReport, got ${JSON.stringify(rep)}`);
    const backedUp = path.join(dir, rep.backupDir, 'src', 'engine', 'shot.tsx');
    assert.equal(fs.existsSync(backedUp), true, `backup file must exist at ${backedUp}`);
    assert.equal(fs.readFileSync(backedUp, 'utf8'), origShot, 'backup file must preserve exact pre-update content');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
