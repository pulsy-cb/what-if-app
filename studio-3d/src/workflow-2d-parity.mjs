import fs from 'node:fs';
import path from 'node:path';
import { validateEpisodeTimeline } from '../validate-episode.mjs';

function readJsonSafe(p, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(data, null, 2));
}

function moodToDefaultLook(mood) {
  if (mood === 'horror') return 'nightmare';
  if (mood === 'tension') return 'tension';
  if (mood === 'mystery') return 'memory';
  if (mood === 'warm') return 'vibrant';
  return 'vibrant';
}

function formatCutId(idx) {
  return `C${String(idx + 1).padStart(2, '0')}`;
}

/**
 * Assemble episode_3d.json from episode_meta.json + ordered shots/*.json files.
 */
export function assembleEpisodeFromShots(epDir, { fallbackMeta = {}, orderedIds = null } = {}) {
  const meta = readJsonSafe(path.join(epDir, 'episode_meta.json'), null) || fallbackMeta;
  const savedEpisode = readJsonSafe(path.join(epDir, 'episode_3d.json'), null);
  const sfx = meta.sfx ?? savedEpisode?.sfx;
  const plan = readJsonSafe(path.join(epDir, 'plan.json'), null);
  const shotsDir = path.join(epDir, 'shots');

  const ids = orderedIds || (plan?.cuts ? plan.cuts.map((c) => c.id) : null);
  let cuts = [];
  if (ids && ids.length) {
    for (const id of ids) {
      const s = readJsonSafe(path.join(shotsDir, `${id}.json`), null);
      if (s) cuts.push(s);
    }
  } else if (fs.existsSync(shotsDir)) {
    const files = fs.readdirSync(shotsDir).filter((f) => f.endsWith('.json')).sort();
    for (const f of files) {
      const s = readJsonSafe(path.join(shotsDir, f), null);
      if (s) cuts.push(s);
    }
    cuts.sort((a, b) => Number(a.startSec || 0) - Number(b.startSec || 0));
  }

  const mergedSpans = [];
  const seenSpan = new Set();
  const pushSpan = (sp) => {
    if (!sp || typeof sp !== 'object' || !sp.speaker) return;
    const key = JSON.stringify([
      sp.speaker,
      sp.start ?? sp.startSec ?? sp.fromSec ?? sp.startWord ?? sp.fromWord,
      sp.end ?? sp.endSec ?? sp.toSec ?? sp.endWord ?? sp.toWord,
    ]);
    if (seenSpan.has(key)) return;
    seenSpan.add(key);
    mergedSpans.push(sp);
  };
  for (const sp of (meta.dialogueSpans || [])) pushSpan(sp);
  for (const c of cuts) {
    for (const sp of (c.dialogueSpans || [])) pushSpan(sp);
    for (const sp of (c.dialogue || [])) pushSpan(sp);
  }

  return {
    slug: meta.slug || path.basename(epDir),
    title: meta.title || meta.slug || path.basename(epDir),
    aspect: meta.aspect || '9:16',
    fps: meta.fps || 30,
    durationSec: meta.durationSec,
    look: meta.look || moodToDefaultLook(meta.mood),
    outlineMode: meta.outlineMode || 'native',
    ...(meta.allowSharedUniform !== undefined ? { allowSharedUniform: meta.allowSharedUniform } : {}),
    cast: meta.cast || [],
    dialogueSpans: mergedSpans,
    ...(sfx !== undefined ? { sfx } : {}),
    cuts,
  };
}

/**
 * Mirrors 2D `whatif_plan_shots`: direct the word-anchored cut, room, camera, and rhythm
 * before writing `DIRECTOR.md` or individual shots.
 */
export function planEpisodeShots(epDir, args = {}) {
  const words = readJsonSafe(path.join(epDir, 'words.json'), []);
  if (!Array.isArray(words) || !words.length) {
    throw new Error('words.json missing or empty — call studio3d_create_episode with voiced audio first');
  }

  const meta = readJsonSafe(path.join(epDir, 'meta.json'), {}) || {};
  const existingEpMeta = readJsonSafe(path.join(epDir, 'episode_meta.json'), null);
  const existingEp = readJsonSafe(path.join(epDir, 'episode_3d.json'), null);
  const prevPlan = readJsonSafe(path.join(epDir, 'plan.json'), null);

  const durationSec = Number(
    meta.durationSec ?? existingEpMeta?.durationSec ?? existingEp?.durationSec ?? (words.at(-1).e + 0.3)
  );
  const aspect = meta.aspect || existingEpMeta?.aspect || existingEp?.aspect || '9:16';
  const fps = Number(meta.fps || existingEpMeta?.fps || existingEp?.fps || 30);
  const mood = args.mood || prevPlan?.mood || existingEpMeta?.mood || 'tension';
  const time = args.time || prevPlan?.time || existingEpMeta?.time || 'day';
  const defaultRoom = args.defaultRoom || prevPlan?.defaultRoom || existingEpMeta?.defaultRoom || 'classroom';
  const append = !!args.append;
  const finalize = args.finalize !== false;

  const incoming = Array.isArray(args.shots) ? args.shots : [];
  if (!incoming.length) throw new Error('shots[] must be a non-empty array');

  const baseSpecs = append && Array.isArray(prevPlan?.specs) ? [...prevPlan.specs] : [];
  const prevOffset = baseSpecs.length;

  for (let i = 0; i < incoming.length; i++) {
    const s = incoming[i];
    const fromWord = Number(s.fromWord);
    if (!Number.isInteger(fromWord) || fromWord < 0 || fromWord >= words.length) {
      throw new Error(`Shot #${i + 1}: invalid fromWord ${s.fromWord} (0..${words.length - 1})`);
    }
    if (!append && i === 0 && fromWord !== 0) {
      throw new Error(`First shot must start at fromWord 0 (got ${fromWord})`);
    }
    if (baseSpecs.length > 0 && fromWord <= baseSpecs.at(-1).fromWord) {
      throw new Error(
        `Shot #${i + 1}: fromWord (${fromWord}) must be strictly greater than previous (${baseSpecs.at(-1).fromWord})`
      );
    }
    baseSpecs.push({
      ...s,
      id: s.id || formatCutId(prevOffset + i),
      fromWord,
    });
  }

  const ids = new Set();
  for (const spec of baseSpecs) {
    if (ids.has(spec.id)) throw new Error(`Duplicate shot id: ${spec.id}`);
    ids.add(spec.id);
  }

  const shotsDir = path.join(epDir, 'shots');
  const shotWrites = [];
  const rhythmWarnings = [];
  const maxShotSec = aspect === '9:16' ? 3.5 : 6.0;
  const plannedCuts = [];

  for (let i = 0; i < baseSpecs.length; i++) {
    const s = baseSpecs[i];
    const next = baseSpecs[i + 1];
    const startSec = i === 0 ? 0 : +Number(words[s.fromWord].s).toFixed(3);
    const endSec = next
      ? +Number(words[next.fromWord].s).toFixed(3)
      : +Number(durationSec).toFixed(3);
    if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) {
      throw new Error(`Cut ${s.id} has non-positive duration (${startSec} -> ${endSec})`);
    }
    const dur = +(endSec - startSec).toFixed(3);
    if (dur > maxShotSec) {
      rhythmWarnings.push(`${s.id}: ${dur.toFixed(2)}s exceeds ${aspect} target max (${maxShotSec}s)`);
    }

    const toWord = next ? next.fromWord - 1 : words.length - 1;
    const text = words
      .slice(s.fromWord, toWord + 1)
      .map((w) => `${w.w}${w.p && !String(w.w).endsWith(w.p) ? w.p : ''}`)
      .join(' ');

    const room = s.room || defaultRoom;
    const cam = s.cam || (i === 0 ? 'wide' : 'medium');
    const angle = s.angle || 'level';
    const move = s.move || (cam === 'close' ? 'snap' : 'push');
    const VALID_TIMES = new Set(['day', 'afternoon', 'overcast', 'golden', 'dusk', 'night', 'interior', 'stage', 'storm']);
    const lighting = s.lighting || (VALID_TIMES.has(time) ? time : 'day');

    plannedCuts.push({
      id: s.id,
      fromWord: s.fromWord,
      toWord,
      startSec,
      endSec,
      durSec: dur,
      room,
      cam,
      angle,
      move,
      text,
    });

    const shotPath = path.join(shotsDir, `${s.id}.json`);
    const prevShot = readJsonSafe(shotPath, null);
    const shotObj = {
      ...(prevShot || {}),
      id: s.id,
      label: s.label || prevShot?.label || text.slice(0, 48),
      room,
      startSec,
      endSec,
      lighting,
      ...(s.look ? { look: s.look } : {}),
      ...(s.foreground ? { foreground: s.foreground } : {}),
      ...(Array.isArray(s.vfx) ? { vfx: s.vfx } : {}),
      camera: {
        ...(prevShot?.camera && !prevShot.camera.from ? prevShot.camera : {}),
        cam,
        angle,
        move,
        ...(s.side ? { side: s.side } : {}),
      },
      actors: Array.isArray(prevShot?.actors) ? prevShot.actors : [],
    };
    shotWrites.push([shotPath, shotObj]);
  }

  fs.mkdirSync(shotsDir, { recursive: true });
  for (const [shotPath, shot] of shotWrites) writeJson(shotPath, shot);

  const cutsPerMin = (plannedCuts.length / Math.max(1, durationSec)) * 60;
  if (aspect === '9:16' && cutsPerMin < 12) {
    rhythmWarnings.push(`Rhythm ${cutsPerMin.toFixed(1)} cuts/min is below 9:16 target (12+ cuts/min)`);
  }

  // Framing variety audit across the planned episode
  const camCounts = {};
  for (const c of plannedCuts) {
    camCounts[c.cam] = (camCounts[c.cam] || 0) + 1;
  }
  const uniqueCams = Object.keys(camCounts);
  if (plannedCuts.length >= 4) {
    const estCount = camCounts.establishing || 0;
    const estShare = estCount / plannedCuts.length;
    if (estShare > 0.4) {
      rhythmWarnings.push(
        `ESTABLISHING_OVERUSE: ${estCount}/${plannedCuts.length} cuts (${Math.round(estShare * 100)}%) use "establishing" — vary shot scales (wide/medium/close/ots)`
      );
    }
    const [topCam, topCount] = Object.entries(camCounts).sort((a, b) => b[1] - a[1])[0] || ['medium', 0];
    if (topCount / plannedCuts.length > 0.65 && topCam !== 'establishing') {
      rhythmWarnings.push(
        `FRAMING_MONOTONY: ${topCount}/${plannedCuts.length} cuts use "${topCam}" — mix wide/medium/close/ots for visual variety`
      );
    }
    if (uniqueCams.length < 2) {
      rhythmWarnings.push(`LOW_SHOT_VARIETY: all ${plannedCuts.length} cuts use the same cam preset "${uniqueCams[0]}"`);
    }
  }

  const planObj = {
    slug: meta.slug || path.basename(epDir),
    mood,
    time,
    defaultRoom,
    aspect,
    durationSec,
    specs: baseSpecs,
    ...(args.roomInteractions && typeof args.roomInteractions === 'object'
      ? { roomInteractions: args.roomInteractions }
      : prevPlan?.roomInteractions
        ? { roomInteractions: prevPlan.roomInteractions }
        : {}),
    cuts: plannedCuts,
    updatedAt: new Date().toISOString(),
  };
  const planPath = path.join(epDir, 'plan.json');
  writeJson(planPath, planObj);

  const epMeta = {
    slug: meta.slug || path.basename(epDir),
    title: args.title || existingEpMeta?.title || meta.title || existingEp?.title || path.basename(epDir),
    aspect,
    fps,
    durationSec,
    mood,
    time,
    defaultRoom,
    look: args.look || existingEpMeta?.look || moodToDefaultLook(mood),
    outlineMode: existingEpMeta?.outlineMode || 'native',
    ...(args.allowSharedUniform !== undefined
      ? { allowSharedUniform: args.allowSharedUniform }
      : existingEpMeta?.allowSharedUniform !== undefined
        ? { allowSharedUniform: existingEpMeta.allowSharedUniform }
        : {}),
    cast: args.cast || existingEpMeta?.cast || existingEp?.cast || [],
    dialogueSpans: args.dialogueSpans || existingEpMeta?.dialogueSpans || existingEp?.dialogueSpans || [],
  };
  writeJson(path.join(epDir, 'episode_meta.json'), epMeta);

  if (finalize) {
    const assembled = assembleEpisodeFromShots(epDir, {
      fallbackMeta: epMeta,
      orderedIds: plannedCuts.map((c) => c.id),
    });
    writeJson(path.join(epDir, 'episode_3d.json'), assembled);
  }

  return {
    ok: true,
    planPath,
    shotsDir,
    cutsCount: plannedCuts.length,
    durationSec,
    finalized: finalize,
    rhythmWarnings,
    cutsSummary: plannedCuts.map((c) => `${c.id} [${c.startSec}s-${c.endSec}s] ${c.room} ${c.cam}/${c.angle}: ${c.text}`),
  };
}

/**
 * Mirrors 2D `whatif_episode_pin`: returns language/POV/gender locks, readiness flags,
 * cast metadata, and word-indexed timings per planned/authored cut.
 */
export function buildEpisodePin(epDir, { charsDir = null } = {}) {
  const meta = readJsonSafe(path.join(epDir, 'meta.json'), {}) || {};
  const epMeta = readJsonSafe(path.join(epDir, 'episode_meta.json'), null);
  const plan = readJsonSafe(path.join(epDir, 'plan.json'), null);
  const ep = readJsonSafe(path.join(epDir, 'episode_3d.json'), null);
  const words = readJsonSafe(path.join(epDir, 'words.json'), []);
  const scenes = readJsonSafe(path.join(epDir, 'scenes_compiled.json'), {});
  const staging = readJsonSafe(path.join(epDir, 'staging_cards.json'), null);
  const directorPath = path.join(epDir, 'DIRECTOR.md');
  const directorText = fs.existsSync(directorPath) ? fs.readFileSync(directorPath, 'utf8') : '';

  const fullText = words.map((w) => w.w).join(' ');
  const firstPersonHits = (fullText.match(/\b(je|j'|mon|ma|mes|moi|m'|I|my|me|mine)\b/gi) || []).length;
  const pov = meta.pov || (firstPersonHits >= 2 ? 'first' : 'third');

  const castList = epMeta?.cast || ep?.cast || [];
  const cat = charsDir ? readJsonSafe(path.join(charsDir, 'catalog.json'), { characters: [] }) : { characters: [] };
  const byFile = new Map((cat.characters || []).map((c) => [c.file, c]));

  const resolvedCast = castList.map((c) => {
    const entry = byFile.get(c.vrmFile);
    return {
      ...c,
      resolvedOutfit: entry?.resolvedState?.outfit?.activeSlots || null,
      previewPortraitPath: entry?.previewPortraitPath || null,
    };
  });

  const cutsSource = ep?.cuts?.length ? ep.cuts : plan?.cuts || [];
  const shots = cutsSource.map((c) => {
    const s = Number(c.startSec || 0);
    const e = Number(c.endSec || 0);
    const cutWords = [];
    words.forEach((w, idx) => {
      const mid = (Number(w.s) + Number(w.e)) * 0.5;
      if (mid >= s && mid < e) {
        cutWords.push(`[${idx}@${Number(w.s).toFixed(2)}s] ${w.w}${w.p && !String(w.w).endsWith(w.p) ? w.p : ''}`);
      }
    });
    return {
      id: c.id,
      startSec: s,
      endSec: e,
      durSec: +(e - s).toFixed(3),
      room: c.room,
      cam: c.camera?.cam || c.cam || 'medium',
      angle: c.camera?.angle || c.angle || 'level',
      words: cutWords.join(' '),
    };
  });

  const roomsSummary = Object.fromEntries(
    Object.entries(scenes || {}).map(([rName, rData]) => [
      rName,
      {
        sockets: rData?.sockets || null,
        actionAnchors: rData?.actionAnchors || null,
        interactionIssues: rData?.interactions?.issues || [],
      },
    ])
  );

  return {
    ok: true,
    slug: epMeta?.slug || meta.slug || ep?.slug || path.basename(epDir),
    title: epMeta?.title || meta.title || ep?.title || path.basename(epDir),
    lang: meta.lang || 'fr',
    aspect: epMeta?.aspect || meta.aspect || ep?.aspect || '9:16',
    roomsSummary,
    fps: epMeta?.fps || ep?.fps || 30,
    durationSec: epMeta?.durationSec ?? meta.durationSec ?? ep?.durationSec ?? 0,
    pov,
    narratorGender: meta.narratorGender || 'unknown',
    mood: plan?.mood || epMeta?.mood || null,
    time: plan?.time || epMeta?.time || null,
    defaultRoom: plan?.defaultRoom || epMeta?.defaultRoom || null,
    directorReady: directorText.trim().length >= 200,
    stagingReady: !!(staging && Array.isArray(staging.cards) && staging.cards.length && (staging.issues || []).length === 0),
    compiledRooms: Object.keys(scenes || {}),
    cast: resolvedCast,
    shots,
  };
}

/**
 * Write DIRECTOR.md (enforces >= 200 chars just like 2D `whatif-studio`).
 */
export function writeDirectorDoc(epDir, content) {
  const text = String(content || '');
  if (text.trim().length < 200) {
    throw new Error(`DIRECTOR.md must be at least 200 characters (got ${text.trim().length})`);
  }
  const dest = path.join(epDir, 'DIRECTOR.md');
  fs.mkdirSync(epDir, { recursive: true });
  fs.writeFileSync(dest, text, 'utf8');
  return { ok: true, path: dest, chars: text.trim().length };
}

/**
 * Mirrors 2D `whatif_edit_shot`: update a single cut in `shots/<id>.json`, reassemble
 * `episode_3d.json`, and validate atomically (rolls back on validation error).
 */
export function editEpisodeShot(epDir, { id, cut, scenes = null, words = [], castIds = null, requireDirector = true } = {}) {
  const cutId = String(id || cut?.id || '').trim();
  if (!cutId) throw new Error('Shot id is required');
  if (!cut || typeof cut !== 'object') throw new Error('cut object is required');

  if (requireDirector) {
    const dirPath = path.join(epDir, 'DIRECTOR.md');
    const dirText = fs.existsSync(dirPath) ? fs.readFileSync(dirPath, 'utf8') : '';
    if (dirText.trim().length < 200) {
      throw new Error('DIRECTOR.md missing or < 200 chars — write DIRECTOR.md via studio3d_write_director before editing shots');
    }
  }

  const shotsDir = path.join(epDir, 'shots');
  fs.mkdirSync(shotsDir, { recursive: true });
  const shotPath = path.join(shotsDir, `${cutId}.json`);
  const epPath = path.join(epDir, 'episode_3d.json');

  const existingEp = readJsonSafe(epPath, null);
  const existingFromEp = existingEp?.cuts?.find((c) => c.id === cutId) || null;
  const prevShot = readJsonSafe(shotPath, null);
  const baseShot = prevShot || existingFromEp || {};

  const mergedShot = {
    ...baseShot,
    ...cut,
    id: cutId,
    startSec: cut.startSec ?? baseShot.startSec,
    endSec: cut.endSec ?? baseShot.endSec,
  };

  writeJson(shotPath, mergedShot);

  const assembled = assembleEpisodeFromShots(epDir, { fallbackMeta: existingEp || {} });
  if (!assembled.cuts.some((c) => c.id === cutId)) {
    assembled.cuts.push(mergedShot);
    assembled.cuts.sort((a, b) => Number(a.startSec || 0) - Number(b.startSec || 0));
  }

  const diffKeys = Object.keys(cut);
  const editId = `edit_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  try {
    if (scenes && castIds) {
      validateEpisodeTimeline(assembled, scenes, words, castIds);
    }
    writeJson(epPath, assembled);
    const histPath = path.join(epDir, '.edit-history.json');
    const history = readJsonSafe(histPath, []);
    const nextHist = [
      ...(Array.isArray(history) ? history : []),
      {
        editId,
        at: new Date().toISOString(),
        cutId,
        hadPrevShot: prevShot !== null,
        prevShot: prevShot ? JSON.parse(JSON.stringify(prevShot)) : null,
      },
    ].slice(-15);
    writeJson(histPath, nextHist);
  } catch (err) {
    if (prevShot) {
      writeJson(shotPath, prevShot);
    } else {
      try { fs.unlinkSync(shotPath); } catch {}
    }
    throw err;
  }

  return {
    ok: true,
    id: cutId,
    editId,
    diffKeys,
    shotPath,
    episodePath: epPath,
    cutsCount: assembled.cuts.length,
  };
}

/**
 * Undo a previous editEpisodeShot (defaults to latest entry in .edit-history.json).
 */
export function undoEpisodeEdit(epDir, { editId = null, scenes = null, words = [], castIds = null } = {}) {
  const histPath = path.join(epDir, '.edit-history.json');
  const history = readJsonSafe(histPath, []);
  if (!Array.isArray(history) || !history.length) {
    throw new Error('No edit history available to undo');
  }
  const idx = editId ? history.findIndex((h) => h.editId === editId) : history.length - 1;
  if (idx < 0) {
    throw new Error(`Edit id not found in history: ${editId}`);
  }
  const entry = history[idx];
  const shotsDir = path.join(epDir, 'shots');
  const shotPath = path.join(shotsDir, `${entry.cutId}.json`);
  const epPath = path.join(epDir, 'episode_3d.json');
  const existingEp = readJsonSafe(epPath, null);

  if (entry.hadPrevShot && entry.prevShot) {
    writeJson(shotPath, entry.prevShot);
  } else {
    try { fs.unlinkSync(shotPath); } catch {}
  }

  const assembled = assembleEpisodeFromShots(epDir, { fallbackMeta: existingEp || {} });
  if (scenes && castIds) {
    validateEpisodeTimeline(assembled, scenes, words, castIds);
  }
  writeJson(epPath, assembled);

  const nextHist = history.filter((_, i) => i !== idx);
  writeJson(histPath, nextHist);

  return {
    ok: true,
    undoneEditId: entry.editId,
    cutId: entry.cutId,
    remainingHistory: nextHist.length,
  };
}
