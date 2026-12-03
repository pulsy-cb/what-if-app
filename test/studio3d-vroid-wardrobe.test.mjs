import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import {
  WARDROBE_RULES,
  STATIC_FALLBACK_CATALOG,
  colorFamily,
  hexToFamily,
  fetchWardrobeCatalog,
  resetWardrobeCache,
  buildWardrobeBrief,
  mapWishedOutfit,
  checkDistinction,
  checkEpisodeWardrobe,
  resolveTop,
  extractCastSubstitutions,
  checkDirectorWardrobeWishes,
  normalizeVroidRecipe,
  suggestDistinctHairSets,
} from '../studio-3d/src/vroid-wardrobe.mjs';
import { buildEpisodePin, writeDirectorDoc, auditEpisodePreRender } from '../studio-3d/src/workflow-2d-parity.mjs';
import { buildQaFixHint } from '../studio-3d/src/qa-hints.js';
import { studio3dTools } from '../dist/tools/studio3d.js';
import { validateSchema } from '../dist/tools/types.js';
import { SPECIALISTS } from '../dist/orchestrator/studio3d-crew.js';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const SERVER_PATH = new URL('../studio-3d/mcp/server.mjs', import.meta.url).pathname;

function makeTempWorkspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio3d-wardrobe-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const episodesDir = path.join(root, 'episodes-3d');
  const charsDir = path.join(root, 'characters');
  const epDir = path.join(episodesDir, 'ep_test');
  fs.mkdirSync(epDir, { recursive: true });
  fs.mkdirSync(charsDir, { recursive: true });
  return { root, episodesDir, charsDir, epDir };
}

test('fetchWardrobeCatalog: fetches from API, caches within TTL, refreshes on force, falls back cleanly', async () => {
  resetWardrobeCache();
  let calls = 0;
  const mockFetch = async (url) => {
    calls++;
    const cat = new URL(url).searchParams.get('category');
    if (cat === 'tops') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          items: [
            { id: 'top_hoodie_red', label: 'Sweat à capuche rouge', colors: ['rouge'] },
            { id: 'top_shirt_blue', label: 'Chemise bleu ciel', colors: ['bleu ciel'] },
          ],
        }),
      };
    }
    if (cat === 'bottoms') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ items: [{ id: 'bot_jean', label: 'Jean droit bleu marine', colors: ['bleu marine'] }] }),
      };
    }
    if (cat === 'onepiece' || cat === 'clothingSets') {
      return { ok: true, status: 200, json: async () => ({ items: [] }) };
    }
    // Optional category missing (404) should not break the whole fetch
    return { ok: false, status: 404, json: async () => ({}) };
  };

  const first = await fetchWardrobeCatalog({ apiUrl: 'http://mock-vroid:8787', fetchImpl: mockFetch, now: 1000, ttlMs: 60_000 });
  assert.equal(first.source, 'api');
  assert.equal(first.categories.tops.length, 2);
  assert.equal(first.categories.bottoms.length, 1);
  assert.deepEqual(first.categories.neck, []);
  const callsAfterFirst = calls;

  // Cache hit within TTL
  const cached = await fetchWardrobeCatalog({ apiUrl: 'http://mock-vroid:8787', fetchImpl: mockFetch, now: 15_000, ttlMs: 60_000 });
  assert.equal(cached, first);
  assert.equal(calls, callsAfterFirst, 'should reuse cached catalogue within TTL');

  // Force refresh hits API again
  const forced = await fetchWardrobeCatalog({ apiUrl: 'http://mock-vroid:8787', fetchImpl: mockFetch, now: 16_000, ttlMs: 60_000, force: true });
  assert.equal(forced.source, 'api');
  assert.ok(calls > callsAfterFirst, 'force=true should bypass cache');

  // Fallback when API is unreachable
  resetWardrobeCache();
  const down = await fetchWardrobeCatalog({
    apiUrl: 'http://mock-down:8787',
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
    now: 20_000,
  });
  assert.equal(down.source, 'fallback');
  assert.match(down.error, /ECONNREFUSED/);
  assert.ok(down.categories.tops.length >= 10);
});

test('buildWardrobeBrief: summarizes counts, colour families, sample labels and hard rules', () => {
  const catalog = {
    source: 'api',
    categories: {
      ...STATIC_FALLBACK_CATALOG,
      clothingSets: [{ id: 'set_1', label: 'Tenue de sport noire', colors: ['noir'] }],
    },
  };
  const brief = buildWardrobeBrief(catalog, { maxLabels: 6 });
  assert.equal(brief.source, 'api');
  assert.deepEqual(brief.rules, WARDROBE_RULES);
  assert.ok(brief.categories.tops.count >= 10);
  assert.ok(brief.categories.tops.examples.length <= 6);
  assert.ok(brief.categories.tops.colorFamilies.blue >= 1);
  assert.ok(brief.categories.clothingSets.count === 1);
  assert.match(brief.text, /catalogue :8787/);
  assert.match(brief.text, /Une seule couche/);
  assert.match(brief.text, /couleurs FIXES/);
  assert.match(brief.text, /face\.facialHair/);
  assert.match(brief.text, /clothingSets/);

  const fbBrief = buildWardrobeBrief({ source: 'fallback', categories: STATIC_FALLBACK_CATALOG });
  assert.match(fbBrief.text, /repli statique/);
});

test('mapWishedOutfit: handles cardigan, surchemise layering drop, unsupported patterns/beard, unavailable colour, exact matches', () => {
  const catalog = { source: 'fallback', categories: STATIC_FALLBACK_CATALOG };

  // 1. Cardigan + unavailable terracotta colour + jean
  const cardigan = mapWishedOutfit('cardigan terracotta, jean', catalog);
  assert.ok(cardigan.outfit.tops, 'picks a top substitute');
  assert.ok(cardigan.outfit.bottoms, 'picks jean');
  assert.ok(cardigan.substitutions.some((s) => /cardigan\/gilet indisponible/i.test(s)), cardigan.substitutions.join('\n'));
  assert.ok(cardigan.substitutions.some((s) => /terracotta.*indisponible/i.test(s)), cardigan.substitutions.join('\n'));

  // 2. Surchemise layering drop
  const layered = mapWishedOutfit('surchemise verte sur t-shirt blanc, pantalon noir', catalog);
  assert.ok(layered.outfit.tops);
  assert.ok(layered.outfit.bottoms);
  assert.deepEqual(layered.dropped, ['t-shirt blanc']);
  assert.ok(layered.substitutions.some((s) => /surchemise impossible/i.test(s)));
  assert.ok(layered.substitutions.some((s) => /t-shirt blanc.*ignoré.*une seule couche/i.test(s)));

  // 3. Unsupported patterns and beard
  const patterns = mapWishedOutfit('chemise à rayures bleu ciel avec barbe courte', catalog);
  assert.ok(patterns.substitutions.some((s) => /motif\/imprimé non reproductible/i.test(s)));
  assert.ok(patterns.substitutions.some((s) => /face\.facialHair/i.test(s)));

  // 4. Exact matches produce zero substitutions
  const exact1 = mapWishedOutfit('sweat à capuche rouge, jean bleu marine', catalog);
  assert.equal(exact1.picks[0].label, 'Sweat à capuche rouge');
  assert.equal(exact1.picks[1].label, 'Jean droit bleu marine foncé');
  assert.deepEqual(exact1.substitutions, []);
  assert.deepEqual(exact1.dropped, []);

  const exactPull = mapWishedOutfit('pull bleu', catalog);
  assert.match(exactPull.picks[0].label, /Pull bleu/i);
  assert.deepEqual(exactPull.substitutions, []);

  const exactBlazer = mapWishedOutfit('blazer bleu marine', catalog);
  assert.equal(exactBlazer.picks[0].label, 'Blazer scolaire bleu marine');
  assert.deepEqual(exactBlazer.substitutions, []);

  // 5. Onepiece drops second top layer
  const dress = mapWishedOutfit('robe longue bleue, veste noire', catalog);
  assert.ok(dress.outfit.onepiece);
  assert.equal(dress.outfit.tops, undefined);
  assert.deepEqual(dress.dropped, ['veste noire']);
});

test('colorFamily & hexToFamily classify colours accurately', () => {
  assert.equal(colorFamily('blanc'), 'light_neutral');
  assert.equal(colorFamily('gris clair'), 'light_neutral');
  assert.equal(colorFamily('gris foncé'), 'dark');
  assert.equal(colorFamily('bleu marine'), 'blue');
  assert.equal(colorFamily('terracotta'), 'orange');
  assert.equal(hexToFamily('#F5EFE6'), 'light_neutral');
  assert.equal(hexToFamily('#1E1E22'), 'dark');
  assert.equal(hexToFamily('#3A62B0'), 'blue');
  assert.equal(hexToFamily('#C0392B'), 'red');
});

test('checkDistinction: flags same-family cast collisions and wall-colour collisions with actionable hints', () => {
  // Same-family cast collision + wall collision
  const clash = checkDistinction(
    [
      { id: 'pere', topFamily: 'light_neutral', topLabel: 'Chemise blanche', rooms: ['salon'] },
      { id: 'mere', topFamily: 'light_neutral', topLabel: 'Pull beige', rooms: ['salon'] },
      { id: 'fils', topFamily: 'blue', topLabel: 'Sweat à capuche bleu', rooms: ['chambre'] },
    ],
    { salon: '#F5EFE6', chambre: '#3B5998' },
  );
  assert.ok(clash.some((w) => w.includes('Hauts trop proches (light_neutral)') && w.includes('pere') && w.includes('mere') && w.includes('studio3d_create_character_variant')));
  assert.ok(clash.some((w) => w.includes('pere') && w.includes('salon') && w.includes('#F5EFE6') && w.includes('wallColor')));
  assert.ok(clash.some((w) => w.includes('fils') && w.includes('chambre') && w.includes('#3B5998')));

  // allowSharedUniform suppresses cast-vs-cast collision, keeps wall collision
  const uniform = checkDistinction(
    [
      { id: 'eleve_a', topFamily: 'light_neutral', topLabel: 'Chemise blanche', rooms: ['classe'] },
      { id: 'eleve_b', topFamily: 'light_neutral', topLabel: 'Chemise blanche', rooms: ['classe'] },
    ],
    { classe: '#F2ECE1' },
    { allowSharedUniform: true },
  );
  assert.equal(uniform.some((w) => w.includes('Hauts trop proches')), false);
  assert.equal(uniform.length, 2, 'still warns both characters blend into light_neutral classroom wall');

  // Clean contrasting cast -> 0 warnings
  const clean = checkDistinction(
    [
      { id: 'pere', topFamily: 'blue', topLabel: 'Chemise bleu ciel', rooms: ['salon'] },
      { id: 'mere', topFamily: 'red', topLabel: 'Sweat à capuche rouge', rooms: ['salon'] },
      { id: 'fils', topFamily: 'dark', topLabel: 'T-shirt basique noir', rooms: ['salon'] },
    ],
    { salon: '#F5EFE6' },
  );
  assert.deepEqual(clean, []);
});

test('checkEpisodeWardrobe, resolveTop, buildEpisodePin & auditEpisodePreRender wire wardrobe QA and substitutions', (t) => {
  const { charsDir, epDir } = makeTempWorkspace(t);
  const catalog = { source: 'fallback', categories: STATIC_FALLBACK_CATALOG };
  const whiteShirtId = STATIC_FALLBACK_CATALOG.tops.find((x) => /Chemise blanche/i.test(x.label)).id;
  const beigePullId = STATIC_FALLBACK_CATALOG.tops.find((x) => /Pull beige/i.test(x.label)).id;

  fs.writeFileSync(path.join(charsDir, 'catalog.json'), JSON.stringify({
    characters: [
      { id: 'pere', file: 'pere.vrm', recipe: { outfit: { tops: whiteShirtId } }, substitutions: ['cardigan beige -> Chemise blanche (cardigan indisponible)'] },
      { id: 'mere', file: 'mere.vrm', resolvedState: { outfit: { activeSlots: { tops: beigePullId } } } },
    ],
  }));
  fs.writeFileSync(path.join(epDir, 'scenes_compiled.json'), JSON.stringify({
    salon: { size: [5, 4], shell: { type: 'interior', wallColor: '#F3EDE2' }, items: [] },
  }));
  fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([
    { w: 'Bonjour', s: 0, e: 0.5 }, { w: 'tout', s: 0.6, e: 1.0 },
  ]));
  const ep = {
    slug: 'ep_test',
    durationSec: 2,
    cast: [
      { id: 'pere', label: 'Père', vrmFile: 'pere.vrm' },
      { id: 'mere', label: 'Mère', vrmFile: 'mere.vrm', substitutions: ['gilet crème -> Pull beige (gilet indisponible)'] },
    ],
    cuts: [
      { id: 'C01', startSec: 0, endSec: 2, room: 'salon', actors: [{ id: 'pere', pos: [0, 0, 0] }, { id: 'mere', pos: [1, 0, 0] }], camera: { cam: 'close', on: 'pere', move: 'push' } },
    ],
  };
  fs.writeFileSync(path.join(epDir, 'episode_meta.json'), JSON.stringify({ slug: 'ep_test', cast: ep.cast }));
  fs.writeFileSync(path.join(epDir, 'episode_3d.json'), JSON.stringify(ep));

  const res = checkEpisodeWardrobe(epDir, { charsDir, catalog });
  assert.equal(res.cast.length, 2);
  assert.equal(res.cast[0].topFamily, 'light_neutral');
  assert.deepEqual(res.cast[0].substitutions, ['cardigan beige -> Chemise blanche (cardigan indisponible)']);
  assert.deepEqual(res.cast[1].substitutions, ['gilet crème -> Pull beige (gilet indisponible)']);
  assert.ok(res.warnings.length >= 2, 'detects both cast clash and wall clash');

  // resolveTop falls back to colour word in raw id when API catalog is unavailable
  const offlineTop = resolveTop({ resolvedState: { outfit: { activeSlots: { tops: 'top_hoodie_red' } } } }, { source: 'fallback', categories: { tops: [] } });
  assert.equal(offlineTop.family, 'red');

  // buildEpisodePin exposes cast substitutions, roomsSummary.wallColor, and wardrobeWarnings
  const pin = buildEpisodePin(epDir, { charsDir, catalog });
  assert.equal(pin.roomsSummary.salon.wallColor, '#F3EDE2');
  assert.deepEqual(pin.cast[0].substitutions, ['cardigan beige -> Chemise blanche (cardigan indisponible)']);
  assert.deepEqual(pin.cast[1].substitutions, ['gilet crème -> Pull beige (gilet indisponible)']);
  assert.ok(pin.wardrobeWarnings?.length >= 2);

  // auditEpisodePreRender includes non-blocking WARDROBE_CONTRAST warnings
  const audit = auditEpisodePreRender(ep, { salon: { items: [] } }, null, [], { epDir, charsDir, catalog });
  assert.equal(audit.ok, true, 'wardrobe warnings stay non-blocking');
  assert.ok(audit.warnings.some((w) => w.startsWith('WARDROBE_CONTRAST:')));

  // qa-hints recognizes WARDROBE_CONTRAST
  const hint = buildQaFixHint('WARDROBE_CONTRAST: pere blends into salon');
  assert.ok(hint && hint.code === 'WARDROBE_CONTRAST' && hint.hint.includes('studio3d_wardrobe_brief'));
});

test('extractCastSubstitutions & writeDirectorDoc wardrobe checks', (t) => {
  const { epDir } = makeTempWorkspace(t);
  assert.deepEqual(
    extractCastSubstitutions(
      { substitutions: ['a -> b', 'a -> b'], wardrobeNotes: 'c -> d' },
      { outfitSubstitutions: ['e -> f'] },
    ),
    ['a -> b', 'c -> d', 'e -> f'],
  );

  const riskyDir = '# Direction\nLe père porte un cardigan terracotta sur une chemise à rayures bleues. ' + 'x'.repeat(200);
  const r1 = writeDirectorDoc(epDir, riskyDir);
  assert.equal(r1.ok, true);
  assert.equal(r1.wardrobeWarnings.length, 2);

  const cleanDir = '# Direction\nLe père porte un sweat à capuche bleu et un pantalon noir. La mère porte une robe longue rouge. ' + 'x'.repeat(200);
  const r2 = writeDirectorDoc(epDir, cleanDir);
  assert.equal(r2.ok, true);
  assert.equal(r2.wardrobeWarnings, undefined);
  assert.deepEqual(checkDirectorWardrobeWishes(cleanDir), []);
});

test('wiring: tool registration, schemas, crew briefs, and review prompt', () => {
  // 1. studio3d_wardrobe_brief in orchestrator tools and MCP server
  const briefTool = studio3dTools.find((t) => t.name === 'studio3d_wardrobe_brief');
  assert.ok(briefTool, 'studio3d_wardrobe_brief registered in studio3dTools');
  assert.equal(briefTool.mutating, false);
  assert.deepEqual(validateSchema(briefTool.schema, { wish: 'cardigan terracotta' }), []);
  assert.ok(validateSchema(briefTool.schema, { unknownField: 1 }).length > 0);

  // 2. create_character & create_character_variant accept substitutions/wardrobeNotes
  const createTool = studio3dTools.find((t) => t.name === 'studio3d_create_character');
  const variantTool = studio3dTools.find((t) => t.name === 'studio3d_create_character_variant');
  assert.deepEqual(
    validateSchema(createTool.schema, { id: 'pere', recipe: {}, substitutions: ['cardigan -> sweat'], wardrobeNotes: 'adapté' }),
    [],
  );
  assert.deepEqual(
    validateSchema(variantTool.schema, { baseId: 'pere', variantId: 'pere_v2', patch: {}, substitutions: ['gilet -> pull'] }),
    [],
  );

  // 3. Crew tool whitelists and prompts
  assert.ok(SPECIALISTS.showrunner.allowedTools.includes('studio3d_wardrobe_brief'), 'showrunner has wardrobe brief');
  assert.ok(SPECIALISTS.casting.allowedTools.includes('studio3d_wardrobe_brief'), 'casting has wardrobe brief');
  assert.match(SPECIALISTS.showrunner.systemPrompt, /studio3d_wardrobe_brief/);
  assert.match(SPECIALISTS.showrunner.systemPrompt, /UNE SEULE couche/i);
  assert.match(SPECIALISTS.casting.systemPrompt, /studio3d_wardrobe_brief/);
  assert.match(SPECIALISTS.casting.systemPrompt, /substitutions/);
  assert.match(SPECIALISTS.supervisor.systemPrompt, /substitutions/);
  assert.match(SPECIALISTS.supervisor.systemPrompt, /catalogue VRoid/i);

  // 4. MCP server wiring & Vision review prompt honours cast substitutions
  const mcpSrc = read('../studio-3d/mcp/server.mjs');
  assert.ok(mcpSrc.includes("name: 'studio3d_wardrobe_brief'"));
  assert.match(mcpSrc, /visionContext\.cast\[\]\.substitutions/);
  assert.match(mcpSrc, /WARDROBE_CONTRAST:/);
});

test('MCP stdio integration: studio3d_wardrobe_brief + studio3d_update_cast substitutions + studio3d_episode_pin', async (t) => {
  const { episodesDir, charsDir, epDir } = makeTempWorkspace(t);
  const whiteShirtId = STATIC_FALLBACK_CATALOG.tops.find((x) => /Chemise blanche/i.test(x.label)).id;
  const beigePullId = STATIC_FALLBACK_CATALOG.tops.find((x) => /Pull beige/i.test(x.label)).id;
  fs.writeFileSync(path.join(charsDir, 'pere.vrm'), 'vrm');
  fs.writeFileSync(path.join(charsDir, 'mere.vrm'), 'vrm');
  fs.writeFileSync(path.join(charsDir, 'catalog.json'), JSON.stringify({
    characters: [
      { id: 'pere', file: 'pere.vrm', recipe: { outfit: { tops: whiteShirtId } } },
      { id: 'mere', file: 'mere.vrm', recipe: { outfit: { tops: beigePullId } } },
    ],
  }));
  fs.writeFileSync(path.join(epDir, 'scenes_compiled.json'), JSON.stringify({
    salon: { size: [5, 4], shell: { type: 'interior', wallColor: '#F5EFE6' }, items: [] },
  }));
  fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([{ w: 'Test', s: 0, e: 0.5 }]));

  const child = spawn('node', [SERVER_PATH], {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env,
      STUDIO3D_EPISODES_DIR: episodesDir,
      STUDIO3D_CHARS_DIR: charsDir,
      VROID_STUDIO_URL: 'http://127.0.0.1:1', // immediate fallback
    },
  });
  t.after(() => { try { child.kill(); } catch {} });

  let buf = '';
  const pending = new Map();
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buf += chunk;
    let idx;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id && pending.has(msg.id)) {
        const { resolve } = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });

  let nextId = 1;
  const rpc = (method, params) => new Promise((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => reject(new Error(`timeout on ${method}`)), 10_000);
    pending.set(id, { resolve: (m) => { clearTimeout(timer); resolve(m); } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1.0' } });

  const briefRes = await rpc('tools/call', {
    name: 'studio3d_wardrobe_brief',
    arguments: { wish: 'cardigan terracotta sur t-shirt blanc, jean' },
  });
  assert.equal(briefRes.result.isError, false);
  const briefData = JSON.parse(briefRes.result.content[0].text);
  assert.equal(briefData.ok, true);
  assert.equal(briefData.source, 'fallback');
  assert.ok(briefData.mapped.outfit.tops);
  assert.deepEqual(briefData.mapped.dropped, ['t-shirt blanc']);
  assert.ok(briefData.mapped.substitutions.length >= 2);

  const castRes = await rpc('tools/call', {
    name: 'studio3d_update_cast',
    arguments: {
      slug: 'ep_test',
      cast: [
        { id: 'pere', label: 'Père', vrmFile: 'pere.vrm', substitutions: ['cardigan terracotta -> Chemise blanche (cardigan indisponible)'] },
        { id: 'mere', label: 'Mère', vrmFile: 'mere.vrm', wardrobeNotes: 'gilet crème -> Pull beige' },
      ],
    },
  });
  assert.equal(castRes.result.isError, false);
  const castData = JSON.parse(castRes.result.content[0].text);
  assert.equal(castData.ok, true);
  assert.deepEqual(castData.cast[0].substitutions, ['cardigan terracotta -> Chemise blanche (cardigan indisponible)']);
  assert.deepEqual(castData.cast[1].substitutions, ['gilet crème -> Pull beige']);
  assert.ok(castData.wardrobeWarnings?.length >= 2, 'update_cast emits wardrobe distinction warnings');

  const pinRes = await rpc('tools/call', { name: 'studio3d_episode_pin', arguments: { slug: 'ep_test' } });
  const pinData = JSON.parse(pinRes.result.content[0].text);
  assert.equal(pinData.ok, true);
  assert.deepEqual(pinData.cast[0].substitutions, ['cardigan terracotta -> Chemise blanche (cardigan indisponible)']);
  assert.equal(pinData.roomsSummary.salon.wallColor, '#F5EFE6');
  assert.ok(pinData.wardrobeWarnings?.length >= 2);
});

test('normalizeVroidRecipe rewrites hair/face/outfit aliases so :8787 never silently falls back to default hair', () => {
  const { recipe: r1, normalized: n1 } = normalizeVroidRecipe({
    gender: 'male',
    hair: { hairSetId: 'hairset-n00-014', color: '#332211' },
    face: { faceSetId: 'faceset-n00-003' },
    outfit: { top: 'top-red', bottom: 'bot-jeans', shoe: 'shoe-01', set: 'set-01' },
  });
  assert.equal(r1.hair.hairSet, 'hairset-n00-014');
  assert.equal(r1.hair.hairSetId, undefined);
  assert.equal(r1.hair.color, '#332211');
  assert.equal(r1.face.faceSet, 'faceset-n00-003');
  assert.equal(r1.face.faceSetId, undefined);
  assert.equal(r1.outfit.tops, 'top-red');
  assert.equal(r1.outfit.bottoms, 'bot-jeans');
  assert.equal(r1.outfit.shoes, 'shoe-01');
  assert.equal(r1.outfit.clothingSet, 'set-01');
  assert.ok(n1.includes('hair.hairSetId -> hair.hairSet'));

  const { recipe: r2 } = normalizeVroidRecipe({ gender: 'male', hair: { set: 'hairset-n00-030' } });
  assert.equal(r2.hair.hairSet, 'hairset-n00-030');
  assert.equal(r2.hair.set, undefined);

  const { recipe: r3 } = normalizeVroidRecipe({ gender: 'male', hair: 'hairset-n00-017' });
  assert.deepEqual(r3.hair, { hairSet: 'hairset-n00-017' });

  // Preserves explicit hairSet when both canonical and stale alias are present
  const { recipe: r4 } = normalizeVroidRecipe({ gender: 'male', hair: { hairSet: 'hairset-n00-020', hairSetId: 'hairset-n00-014' } });
  assert.equal(r4.hair.hairSet, 'hairset-n00-020');
  assert.equal(r4.hair.hairSetId, undefined);
});

test('male hairstyle variety: wardrobe brief lists male+unisex hairSets and checkDistinction flags duplicate male hair', () => {
  const brief = buildWardrobeBrief({ source: 'fallback', categories: STATIC_FALLBACK_CATALOG });
  assert.match(brief.text, /hairSets hommes/);
  assert.match(brief.text, /hairset-n00-014/);
  assert.match(brief.text, /hairset-n00-020/);
  assert.match(brief.text, /recipe\.hair\.hairSet/);

  const warnings = checkDistinction([
    { id: 'pere', gender: 'male', hairSet: 'hairset-n00-002', topFamily: 'blue', topLabel: 'Sweat bleu' },
    { id: 'mathis', gender: 'male', hairSet: 'hairset-n00-002', topFamily: 'red', topLabel: 'T-shirt rouge' },
  ], { salon: '#E8E0D0' });
  assert.ok(warnings.some((w) => w.includes('Coiffure identique (hairset-n00-002)') && w.includes('hairSet')));

  const distinct = checkDistinction([
    { id: 'pere', gender: 'male', hairSet: 'hairset-n00-017', topFamily: 'blue', topLabel: 'Sweat bleu' },
    { id: 'mathis', gender: 'male', hairSet: 'hairset-n00-030', topFamily: 'red', topLabel: 'T-shirt rouge' },
  ], { salon: '#E8E0D0' });
  assert.deepEqual(distinct, []);

  const suggestions = suggestDistinctHairSets(['hairset-n00-002', 'hairset-n00-014'], 'male');
  assert.ok(suggestions.length >= 4);
  assert.ok(suggestions.every((s) => !s.startsWith('hairset-n00-002') && !s.startsWith('hairset-n00-014') && !s.startsWith('hairset-n00-032')));
});

test('docker-compose forwards POLY_PIZZA_API_KEY to the studio service', () => {
  const compose = fs.readFileSync(new URL('../docker-compose.yml', import.meta.url), 'utf8');
  const studioBlock = compose.split(/^\s*studio-3d:/m)[0];
  assert.match(studioBlock, /POLY_PIZZA_API_KEY:\s*\$\{POLY_PIZZA_API_KEY:-\}/);
});
