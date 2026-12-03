// Pure deterministic 3D audio derivation, contextual ambience selection & density QA (Node & browser safe)

export const MIN_AUDIO_COVERAGE = 0.5;
export const HOOK_WINDOW_SEC = 1.0;

const CERAMIC_GLASS_TOKENS = new Set([
  'plate', 'assiette', 'mug', 'tasse', 'cup', 'glass', 'verre', 'bottle', 'bouteille',
  'dish', 'bowl', 'bol', 'ceramic', 'ceramique', 'porcelain', 'porcelaine', 'teapot',
  'theiere', 'kettle', 'bouilloire', 'jar', 'bocal', 'wine', 'vin', 'carafe', 'vase',
  'cutlery', 'couverts', 'fork', 'fourchette', 'knife', 'couteau', 'spoon', 'cuillere',
  'goblet', 'flute', 'saucer', 'soucoupe', 'pot', 'pan', 'casserole', 'coffee', 'cafe',
  'medicine', 'potion', 'flask', 'fiole',
]);

const PAPER_TOKENS = new Set([
  'paper', 'papier', 'letter', 'lettre', 'card', 'carte', 'notebook', 'carnet', 'journal',
  'bill', 'facture', 'addition', 'ticket', 'recu', 'receipt', 'envelope', 'enveloppe',
  'dossier', 'folder', 'book', 'livre', 'page', 'sheet', 'feuille', 'banknote', 'billet',
  'note', 'menu', 'newspaper', 'report', 'rapport', 'document', 'contract', 'contrat',
  'form', 'formulaire', 'postit', 'photo', 'polaroid', 'flyer', 'brochure', 'mail',
  'courrier', 'check', 'cheque', 'diploma', 'diplome', 'exam', 'copie', 'map', 'plan',
]);

const ELECTRONIC_TOKENS = new Set([
  'phone', 'smartphone', 'telephone', 'tel', 'mobile', 'iphone', 'remote', 'telecommande',
  'laptop', 'pc', 'computer', 'ordinateur', 'keyboard', 'clavier', 'mouse', 'souris',
  'button', 'bouton', 'switch', 'interrupteur', 'tablet', 'tablette', 'ipad', 'controller',
  'manette', 'gamepad', 'camera', 'appareil', 'terminal', 'tpe', 'scanner', 'caisse',
  'register', 'cash', 'badge', 'key', 'keys', 'cle', 'cles', 'watch', 'montre', 'mic',
  'micro', 'console', 'screen', 'ecran', 'tv', 'monitor', 'moniteur', 'calculator',
  'calculatrice', 'alarm', 'reveil', 'timer', 'bell', 'sonnette', 'intercom', 'interphone',
]);

const TERMINAL_TOKENS = new Set(['terminal', 'tpe', 'scanner', 'caisse', 'register', 'cash', 'checkout', 'pos']);

const FABRIC_TOKENS = new Set([
  'bag', 'sac', 'backpack', 'cloth', 'fabric', 'tissu', 'clothes', 'vetement', 'vetements',
  'jacket', 'veste', 'coat', 'manteau', 'shirt', 'chemise', 'towel', 'serviette', 'blanket',
  'couverture', 'pillow', 'oreiller', 'curtain', 'rideau', 'plush', 'teddy', 'peluche',
  'scarf', 'echarpe', 'purse', 'handbag', 'sacoche', 'groceries', 'courses', 'shopping',
  'hat', 'chapeau', 'cap', 'casquette', 'gloves', 'gants', 'sweater', 'pull', 'hoodie',
  'apron', 'tablier', 'napkin', 'laundry', 'linge', 'sock', 'shoe', 'chaussure',
]);

const DOOR_TOKENS = new Set(['door', 'porte', 'portail', 'gate', 'hatch', 'trappe']);

const WOOD_FURNITURE_TOKENS = new Set([
  'drawer', 'tiroir', 'chair', 'chaise', 'wood', 'bois', 'wooden', 'table', 'desk', 'bureau',
  'box', 'boite', 'gift', 'cadeau', 'briefcase', 'valise', 'suitcase', 'chest', 'coffre',
  'cabinet', 'armoire', 'shelf', 'etagere', 'crate', 'tray', 'plateau', 'stool', 'tabouret',
  'bench', 'banc', 'counter', 'comptoir', 'trophy', 'trophee', 'hammer', 'marteau',
]);

const FOOD_TOKENS = new Set([
  'cookie', 'biscuit', 'apple', 'pomme', 'bread', 'pain', 'snack', 'chips', 'food',
  'sandwich', 'croissant', 'cake', 'gateau', 'fruit', 'burger', 'pizza',
]);

const GRASP_ACTIONS = new Set([
  'pick_thin_pinch', 'carry_body', 'drink_handle', 'call_ear', 'text_view', 'film_camera',
  'type_discrete_keys', 'play_two_hands', 'press_button', 'grab', 'pick_up', 'pickup',
  'take', 'put_down', 'place', 'drop',
]);
const SIT_STAND_ACTIONS = new Set(['sit', 'sit_down', 'stand_up']);
const SEATED_ACTIONS = new Set(['seat', 'sit', 'sit_down']);
const STANDING_ACTIONS = new Set(['stand', 'stand_up', 'walk', 'walk_to', 'walk_line', 'walk_navmesh', 'pacing', 'phone_stand']);
const WALK_ACTIONS = new Set(['walk', 'walk_navmesh', 'walk_line', 'walk_to', 'pacing']);
const HANDOVER_ACTIONS = new Set(['handover', 'pass', 'give', 'offer']);
const WHIP_SNAP_MOVES = new Set(['whip', 'whip_pan', 'snap', 'snap_zoom', 'punch', 'crash_zoom', 'swish']);
const BRIGHT_LIGHTING = new Set(['day', 'afternoon', 'golden', 'overcast']);
const DARK_LIGHTING = new Set(['night', 'dusk', 'storm', 'stage']);

const STAMP_IMPACT_WORDS = [
  'a eviter', 'erreur', 'faux', 'vrai', 'verdict', 'stop', 'piege', 'interdit',
  'danger', 'refuse', 'correct', 'valide', 'wrong', 'error', 'fail', 'bad', 'good',
  'solution', 'contre-exemple', 'attention', 'alerte',
];

const REVERSAL_KEYWORDS = [
  'retournement', 'twist', 'plot twist', 'reversal', 'turnaround', 'pivot', 'climax',
  'revelation', 'en realite', 'sauf que', 'contre-exemple', 'verdict', 'chute',
  'but actually', 'truth is', 'en fait', 'a eviter', 'erreur',
];

const RISER_CLIP_HINTS = [
  'riser', 'swell', 'buildup', 'build_up', 'tension', 'power_hum', 'heartbeat',
  'clock_back', 'rewind', 'whoosh_heavy', 'whoosh_fast', 'whoosh', 'swoosh',
  'title_boom', 'vinyl_stop', 'drone', 'sweep', 'transition', 'crescendo', 'reverse',
];

function normText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function tokenize(value) {
  const n = normText(value);
  if (!n) return new Set();
  return new Set(n.split(/[^a-z0-9]+/).filter(Boolean));
}

function hasAnyToken(tokens, set) {
  for (const t of tokens) if (set.has(t)) return true;
  return false;
}

function resolveBeatTime(beat, cutStart, words = [], fallback = cutStart) {
  if (beat && typeof beat === 'object') {
    if (beat.atWord !== undefined && beat.atWord !== null) {
      const idx = Math.trunc(Number(beat.atWord));
      if (Number.isFinite(idx) && idx >= 0 && idx < words.length && Number.isFinite(Number(words[idx]?.s))) {
        return Number(words[idx].s);
      }
    }
    if (beat.atLocalSec !== undefined && beat.atLocalSec !== null && Number.isFinite(Number(beat.atLocalSec))) {
      return cutStart + Number(beat.atLocalSec);
    }
    if (beat.atSec !== undefined && beat.atSec !== null && Number.isFinite(Number(beat.atSec))) {
      return Number(beat.atSec);
    }
    if (beat.at !== undefined && beat.at !== null && Number.isFinite(Number(beat.at))) {
      return Number(beat.at);
    }
  }
  return fallback;
}

function collectOverlays(cut) {
  const out = [];
  if (cut?.overlay && typeof cut.overlay === 'object') out.push(cut.overlay);
  if (Array.isArray(cut?.overlays)) {
    for (const ov of cut.overlays) if (ov && typeof ov === 'object') out.push(ov);
  }
  return out;
}

function overlayText(ov) {
  return normText(
    ['text', 'sub', 'title', 'subtitle', 'header', 'badge', 'banner', 'label', 'tone']
      .map((k) => ov?.[k] || '')
      .filter(Boolean)
      .join(' '),
  );
}

function lookupPropInfo(propId, cut, scenes, ep) {
  if (!propId) return null;
  for (const p of cut?.pieces || []) {
    if (p && typeof p === 'object' && String(p.id || '') === propId) return p;
  }
  const room = String(cut?.room || '');
  const items = scenes?.[room]?.items || [];
  for (const it of items) {
    if (it && typeof it === 'object' && String(it.id || '') === propId) return it;
  }
  for (const it of ep?.props || []) {
    if (it && typeof it === 'object' && String(it.id || '') === propId) return it;
  }
  return null;
}

export function inferPropFoley(propId, propInfo = null, { mode = 'grab', action = '' } = {}) {
  const parts = [propId, action];
  if (propInfo && typeof propInfo === 'object') {
    for (const k of ['id', 'label', 'kind', 'preset', 'model', 'material', 'asset', 'role', 'title', 'name', 'category']) {
      if (propInfo[k] !== undefined && propInfo[k] !== null) parts.push(String(propInfo[k]));
    }
  }
  const joined = parts.filter(Boolean).join(' ');
  const tokens = tokenize(joined);
  const norm = normText(joined);
  const isPlace = mode === 'place';

  if (hasAnyToken(tokens, DOOR_TOKENS)) {
    const clip = /(slam|claque|bang|shut)/.test(norm) ? 'door_slam' : 'door_creak';
    return { clip, vol: clip === 'door_slam' ? 0.44 : 0.40, material: 'door' };
  }
  if (hasAnyToken(tokens, CERAMIC_GLASS_TOKENS) || action === 'drink_handle') {
    return { clip: 'clink', vol: isPlace ? 0.42 : 0.40, material: 'ceramic_glass' };
  }
  if (hasAnyToken(tokens, PAPER_TOKENS) || action === 'pick_thin_pinch') {
    if (!hasAnyToken(tokens, new Set(['phone', 'smartphone', 'remote', 'laptop', 'keyboard', 'camera', 'terminal', 'tpe']))) {
      return { clip: 'paper_land', vol: isPlace ? 0.40 : 0.38, material: 'paper' };
    }
  }
  if (
    hasAnyToken(tokens, ELECTRONIC_TOKENS) ||
    ['call_ear', 'text_view', 'film_camera', 'type_discrete_keys', 'press_button', 'play_two_hands', 'phone'].includes(action)
  ) {
    if (hasAnyToken(tokens, TERMINAL_TOKENS)) return { clip: 'cash_beep', vol: 0.40, material: 'electronic_terminal' };
    if (tokens.has('camera') || action === 'film_camera') return { clip: 'camera_shutter', vol: 0.38, material: 'electronic_camera' };
    if (tokens.has('switch') || tokens.has('interrupteur')) return { clip: 'switch_off', vol: 0.38, material: 'electronic_switch' };
    return { clip: 'copy_click', vol: isPlace ? 0.38 : 0.36, material: 'electronic' };
  }
  if (hasAnyToken(tokens, FABRIC_TOKENS)) {
    return { clip: 'fabric_rustle', vol: 0.36, material: 'fabric' };
  }
  if (hasAnyToken(tokens, FOOD_TOKENS)) {
    return { clip: action === 'eat_bite' ? 'cookie_crunch' : 'soft_thud', vol: action === 'eat_bite' ? 0.38 : 0.34, material: 'food' };
  }
  if (hasAnyToken(tokens, WOOD_FURNITURE_TOKENS)) {
    return { clip: 'wood_thud', vol: isPlace ? 0.40 : 0.38, material: 'wood' };
  }
  return { clip: isPlace ? 'land' : 'soft_thud', vol: isPlace ? 0.36 : 0.34, material: 'default' };
}

export function selectRoomAmbience(cut, { scenes = {}, epLighting = '' } = {}) {
  const roomRaw = String(cut?.room || '').trim();
  const roomNorm = normText(roomRaw);
  const roomTokens = tokenize(roomRaw);
  const labelNorm = normText(cut?.label || cut?.see || '');
  const lighting = normText(cut?.lighting || cut?.time || cut?.timeOfDay || epLighting || '');
  const mood = normText(cut?.mood || '');

  const shellType = normText(scenes?.[roomRaw]?.shell?.type || '');
  const extKeywords = [
    'street', 'rue', 'porche', 'exterior', 'exterieur', 'park', 'parc', 'jardin', 'garden',
    'rooftop', 'toit', 'river', 'riviere', 'plage', 'beach', 'mer', 'sea', 'ocean', 'boat',
    'bateau', 'cour', 'balcon', 'terrasse', 'parking', 'road', 'route', 'alley', 'ruelle',
    'sidewalk', 'trottoir', 'outdoor', 'dehors', 'forest', 'foret', 'campagne', 'quai',
  ];
  const isExterior = cut?.exterior === true || shellType === 'exterior' || extKeywords.some((k) => roomNorm.includes(k));
  const isNight = ['night', 'dusk', 'storm'].includes(lighting) || roomNorm.includes('night') || roomNorm.includes('nuit') || ['tension', 'suspense', 'horror', 'eerie'].includes(mood);
  const isEvening = ['golden', 'dusk', 'interior'].includes(lighting) || ['evening', 'soir', 'diner', 'dinner', 'souper'].some((k) => roomNorm.includes(k) || labelNorm.includes(k));

  if (['plage', 'beach', 'mer', 'sea', 'ocean', 'boat', 'bateau', 'port'].some((k) => roomNorm.includes(k))) {
    return { room: roomRaw.toLowerCase(), profile: 'ocean', clip: 'ocean_ambience', vol: 0.22, exterior: true, lighting: lighting || 'day' };
  }
  if (isExterior) {
    if (isNight) return { room: roomRaw.toLowerCase(), profile: 'street_night', clip: 'amb_street_night', vol: 0.21, exterior: true, lighting: lighting || 'night' };
    return { room: roomRaw.toLowerCase(), profile: 'street_day', clip: 'amb_street', vol: 0.22, exterior: true, lighting: lighting || 'day' };
  }
  if (['hospital', 'hopital', 'clinic', 'clinique', 'urgence', 'infirmerie', 'medecin'].some((k) => roomNorm.includes(k))) {
    return { room: roomRaw.toLowerCase(), profile: 'hospital', clip: 'amb_hospital', vol: 0.21, exterior: false, lighting: lighting || 'interior' };
  }
  if (['supermarket', 'supermarche', 'magasin', 'store', 'shop', 'caisse', 'checkout', 'epicerie', 'grocery', 'mall', 'boutique'].some((k) => roomNorm.includes(k))) {
    return { room: roomRaw.toLowerCase(), profile: 'supermarket', clip: 'amb_supermarket', vol: 0.21, exterior: false, lighting: lighting || 'interior' };
  }
  if (['car', 'voiture', 'bus', 'train', 'metro', 'taxi', 'vehicle', 'vehicule', 'cab', 'avion', 'plane'].some((k) => roomNorm.includes(k))) {
    return { room: roomRaw.toLowerCase(), profile: 'vehicle', clip: 'amb_vehicle', vol: 0.22, exterior: false, lighting: lighting || 'interior' };
  }
  if (['cafe', 'coffee', 'restaurant', 'resto', 'bistro', 'bar', 'cantine'].some((k) => roomNorm.includes(k))) {
    return { room: roomRaw.toLowerCase(), profile: 'cafe_restaurant', clip: 'amb_restaurant', vol: isEvening || isNight ? 0.22 : 0.21, exterior: false, lighting: lighting || 'interior' };
  }
  if (
    ['dining', 'salle_a_manger', 'salle a manger', 'dinner', 'diner', 'repas'].some((k) => roomNorm.includes(k)) ||
    (['living', 'salon', 'sejour'].some((k) => roomNorm.includes(k)) && ['diner', 'dinner', 'repas'].some((k) => labelNorm.includes(k)))
  ) {
    return { room: roomRaw.toLowerCase(), profile: isEvening || isNight ? 'dinner_evening' : 'dining_room', clip: 'amb_dinner', vol: 0.20, exterior: false, lighting: lighting || 'golden' };
  }
  if (['kitchen', 'cuisine', 'pantry'].some((k) => roomNorm.includes(k))) {
    return { room: roomRaw.toLowerCase(), profile: 'kitchen', clip: 'amb_kitchen', vol: 0.20, exterior: false, lighting: lighting || 'interior' };
  }
  if (['bedroom', 'chambre', 'dorm', 'dortoir'].some((k) => roomNorm.includes(k))) {
    if (isNight) return { room: roomRaw.toLowerCase(), profile: 'bedroom_night', clip: 'amb_night_bedroom', vol: 0.20, exterior: false, lighting: lighting || 'night' };
    return { room: roomRaw.toLowerCase(), profile: 'bedroom_day', clip: 'room_tone', vol: 0.18, exterior: false, lighting: lighting || 'day' };
  }
  if (['classroom', 'classe', 'ecole', 'school', 'amphi', 'lycee', 'college'].some((k) => roomNorm.includes(k))) {
    return { room: roomRaw.toLowerCase(), profile: 'classroom', clip: 'amb_classroom', vol: 0.19, exterior: false, lighting: lighting || 'day' };
  }
  if (['living', 'salon', 'sejour'].some((k) => roomNorm.includes(k))) {
    if (isEvening || isNight) return { room: roomRaw.toLowerCase(), profile: 'living_evening', clip: 'amb_living_evening', vol: 0.20, exterior: false, lighting: lighting || 'golden' };
    return { room: roomRaw.toLowerCase(), profile: 'living_day', clip: 'room_tone', vol: 0.19, exterior: false, lighting: lighting || 'day' };
  }
  if (['office', 'bureau', 'study', 'studio', 'corridor', 'couloir', 'hall', 'library', 'bibliotheque', 'waiting', 'attente'].some((k) => roomNorm.includes(k))) {
    if (isNight) {
      return {
        room: roomRaw.toLowerCase(),
        profile: roomTokens.has('office') || roomTokens.has('bureau') ? 'office_night' : 'corridor_night',
        clip: 'amb_night_tension',
        vol: 0.19,
        exterior: false,
        lighting: lighting || 'night',
      };
    }
    return { room: roomRaw.toLowerCase(), profile: 'office_indoor', clip: 'amb_office', vol: 0.19, exterior: false, lighting: lighting || 'interior' };
  }
  if (isNight) return { room: roomRaw.toLowerCase(), profile: 'indoor_night', clip: 'amb_night_tension', vol: 0.19, exterior: false, lighting: lighting || 'night' };
  return { room: roomRaw.toLowerCase(), profile: 'indoor_room', clip: 'room_tone', vol: 0.19, exterior: false, lighting: lighting || 'interior' };
}

function isReversalCut(cut, prevCut, epLighting = '') {
  if (cut?.reversal === true || cut?.isReversal === true || cut?.pivot === true) return [true, 'explicit_reversal'];
  const beat = normText(cut?.beat || cut?.beatType || cut?.role || '');
  if (['reversal', 'twist', 'turnaround', 'pivot', 'climax', 'reveal', 'counter_example', 'counterexample', 'verdict'].includes(beat)) {
    return [true, `beat:${beat}`];
  }
  const mood = normText(cut?.mood || '');
  if (['twist', 'reversal', 'shock', 'climax'].includes(mood)) return [true, `mood:${mood}`];
  for (const ov of collectOverlays(cut)) {
    const otype = normText(ov.type || '');
    const otext = overlayText(ov);
    if (otype === 'stamp' || otype === 'verdict') return [true, `overlay:${otype}`];
    if (STAMP_IMPACT_WORDS.some((kw) => otext.includes(kw))) return [true, 'overlay_contrast'];
  }
  const text = normText(['label', 'see', 'note', 'intent'].map((k) => cut?.[k] || '').join(' '));
  if (REVERSAL_KEYWORDS.some((kw) => text.includes(kw))) return [true, 'label_reversal'];
  if (prevCut) {
    const lPrev = normText(prevCut.lighting || epLighting || '');
    const lCurr = normText(cut?.lighting || epLighting || '');
    if ((BRIGHT_LIGHTING.has(lPrev) && DARK_LIGHTING.has(lCurr)) || (DARK_LIGHTING.has(lPrev) && BRIGHT_LIGHTING.has(lCurr))) {
      return [true, `lighting_shift:${lPrev}->${lCurr}`];
    }
  }
  return [false, ''];
}

function actorIsSeated(act) {
  const action = normText(act?.action || '');
  if (SEATED_ACTIONS.has(action)) return true;
  if (action === 'stand_up') return false;
  return Boolean(act?.seatItem) && !STANDING_ACTIONS.has(action);
}

export function extractDerivedSfxEvents(ep, { words = [], scenes = {} } = {}) {
  const spots = [];
  const ambiences = [];
  const cuts = Array.isArray(ep?.cuts) ? ep.cuts : [];
  const epLighting = ep?.lighting || '';
  let prevCut = null;
  let prevActorState = new Map();
  let prevPropHolders = new Map();

  for (const cut of cuts) {
    const cStart = Number(cut?.startSec || 0);
    const cEnd = Number(cut?.endSec ?? cStart);
    const cDur = Math.max(0, cEnd - cStart);
    const cutId = String(cut?.id || '');
    if (cDur <= 0.05) continue;

    const room = String(cut?.room || '');
    const amb = selectRoomAmbience(cut, { scenes, epLighting });
    const prevAmb = ambiences[ambiences.length - 1];
    if (prevAmb && prevAmb.profile === amb.profile && prevAmb.clip === amb.clip && Math.abs(prevAmb.startSec + prevAmb.durSec - cStart) < 0.01) {
      prevAmb.durSec = +(prevAmb.durSec + cDur).toFixed(4);
    } else {
      ambiences.push({ ...amb, startSec: +cStart.toFixed(4), durSec: +cDur.toFixed(4) });
    }

    let hasStartImpact = false;
    for (const vfx of cut.vfx || []) {
      const vType = normText(typeof vfx === 'string' ? vfx : vfx?.type);
      const vT = typeof vfx === 'object' ? resolveBeatTime(vfx, cStart, words, Number.isFinite(Number(vfx?.startSec)) ? Number(vfx.startSec) : cStart) : cStart;
      if (['impact_flash', 'burst', 'camera_shake'].includes(vType)) {
        spots.push({ atSec: +vT.toFixed(3), clip: 'boom_impact', vol: vType === 'impact_flash' ? 0.46 : 0.42, cutId, reason: `vfx:${vType}` });
        if (Math.abs(vT - cStart) < 0.25) hasStartImpact = true;
      } else if (vType === 'speed_lines' || vType === 'whip_blur') {
        spots.push({ atSec: +vT.toFixed(3), clip: 'whoosh_fast', vol: 0.38, cutId, reason: `vfx:${vType}` });
      } else if (vType === 'flashback_glow') {
        spots.push({ atSec: +vT.toFixed(3), clip: 'clock_back', vol: 0.34, cutId, reason: 'vfx:flashback_glow' });
      } else if (vType === 'dramatic_vignette') {
        spots.push({ atSec: +vT.toFixed(3), clip: 'sub_drop', vol: 0.40, cutId, reason: 'vfx:dramatic_vignette' });
        if (Math.abs(vT - cStart) < 0.25) hasStartImpact = true;
      } else if (vType === 'confetti' || vType === 'petals') {
        spots.push({ atSec: +vT.toFixed(3), clip: 'sparkle', vol: 0.34, cutId, reason: `vfx:${vType}` });
      } else if (vType.includes('door')) {
        const clip = vType.includes('slam') ? 'door_slam' : 'door_creak';
        spots.push({ atSec: +vT.toFixed(3), clip, vol: clip === 'door_slam' ? 0.44 : 0.40, cutId, reason: `vfx:${vType}` });
      }
    }

    const cam = cut.camera || {};
    const camMove = normText(cam.move || '');
    const camEase = normText(cam.ease || '');
    if (WHIP_SNAP_MOVES.has(camMove) || camEase === 'whip' || camEase === 'snap') {
      const heavy = camMove === 'crash_zoom' || camMove === 'punch';
      spots.push({ atSec: +cStart.toFixed(3), clip: heavy ? 'whoosh_heavy' : 'whoosh_fast', vol: heavy ? 0.42 : 0.38, cutId, reason: `camera:${camMove || camEase}` });
    }
    const transType = normText(typeof cut.transition === 'object' ? cut.transition?.type : cut.transition);
    if (['whip', 'whip_blur', 'swish', 'snap', 'zoom', 'flash', 'whoosh'].includes(transType)) {
      spots.push({ atSec: +cStart.toFixed(3), clip: 'whoosh_fast', vol: 0.38, cutId, reason: `transition:${transType}` });
    }
    for (const cb of cam.beats || []) {
      if (!cb || typeof cb !== 'object') continue;
      const bt = resolveBeatTime(cb, cStart, words);
      const cbMove = normText(cb.move || '');
      if (cb.shake) {
        spots.push({ atSec: +bt.toFixed(3), clip: 'boom_impact', vol: 0.44, cutId, reason: 'camera_beat:shake' });
      } else if (cb.cut || WHIP_SNAP_MOVES.has(cbMove)) {
        spots.push({ atSec: +bt.toFixed(3), clip: 'whoosh_fast', vol: 0.34, cutId, reason: 'camera_beat:whip_or_cut' });
      }
    }

    for (const ov of collectOverlays(cut)) {
      const otype = normText(ov.type || '');
      const ot = resolveBeatTime(ov, cStart, words, cStart);
      const otext = overlayText(ov);
      if (['notif', 'story', 'phone_photo'].includes(otype)) {
        spots.push({ atSec: +ot.toFixed(3), clip: 'phone_notif', vol: 0.40, cutId, reason: `overlay:${otype}` });
      } else if (otype === 'chat') {
        spots.push({ atSec: +ot.toFixed(3), clip: 'phone_notif', vol: 0.38, cutId, reason: 'overlay:chat' });
      } else if (otype === 'verdict') {
        spots.push({ atSec: +ot.toFixed(3), clip: 'gavel_hit', vol: 0.46, cutId, reason: 'overlay:verdict' });
        if (Math.abs(ot - cStart) < 0.25) hasStartImpact = true;
      } else if (otype === 'stamp' || otype === 'banner' || STAMP_IMPACT_WORDS.some((kw) => otext.includes(kw))) {
        spots.push({ atSec: +ot.toFixed(3), clip: 'boom_impact', vol: 0.46, cutId, reason: `overlay:${otype || 'stamp'}` });
        if (Math.abs(ot - cStart) < 0.25) hasStartImpact = true;
      } else if (otype === 'counter') {
        spots.push({ atSec: +ot.toFixed(3), clip: 'counter_tick', vol: 0.38, cutId, reason: 'overlay:counter' });
      } else if (otype === 'title_card') {
        spots.push({ atSec: +ot.toFixed(3), clip: 'title_boom', vol: 0.44, cutId, reason: 'overlay:title_card' });
        if (Math.abs(ot - cStart) < 0.25) hasStartImpact = true;
      } else if (otype === 'tag') {
        spots.push({ atSec: +ot.toFixed(3), clip: 'counter_tick', vol: 0.34, cutId, reason: 'overlay:tag' });
      }
    }

    const [isRev, revReason] = isReversalCut(cut, prevCut, epLighting);
    if (isRev && !hasStartImpact) {
      spots.push({ atSec: +cStart.toFixed(3), clip: 'sub_drop', vol: 0.44, cutId, reason: `reversal:${revReason}` });
    }

    if (cut.handover && typeof cut.handover === 'object' && !cut.handover.continueFrom) {
      const ht = resolveBeatTime(cut.handover, cStart, words, cStart + cDur * 0.45);
      spots.push({ atSec: +ht.toFixed(3), clip: 'catch', vol: 0.38, cutId, reason: 'handover' });
    }
    if (cut.contact && typeof cut.contact === 'object' && hasAnyToken(tokenize(cut.contact.intention), DOOR_TOKENS)) {
      const ct = resolveBeatTime(cut.contact, cStart, words, cStart + cDur * 0.45);
      const clip = /(slam|claque|bang)/.test(normText(cut.contact.intention)) ? 'door_slam' : 'door_creak';
      spots.push({ atSec: +ct.toFixed(3), clip, vol: clip === 'door_slam' ? 0.44 : 0.40, cutId, reason: 'contact:door' });
    }
    if (hasAnyToken(tokenize(cut.action), DOOR_TOKENS)) {
      const clip = /(slam|claque|bang)/.test(normText(cut.action)) ? 'door_slam' : 'door_creak';
      spots.push({ atSec: +(cStart + 0.08).toFixed(3), clip, vol: clip === 'door_slam' ? 0.44 : 0.40, cutId, reason: 'cut_door' });
    }

    const currActorState = new Map();
    const currPropHolders = new Map();
    const actors = (cut.actors || []).filter((a) => a && typeof a === 'object');
    for (const act of actors) {
      const aid = String(act.id || '');
      const action = normText(act.action || '');
      const prevSt = prevActorState.get(aid);
      const sameRoomPrev = Boolean(prevSt && prevSt.room === room);
      const holdProp = String(act.holdPropId || act.heldPiece?.id || '').trim();
      if (holdProp) currPropHolders.set(holdProp, aid);

      if (holdProp && prevPropHolders.has(holdProp) && prevPropHolders.get(holdProp) !== aid) {
        spots.push({ atSec: +(cStart + 0.10).toFixed(3), clip: 'catch', vol: 0.36, cutId, reason: `handover_transfer:${holdProp}` });
      }
      if (holdProp) {
        const prevHeld = sameRoomPrev ? prevSt.holdPropId : null;
        if (prevHeld !== holdProp || GRASP_ACTIONS.has(action)) {
          const foley = inferPropFoley(holdProp, lookupPropInfo(holdProp, cut, scenes, ep), { mode: 'grab', action });
          const offset = GRASP_ACTIONS.has(action) ? Math.min(0.30, cDur * 0.25) : Math.min(0.14, cDur * 0.15);
          spots.push({ atSec: +(cStart + offset).toFixed(3), clip: foley.clip, vol: foley.vol, cutId, reason: `grasp:${holdProp}` });
        }
      } else if (action === 'phone') {
        if (!(sameRoomPrev && prevSt.action === 'phone')) {
          spots.push({ atSec: +(cStart + 0.15).toFixed(3), clip: 'copy_click', vol: 0.36, cutId, reason: 'phone_use' });
        }
      } else if (action === 'type_discrete_keys' || action === 'press_button') {
        spots.push({ atSec: +(cStart + 0.20).toFixed(3), clip: 'copy_click', vol: 0.36, cutId, reason: `action:${action}` });
      } else if (sameRoomPrev && prevSt.holdPropId && !prevSt.released) {
        const oldProp = prevSt.holdPropId;
        if (!actors.some((other) => String(other.holdPropId || '') === oldProp)) {
          const foley = inferPropFoley(oldProp, lookupPropInfo(oldProp, cut, scenes, ep), { mode: 'place' });
          spots.push({ atSec: +(cStart + 0.08).toFixed(3), clip: foley.clip, vol: foley.vol, cutId, reason: `put_down:${oldProp}` });
        }
      }

      if (act.ik && typeof act.ik === 'object') {
        const reachIn = Number.isFinite(Number(act.ik.reachInSec)) ? Number(act.ik.reachInSec) : Math.min(0.35, cDur * 0.30);
        for (const limb of ['rightArm', 'leftArm']) {
          const ls = act.ik[limb];
          if (!ls || typeof ls !== 'object') continue;
          const carryProp = String(ls.carryProp || '').trim();
          const tgtProp = typeof ls.target === 'string' ? ls.target.trim() : '';
          const chosen = tgtProp && (hasAnyToken(tokenize(tgtProp), TERMINAL_TOKENS) || hasAnyToken(tokenize(tgtProp), DOOR_TOKENS))
            ? tgtProp
            : (carryProp || tgtProp);
          if (chosen) {
            const foley = inferPropFoley(chosen, lookupPropInfo(chosen, cut, scenes, ep), { mode: 'grab' });
            spots.push({ atSec: +(cStart + reachIn).toFixed(3), clip: foley.clip, vol: foley.vol, cutId, reason: `ik:${chosen}` });
          }
        }
      }

      let releasedHere = false;
      const rel = (act.releaseAt && typeof act.releaseAt === 'object') ? act.releaseAt : (act.release && typeof act.release === 'object' ? act.release : null);
      if (rel) {
        releasedHere = true;
        const rt = resolveBeatTime(rel, cStart, words, cStart + cDur * 0.55);
        const relProp = String(rel.propId || holdProp || '').trim();
        const foley = relProp
          ? inferPropFoley(relProp, lookupPropInfo(relProp, cut, scenes, ep), { mode: 'place' })
          : { clip: 'land', vol: 0.36 };
        spots.push({ atSec: +rt.toFixed(3), clip: foley.clip, vol: foley.vol, cutId, reason: `release:${relProp || 'prop'}` });
      }

      const currSeated = actorIsSeated(act);
      if (SIT_STAND_ACTIONS.has(action)) {
        spots.push({ atSec: +(cStart + Math.min(0.22, cDur * 0.2)).toFixed(3), clip: 'chair_scrape', vol: 0.38, cutId, reason: `posture:${action}` });
      } else if (sameRoomPrev && prevSt.seated !== currSeated) {
        spots.push({ atSec: +(cStart + 0.08).toFixed(3), clip: 'chair_scrape', vol: 0.36, cutId, reason: 'posture_transition' });
      }

      if (HANDOVER_ACTIONS.has(action) || (normText(act.holdPose || '') === 'offer' && actors.length >= 2)) {
        spots.push({ atSec: +(cStart + Math.min(0.30, cDur * 0.3)).toFixed(3), clip: 'catch', vol: 0.36, cutId, reason: 'actor_handover' });
      }

      const walkToDoor = typeof act.walkTo === 'string' && hasAnyToken(tokenize(act.walkTo), DOOR_TOKENS);
      if (hasAnyToken(tokenize(action), DOOR_TOKENS)) {
        const clip = /(slam|claque|bang)/.test(action) ? 'door_slam' : 'door_creak';
        spots.push({ atSec: +(cStart + 0.15).toFixed(3), clip, vol: clip === 'door_slam' ? 0.44 : 0.40, cutId, reason: `actor_door:${action}` });
      } else if (walkToDoor) {
        spots.push({ atSec: +(cStart + Math.max(0.25, cDur * 0.7)).toFixed(3), clip: 'door_creak', vol: 0.40, cutId, reason: `walk_to_door:${act.walkTo}` });
      }

      if (WALK_ACTIONS.has(action)) {
        const wStart = Number.isFinite(Number(act.fromSec)) ? Number(act.fromSec) : cStart;
        const wDur = Number.isFinite(Number(act.durSec)) ? Number(act.durSec) : cDur;
        let t = Math.max(cStart, wStart + 0.14);
        const limit = Math.min(cEnd - 0.05, wStart + Math.max(0.3, wDur) - 0.08);
        let n = 0;
        while (t < limit && n < 14) {
          spots.push({ atSec: +t.toFixed(3), clip: 'step', vol: 0.28, cutId, reason: 'footstep' });
          t += 0.42;
          n++;
        }
      } else if (sameRoomPrev && !currSeated && !prevSt.seated && Array.isArray(prevSt.pos) && Array.isArray(act.pos)) {
        const dist = Math.hypot((act.pos[0] || 0) - (prevSt.pos[0] || 0), (act.pos[2] || 0) - (prevSt.pos[2] || 0));
        if (dist >= 1.2) {
          spots.push({ atSec: +(cStart + 0.08).toFixed(3), clip: 'step', vol: 0.24, cutId, reason: 'arrival_step' });
        }
      }

      let beatSeated = currSeated;
      let beatProp = holdProp;
      for (const beat of act.beats || []) {
        if (!beat || typeof beat !== 'object') continue;
        const bt = resolveBeatTime(beat, cStart, words);
        const bAct = normText(beat.action || '');
        const bProp = String(beat.holdPropId || '').trim();
        if (bProp && bProp !== beatProp) {
          const foley = inferPropFoley(bProp, lookupPropInfo(bProp, cut, scenes, ep), { mode: 'grab', action: bAct });
          spots.push({ atSec: +bt.toFixed(3), clip: foley.clip, vol: foley.vol, cutId, reason: `beat_grasp:${bProp}` });
          beatProp = bProp;
        } else if (GRASP_ACTIONS.has(bAct)) {
          const tp = bProp || beatProp;
          const foley = inferPropFoley(tp, tp ? lookupPropInfo(tp, cut, scenes, ep) : null, { mode: 'grab', action: bAct });
          spots.push({ atSec: +bt.toFixed(3), clip: foley.clip, vol: foley.vol, cutId, reason: `beat_action:${bAct}` });
        }
        const bRel = (beat.releaseAt && typeof beat.releaseAt === 'object') ? beat.releaseAt : (beat.release && typeof beat.release === 'object' ? beat.release : null);
        if (bRel) {
          releasedHere = true;
          const rt = resolveBeatTime(bRel, cStart, words, bt);
          const foley = beatProp ? inferPropFoley(beatProp, lookupPropInfo(beatProp, cut, scenes, ep), { mode: 'place' }) : { clip: 'land', vol: 0.36 };
          spots.push({ atSec: +rt.toFixed(3), clip: foley.clip, vol: foley.vol, cutId, reason: 'beat_release' });
        }
        if (SIT_STAND_ACTIONS.has(bAct)) {
          spots.push({ atSec: +bt.toFixed(3), clip: 'chair_scrape', vol: 0.38, cutId, reason: `beat_posture:${bAct}` });
          beatSeated = bAct !== 'stand_up';
        } else if (SEATED_ACTIONS.has(bAct) && !beatSeated) {
          spots.push({ atSec: +bt.toFixed(3), clip: 'chair_scrape', vol: 0.36, cutId, reason: 'beat_sit' });
          beatSeated = true;
        } else if (STANDING_ACTIONS.has(bAct) && beatSeated) {
          spots.push({ atSec: +bt.toFixed(3), clip: 'chair_scrape', vol: 0.36, cutId, reason: 'beat_stand' });
          beatSeated = false;
        }
        if (HANDOVER_ACTIONS.has(bAct)) {
          spots.push({ atSec: +bt.toFixed(3), clip: 'catch', vol: 0.36, cutId, reason: 'beat_handover' });
        }
        if (hasAnyToken(tokenize(bAct), DOOR_TOKENS)) {
          const clip = /(slam|claque|bang)/.test(bAct) ? 'door_slam' : 'door_creak';
          spots.push({ atSec: +bt.toFixed(3), clip, vol: clip === 'door_slam' ? 0.44 : 0.40, cutId, reason: `beat_door:${bAct}` });
        }
        if (WALK_ACTIONS.has(bAct) || beat.walkTo !== undefined) {
          let t = Math.max(cStart, bt + 0.14);
          let n = 0;
          while (t < cEnd - 0.05 && n < 14) {
            spots.push({ atSec: +t.toFixed(3), clip: 'step', vol: 0.28, cutId, reason: 'beat_footstep' });
            t += 0.42;
            n++;
          }
        }
      }

      for (const fx of act.charFx || []) {
        if (!fx || typeof fx !== 'object') continue;
        const ft = resolveBeatTime(fx, cStart, words, Number.isFinite(Number(fx.startSec)) ? Number(fx.startSec) : cStart);
        const ftype = normText(fx.type || '');
        if (ftype === 'shock_excl') spots.push({ atSec: +ft.toFixed(3), clip: 'gasp', vol: 0.40, cutId, reason: 'charFx:shock_excl' });
        else if (ftype === 'sweat_drop') spots.push({ atSec: +ft.toFixed(3), clip: 'pop', vol: 0.34, cutId, reason: 'charFx:sweat_drop' });
        else if (ftype === 'sparkles') spots.push({ atSec: +ft.toFixed(3), clip: 'sparkle', vol: 0.36, cutId, reason: 'charFx:sparkles' });
        else if (ftype === 'anger_vein') spots.push({ atSec: +ft.toFixed(3), clip: 'crack', vol: 0.38, cutId, reason: 'charFx:anger_vein' });
      }

      if (aid) {
        currActorState.set(aid, { room, seated: beatSeated, holdPropId: releasedHere ? '' : beatProp, pos: act.pos, action, released: releasedHere });
      }
    }

    prevCut = cut;
    prevActorState = currActorState;
    prevPropHolders = currPropHolders;
  }

  return { spots, ambiences };
}

export function dedupeSfxEvents(explicitSfx = [], autoSpots = []) {
  const merged = [];
  for (const ex of explicitSfx || []) {
    if (!ex || typeof ex !== 'object' || !String(ex.clip || '').trim()) continue;
    merged.push({ ...ex, source: 'explicit' });
  }
  const sortedAuto = (autoSpots || [])
    .filter((sp) => sp && typeof sp === 'object' && String(sp.clip || '').trim())
    .slice()
    .sort((a, b) => (Number(a.atSec || 0) - Number(b.atSec || 0)) || (Number(b.vol ?? 0.3) - Number(a.vol ?? 0.3)));

  const acceptedAuto = [];
  for (const sp of sortedAuto) {
    const t = Number(sp.atSec || 0);
    const clip = String(sp.clip || '').trim().toLowerCase();
    if (
      merged.some((ex) => {
        const exClip = String(ex.clip || '').trim().toLowerCase();
        return Math.abs(t - Number(ex.atSec || 0)) < (exClip === clip ? 0.35 : 0.10);
      })
    ) {
      continue;
    }
    const sameCooldown = clip === 'step' ? 0.28 : 0.45;
    if (acceptedAuto.some((a) => String(a.clip || '').trim().toLowerCase() === clip && Math.abs(t - Number(a.atSec || 0)) < sameCooldown)) continue;
    if (acceptedAuto.some((a) => Math.abs(t - Number(a.atSec || 0)) < 0.06)) continue;
    acceptedAuto.push({ ...sp, source: 'auto' });
  }
  return [...merged, ...acceptedAuto].sort((a, b) => Number(a.atSec || 0) - Number(b.atSec || 0));
}

function isRiserOrBuildupClip(clipName) {
  const norm = normText(clipName);
  return RISER_CLIP_HINTS.some((hint) => norm.includes(hint));
}

export function auditAudioDensity(ep, { words = [], scenes = {}, mixReport = null } = {}) {
  if (mixReport?.audioQa && Array.isArray(mixReport.audioQa.issues)) {
    return mixReport.audioQa;
  }
  const cuts = (ep?.cuts || []).filter((c) => Number(c?.endSec || 0) - Number(c?.startSec || 0) > 0.05);
  const { spots: autoSpots, ambiences } = extractDerivedSfxEvents(ep, { words, scenes });
  const merged = dedupeSfxEvents(ep?.sfx || [], autoSpots);
  const audible = merged.filter((ev) => String(ev.clip || '').trim() && Number(ev.vol ?? 0.30) > 0.02);

  if (!cuts.length) {
    return {
      ok: true,
      totalCuts: 0,
      coveredCuts: 0,
      coverageRatio: 1,
      silentCuts: [],
      hasHookSound: false,
      reversalCuts: [],
      issues: [],
      ambienceCount: ambiences.length,
      spotCount: audible.length,
    };
  }

  const issues = [];
  const silentCuts = [];
  let coveredCuts = 0;

  for (let i = 0; i < cuts.length; i++) {
    const cut = cuts[i];
    const cStart = Number(cut.startSec || 0);
    const cEnd = Number(cut.endSec ?? cStart);
    const cid = String(cut.id || `C${String(i + 1).padStart(2, '0')}`);
    const isLast = i === cuts.length - 1;
    const hasSfx = audible.some((ev) => {
      const t = Number(ev.atSec || 0);
      return t >= cStart - 0.05 && (isLast ? t <= cEnd : t < cEnd);
    });
    if (hasSfx) coveredCuts++;
    else silentCuts.push(cid);
  }

  const totalCuts = cuts.length;
  const coverageRatio = coveredCuts / totalCuts;
  if (coverageRatio < MIN_AUDIO_COVERAGE) {
    const pct = +(coverageRatio * 100).toFixed(1);
    const sampleSilent = silentCuts.slice(0, 6).join(', ');
    issues.push({
      code: 'LOW_AUDIO_DENSITY',
      severity: 'warning',
      cutId: silentCuts[0] || null,
      silentCuts,
      measure: { coveredCuts, totalCuts, coveragePct: pct, minPct: Math.round(MIN_AUDIO_COVERAGE * 100) },
      detail: `Seulement ${coveredCuts}/${totalCuts} coupes (${pct}%) ont un SFX audible (minimum 50 %) ; coupes silencieuses : ${sampleSilent}`,
      hint: `Ajoute des bruitages narratifs ou transitions sur les coupes silencieuses (${sampleSilent}) via studio3d_set_sfx (ex. whoosh_fast, clink, paper_land, chair_scrape, boom_impact) pour dépasser 50 % de couverture.`,
    });
  }

  const firstStart = Number(cuts[0].startSec || 0);
  const hookEnd = firstStart + HOOK_WINDOW_SEC;
  const hasHookSound = audible.some((ev) => {
    const t = Number(ev.atSec || 0);
    return t >= firstStart - 0.05 && t <= hookEnd;
  });
  const firstEventSec = audible.length ? Math.min(...audible.map((ev) => Number(ev.atSec || 0))) : null;
  if (!hasHookSound) {
    const firstCid = String(cuts[0].id || 'C01');
    issues.push({
      code: 'NO_HOOK_SOUND',
      severity: 'warning',
      cutId: firstCid,
      measure: { firstEventSec: firstEventSec !== null ? +firstEventSec.toFixed(3) : null, hookWindowSec: HOOK_WINDOW_SEC },
      detail: `Aucun événement SFX dans la première seconde (0.0–${HOOK_WINDOW_SEC.toFixed(1)}s) sur ${firstCid}`,
      hint: `Ajoute un son d'accroche dès l'ouverture (atSec <= 0.8s sur ${firstCid}, ex. whoosh_fast, boom_impact, phone_notif, clink ou door_creak via studio3d_set_sfx) pour capter l'attention immédiatement.`,
    });
  }

  const epLighting = ep?.lighting || '';
  const reversalCuts = [];
  for (let i = 1; i < cuts.length; i++) {
    const [isRev, reason] = isReversalCut(cuts[i], cuts[i - 1], epLighting);
    if (isRev) reversalCuts.push({ cut: cuts[i], index: i, reason });
  }
  if (!reversalCuts.length && totalCuts >= 5) {
    let candidate = null;
    for (let i = Math.floor(totalCuts / 2); i < totalCuts; i++) {
      const c = cuts[i];
      const camC = normText(c.camera?.cam || '');
      const hasIntenseVfx = (c.vfx || []).some((v) => ['impact_flash', 'burst', 'camera_shake', 'dramatic_vignette'].includes(normText(typeof v === 'string' ? v : v?.type)));
      if (hasIntenseVfx || camC === 'close') {
        candidate = { cut: c, index: i, reason: 'late_climax' };
        break;
      }
    }
    if (!candidate) {
      const idx = Math.max(2, Math.round((totalCuts - 1) * 0.7));
      candidate = { cut: cuts[idx], index: idx, reason: 'episode_climax' };
    }
    reversalCuts.push(candidate);
  }

  for (const rev of reversalCuts) {
    const rc = rev.cut;
    const rcId = String(rc.id || `C${String(rev.index + 1).padStart(2, '0')}`);
    const tRev = Number(rc.startSec || 0);
    const winStart = Math.max(0, tRev - 2.6);
    const winEnd = tRev + 0.15;
    const hasRiser = audible.some((ev) => {
      const t = Number(ev.atSec || 0);
      return t >= winStart && t <= winEnd && isRiserOrBuildupClip(ev.clip);
    });
    if (!hasRiser) {
      const suggestedT = Math.max(0, tRev - 1.5).toFixed(2);
      issues.push({
        code: 'MISSING_REVERSAL_RISER',
        severity: 'warning',
        cutId: rcId,
        measure: { reversalCutId: rcId, reversalAtSec: +tRev.toFixed(3), windowStartSec: +winStart.toFixed(3), reason: rev.reason },
        detail: `Aucune montée sonore / riser avant le retournement ou temps fort ${rcId} (${tRev.toFixed(2)}s)`,
        hint: `Ajoute une montée sonore (ex. riser_tension ou whoosh_heavy vers ${suggestedT}s, juste avant ${rcId}) via studio3d_set_sfx pour annoncer le retournement.`,
      });
      break;
    }
  }

  return {
    ok: issues.length === 0,
    totalCuts,
    coveredCuts,
    coverageRatio: +coverageRatio.toFixed(3),
    silentCuts,
    hasHookSound,
    reversalCuts: reversalCuts.map((r) => String(r.cut.id || '')),
    issues,
    ambienceCount: ambiences.length,
    spotCount: audible.length,
  };
}
