import fs from 'node:fs';
import path from 'node:path';
import { validateEpisodeTimeline } from '../validate-episode.mjs';
import { normalizeDialogueSpans } from './facial-driver.js';
import { planCoverage, auditCoverage, summarizeCoverage } from './shot-coverage.js';
import { checkDirectorWardrobeWishes, checkEpisodeWardrobe, extractCastSubstitutions, STATIC_FALLBACK_CATALOG } from './vroid-wardrobe.mjs';
import { LOOK_GRADE_NAMES, isValidLookGrade, resolveCutLook } from './color-grade.js';

const VALID_CAMS = new Set(['establishing', 'wide', 'medium', 'close', 'deep', 'ots', 'pov', 'detail', 'top', 'phone']);
const VALID_ANGLES = new Set(['low', 'level', 'high']);
const VALID_VIEWS = new Set(['front', 'reverse', 'profile', 'back', 'three_quarter']);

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
    const rawCam = s.cam || (i === 0 ? 'close' : 'medium');
    if (!VALID_CAMS.has(rawCam)) {
      throw new Error(
        `Shot ${s.id}: invalid cam "${rawCam}" (valid: establishing|wide|medium|close|deep|ots|pov|detail|top|phone)`
      );
    }
    const cam = rawCam;
    const rawAngle = s.angle === 'eye' ? 'level' : (s.angle || 'level');
    if (!VALID_ANGLES.has(rawAngle)) {
      throw new Error(`Shot ${s.id}: invalid angle "${s.angle}" (valid: low|level|high)`);
    }
    const angle = rawAngle;
    if (s.view !== undefined && !VALID_VIEWS.has(s.view)) {
      throw new Error(`Shot ${s.id}: invalid view "${s.view}" (valid: front|reverse|profile|back|three_quarter)`);
    }
    const move = s.move || (cam === 'close' || cam === 'detail' ? 'snap' : 'push');
    const VALID_TIMES = new Set(['day', 'afternoon', 'overcast', 'golden', 'dusk', 'night', 'interior', 'stage', 'storm']);
    const lighting = s.lighting || (VALID_TIMES.has(time) ? time : 'day');
    const rawLook = s.look ?? s.grade;
    if (rawLook !== undefined && rawLook !== null && rawLook !== '' && rawLook !== 'default' && rawLook !== 'none' && !isValidLookGrade(String(rawLook))) {
      throw new Error(`Shot ${s.id}: invalid look/grade "${rawLook}" (valid: ${LOOK_GRADE_NAMES.join(', ')})`);
    }
    const look = rawLook && isValidLookGrade(String(rawLook)) ? String(rawLook).trim().toLowerCase() : undefined;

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
      ...(look ? { look } : {}),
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
      ...(look ? { look } : {}),
      ...(s.foreground ? { foreground: s.foreground } : s.fg ? { foreground: s.fg } : {}),
      ...(s.transition ? { transition: s.transition } : {}),
      ...(Array.isArray(s.vfx) ? { vfx: s.vfx } : {}),
      camera: {
        ...(prevShot?.camera && !prevShot.camera.from ? prevShot.camera : {}),
        cam,
        angle,
        move,
        ...(s.side ? { side: s.side } : {}),
        ...(s.view ? { view: s.view } : {}),
        ...(s.zone ? { zone: s.zone } : {}),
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
    ...(args.sfx !== undefined
      ? { sfx: args.sfx }
      : existingEpMeta?.sfx !== undefined
        ? { sfx: existingEpMeta.sfx }
        : existingEp?.sfx !== undefined
          ? { sfx: existingEp.sfx }
          : {}),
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
export function buildEpisodePin(epDir, { charsDir = null, catalog = null } = {}) {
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
    const substitutions = extractCastSubstitutions(c, entry);
    return {
      ...c,
      ...(substitutions.length ? { substitutions } : {}),
      resolvedOutfit: entry?.resolvedState?.outfit?.activeSlots || null,
      previewPortraitPath: entry?.previewPortraitPath || null,
    };
  });
  const wardrobeCheck = charsDir
    ? checkEpisodeWardrobe(epDir, {
        charsDir,
        catalog: catalog || { source: 'fallback', categories: STATIC_FALLBACK_CATALOG },
      })
    : { warnings: [] };

  const cardById = new Map((staging?.cards || []).map((c) => [c.id, c]));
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
    const card = cardById.get(c.id);
    return {
      id: c.id,
      startSec: s,
      endSec: e,
      durSec: +(e - s).toFixed(3),
      room: c.room,
      cam: c.camera?.cam || c.cam || 'medium',
      angle: c.camera?.angle || c.angle || 'level',
      look: resolveCutLook(c, ep || epMeta),
      words: cutWords.join(' '),
      ...(card
        ? {
            card: {
              see: card.see,
              subject: card.subject,
              cam: card.cam,
              angle: card.angle,
              people: card.people,
              props: card.props,
              overlayType: card.overlayType,
              focusProp: card.focusProp,
              change: card.change,
            },
          }
        : {}),
    };
  });

  const roomsSummary = Object.fromEntries(
    Object.entries(scenes || {}).map(([rName, rData]) => [
      rName,
      {
        size: rData?.size || null,
        wallColor: rData?.shell?.wallColor || null,
        items: (rData?.items || []).map((it) => ({
          id: it.id,
          role: it.role || '',
          pos: [
            +Number(it.centerX || 0).toFixed(2),
            +Number(it.worldMaxY || 0).toFixed(2),
            +Number(it.centerZ || 0).toFixed(2),
          ],
        })),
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
    directorText: directorText.slice(0, 4000),
    stagingReady: !!(staging && Array.isArray(staging.cards) && staging.cards.length && (staging.issues || []).length === 0),
    stagingCards: staging?.cards || [],
    compiledRooms: Object.keys(scenes || {}),
    cast: resolvedCast,
    ...(wardrobeCheck.warnings.length ? { wardrobeWarnings: wardrobeCheck.warnings } : {}),
    shots,
    // Proposed coverage (staging card intent first, then editing grammar) and what already repeats.
    coverage: planCoverage(shots),
    coverageIssues: ep?.cuts?.length ? auditCoverage(ep.cuts, { cards: staging?.cards || [], words }) : [],
    coverageMetrics: ep?.cuts?.length ? summarizeCoverage(ep.cuts, { sfx: ep?.sfx || epMeta?.sfx || [] }) : null,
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
  const wardrobeWarnings = checkDirectorWardrobeWishes(text);
  return {
    ok: true,
    path: dest,
    chars: text.trim().length,
    ...(wardrobeWarnings.length ? { wardrobeWarnings } : {}),
  };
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

  let mergedCamera = cut.camera
    ? (!cut.camera.from && !cut.camera.focus && baseShot.camera && !baseShot.camera.from
        ? { ...baseShot.camera, ...cut.camera }
        : { ...cut.camera })
    : baseShot.camera;
  if (mergedCamera && typeof mergedCamera === 'object') {
    for (const k of Object.keys(mergedCamera)) {
      if (mergedCamera[k] === null) delete mergedCamera[k];
    }
    if (cut.camera && cut.camera.cam && cut.camera.on && cut.camera.side && !('focus' in cut.camera)) {
      delete mergedCamera.focus;
    }
    if (Array.isArray(mergedCamera.beats) && mergedCamera.beats.length === 0) {
      delete mergedCamera.beats;
    }
  }

  const mergedShot = {
    ...baseShot,
    ...cut,
    ...(mergedCamera ? { camera: mergedCamera } : {}),
    id: cutId,
    startSec: cut.startSec ?? baseShot.startSec,
    endSec: cut.endSec ?? baseShot.endSec,
  };
  // Normalize look/grade override & allow clearing back to episode default with null/'default'/'none'
  if ('look' in cut || 'grade' in cut) {
    const rawGrade = cut.look !== undefined ? cut.look : cut.grade;
    if (rawGrade === null || rawGrade === '' || rawGrade === 'default' || rawGrade === 'none') {
      delete mergedShot.look;
      delete mergedShot.grade;
    } else {
      mergedShot.look = String(rawGrade).trim().toLowerCase();
      delete mergedShot.grade;
    }
  }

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

const PROP_FR_EN_SYNONYMS = {
  bureau: ['desk', 'table'],
  chaise: ['chair', 'office_chair', 'seat'],
  canape: ['sofa', 'couch'],
  lampe: ['lamp', 'floor_lamp', 'table_lamp'],
  moniteur: ['monitor', 'laptop', 'ecran', 'screen'],
  ordinateur: ['laptop', 'computer', 'pc', 'ordinateur'],
  telephone: ['phone', 'smartphone'],
  tapis: ['rug', 'caisse', 'counter', 'belt'],
  rayonnages: ['shelf', 'shelves', 'bookcase', 'caisse'],
  courses: ['groceries', 'food', 'bag', 'courses'],
};

function normPropToken(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function isCardPropSatisfied(pid, cut, roomItems = [], card = null) {
  const normPid = normPropToken(pid);
  if (!normPid) return true;
  const candidates = [
    ...roomItems.map((it) => `${it.id} ${it.role || ''}`),
    ...(cut.pieces || []).map((p) => `${p.id} ${p.preset || ''}`),
    ...(cut.actors || []).map((a) => a.holdPropId).filter(Boolean),
  ].map(normPropToken);

  if (candidates.some((c) => c === normPid || c.includes(normPid) || normPid.includes(c.split(' ')[0]))) {
    return true;
  }
  const firstWord = normPid.split(' ')[0];
  const syns = PROP_FR_EN_SYNONYMS[firstWord] || [];
  if (syns.some((syn) => candidates.some((c) => c.includes(syn)))) {
    return true;
  }
  if ((firstWord === 'telephone' || firstWord === 'phone') && (cut.actors || []).some((a) => a.action === 'phone')) {
    return true;
  }
  if (['moniteur', 'ecran', 'screen', 'webcam'].includes(firstWord) && (cut.overlay?.type || card?.overlayType)) {
    return true;
  }
  return false;
}

/**
 * Fast local (<50ms) pre-GPU gate mirroring 2D stagingCodeProblems:
 * catches static long cuts, monotonous acting, framing monotony, missing props,
 * missing dialogue speakers, and staging-card subject/overlay/focus parity BEFORE Modal GPU render.
 */
export function auditEpisodePreRender(ep, scenes = {}, staging = null, words = [], { epDir = null, charsDir = null, catalog = null } = {}) {
  const blocking = [];
  const warnings = [];
  const cuts = Array.isArray(ep?.cuts) ? ep.cuts : [];
  const castIds = new Set((ep?.cast || []).map((c) => c.id).filter(Boolean));
  const cardById = new Map((staging?.cards || []).map((c) => [c.id, c]));

  const actorAppearances = new Map();
  const actorStaticStand = new Map();

  for (const c of cuts) {
    const dur = Number(c.endSec || 0) - Number(c.startSec || 0);
    const actors = c.actors || [];
    const hasCamBeats = Array.isArray(c.camera?.beats) && c.camera.beats.length > 0;
    const hasActorBeats = actors.some((a) => Array.isArray(a.beats) && a.beats.length > 0);
    const hasWalk = actors.some((a) => ['walk_navmesh', 'walk_line', 'walk_to'].includes(a.action));
    const hasDuoAnim = !!(c.handover || c.duo);

    if (dur > 2.2 && actors.length > 0 && !c.overlay && !c.phoneShot && !hasCamBeats && !hasActorBeats && !hasWalk && !hasDuoAnim) {
      blocking.push(`STATIC_LONG_CUT (${c.id}): ${dur.toFixed(2)}s cut with actors has no actor beats, no camera beats, no walk, and no duo/handover`);
    }

    for (const a of actors) {
      actorAppearances.set(a.id, (actorAppearances.get(a.id) || 0) + 1);
      const act = a.action || 'stand';
      if (act === 'stand' && !a.gesture && !(Array.isArray(a.beats) && a.beats.length)) {
        actorStaticStand.set(a.id, (actorStaticStand.get(a.id) || 0) + 1);
      }
    }

    const roomItems = scenes[c.room]?.items || [];
    const roomItemIds = new Set(roomItems.map((it) => it.id));
    const pieceIds = new Set((c.pieces || []).map((p) => p.id));
    const card = cardById.get(c.id);
    const strictProps = [
      ...(Array.isArray(c.requiredProps) ? c.requiredProps : []),
      ...(Array.isArray(card?.requiredProps) ? card.requiredProps : []),
    ];
    for (const pid of new Set(strictProps.filter((x) => typeof x === 'string' && x.trim()))) {
      if (!roomItemIds.has(pid) && !pieceIds.has(pid)) {
        blocking.push(`MISSING_REQUIRED_PROP (${c.id}): planned prop "${pid}" not found in room "${c.room}" items or cut.pieces`);
      }
    }
    const cardHintProps = Array.isArray(card?.props) ? card.props : [];
    for (const pid of new Set(cardHintProps.filter((x) => typeof x === 'string' && x.trim()))) {
      if (!roomItemIds.has(pid) && !pieceIds.has(pid) && !isCardPropSatisfied(pid, c, roomItems, card)) {
        warnings.push(`MISSING_CARD_PROP (${c.id}): card prop "${pid}" not matched in room "${c.room}" items or cut.pieces`);
      }
    }

    if (card) {
      if (card.subject && castIds.has(card.subject) && !c.camera?.focus && c.subject !== 'insert2d') {
        if (!actors.some((a) => a.id === card.subject)) {
          blocking.push(`CARD_SUBJECT_MISSING (${c.id}): staging card subject "${card.subject}" is absent from cut.actors`);
        } else if (actors.length >= 2) {
          const framedId = c.camera?.on || actors[0]?.id;
          if (framedId !== card.subject) {
            blocking.push(`CARD_SUBJECT_UNFRAMED (${c.id}): staging card subject is "${card.subject}" but camera frames "${framedId}" — set camera.on: "${card.subject}"`);
          }
        }
      }
      if (card.overlayType && !c.overlay?.type && !(c.overlays || []).some((o) => o?.type)) {
        blocking.push(`CARD_OVERLAY_MISSING (${c.id}): staging card requires overlayType "${card.overlayType}" — add cut.overlay: { type: "${card.overlayType}", ... }`);
      }
      if (card.focusProp && c.camera?.focus?.id !== card.focusProp && !c.overlay?.type) {
        blocking.push(`CARD_FOCUS_MISSING (${c.id}): staging card requires focusProp "${card.focusProp}" — set camera.focus: { type: "prop", id: "${card.focusProp}" }`);
      }
    }
  }

  for (const [aid, cnt] of actorAppearances.entries()) {
    const st = actorStaticStand.get(aid) || 0;
    if (cnt >= 3 && st / cnt > 0.4) {
      blocking.push(`MONOTONOUS_ACTING (${aid}): ${st}/${cnt} appearances (>40%) are static 'stand' with no gesture or beats`);
    }
  }

  if (cuts.length >= 5) {
    const presetCounts = new Map();
    let presetCuts = 0;
    for (const c of cuts) {
      if (!c.camera?.from && c.camera?.cam) {
        presetCuts++;
        presetCounts.set(c.camera.cam, (presetCounts.get(c.camera.cam) || 0) + 1);
      }
    }
    const estCount = presetCounts.get('establishing') || 0;
    if (estCount / cuts.length >= 0.6) {
      blocking.push(`ESTABLISHING_OVERUSE: ${estCount}/${cuts.length} cuts (${Math.round((estCount / cuts.length) * 100)}%) use "establishing"`);
    } else if (presetCuts >= 5) {
      const [topCam, topCnt] = [...presetCounts.entries()].sort((a, b) => b[1] - a[1])[0] || ['', 0];
      if (topCnt / cuts.length >= 0.75) {
        blocking.push(`FRAMING_MONOTONY: ${topCnt}/${cuts.length} cuts use "${topCam}"`);
      }
    }
  }

  const allSpans = normalizeDialogueSpans(
    [
      ...(ep?.dialogueSpans || []),
      ...cuts.flatMap((c) => [...(c.dialogueSpans || []), ...(c.dialogue || [])]),
    ],
    words
  );
  for (const sp of allSpans) {
    const overlapping = cuts.filter((c) => Number(c.endSec) > sp.start && Number(c.startSec) < sp.end);
    if (overlapping.length > 0 && !overlapping.some((c) => (c.actors || []).some((a) => a.id === sp.speaker))) {
      blocking.push(`DIALOGUE_SPEAKER_MISSING (${overlapping[0].id}): dialogueSpan speaker "${sp.speaker}" is not staged in any overlapping cut`);
    }
  }

  if (epDir && charsDir) {
    const wardrobe = checkEpisodeWardrobe(epDir, {
      charsDir,
      catalog: catalog || { source: 'fallback', categories: STATIC_FALLBACK_CATALOG },
    });
    for (const w of wardrobe.warnings) warnings.push(`WARDROBE_CONTRAST: ${w}`);
  }

  // Surface blocking hook/coverage errors before spending GPU time
  for (const issue of auditCoverage(cuts, { cards: staging?.cards || [], words, sfx: ep?.sfx || [] })) {
    if (issue.code === 'WEAK_HOOK' && issue.severity === 'error') {
      blocking.push(`${issue.code} (${issue.cutId}): ${issue.detail} — ${issue.hint}`);
    }
  }

  return { ok: blocking.length === 0, blocking, warnings };
}
