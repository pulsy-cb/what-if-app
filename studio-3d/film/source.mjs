// Stage 1a — the source of an episode, from the local :8005 server: the text of the proposal chosen there, its voice
// (the audio and the time of every word — made there with ElevenLabs and timed with Deepgram when missing), and
// what the text itself already tells the film: its paragraphs (the beats of the story) and its voice directions
// ([confident], [softly]...: how the line is said, kept for the faces).
//
//   node film/source.mjs <slug> --video <videoId>
//
// Writes episodes/<slug>/source.json and episodes/<slug>/voice.<ext>.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { episodeDir, writeJson, markStage, hashOf } from './episode.mjs';

export const nouveauUrl = () => (process.env.WHATIF_NOUVEAU_URL || 'http://127.0.0.1:8005').replace(/\/+$/, '');

/** a word as the comparison sees it: lower case, no accents, no punctuation */
export const bare = (w) => String(w).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** the proposal the voice was made from, else the one selected on :8005, else the latest */
export function chooseProposal(proposals, tts) {
  const list = Array.isArray(proposals) ? proposals : [];
  return list.find((p) => tts?.proposal_id != null && String(p.id) === String(tts.proposal_id))
    || list.find((p) => Number(p.is_selected) === 1)
    || [...list].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null;
}

/**
 * the text cut into tokens, each with the paragraph it is in and the voice direction in force:
 * [{ w, para, cue }] — a direction like [softly] holds until the next one or the end of its paragraph
 */
export function textTokens(text) {
  const out = [];
  String(text || '').split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean).forEach((para, pi) => {
    let cue = null;
    for (const m of para.matchAll(/\[([^\]]+)\]|([^\s\[\]]+)/g)) {
      if (m[1]) { cue = m[1].trim().toLowerCase(); continue; }
      if (bare(m[2])) out.push({ w: m[2], para: pi, cue });
    }
  });
  return out;
}

/**
 * line the spoken words (ASR on the generated audio) up with the text tokens, so each spoken word knows its paragraph
 * and voice direction. Greedy with a small look-ahead on both sides: the ASR may merge, split or miss a word.
 */
export function alignWords(spoken, tokens) {
  const out = []; let t = 0;
  for (let i = 0; i < spoken.length; i++) {
    const s = bare(spoken[i].word);
    let hit = -1;
    for (let k = t; k < Math.min(tokens.length, t + 4); k++) if (bare(tokens[k].w) === s) { hit = k; break; }
    if (hit === -1) {                                                  // a merged or split word: take the next token if it starts alike
      const k = Math.min(t, tokens.length - 1);
      if (k >= 0 && (bare(tokens[k].w).startsWith(s.slice(0, 3)) || s.startsWith(bare(tokens[k].w).slice(0, 3)))) hit = k;
    }
    const tok = tokens[hit >= 0 ? hit : Math.max(0, Math.min(t, tokens.length - 1))];
    out.push({ i, w: spoken[i].word, start: +spoken[i].start.toFixed(3), end: +spoken[i].end.toFixed(3), para: tok?.para ?? 0, cue: tok?.cue ?? null, matched: hit >= 0 });
    if (hit >= 0) t = hit + 1;
  }
  return out;
}

/** the beats: one per paragraph, with its word range, its time and its voice directions */
export function beatsOf(words) {
  const beats = [];
  for (const w of words) {
    let b = beats[beats.length - 1];
    if (!b || b.para !== w.para) beats.push(b = { para: w.para, fromWord: w.i, toWord: w.i, start: w.start, end: w.end, cues: [] });
    b.toWord = w.i; b.end = w.end;
    if (w.cue && !b.cues.includes(w.cue)) b.cues.push(w.cue);
  }
  return beats.map(({ para, ...b }, k) => ({ id: `B${k + 1}`, ...b, text: words.slice(b.fromWord, b.toWord + 1).map((w) => w.w).join(' ') }));
}

/** first person ("je", "j'", "moi", "mon"... outside quotes) or third */
export function narratorPov(text) {
  const outside = String(text).replace(/«[^»]*»|"[^"]*"|“[^”]*”/g, ' ').replace(/\[[^\]]*\]/g, ' ');
  const first = (outside.match(/\b(je|j'|j’|moi|mon|ma|mes|me|m'|m’)\b/gi) || []).length;
  return first >= 3 ? 'first' : 'third';
}

export function buildSource({ videoId, video, proposal, tts }) {
  const text = String(proposal?.translation || '');
  const spoken = (tts?.transcript || []).flatMap((seg) => seg.words || []);
  const words = alignWords(spoken, textTokens(text));
  const unmatched = words.filter((w) => !w.matched).length;
  const notes = [];
  if (tts?.proposal_id != null && proposal && String(tts.proposal_id) !== String(proposal.id)) notes.push(`the voice was made from proposal ${tts.proposal_id}, not ${proposal.id}`);
  if (words.length && unmatched / words.length > 0.15) notes.push(`${unmatched}/${words.length} spoken words do not match the text: the audio may be from another version of it`);
  const lang = /[àâçéèêëîïôùûœ]/i.test(text) || /\b(le|la|les|et|est|une?)\b/i.test(text) ? 'fr' : 'en';
  return {
    schema: 'whatif.source.v1',
    video: { id: videoId, title: video?.title || '', titleFr: video?.title_fr || null, type: video?.type || null, url: video?.url || null },
    proposal: { id: proposal?.id ?? null, title: proposal?.title || '', model: proposal?.model_name || null },
    lang,
    pov: narratorPov(text),
    text,
    voice: tts?.exists ? { path: tts.path, voice: tts.voice, model: tts.model, rate: tts.speaking_rate ? Number(tts.speaking_rate) : null, duration: tts.duration_seconds } : null,
    beats: beatsOf(words),
    words,
    notes,
  };
}

async function getJson(url, init) {
  const r = await fetch(url, { ...init, headers: { accept: 'application/json', ...(init?.headers || {}) } });
  if (!r.ok) throw Object.assign(new Error(`${url} -> HTTP ${r.status}: ${(await r.text()).slice(0, 300)}`), { status: r.status });
  return r.json();
}

// the voice, the way the What If app made it: ElevenLabs on :8005, Léa or Hugo picked from the text
export const VOICE = { model: 'eleven_v4', speed: 1.15, stability: 0.5, similarityBoost: 0.75, style: 0, useSpeakerBoost: true };
/** below this share of the text heard in the audio, the audio is of another text (voice_fish's rule) */
export const MIN_OVERLAP = 0.35;

/** who narrates: { lang, gender, pov, voiceId, voiceName, reasons } — the detector of the What If app, in Python */
export function detectNarrator(text, title = '') {
  const py = path.join(path.dirname(new URL(import.meta.url).pathname), 'narrator_voice.py');
  const r = spawnSync(process.env.PYTHON || 'python3', ['-I', py], { input: JSON.stringify({ text, title }), encoding: 'utf8', timeout: 30_000 });
  if (r.status !== 0) throw new Error(`narrator detection failed: ${(r.stderr || r.error?.message || '').slice(0, 300)}`);
  return JSON.parse(r.stdout);
}

/** Deepgram's segments flattened to [{ word, start, end }] */
export function wordsOf(transcript) {
  const segs = Array.isArray(transcript) ? transcript : transcript?.segments || (transcript?.words ? [transcript] : []);
  return segs.flatMap((s) => s?.words || []).filter((w) => String(w.word || '').trim())
    .map((w) => ({ word: String(w.word).trim(), start: Number(w.start) || 0, end: Number(w.end) || 0 }));
}

/** the share of the text's words heard in the audio (each heard word counted once) */
export function overlap(text, spoken) {
  const want = textTokens(text).map((t) => bare(t.w)).filter(Boolean);
  const heard = new Map();
  for (const w of spoken) { const b = bare(w.word); if (b) heard.set(b, (heard.get(b) || 0) + 1); }
  let hit = 0;
  for (const b of want) if (heard.get(b) > 0) { hit++; heard.set(b, heard.get(b) - 1); }
  return want.length ? hit / want.length : 0;
}

/** a voice already on :8005 is kept when it is an upload, untagged, or the narrator's own voice */
export function reusable(tts, voiceId) {
  if (!tts?.exists || !tts.path || tts.file_exists === false) return false;
  const tag = String(tts.voice || '').trim();
  return !tag || tag === 'upload' || tag.includes(voiceId);
}

/**
 * The voice and the time of every word. Kept as it is when :8005 already has both; otherwise the audio there is
 * transcribed (if it is the narrator's), else made (ElevenLabs, paid: `credits` = characters) then transcribed.
 * Never pays on a doubt: a :8005 that does not answer stops here, and audio that does not say the text is refused.
 */
async function voiceOf(base, videoId, video, proposal, tts) {
  const text = String(proposal.translation || '');
  if (tts?.exists && tts.path && tts.file_exists !== false && wordsOf(tts.transcript).length) {
    if (tts.proposal_id == null || String(tts.proposal_id) === String(proposal.id)) return { tts, how: 'kept', credits: 0 };
  }
  const who = detectNarrator(text, video?.title_fr || video?.title || proposal.title || '');
  const lang = who.lang === 'en' ? 'en' : 'fr';
  let audioPath, how, credits = 0, voiceTag;
  if (reusable(tts, who.voiceId) && (tts.proposal_id == null || String(tts.proposal_id) === String(proposal.id))) {
    audioPath = tts.path; how = 'transcribed'; voiceTag = tts.voice || '';
  } else {
    if (!text.trim()) throw new Error(`proposal ${proposal.id} has no text to voice`);
    const made = await getJson(`${base}/api/videos/${videoId}/tts/elevenlabs`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text, voiceId: who.voiceId, modelId: VOICE.model, stability: VOICE.stability, similarityBoost: VOICE.similarityBoost,
        style: VOICE.style, useSpeakerBoost: VOICE.useSpeakerBoost, speed: VOICE.speed, proposalId: proposal.id }),
    });
    audioPath = made.audioPath || made.path;
    if (!audioPath) throw new Error(`:8005 made no audio for ${videoId}: ${JSON.stringify(made).slice(0, 200)}`);
    how = 'generated'; credits = text.length; voiceTag = `elevenlabs:${who.voiceId}`;
  }
  const audio = await fetch(base + (audioPath.startsWith('/') ? '' : '/') + audioPath);
  if (!audio.ok) throw new Error(`voice ${audioPath} -> HTTP ${audio.status}`);
  const bytes = Buffer.from(await audio.arrayBuffer());
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: 'audio/mpeg' }), path.basename(audioPath) || 'audio.mp3');
  const asr = await getJson(`${base}/api/videos/${videoId}/tts/transcribe?lang=${lang}`, { method: 'POST', body: form });
  const words = wordsOf(asr.transcript ?? asr.segments ?? asr);
  if (!words.length) throw new Error(`the transcription of ${audioPath} has no words`);
  const share = overlap(text, words);
  if (share < MIN_OVERLAP) throw new Error(`the audio ${audioPath} does not say proposal ${proposal.id}'s text (${Math.round(share * 100)} % of its words heard, ${Math.round(MIN_OVERLAP * 100)} % needed)${how === 'generated' ? '' : ': regenerate the voice on :8005'}`);
  return {
    tts: { exists: true, path: audioPath, voice: voiceTag, model: how === 'generated' ? VOICE.model : tts?.model || null,
      speaking_rate: how === 'generated' ? VOICE.speed : tts?.speaking_rate, duration_seconds: Math.max(...words.map((w) => w.end)),
      transcript: [{ words }], proposal_id: proposal.id },
    how, credits, bytes, narrator: who, heard: share,
  };
}

export async function importSource(slug, videoId) {
  if (!/^[A-Za-z0-9_-]{6,20}$/.test(String(videoId || ''))) throw new Error(`bad video id ${JSON.stringify(videoId)}`);
  const base = nouveauUrl(), dir = episodeDir(slug);
  const [video, translations, tts] = await Promise.all([
    getJson(`${base}/api/videos/${videoId}`),
    getJson(`${base}/api/videos/${videoId}/translations`),
    getJson(`${base}/api/videos/${videoId}/tts/check`).catch((e) => {
      if (e.status === 404) return null;
      throw new Error(`:8005 did not say whether ${videoId} has a voice (${e.message}): refusing to pay for a new one on a doubt, try again`);
    }),
  ]);
  const proposal = chooseProposal(translations?.proposals, tts);
  if (!proposal) throw new Error(`no proposal on :8005 for ${videoId}: write one there first`);
  const v = await voiceOf(base, videoId, video, proposal, tts);
  const src = buildSource({ videoId, video, proposal, tts: v.tts });
  if (v.how !== 'kept') src.notes.push(v.how === 'generated'
    ? `voice made on :8005: ${v.narrator.voiceName} (${VOICE.model}, speed ${VOICE.speed}), ${v.credits} characters paid; words timed by Deepgram`
    : `the voice already on :8005 was timed by Deepgram (${Math.round(v.heard * 100)} % of the text heard)`);
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(v.tts.path) || '.mp3';
  let bytes = v.bytes;
  if (!bytes) {
    const audio = await fetch(base + (v.tts.path.startsWith('/') ? '' : '/') + v.tts.path);
    if (!audio.ok) throw new Error(`voice ${v.tts.path} -> HTTP ${audio.status}`);
    bytes = Buffer.from(await audio.arrayBuffer());
  }
  fs.writeFileSync(path.join(dir, `voice${ext}`), bytes);
  src.voice.file = `voice${ext}`;
  src.voice.how = v.how;
  writeJson(path.join(dir, 'source.json'), src);
  markStage(slug, 'source', { files: ['source.json', src.voice.file], inputs: hashOf(src.text, src.words), notes: src.notes });
  return Object.assign(src, { credits: v.credits });
}

/** the words with their index and time, the way the director cuts on them: [i@0.00] word */
export function wordSheet(src) {
  return src.beats.map((b) => `${b.id}${b.cues.length ? ` (${b.cues.join(', ')})` : ''}  ${b.start.toFixed(2)}–${b.end.toFixed(2)} s\n`
    + src.words.slice(b.fromWord, b.toWord + 1).map((w) => `[${w.i}@${w.start.toFixed(2)}] ${w.w}`).join(' ')).join('\n\n');
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [slug] = process.argv.slice(2), at = process.argv.indexOf('--video'), videoId = at > 0 ? process.argv[at + 1] : null;
  if (!slug || !videoId) { console.error('usage: node film/source.mjs <slug> --video <videoId>'); process.exit(2); }
  importSource(slug, videoId).then((src) => {
    console.log(`${src.proposal.title} — ${src.lang}, narrator ${src.pov} person, ${src.words.length} words, ${src.voice.duration.toFixed(1)} s, ${src.beats.length} beats`);
    for (const n of src.notes) console.log(`note: ${n}`);
    console.log('\n' + wordSheet(src));
  }).catch((e) => { console.error(e.message); process.exit(1); });
}
