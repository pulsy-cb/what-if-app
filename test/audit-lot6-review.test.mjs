import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

async function makeTempMcpProject() {
  const { Db } = await import('../dist/orchestrator/db.js');
  const { Bus } = await import('../dist/orchestrator/bus.js');
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const { callMcpTool } = await import('../dist/mcp/service.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot6-rev-'));
  const dataRoot = path.join(dir, 'data');
  const projRoot = path.join(dataRoot, 'projects', 'rev-ep');
  const epDir = path.join(projRoot, 'src', 'episodes', 'rev-ep');
  const outDir = path.join(projRoot, 'out', 'rev-ep');
  fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'sheets'), { recursive: true });
  fs.mkdirSync(path.join(outDir, 'board'), { recursive: true });

  fs.writeFileSync(
    path.join(epDir, 'episode.json'),
    JSON.stringify({
      id: 'RevEp',
      slug: 'rev-ep',
      aspect: '9:16',
      script: [{ text: 'Une histoire courte de test pour la revue indépendante.' }],
      shots: [{ id: 'S1', size: 'medium', set: 'living', note: 'Plan test' }],
    }),
  );
  fs.writeFileSync(
    path.join(epDir, 'timeline.json'),
    JSON.stringify({ fps: 30, total: 60, segments: [{ shot: 'S1', a: 0, b: 60 }], shots: [{ id: 'S1', len: 60, key: 18 }] }),
  );
  fs.writeFileSync(path.join(epDir, 'DIRECTOR.md'), 'Direction artistique de test.\n'.repeat(12));
  fs.writeFileSync(path.join(epDir, 'shots', 'S1.tsx'), 'export const S1 = () => null;\n');
  fs.writeFileSync(path.join(epDir, 'shots.tsx'), "export { S1 } from './shots/S1';\n");
  fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), Buffer.from('FAKE_BOARD_V1'));
  fs.writeFileSync(path.join(outDir, 'sheets', 'sheet-01.jpg'), Buffer.from('FAKE_SHEET_V1'));
  fs.writeFileSync(path.join(outDir, 'board', 'S1.png'), Buffer.from('FAKE_STILL_V1'));

  const db = new Db(path.join(dataRoot, 'studio.db'));
  db.createProject('rev-ep', 'rev-ep', projRoot);
  const config = {
    port: 0,
    host: '127.0.0.1',
    dataRoot,
    skillDir: null,
    authToken: null,
    mcpToken: 'test-mcp-token',
    reviewEnabled: true,
    reviewMaxRounds: 3,
    defaultProvider: { baseUrl: 'http://127.0.0.1:1', apiKey: '', model: 'mock', name: 'mock' },
    reviewerProvider: null,
    hostDataDir: dataRoot,
  };
  const codingEnv = { db, bus: new Bus(), config, registry: defaultRegistry(), callerRole: 'coding-mcp' };
  const reviewerEnv = { db, bus: new Bus(), config, registry: defaultRegistry(), callerRole: 'reviewer' };
  return { dir, projRoot, epDir, outDir, db, codingEnv, reviewerEnv, callMcpTool };
}

test('Lot 6 (REV-07): slug traversal is refused across MCP review & run tools', async () => {
  const { dir, db, codingEnv, reviewerEnv, callMcpTool } = await makeTempMcpProject();
  try {
    for (const badSlug of ['../outside', '../../etc', 'a/b', 'rev-ep/../other', '..']) {
      const rPack = await callMcpTool(reviewerEnv, 'whatif_review_pack', { project: 'rev-ep', episode: badSlug });
      assert.equal(rPack.ok, false, `whatif_review_pack must refuse traversal slug "${badSlug}"`);

      const rSave = await callMcpTool(reviewerEnv, 'whatif_save_review', {
        project: 'rev-ep',
        episode: badSlug,
        pass: true,
        summary: 'forged',
        issues: [],
      });
      assert.equal(rSave.ok, false, `whatif_save_review must refuse traversal slug "${badSlug}"`);

      const rRun = await callMcpTool(codingEnv, 'whatif_run', { project: 'rev-ep', episode: badSlug, step: 'render' });
      assert.equal(rRun.ok, false, `whatif_run must refuse traversal slug "${badSlug}"`);
    }
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 6 (REV-02, REV-03, REV-04, REV-06, REV-08): review pack evidence binding, anti-forgery, --skip-review guard, and stale pass invalidation', async () => {
  const { dir, outDir, db, codingEnv, reviewerEnv, callMcpTool } = await makeTempMcpProject();
  const prevSkipEnv = process.env.WHATIF_MCP_ALLOW_SKIP_REVIEW;
  delete process.env.WHATIF_MCP_ALLOW_SKIP_REVIEW;
  try {
    // 1. REV-04: --skip-review is REFUSED by default
    const skipAttempt = await callMcpTool(codingEnv, 'whatif_run', {
      project: 'rev-ep',
      episode: 'rev-ep',
      step: 'render',
      args: ['--skip-review'],
    });
    assert.equal(skipAttempt.ok, false, '--skip-review must be refused by default');
    assert.match(skipAttempt.summary, /skip-review|refused|disabled|review/i);

    // 2. REV-02: whatif_save_review WITHOUT prior whatif_review_pack is REFUSED
    const noPack = await callMcpTool(reviewerEnv, 'whatif_save_review', {
      project: 'rev-ep',
      episode: 'rev-ep',
      pass: true,
      summary: 'Fake approval without pack',
      issues: [],
    });
    assert.equal(noPack.ok, false, 'whatif_save_review without prior whatif_review_pack must be refused');

    // 3. Call whatif_review_pack -> returns packToken + evidenceHash
    const pack1 = await callMcpTool(reviewerEnv, 'whatif_review_pack', { project: 'rev-ep', episode: 'rev-ep' });
    assert.equal(pack1.ok, true, pack1.summary);
    const packToken1 = pack1.data?.packToken;
    const evidenceHash1 = pack1.data?.evidenceHash;
    assert.ok(typeof packToken1 === 'string' && packToken1.length >= 16, `expected packToken from whatif_review_pack, got ${JSON.stringify(pack1.data)}`);
    assert.ok(typeof evidenceHash1 === 'string' && evidenceHash1.length >= 32, `expected SHA-256 evidenceHash, got ${JSON.stringify(pack1.data)}`);

    // 4. REV-02: wrong packToken is REFUSED
    const wrongTok = await callMcpTool(reviewerEnv, 'whatif_save_review', {
      project: 'rev-ep',
      episode: 'rev-ep',
      packToken: 'deadbeef00000000',
      pass: true,
      summary: 'Wrong token',
      issues: [],
    });
    assert.equal(wrongTok.ok, false, 'mismatched packToken must be refused');

    // 5. REV-03: forged round / maxRounds cannot bypass blocking!
    const forgedRound = await callMcpTool(reviewerEnv, 'whatif_save_review', {
      project: 'rev-ep',
      episode: 'rev-ep',
      packToken: packToken1,
      round: 99,
      maxRounds: 1,
      pass: false,
      summary: 'Trying to force final round',
      issues: [{ shot: 'S1', severity: 'error', problem: 'Defect', fix: 'Fix it' }],
    });
    assert.equal(forgedRound.ok, false, 'client-forged round/maxRounds must be refused');

    // 6. REV-08: mutating storyboard image AFTER whatif_review_pack invalidates packToken evidence binding
    fs.writeFileSync(path.join(outDir, 'sheets', 'sheet-01.jpg'), Buffer.from('MUTATED_SHEET_V2'));
    const stalePackSave = await callMcpTool(reviewerEnv, 'whatif_save_review', {
      project: 'rev-ep',
      episode: 'rev-ep',
      packToken: packToken1,
      pass: true,
      summary: 'Approving mutated images with old pack',
      issues: [],
    });
    assert.equal(stalePackSave.ok, false, 'whatif_save_review must refuse when images changed since whatif_review_pack');

    // 7. Fresh pack -> valid save (pass: true) binds evidenceHash & consumes token (no replay)
    const pack2 = await callMcpTool(reviewerEnv, 'whatif_review_pack', { project: 'rev-ep', episode: 'rev-ep' });
    assert.equal(pack2.ok, true, pack2.summary);
    const saveOk = await callMcpTool(reviewerEnv, 'whatif_save_review', {
      project: 'rev-ep',
      episode: 'rev-ep',
      packToken: pack2.data.packToken,
      pass: true,
      summary: 'Valid independent review.',
      issues: [],
      mode: 'global',
    });
    assert.equal(saveOk.ok, true, saveOk.summary);
    const saved = JSON.parse(fs.readFileSync(path.join(outDir, 'review.json'), 'utf8'));
    assert.equal(saved.round, 1, 'server derives round strictly from server state');
    assert.equal(saved.evidenceHash, pack2.data.evidenceHash, 'review.json binds exact evidenceHash');

    // Token replay refused
    const replay = await callMcpTool(reviewerEnv, 'whatif_save_review', {
      project: 'rev-ep',
      episode: 'rev-ep',
      packToken: pack2.data.packToken,
      pass: true,
      summary: 'Replaying token',
      issues: [],
    });
    assert.equal(replay.ok, false, 'consumed packToken must not be replayable');

    // 8. REV-06: regenerating storyboard.jpg AFTER a pass:true review MUST invalidate the old pass before render!
    const futureSec = (Date.now() + 5_000) / 1000;
    fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), Buffer.from('NEW_BOARD_AFTER_PASS'));
    fs.utimesSync(path.join(outDir, 'storyboard.jpg'), futureSec, futureSec);
    const blockedAfterRegen = await callMcpTool(codingEnv, 'whatif_run', {
      project: 'rev-ep',
      episode: 'rev-ep',
      step: 'render',
    });
    assert.equal(blockedAfterRegen.ok, false, 'render must be blocked when storyboard.jpg is regenerated even after a previous pass:true review');
    assert.match(blockedAfterRegen.summary, /STOP BEFORE RENDER/i);
  } finally {
    if (prevSkipEnv === undefined) delete process.env.WHATIF_MCP_ALLOW_SKIP_REVIEW;
    else process.env.WHATIF_MCP_ALLOW_SKIP_REVIEW = prevSkipEnv;
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Lot 6 (REV-05 & REV-08): write_file/edit_file refuse review.json/.review-pack.json, corrupt review.json fails closed, and reviewer timeout never passes', async () => {
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const { reviewRefusal } = await import('../dist/tools/whatif.js');
  const { reviewEpisodeBoard } = await import('../dist/orchestrator/reviewer.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot6-guard-'));
  const prevTimeout = process.env.WHATIF_REVIEW_TIMEOUT_MS;
  process.env.WHATIF_REVIEW_TIMEOUT_MS = '40';
  try {
    const slug = 'ep-guard';
    const epDir = path.join(dir, 'src', 'episodes', slug);
    const outDir = path.join(dir, 'out', slug);
    fs.mkdirSync(path.join(epDir, 'shots'), { recursive: true });
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(epDir, 'episode.json'), JSON.stringify({ id: 'Ep', slug, aspect: '16:9', script: [{ text: 'Bonjour.' }], shots: [{ id: 'S1' }] }));
    fs.writeFileSync(path.join(epDir, 'timeline.json'), JSON.stringify({ fps: 30, total: 60, shots: [{ id: 'S1', len: 60 }], segments: [{ shot: 'S1', a: 0, b: 60 }] }));
    fs.writeFileSync(path.join(epDir, 'shots', 'S1.tsx'), 'export const S1 = () => null;');
    fs.writeFileSync(path.join(epDir, 'shots.tsx'), "export { S1 } from './shots/S1';");

    const reg = defaultRegistry();
    const ctx = { projectId: slug, projectRoot: dir, dataRoot: dir, skillDir: null, log: () => {} };

    // 1. REV-05: write_file & edit_file MUST refuse review.json and .review-pack.json
    const wRev = await reg.run('write_file', { path: `out/${slug}/review.json`, content: '{"ok":true,"pass":true,"blocking":false}' }, ctx);
    assert.equal(wRev.ok, false, 'write_file must refuse writing out/<ep>/review.json');

    const wPack = await reg.run('write_file', { path: `out/${slug}/.review-pack.json`, content: '{"token":"forged"}' }, ctx);
    assert.equal(wPack.ok, false, 'write_file must refuse writing out/<ep>/.review-pack.json');

    // 2. REV-05: corrupted review.json fails CLOSED in reviewRefusal
    fs.writeFileSync(path.join(outDir, 'review.json'), '{CORRUPT_JSON');
    const refusalCorrupt = reviewRefusal(dir, slug);
    assert.ok(typeof refusalCorrupt === 'string' && refusalCorrupt.length > 0, 'corrupted review.json must fail closed in reviewRefusal');

    // 3. REV-08: reviewer timeout MUST NOT mark pass: true and MUST block render!
    fs.unlinkSync(path.join(outDir, 'review.json'));
    const silent = {
      label: 'silent',
      model: 'never-answers',
      chat({ signal }) {
        return new Promise((_, reject) => signal?.addEventListener('abort', () => reject(new Error('aborted'))));
      },
    };
    const report = await reviewEpisodeBoard(silent, dir, slug);
    assert.equal(report.ok, false);
    assert.equal(report.timedOut, true);
    assert.equal(report.pass, false, 'reviewer timeout must NEVER set pass: true');
    assert.equal(report.blocking, true, 'reviewer timeout must fail closed (blocking: true)');
    const refusalAfterTimeout = reviewRefusal(dir, slug);
    assert.ok(typeof refusalAfterTimeout === 'string' && refusalAfterTimeout.length > 0, 'timed-out review must block render via reviewRefusal');

    // 4. REV-08: agent.ts must NOT call clearReviewBlock on reviewer error
    const agentSrc = fs.readFileSync(path.resolve('src/orchestrator/agent.ts'), 'utf8');
    assert.doesNotMatch(agentSrc, /catch \(revErr\)[\s\S]{0,200}clearReviewBlock/, 'agent.ts must not clear review block when reviewer throws');
  } finally {
    if (prevTimeout === undefined) delete process.env.WHATIF_REVIEW_TIMEOUT_MS;
    else process.env.WHATIF_REVIEW_TIMEOUT_MS = prevTimeout;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
