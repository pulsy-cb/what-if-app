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
    const env = i < 480 ? i / 480 : i > n - 480 ? (n - i) / 480 : 1;
    // Speech-like amplitude modulation so ebur128 & RMS work realistically
    const mod = 0.55 + 0.45 * Math.sin((2 * Math.PI * 3.0 * i) / sr);
    const sample = Math.max(-1, Math.min(1, amp * env * mod * Math.sin((2 * Math.PI * freqHz * i) / sr)));
    buf.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function makeClippedWav(filePath, durSec = 4.0, sr = 48000) {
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
    const raw = 1.8 * Math.sin((2 * Math.PI * 240 * i) / sr);
    const clipped = Math.max(-1, Math.min(1, raw));
    buf.writeInt16LE(Math.round(clipped * 32767), 44 + i * 2);
  }
  fs.writeFileSync(filePath, buf);
}

function decodedStats(mediaPath) {
  const pcm = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-vn', '-i', mediaPath, '-f', 'f32le', '-ac', '1', '-ar', '48000', '-'],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  const n = Math.floor(pcm.length / 4);
  let sumSq = 0;
  let peak = 0;
  for (let i = 0; i < n; i++) {
    const v = pcm.readFloatLE(i * 4);
    const a = Math.abs(v);
    if (a > peak) peak = a;
    sumSq += v * v;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, n));
  return { rms, peak, rmsDb: 20 * Math.log10(Math.max(rms, 1e-9)), peakDb: 20 * Math.log10(Math.max(peak, 1e-9)) };
}

test('Lot 1 (DEC-01): music is OFF by default in plan_shots and shotlist.py, and remains opt-in when explicitly requested', async () => {
  const { planShots } = await import('../dist/tools/plan-shots.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot1-music-'));
  try {
    const slug = 'no-music-default';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({ id: slug, aspect: '9:16', script: [{ text: 'Un matin je suis entré dans le salon calme et lumineux.' }] }, null, 2),
    );
    const words = [
      { w: 'Un', s: 0.0, e: 0.3 }, { w: 'matin', s: 0.3, e: 0.7 }, { w: 'je', s: 0.7, e: 0.9 },
      { w: 'suis', s: 0.9, e: 1.2 }, { w: 'entré.', p: 'entré.', s: 1.2, e: 1.6 }, { w: 'Dans', s: 1.6, e: 1.9 },
      { w: 'le', s: 1.9, e: 2.1 }, { w: 'salon', s: 2.1, e: 2.6 }, { w: 'calme', s: 2.6, e: 3.1 },
      { w: 'et', s: 3.1, e: 3.3 }, { w: 'lumineux.', s: 3.3, e: 4.0 },
    ];
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words));

    const ctx = { projectRoot: dir, skillDir: dir, emit: () => {}, signal: new AbortController().signal };

    // 1. Omitting `music` in plan_shots MUST default to music: false (no sound.music)
    const resOff = await planShots.run(
      {
        episode: slug,
        mood: 'tension',
        time: 'day',
        shots: [
          { fromWord: 0, set: 'living', size: 'wide', move: 'snap', fx: 'punch', sfx: ['whoosh_fast'] },
          { fromWord: 5, set: 'living', size: 'close', move: 'still', sfx: ['soft_thud'] },
        ],
      },
      ctx,
    );
    assert.equal(resOff.ok, true, resOff.summary);
    const epOff = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    assert.equal(epOff.music, false, 'plan_shots without music must set ep.music = false');
    assert.equal(epOff.sound?.music, undefined, 'plan_shots without music must omit ep.sound.music');

    // 2. Explicitly passing music: 'bed_tension' MUST opt in cleanly
    const resOn = await planShots.run(
      {
        episode: slug,
        mood: 'tension',
        time: 'day',
        music: 'bed_tension',
        shots: [
          { fromWord: 0, set: 'living', size: 'wide', move: 'snap', fx: 'punch', sfx: ['whoosh_fast'] },
          { fromWord: 5, set: 'living', size: 'close', move: 'still', sfx: ['soft_thud'] },
        ],
      },
      ctx,
    );
    assert.equal(resOn.ok, true, resOn.summary);
    const epOn = JSON.parse(fs.readFileSync(path.join(epDir, 'episode.json'), 'utf8'));
    assert.equal(epOn.music, true, 'explicit music bed opts in');
    assert.equal(epOn.sound?.music?.clip, 'bed_tension');

    // 3. shotlist.py also defaults ep.music to False on new episodes
    const slug2 = 'shotlist-default';
    const epDir2 = path.join(dir, 'src', 'episodes', slug2);
    fs.mkdirSync(epDir2, { recursive: true });
    fs.writeFileSync(
      path.join(epDir2, 'episode.json'),
      JSON.stringify({ id: slug2, aspect: '9:16', script: [{ text: 'Un matin je suis entré dans le salon calme et lumineux.' }] }, null, 2),
    );
    fs.writeFileSync(path.join(epDir2, 'words.json'), JSON.stringify(words));
    execFileSync('python3', [path.resolve('pipeline/shotlist.py'), slug2], { cwd: dir, encoding: 'utf8' });
    const epSl = JSON.parse(fs.readFileSync(path.join(epDir2, 'episode.json'), 'utf8'));
    assert.equal(epSl.music, false, 'shotlist.py must default episode.json.music to false');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 1 (DEC-02/03/04, GF-01): voice stays raw & intact (voiceVol=1, TTS tempo 1.3, no loudnorm/alimiter); only SFX adapts on mix clipping; clipped voice fails loudly', NEEDS_NUMPY, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot1-voice-'));
  try {
    // 0. Confirm TTS tempo default remains 1.3
    fs.mkdirSync(path.join(dir, 'src', 'episodes'), { recursive: true });
    const tempoVal = execFileSync(
      'python3',
      ['-c', `import sys; sys.path.insert(0, ${JSON.stringify(path.resolve('pipeline'))}); import voice_fish as vf; print(vf.TEMPO_DEFAULT)`],
      { cwd: dir, encoding: 'utf8' },
    ).trim();
    assert.equal(Number(tempoVal), 1.3, 'TTS default tempo 1.3 must be preserved');

    const slug = 'voice-intact';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const pubDir = path.join(dir, 'public', slug);
    const outDir = path.join(dir, 'out', slug);
    const libDir = path.join(dir, 'library', 'sfx');
    fs.mkdirSync(epDir, { recursive: true });
    fs.mkdirSync(pubDir, { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.mkdirSync(libDir, { recursive: true });

    // Create a clean raw voice around -18 dBFS RMS (peaks ~ -10 dBFS, realistic unclipped speech)
    const voiceWav = path.join(pubDir, 'voice.wav');
    makeWav(voiceWav, 210, 6.0, 0.28);
    const rawVoiceStats = decodedStats(voiceWav);

    // Create a loud SFX clip in library
    const sfxClip = path.join(libDir, 'boom_impact.wav');
    makeWav(sfxClip, 90, 1.5, 0.9);
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', sfxClip, '-c:a', 'libmp3lame', '-b:a', '128k', path.join(libDir, 'boom_impact.mp3')]);
    fs.unlinkSync(sfxClip);

    const words = [
      { w: 'Bonjour', s: 0.2, e: 1.0 },
      { w: 'voici', s: 1.2, e: 2.0 },
      { w: 'une', s: 2.2, e: 3.0 },
      { w: 'histoire', s: 3.2, e: 4.5 },
      { w: 'calme.', s: 4.6, e: 5.8 },
    ];
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify(words));
    fs.writeFileSync(
      path.join(epDir, 'episode.json'),
      JSON.stringify({
        id: slug,
        aspect: '9:16',
        music: false,
        shots: [{ id: 'S1', set: 'living', size: 'medium', note: 'test' }],
        sound: { auto: true, directorEvents: [['S1+30', 'boom_impact', 0.9]], directorShots: ['S1'] },
      }),
    );
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({ fps: 30, total: 180, segments: [{ shot: 'S1', a: 0, b: 180 }], shots: [{ id: 'S1', len: 180 }], audio: {} }),
    );

    // 1. sfx_run.py must keep voiceVol === 1.0
    execFileSync('python3', [path.resolve('pipeline/sfx_run.py'), slug], { cwd: dir, encoding: 'utf8' });
    const tlAfterSfx = JSON.parse(fs.readFileSync(path.join(epDir, 'timeline.json'), 'utf8'));
    assert.equal(tlAfterSfx.audio.voiceVol, 1, `sfx_run.py must keep voiceVol === 1 (got ${tlAfterSfx.audio.voiceVol})`);
    assert.ok(tlAfterSfx.audio.sfxVol > 0 && tlAfterSfx.audio.sfxVol < 1, 'sfxVol remains below voiceVol');

    // 2. master_run.py on raw.mp4 containing ONLY the raw voice -> decoded signal in final.mp4 preserves voice amplitude (no loudnorm / alimiter boost or cut)
    const rawMp4 = path.join(outDir, `${slug}-raw.mp4`);
    execFileSync(
      'ffmpeg',
      [
        '-y', '-v', 'error',
        '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=30:d=6',
        '-i', voiceWav,
        '-c:v', 'libx264', '-preset', 'ultrafast',
        '-c:a', 'aac', '-b:a', '256k',
        rawMp4,
      ],
    );
    // Point timeline to voice only (no sfx) to test pure voice preservation through master_run.py
    const tlVoiceOnly = { ...tlAfterSfx, audio: { voice: `${slug}/voice.wav`, voiceVol: 1 } };
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify(tlVoiceOnly));

    execFileSync('python3', [path.resolve('pipeline/master_run.py'), slug, '--skip-render', '--force'], { cwd: dir, encoding: 'utf8' });
    const finalMp4 = path.join(outDir, `${slug}-final.mp4`);
    const finalStats = decodedStats(finalMp4);
    assert.ok(
      Math.abs(finalStats.rmsDb - rawVoiceStats.rmsDb) <= 0.6,
      `master_run.py must preserve raw voice RMS without loudnorm/alimiter (raw=${rawVoiceStats.rmsDb.toFixed(2)} dBFS vs final=${finalStats.rmsDb.toFixed(2)} dBFS)`,
    );
    assert.ok(
      Math.abs(finalStats.peakDb - rawVoiceStats.peakDb) <= 0.8,
      `master_run.py must preserve raw voice peak without limiting (raw=${rawVoiceStats.peakDb.toFixed(2)} dBFS vs final=${finalStats.peakDb.toFixed(2)} dBFS)`,
    );

    // 3. When voice + loud SFX saturates the mix, master_run.py attenuates ONLY SFX (keeping voice intact) and produces an unclipped final
    makeWav(voiceWav, 210, 6.0, 0.72); // strong clean voice (-2.8 dBFS peak, NOT clipping)
    const strongVoiceStats = decodedStats(voiceWav);
    const loudSfxWav = path.join(pubDir, 'sfx.wav');
    makeWav(loudSfxWav, 110, 6.0, 0.85); // loud SFX that would push voice + sfx > 1.0 (clipping!)
    fs.writeFileSync(
      path.join(epDir, 'timeline.json'),
      JSON.stringify({ ...tlAfterSfx, audio: { voice: `${slug}/voice.wav`, voiceVol: 1, sfx: `${slug}/sfx.wav`, sfxVol: 0.9 } }),
    );
    // Build a raw.mp4 where voice+sfx is clipped
    execFileSync(
      'ffmpeg',
      [
        '-y', '-v', 'error',
        '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=30:d=6',
        '-i', voiceWav, '-i', loudSfxWav,
        '-filter_complex', '[1:a][2:a]amix=inputs=2:duration=longest:normalize=0[a]',
        '-map', '0:v:0', '-map', '[a]',
        '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-b:a', '256k',
        rawMp4,
      ],
    );
    const outAdapt = execFileSync('python3', [path.resolve('pipeline/master_run.py'), slug, '--skip-render', '--force'], { cwd: dir, encoding: 'utf8' });
    const repAdapt = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8'));
    assert.ok(repAdapt.true_peak_dbtp <= -0.1, `mix after SFX-only attenuation must not clip (got ${repAdapt.true_peak_dbtp} dBTP)`);
    assert.ok(repAdapt.sfx_attenuation < 1.0, `SFX must have been attenuated to recover headroom (report=${JSON.stringify(repAdapt)}, out=${outAdapt})`);
    // Voice level is preserved (>= raw strong voice RMS - 1 dB, not crushed by loudnorm)
    const adaptedStats = decodedStats(finalMp4);
    assert.ok(
      adaptedStats.rmsDb >= strongVoiceStats.rmsDb - 1.0,
      `voice must stay intact during SFX-only attenuation (voice=${strongVoiceStats.rmsDb.toFixed(2)} dBFS, final=${adaptedStats.rmsDb.toFixed(2)} dBFS)`,
    );

    // 4. When voice ALONE saturates (clipped voice.wav), master_run.py MUST warn and fail (non-zero exit)
    makeClippedWav(voiceWav, 4.0);
    execFileSync(
      'ffmpeg',
      [
        '-y', '-v', 'error',
        '-f', 'lavfi', '-i', 'color=c=navy:s=320x180:r=30:d=4',
        '-i', voiceWav,
        '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-b:a', '256k',
        rawMp4,
      ],
    );
    let failed = false;
    let errOut = '';
    try {
      execFileSync('python3', [path.resolve('pipeline/master_run.py'), slug, '--skip-render', '--force'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' });
    } catch (e) {
      failed = true;
      errOut = `${e.stdout ?? ''}\n${e.stderr ?? ''}`;
    }
    assert.equal(failed, true, 'master_run.py must fail when voice alone saturates');
    assert.match(errOut, /voice.*saturat|saturat.*voice|clipping/i, `expected clear voice saturation error, got: ${errOut}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 1 (DEC-05/06): source_import.py respects exact is_selected proposal without mutating :8005, and falls back realistically only when none is selected', async () => {
  let selectCalls = 0;
  let scenario = 'selected_classic';

  const srv = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    res.setHeader('Content-Type', 'application/json');
    if (req.method === 'POST' && /\/select/.test(url.pathname)) {
      selectCalls++;
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (/\/videos\/[^/]+$/.test(url.pathname)) {
      res.end(JSON.stringify({ id: 'vid1', title: 'Histoire réelle', duration_seconds: 60 }));
      return;
    }
    if (/\/translations$/.test(url.pathname)) {
      if (scenario === 'selected_classic') {
        res.end(
          JSON.stringify({
            proposals: [
              { id: 10, prompt_type: 'hook', title: 'Hook non choisi', translation: 'Ceci est la proposition hook qui ne doit pas écraser la sélection.', is_selected: false },
              { id: 20, prompt_type: 'classic', title: 'Choix exact utilisateur', translation: 'Ceci est exactement le script sélectionné par l utilisateur sur le serveur.', is_selected: true },
            ],
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            proposals: [
              { id: 99, prompt_type: 'source_transcript', title: 'EN raw', translation: 'English transcript never allowed as French.', is_selected: false },
              { id: 30, prompt_type: 'classic', title: 'Seule française', translation: 'Une seule traduction française exploitable sans drapeau sélectionné.', is_selected: false },
            ],
          }),
        );
      }
      return;
    }
    if (/\/transcript\/check/.test(url.pathname)) {
      res.end(JSON.stringify({ exists: true }));
      return;
    }
    if (/\/tts\/check/.test(url.pathname)) {
      res.end(JSON.stringify({ exists: false }));
      return;
    }
    res.statusCode = 404;
    res.end(JSON.stringify({ error: 'not found' }));
  });

  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot1-source-'));
  try {
    const env = { ...process.env, WHATIF_NOUVEAU_URL: `http://127.0.0.1:${port}` };

    // 1. Without --pick, MUST pick id=20 (is_selected: true) over id=10 (hook) and MUST NOT call POST .../select
    const slug1 = 'respect-selected';
    fs.mkdirSync(path.join(dir, 'src', 'episodes', slug1), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'episodes', slug1, 'episode.json'), JSON.stringify({ id: slug1 }));
    await execFileAsync('python3', [path.resolve('pipeline/source_import.py'), slug1, '--video', 'vid1', '--apply'], { cwd: dir, env, encoding: 'utf8' });
    const ep1 = JSON.parse(fs.readFileSync(path.join(dir, 'src', 'episodes', slug1, 'episode.json'), 'utf8'));
    assert.equal(ep1.source.proposalId, 20, 'must choose the is_selected proposal (id=20), not hook (id=10)');
    assert.match(ep1.script.map((b) => b.text).join(' '), /exactement le script sélectionné/);
    assert.equal(selectCalls, 0, 'source_import.py must NEVER mutate selection on :8005 via select_proposal');

    // 2. When NO proposal has is_selected, realistic fallback to usable French proposal (never source_transcript)
    scenario = 'no_selected';
    const slug2 = 'fallback-only-when-absent';
    fs.mkdirSync(path.join(dir, 'src', 'episodes', slug2), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'episodes', slug2, 'episode.json'), JSON.stringify({ id: slug2 }));
    await execFileAsync('python3', [path.resolve('pipeline/source_import.py'), slug2, '--video', 'vid1', '--apply'], { cwd: dir, env, encoding: 'utf8' });
    const ep2 = JSON.parse(fs.readFileSync(path.join(dir, 'src', 'episodes', slug2, 'episode.json'), 'utf8'));
    assert.equal(ep2.source.proposalId, 30, 'fallback picks usable French proposal, never English source_transcript');
    assert.equal(selectCalls, 0, 'fallback must also NEVER mutate selection on :8005');
  } finally {
    srv.closeAllConnections?.();
    srv.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
