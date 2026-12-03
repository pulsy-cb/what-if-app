import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  classifyReviewFeedback,
  classifyReviewSpecialists,
  classifyUserIntent3D,
  inspectEpisode3DState,
  runSpecialist,
  runStudio3DCrew,
  SPECIALISTS,
} from '../dist/orchestrator/studio3d-crew.js';
import { validateEpisodeTimeline } from '../studio-3d/validate-episode.mjs';
import { auditEpisodePreRender } from '../studio-3d/src/workflow-2d-parity.mjs';
import { ToolRegistry } from '../dist/tools/index.js';

function makeMockDb() {
  const messages = [];
  let nextId = 1;
  return {
    messages,
    getThread: (id) => ({ id, project_id: 'proj1', title: 'Test 3D' }),
    getProject: (id) => ({ id, root: '/tmp/mock-proj' }),
    listMessages: () => messages,
    addMessage: (threadId, role, content, payload) => {
      const id = nextId++;
      messages.push({ id, thread_id: threadId, role, content, payload: payload ? JSON.stringify(payload) : null });
      return id;
    },
    addRunDuration: () => {},
    projectTiming: () => ({ totalMs: 0 }),
  };
}

function makeMockBus() {
  const events = [];
  return {
    events,
    emit: (threadId, type, data) => events.push({ threadId, type, data }),
  };
}

function makeCtx(tmpData, projRoot) {
  return {
    projectId: 'proj1',
    projectRoot: projRoot,
    dataRoot: tmpData,
    skillDir: null,
    log: () => {},
    signal: new AbortController().signal,
  };
}

function setupTempEnv() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'crew3d-'));
  const dataRoot = path.join(root, 'data');
  const projRoot = path.join(root, 'proj');
  fs.mkdirSync(path.join(dataRoot, 'episodes-3d'), { recursive: true });
  fs.mkdirSync(path.join(dataRoot, 'characters'), { recursive: true });
  fs.mkdirSync(path.join(dataRoot, '.reviews-3d'), { recursive: true });
  fs.mkdirSync(path.join(projRoot, 'out', '3d'), { recursive: true });
  return { root, dataRoot, projRoot };
}

test('Crew 3D: happy path runs all 6 specialists with strict tool isolation and renders video', async () => {
  const { root, dataRoot, projRoot } = setupTempEnv();
  const prevEp = process.env.STUDIO3D_EPISODES_DIR;
  const prevRev = process.env.STUDIO3D_REVIEWS_DIR;
  process.env.STUDIO3D_EPISODES_DIR = path.join(dataRoot, 'episodes-3d');
  process.env.STUDIO3D_REVIEWS_DIR = path.join(dataRoot, '.reviews-3d');

  try {
    const slug = 'test_ep';
    const epDir = path.join(dataRoot, 'episodes-3d', slug);
    const pngStub = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

    const advertisedToolsByCall = [];
    const calledTools = [];
    let reviewCount = 0;

    const makeStubTool = (name, mutating = true) => ({
      name,
      description: name,
      schema: { type: 'object', properties: {}, additionalProperties: true },
      policy: 'auto',
      mutating,
      run: async (args) => {
        calledTools.push(name);
        if (name === 'studio3d_create_episode') {
          fs.mkdirSync(path.join(epDir, 'out'), { recursive: true });
          fs.writeFileSync(path.join(epDir, 'audio.wav'), 'wav');
          fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([{ w: 'Test', s: 0, e: 0.5 }]));
          return { ok: true, summary: JSON.stringify({ ok: true, slug }) };
        }
        if (name === 'studio3d_plan_shots') {
          fs.writeFileSync(path.join(epDir, 'plan.json'), JSON.stringify({ shots: [{ id: 'C01' }] }));
          return { ok: true, summary: 'ok' };
        }
        if (name === 'studio3d_write_director') {
          fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), '# Direction\n' + 'x'.repeat(220));
          return { ok: true, summary: 'ok' };
        }
        if (name === 'studio3d_stage_shots') {
          fs.writeFileSync(path.join(epDir, 'staging_cards.json'), JSON.stringify({ cards: [{ id: 'C01' }] }));
          return { ok: true, summary: 'ok' };
        }
        if (name === 'studio3d_create_character') {
          fs.writeFileSync(path.join(dataRoot, 'characters', 'pere.vrm'), 'vrm');
          fs.writeFileSync(path.join(projRoot, 'out', '3d', 'pere_full.png'), pngStub);
          return {
            ok: true,
            summary: 'ok',
            artifacts: [{ kind: 'image', path: 'out/3d/pere_full.png', mime: 'image/png' }],
          };
        }
        if (name === 'studio3d_update_cast') {
          fs.writeFileSync(path.join(epDir, 'episode_meta.json'), JSON.stringify({ slug, cast: [{ id: 'pere', vrmFile: 'pere.vrm' }] }));
          return { ok: true, summary: 'ok' };
        }
        if (name === 'studio3d_compile_rooms') {
          fs.writeFileSync(path.join(epDir, 'scenes_compiled.json'), JSON.stringify({ bedroom: { items: [] } }));
          return { ok: true, summary: 'ok' };
        }
        if (name === 'studio3d_edit_shot') {
          fs.writeFileSync(
            path.join(epDir, 'episode_3d.json'),
            JSON.stringify({ slug, cast: [{ id: 'pere', vrmFile: 'pere.vrm' }], cuts: [{ id: 'C01', actors: [{ id: 'pere' }] }] }),
          );
          return { ok: true, summary: 'ok' };
        }
        if (name === 'studio3d_render_board') {
          fs.writeFileSync(path.join(epDir, 'out', 'board.png'), pngStub);
          fs.writeFileSync(path.join(projRoot, 'out', '3d', 'board.png'), pngStub);
          return {
            ok: true,
            summary: 'ok',
            artifacts: [{ kind: 'image', path: 'out/3d/board.png', mime: 'image/png' }],
          };
        }
        if (name === 'studio3d_set_sfx') {
          const meta = JSON.parse(fs.readFileSync(path.join(epDir, 'episode_meta.json'), 'utf8'));
          meta.sfx = [{ clip: 'pop', atSec: 0.1 }, { clip: 'step', atSec: 0.5 }];
          fs.writeFileSync(path.join(epDir, 'episode_meta.json'), JSON.stringify(meta));
          return { ok: true, summary: 'ok' };
        }
        if (name === 'studio3d_request_review') {
          reviewCount++;
          fs.writeFileSync(path.join(dataRoot, '.reviews-3d', `${slug}.verdict.json`), JSON.stringify({ pass: true, blocking: [], warnings: [] }));
          return { ok: true, summary: '{"pass":true}' };
        }
        if (name === 'studio3d_render_video') {
          fs.writeFileSync(path.join(epDir, 'out', `${slug}-final.mp4`), 'mp4');
          return { ok: true, summary: '{"ok":true}' };
        }
        return { ok: true, summary: 'ok' };
      },
    });

    const allToolNames = new Set(Object.values(SPECIALISTS).flatMap((s) => s.allowedTools));
    const registry = new ToolRegistry([...allToolNames].map((n) => makeStubTool(n)));

    const provider = {
      id: 'mock',
      label: 'Mock',
      model: 'mock-1',
      chat: async ({ messages, tools }) => {
        const sys = messages[0].content;
        const toolNames = tools.map((t) => t.function.name);
        advertisedToolsByCall.push({ sys: sys.slice(0, 40), toolNames });

        const last = messages[messages.length - 1];
        if (sys.includes('SHOWRUNNER')) {
          if (last.role === 'user' && !calledTools.includes('studio3d_create_episode')) {
            return {
              text: '',
              toolCalls: [
                { id: 'c1', name: 'studio3d_create_episode', args: { slug } },
                { id: 'c2', name: 'studio3d_plan_shots', args: { slug } },
                { id: 'c3', name: 'studio3d_write_director', args: { slug } },
                { id: 'c4', name: 'studio3d_stage_shots', args: { slug } },
              ],
            };
          }
          return { text: '[CAST] pere adulte\n[SFX] pop', toolCalls: [] };
        }
        if (sys.includes('DIRECTEUR CASTING')) {
          if (!calledTools.includes('studio3d_create_character')) {
            return { text: '', toolCalls: [{ id: 'c5', name: 'studio3d_create_character', args: { id: 'pere', recipe: {} } }] };
          }
          if (!calledTools.includes('studio3d_update_cast')) {
            assert.ok(last.images?.length === 1, 'Casting must receive preview image in user message');
            return { text: '', toolCalls: [{ id: 'c6', name: 'studio3d_update_cast', args: { slug, cast: [] } }] };
          }
          return { text: 'Cast OK', toolCalls: [] };
        }
        if (sys.includes('CHEF DÉCORATEUR')) {
          if (!calledTools.includes('studio3d_compile_rooms')) {
            return { text: '', toolCalls: [{ id: 'c7', name: 'studio3d_compile_rooms', args: { slug } }] };
          }
          return { text: 'Rooms OK', toolCalls: [] };
        }
        if (sys.includes('CHEF OPÉRATEUR')) {
          if (!calledTools.includes('studio3d_edit_shot')) {
            return {
              text: '',
              toolCalls: [
                { id: 'c8', name: 'studio3d_edit_shot', args: { slug, id: 'C01', cut: {} } },
                { id: 'c9', name: 'studio3d_render_board', args: { slug } },
              ],
            };
          }
          return { text: 'Board OK', toolCalls: [] };
        }
        if (sys.includes('SOUND DESIGNER')) {
          if (!calledTools.includes('studio3d_set_sfx')) {
            return { text: '', toolCalls: [{ id: 'c10', name: 'studio3d_set_sfx', args: { slug, sfx: [] } }] };
          }
          return { text: 'SFX OK', toolCalls: [] };
        }
        return { text: 'Done', toolCalls: [] };
      },
    };

    const db = makeMockDb();
    db.addMessage('t1', 'user', 'Crée une vidéo 3D test_ep');
    const bus = makeMockBus();
    const ctx = makeCtx(dataRoot, projRoot);
    let finished = false;

    const handled = await runStudio3DCrew({
      deps: { db, bus, config: { maxSteps: 50, contextChars: 120000, reviewMaxRounds: 3 }, registry, approvals: {}, provider: () => provider },
      threadId: 't1',
      ctx,
      provider,
      signal: ctx.signal,
      finishTurn: () => { finished = true; },
    });

    assert.equal(handled, true);
    assert.equal(finished, true);
    assert.equal(reviewCount, 1);
    assert.ok(calledTools.includes('studio3d_render_video'));
    assert.ok(fs.existsSync(path.join(epDir, 'out', `${slug}-final.mp4`)));

    // Verify strict tool whitelisting per specialist
    for (const entry of advertisedToolsByCall) {
      if (entry.sys.includes('SOUND DESIGNER')) {
        assert.deepEqual(entry.toolNames.sort(), ['studio3d_episode_pin', 'studio3d_list_sfx', 'studio3d_set_sfx', 'studio3d_shot_words']);
      }
      if (entry.sys.includes('DIRECTEUR CASTING')) {
        assert.ok(!entry.toolNames.includes('studio3d_render_video'));
        assert.ok(!entry.toolNames.includes('studio3d_edit_shot'));
      }
    }
  } finally {
    if (prevEp === undefined) delete process.env.STUDIO3D_EPISODES_DIR;
    else process.env.STUDIO3D_EPISODES_DIR = prevEp;
    if (prevRev === undefined) delete process.env.STUDIO3D_REVIEWS_DIR;
    else process.env.STUDIO3D_REVIEWS_DIR = prevRev;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Crew 3D: rejection routing wakes casting on CLONED_OUTFIT and stops at maxRounds without deadlock', async () => {
  const { root, dataRoot, projRoot } = setupTempEnv();
  const prevEp = process.env.STUDIO3D_EPISODES_DIR;
  const prevRev = process.env.STUDIO3D_REVIEWS_DIR;
  process.env.STUDIO3D_EPISODES_DIR = path.join(dataRoot, 'episodes-3d');
  process.env.STUDIO3D_REVIEWS_DIR = path.join(dataRoot, '.reviews-3d');

  try {
    const slug = 'route_ep';
    const epDir = path.join(dataRoot, 'episodes-3d', slug);
    fs.mkdirSync(path.join(epDir, 'out'), { recursive: true });
    fs.writeFileSync(path.join(epDir, 'audio.wav'), 'wav');
    fs.writeFileSync(path.join(epDir, 'words.json'), JSON.stringify([{ w: 'Test', s: 0, e: 0.5 }]));
    fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), '# Dir\n' + 'a'.repeat(220));
    fs.writeFileSync(path.join(epDir, 'plan.json'), '{}');
    fs.writeFileSync(path.join(epDir, 'staging_cards.json'), JSON.stringify({ cards: [{ id: 'C01' }] }));
    fs.writeFileSync(path.join(dataRoot, 'characters', 'p.vrm'), 'vrm');
    fs.writeFileSync(path.join(epDir, 'episode_meta.json'), JSON.stringify({ slug, cast: [{ id: 'p', vrmFile: 'p.vrm' }], sfx: [{ clip: 'a', atSec: 0 }, { clip: 'b', atSec: 1 }] }));
    fs.writeFileSync(path.join(epDir, 'scenes_compiled.json'), '{}');
    fs.writeFileSync(path.join(epDir, 'episode_3d.json'), JSON.stringify({ slug, cast: [{ id: 'p', vrmFile: 'p.vrm' }], cuts: [{ id: 'C01', actors: [{ id: 'p' }] }] }));
    fs.writeFileSync(path.join(epDir, 'out', 'board.png'), 'png');

    const wokenSpecialists = [];
    const registry = new ToolRegistry([
      {
        name: 'studio3d_request_review',
        description: 'rev',
        schema: { type: 'object', properties: {} },
        policy: 'auto',
        mutating: false,
        run: async () => {
          fs.writeFileSync(
            path.join(dataRoot, '.reviews-3d', `${slug}.verdict.json`),
            JSON.stringify({ pass: false, blocking: ['CLONED_OUTFIT: pere_stream wears sailor uniform'] }),
          );
          return { ok: true, summary: 'rejected' };
        },
      },
      {
        name: 'studio3d_render_board',
        description: 'board',
        schema: { type: 'object', properties: {} },
        policy: 'auto',
        mutating: true,
        run: async () => ({ ok: true, summary: 'ok' }),
      },
    ]);

    const provider = {
      id: 'mock',
      label: 'Mock',
      model: 'mock-1',
      chat: async ({ messages }) => {
        wokenSpecialists.push(messages[0].content.slice(0, 35));
        return { text: 'Tentative correction', toolCalls: [] };
      },
    };

    const db = makeMockDb();
    db.addMessage('t2', 'user', 'Crée route_ep', { toolCalls: [{ id: 'x', name: 'studio3d_render_board', args: { slug } }] });
    const bus = makeMockBus();
    const ctx = makeCtx(dataRoot, projRoot);
    let limitReachedFlag = false;

    const handled = await runStudio3DCrew({
      deps: { db, bus, config: { maxSteps: 50, contextChars: 120000, reviewMaxRounds: 2 }, registry, approvals: {}, provider: () => provider },
      threadId: 't2',
      ctx,
      provider,
      signal: ctx.signal,
      finishTurn: (_s, _a, lr) => { limitReachedFlag = Boolean(lr); },
    });

    assert.equal(handled, true);
    assert.equal(limitReachedFlag, true);
    assert.equal(wokenSpecialists.length, 1);
    assert.ok(wokenSpecialists[0].includes('DIRECTEUR CASTING'));
  } finally {
    if (prevEp === undefined) delete process.env.STUDIO3D_EPISODES_DIR;
    else process.env.STUDIO3D_EPISODES_DIR = prevEp;
    if (prevRev === undefined) delete process.env.STUDIO3D_REVIEWS_DIR;
    else process.env.STUDIO3D_REVIEWS_DIR = prevRev;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Crew 3D: loop breaker stops after 3 identical tool failures and pure question returns false', async () => {
  const { root, dataRoot, projRoot } = setupTempEnv();
  try {
    const registry = new ToolRegistry([
      {
        name: 'studio3d_set_sfx',
        description: 'sfx',
        schema: { type: 'object', properties: {} },
        policy: 'auto',
        mutating: true,
        run: async () => ({ ok: false, summary: 'always fails' }),
      },
    ]);
    const provider = {
      id: 'mock',
      label: 'Mock',
      model: 'mock-1',
      chat: async () => ({ text: '', toolCalls: [{ id: 'c1', name: 'studio3d_set_sfx', args: { slug: 'x', sfx: [] } }] }),
    };
    const db = makeMockDb();
    const bus = makeMockBus();
    const ctx = makeCtx(dataRoot, projRoot);

    const res = await runSpecialist({
      spec: SPECIALISTS.sound_designer,
      brief: 'test loop break',
      deps: { db, bus, config: { maxSteps: 10, contextChars: 120000, reviewMaxRounds: 3 }, registry, approvals: {}, provider: () => provider },
      threadId: 't3',
      ctx,
      provider,
      signal: ctx.signal,
    });
    assert.equal(res.loopBroken, true);
    assert.equal(res.steps, 3);

    assert.equal(classifyUserIntent3D('Comment fonctionne le lip-sync ?', null), 'single_turn');
    assert.equal(classifyReviewFeedback({ blocking: ['SUBJECT_OCCLUDED (C04)'] }), 'director_of_photography');
    assert.equal(classifyReviewFeedback({ blocking: ['MISSING_REQUIRED_PROP (C08): terminal'] }), 'art_dept');
    assert.equal(classifyReviewFeedback({ blocking: ['CLONED_OUTFIT: same top'] }), 'casting');
    assert.equal(classifyReviewFeedback({ blocking: ['Missing narrative SFX'] }), 'sound_designer');
    assert.deepEqual(
      classifyReviewSpecialists({
        blocking: ['CLONED_OUTFIT: same top', 'STATIC_LONG_CUT (C01): no beats', 'Add mother to the cast and frame C20'],
      }),
      ['casting', 'director_of_photography'],
    );

    const st = inspectEpisode3DState('nonexistent', dataRoot);
    assert.equal(st.hasAudioAndWords, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Crew 3D: inspectEpisode3DState enforces missingRoles from staging_cards people[].who', () => {
  const { root, dataRoot } = setupTempEnv();
  const prevEp = process.env.STUDIO3D_EPISODES_DIR;
  process.env.STUDIO3D_EPISODES_DIR = path.join(dataRoot, 'episodes-3d');
  try {
    const slug = 'roles_ep';
    const epDir = path.join(dataRoot, 'episodes-3d', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'characters', 'mathis.vrm'), 'vrm');
    fs.writeFileSync(path.join(dataRoot, 'characters', 'pere.vrm'), 'vrm');
    fs.writeFileSync(
      path.join(epDir, 'staging_cards.json'),
      JSON.stringify({
        cards: [
          { id: 'C01', people: [{ who: 'mathis', does: 'appelle' }] },
          { id: 'C02', people: [{ who: 'mathis', does: 'marche' }, { who: 'pere', does: 'écoute' }] },
          { id: 'C03', people: [{ who: 'pere', does: 'parle' }] },
        ],
      }),
    );
    fs.writeFileSync(path.join(epDir, 'episode_meta.json'), JSON.stringify({ cast: [{ id: 'mathis', vrmFile: 'mathis.vrm' }] }));
    assert.equal(inspectEpisode3DState(slug, dataRoot).hasValidCast, false);

    fs.writeFileSync(
      path.join(epDir, 'episode_meta.json'),
      JSON.stringify({
        cast: [
          { id: 'mathis', vrmFile: 'mathis.vrm' },
          { id: 'pere', vrmFile: 'pere.vrm' },
        ],
      }),
    );
    assert.equal(inspectEpisode3DState(slug, dataRoot).hasValidCast, true);
  } finally {
    if (prevEp === undefined) delete process.env.STUDIO3D_EPISODES_DIR;
    else process.env.STUDIO3D_EPISODES_DIR = prevEp;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Crew 3D: classifyReviewSpecialists routes decor/prop Vision issues to art_dept and dop', () => {
  const roles = classifyReviewSpecialists({
    blocking: ['VISION: C09: no visible payment terminal or groceries on checkout belt'],
    shotFeedback: [],
  });
  assert.deepEqual(roles, ['art_dept', 'director_of_photography']);
});

test('Schema 3D: validateEpisodeTimeline rejects camera.shot, camera.target, pieces.position, cut.beats, untyped overlay, dialogueSpans.actor', () => {
  const scenes = { bedroom: { items: [] } };
  const words = [{ w: 'Salut', s: 0, e: 0.5 }];
  const castIds = new Set(['mathis']);
  const baseEp = () => ({
    durationSec: 1.0,
    cuts: [{ id: 'C01', room: 'bedroom', startSec: 0, endSec: 1.0, actors: [{ id: 'mathis', pos: [0, 0, 0] }] }],
  });

  const epShot = baseEp();
  epShot.cuts[0].camera = { shot: 'wide' };
  assert.throws(() => validateEpisodeTimeline(epShot, scenes, words, castIds), /camera\.cam/);

  const epTarget = baseEp();
  epTarget.cuts[0].camera = { target: 'mathis' };
  assert.throws(() => validateEpisodeTimeline(epTarget, scenes, words, castIds), /camera\.on/);

  const epPos = baseEp();
  epPos.cuts[0].pieces = [{ id: 'term', kind: 'recipe', preset: 'key', position: [0, 1, 0] }];
  assert.throws(() => validateEpisodeTimeline(epPos, scenes, words, castIds), /use pos/);

  const epBeats = baseEp();
  epBeats.cuts[0].beats = [{ atWord: 0 }];
  assert.throws(() => validateEpisodeTimeline(epBeats, scenes, words, castIds), /top-level cut\.beats/);

  const epOv = baseEp();
  epOv.cuts[0].overlay = { text: 'LIVE' };
  assert.throws(() => validateEpisodeTimeline(epOv, scenes, words, castIds), /valid "type"/);

  const epDlg = baseEp();
  epDlg.cuts[0].dialogueSpans = [{ actor: 'mathis', startWord: 0, endWord: 0 }];
  assert.throws(() => validateEpisodeTimeline(epDlg, scenes, words, castIds), /"speaker"/);
});

test('Pre-GPU Audit: auditEpisodePreRender catches static cuts, monotonous acting, wrong camera.on, and missing overlay', () => {
  const ep = {
    cast: [{ id: 'mathis' }, { id: 'pere' }],
    cuts: [
      {
        id: 'C01',
        room: 'bedroom',
        startSec: 0,
        endSec: 2.5,
        camera: { cam: 'medium', on: 'mathis' },
        actors: [{ id: 'mathis' }, { id: 'pere' }],
      },
      { id: 'C02', room: 'bedroom', startSec: 2.5, endSec: 3.5, actors: [{ id: 'mathis' }] },
      { id: 'C03', room: 'bedroom', startSec: 3.5, endSec: 4.5, actors: [{ id: 'mathis' }] },
    ],
  };
  const staging = {
    cards: [
      { id: 'C01', subject: 'pere', overlayType: 'notif' },
    ],
  };
  const audit = auditEpisodePreRender(ep, { bedroom: { items: [] } }, staging, []);
  assert.equal(audit.ok, false);
  assert.ok(audit.blocking.some((b) => b.includes('STATIC_LONG_CUT (C01)')));
  assert.ok(audit.blocking.some((b) => b.includes('MONOTONOUS_ACTING (mathis)')));
  assert.ok(audit.blocking.some((b) => b.includes('CARD_SUBJECT_UNFRAMED (C01)')));
  assert.ok(audit.blocking.some((b) => b.includes('CARD_OVERLAY_MISSING (C01)')));
});

test('editEpisodeShot clears stale camera.focus and empty camera.beats on full reframe', async () => {
  const { editEpisodeShot } = await import('../studio-3d/src/workflow-2d-parity.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edit-shot-test-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'shots'), { recursive: true });
    const baseCut = {
      id: 'C08',
      room: 'magasin',
      startSec: 12.35,
      endSec: 13.46,
      camera: {
        cam: 'close',
        on: 'mathis',
        side: 'right',
        angle: 'high',
        move: 'still',
        focus: { type: 'prop', id: 'terminal' },
        beats: [{ atWord: 1, angle: 'low' }],
      },
      actors: [{ id: 'mathis', pos: [0, 0, -0.6] }],
      pieces: [{ id: 'terminal', kind: 'box', size: [0.2, 0.1, 0.2], pos: [0, 1.1, 0] }],
    };
    fs.writeFileSync(path.join(tmpDir, 'shots', 'C08.json'), JSON.stringify(baseCut, null, 2));
    fs.writeFileSync(path.join(tmpDir, 'episode_3d.json'), JSON.stringify({ slug: 't', cuts: [baseCut] }, null, 2));

    editEpisodeShot(tmpDir, {
      id: 'C08',
      cut: {
        camera: { cam: 'medium', on: 'mathis', side: 'right', angle: 'high', move: 'still', beats: [] },
      },
      requireDirector: false,
    });
    const updated = JSON.parse(fs.readFileSync(path.join(tmpDir, 'shots', 'C08.json'), 'utf8'));
    assert.equal(updated.camera.cam, 'medium');
    assert.equal('focus' in updated.camera, false);
    assert.equal('beats' in updated.camera, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Crew 3D: runSpecialist deduplicates view_image artifacts and breaks read-only streak', async () => {
  const { root, dataRoot, projRoot } = setupTempEnv();
  try {
    const pngStub = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    fs.writeFileSync(path.join(projRoot, 'out', '3d', 'dup.png'), pngStub);
    const registry = new ToolRegistry([
      {
        name: 'view_image',
        description: 'view',
        schema: { type: 'object', properties: {} },
        policy: 'auto',
        mutating: false,
        run: async () => ({
          ok: true,
          summary: 'ok',
          artifacts: [{ kind: 'image', path: 'out/3d/dup.png', mime: 'image/png' }],
        }),
      },
      {
        name: 'studio3d_update_cast',
        description: 'cast',
        schema: { type: 'object', properties: {} },
        policy: 'auto',
        mutating: true,
        run: async () => ({ ok: true, summary: 'ok' }),
      },
    ]);

    let nudged = false;
    const provider = {
      id: 'mock',
      label: 'Mock',
      model: 'mock-1',
      chat: async ({ messages }) => {
        if (messages.some((m) => m.role === 'user' && String(m.content).includes('3 étapes de lecture seule'))) {
          nudged = true;
        }
        return { text: '', toolCalls: [{ id: 'v1', name: 'view_image', args: { path: 'out/3d/dup.png' } }] };
      },
    };
    const db = makeMockDb();
    const bus = makeMockBus();
    const ctx = makeCtx(dataRoot, projRoot);

    const res = await runSpecialist({
      spec: SPECIALISTS.casting,
      brief: 'test ro loop',
      deps: { db, bus, config: { maxSteps: 18, contextChars: 120000, reviewMaxRounds: 3 }, registry, approvals: {}, provider: () => provider },
      threadId: 't4',
      ctx,
      provider,
      signal: ctx.signal,
    });

    assert.equal(res.loopBroken, true);
    assert.equal(res.steps, 6);
    assert.equal(nudged, true);
    const artifactMsgs = db.messages.filter((m) => m.role === 'user' && String(m.content).includes('Artefacts produits'));
    assert.equal(artifactMsgs.length, 1);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Crew 3D: inspectEpisode3DState enforces missingRoles from staging_cards people[].who', () => {
  const { root, dataRoot } = setupTempEnv();
  const prevEp = process.env.STUDIO3D_EPISODES_DIR;
  process.env.STUDIO3D_EPISODES_DIR = path.join(dataRoot, 'episodes-3d');
  try {
    const slug = 'roles_ep';
    const epDir = path.join(dataRoot, 'episodes-3d', slug);
    fs.mkdirSync(epDir, { recursive: true });
    fs.writeFileSync(path.join(dataRoot, 'characters', 'mathis.vrm'), 'vrm');
    fs.writeFileSync(path.join(dataRoot, 'characters', 'pere.vrm'), 'vrm');
    fs.writeFileSync(
      path.join(epDir, 'staging_cards.json'),
      JSON.stringify({
        cards: [
          { id: 'C01', people: [{ who: 'mathis', does: 'appelle' }] },
          { id: 'C02', people: [{ who: 'mathis', does: 'marche' }, { who: 'pere', does: 'écoute' }] },
          { id: 'C03', people: [{ who: 'pere', does: 'parle' }] },
        ],
      }),
    );
    fs.writeFileSync(path.join(epDir, 'episode_meta.json'), JSON.stringify({ cast: [{ id: 'mathis', vrmFile: 'mathis.vrm' }] }));
    assert.equal(inspectEpisode3DState(slug, dataRoot).hasValidCast, false);

    fs.writeFileSync(
      path.join(epDir, 'episode_meta.json'),
      JSON.stringify({
        cast: [
          { id: 'mathis', vrmFile: 'mathis.vrm' },
          { id: 'pere', vrmFile: 'pere.vrm' },
        ],
      }),
    );
    assert.equal(inspectEpisode3DState(slug, dataRoot).hasValidCast, true);
  } finally {
    if (prevEp === undefined) delete process.env.STUDIO3D_EPISODES_DIR;
    else process.env.STUDIO3D_EPISODES_DIR = prevEp;
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Crew 3D: classifyReviewSpecialists routes decor/prop Vision issues to art_dept and dop', () => {
  const roles = classifyReviewSpecialists({
    blocking: ['VISION: C09: no visible payment terminal or groceries on checkout belt'],
    shotFeedback: [],
  });
  assert.deepEqual(roles, ['art_dept', 'director_of_photography']);
});

test('Schema 3D: validateEpisodeTimeline rejects camera.shot, camera.target, pieces.position, cut.beats, untyped overlay, dialogueSpans.actor', () => {
  const scenes = { bedroom: { items: [] } };
  const words = [{ w: 'Salut', s: 0, e: 0.5 }];
  const castIds = new Set(['mathis']);
  const baseEp = () => ({
    durationSec: 1.0,
    cuts: [{ id: 'C01', room: 'bedroom', startSec: 0, endSec: 1.0, actors: [{ id: 'mathis', pos: [0, 0, 0] }] }],
  });

  const epShot = baseEp();
  epShot.cuts[0].camera = { shot: 'wide' };
  assert.throws(() => validateEpisodeTimeline(epShot, scenes, words, castIds), /camera\.cam/);

  const epTarget = baseEp();
  epTarget.cuts[0].camera = { target: 'mathis' };
  assert.throws(() => validateEpisodeTimeline(epTarget, scenes, words, castIds), /camera\.on/);

  const epPos = baseEp();
  epPos.cuts[0].pieces = [{ id: 'term', kind: 'recipe', preset: 'key', position: [0, 1, 0] }];
  assert.throws(() => validateEpisodeTimeline(epPos, scenes, words, castIds), /use pos/);

  const epBeats = baseEp();
  epBeats.cuts[0].beats = [{ atWord: 0 }];
  assert.throws(() => validateEpisodeTimeline(epBeats, scenes, words, castIds), /top-level cut\.beats/);

  const epOv = baseEp();
  epOv.cuts[0].overlay = { text: 'LIVE' };
  assert.throws(() => validateEpisodeTimeline(epOv, scenes, words, castIds), /valid "type"/);

  const epDlg = baseEp();
  epDlg.cuts[0].dialogueSpans = [{ actor: 'mathis', startWord: 0, endWord: 0 }];
  assert.throws(() => validateEpisodeTimeline(epDlg, scenes, words, castIds), /"speaker"/);
});

test('Pre-GPU Audit: auditEpisodePreRender catches static cuts, monotonous acting, wrong camera.on, and missing overlay', () => {
  const ep = {
    cast: [{ id: 'mathis' }, { id: 'pere' }],
    cuts: [
      {
        id: 'C01',
        room: 'bedroom',
        startSec: 0,
        endSec: 2.5,
        camera: { cam: 'medium', on: 'mathis' },
        actors: [{ id: 'mathis' }, { id: 'pere' }],
      },
      { id: 'C02', room: 'bedroom', startSec: 2.5, endSec: 3.5, actors: [{ id: 'mathis' }] },
      { id: 'C03', room: 'bedroom', startSec: 3.5, endSec: 4.5, actors: [{ id: 'mathis' }] },
    ],
  };
  const staging = {
    cards: [
      { id: 'C01', subject: 'pere', overlayType: 'notif' },
    ],
  };
  const audit = auditEpisodePreRender(ep, { bedroom: { items: [] } }, staging, []);
  assert.equal(audit.ok, false);
  assert.ok(audit.blocking.some((b) => b.includes('STATIC_LONG_CUT (C01)')));
  assert.ok(audit.blocking.some((b) => b.includes('MONOTONOUS_ACTING (mathis)')));
  assert.ok(audit.blocking.some((b) => b.includes('CARD_SUBJECT_UNFRAMED (C01)')));
  assert.ok(audit.blocking.some((b) => b.includes('CARD_OVERLAY_MISSING (C01)')));
});

test('editEpisodeShot clears stale camera.focus and empty camera.beats on full reframe', async () => {
  const { editEpisodeShot } = await import('../studio-3d/src/workflow-2d-parity.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'edit-shot-test-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'shots'), { recursive: true });
    const baseCut = {
      id: 'C08',
      room: 'magasin',
      startSec: 12.35,
      endSec: 13.46,
      camera: {
        cam: 'close',
        on: 'mathis',
        side: 'right',
        angle: 'high',
        move: 'still',
        focus: { type: 'prop', id: 'terminal' },
        beats: [{ atWord: 1, angle: 'low' }],
      },
      actors: [{ id: 'mathis', pos: [0, 0, -0.6] }],
      pieces: [{ id: 'terminal', kind: 'box', size: [0.2, 0.1, 0.2], pos: [0, 1.1, 0] }],
    };
    fs.writeFileSync(path.join(tmpDir, 'shots', 'C08.json'), JSON.stringify(baseCut, null, 2));
    fs.writeFileSync(path.join(tmpDir, 'episode_3d.json'), JSON.stringify({ slug: 't', cuts: [baseCut] }, null, 2));

    editEpisodeShot(tmpDir, {
      id: 'C08',
      cut: {
        camera: { cam: 'medium', on: 'mathis', side: 'right', angle: 'high', move: 'still', beats: [] },
      },
      requireDirector: false,
    });
    const updated = JSON.parse(fs.readFileSync(path.join(tmpDir, 'shots', 'C08.json'), 'utf8'));
    assert.equal(updated.camera.cam, 'medium');
    assert.equal('focus' in updated.camera, false);
    assert.equal('beats' in updated.camera, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
