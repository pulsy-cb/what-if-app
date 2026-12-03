import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { closeStudio3DMcpClient, studio3dTools } from '../dist/tools/studio3d.js';
import { reviewProviderConfig } from '../dist/orchestrator/providers/index.js';

test('3D review uses the selected project provider and signs its provenance', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'studio3d-review-routing-'));
  const slug = 'vision-fixture';
  const episode = path.join(root, 'episodes', slug);
  const chars = path.join(root, 'characters');
  const reviews = path.join(root, 'reviews');
  for (const dir of ['dist', 'out']) fs.mkdirSync(path.join(episode, dir), { recursive: true });
  fs.mkdirSync(chars);
  const env = {
    STUDIO3D_MCP_SERVER: path.resolve('studio-3d/mcp/server.mjs'),
    STUDIO3D_EPISODES_DIR: path.dirname(episode),
    STUDIO3D_CHARS_DIR: chars,
    STUDIO3D_REVIEWS_DIR: reviews,
    WHATIF_3D_REVIEW_SECRET: 'test-review-secret',
  };
  const old = Object.fromEntries(Object.keys(env).map((key) => [key, process.env[key]]));
  Object.assign(process.env, env);
  t.after(() => {
    closeStudio3DMcpClient();
    for (const [key, value] of Object.entries(old)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    fs.rmSync(root, { recursive: true, force: true });
  });

  const db = { dataRoot: root, settings: () => ({ reviewerEnabled: '1', reviewProvider: 'codex', reviewModel: 'global-review' }) };
  assert.equal(reviewProviderConfig(db, { provider: 'openai', model: 'writer' }).model, 'global-review');
  // Project's explicit reviewer must win over the separate creative model.
  const selection = reviewProviderConfig(db, { provider: 'openai', model: 'writer', review_provider: 'codex', review_model: 'codex-review' });
  assert.equal(selection.provider, 'codex');
  assert.equal(selection.model, 'codex-review');

  const put = (file, value) => fs.writeFileSync(path.join(episode, file), value);
  const json = (file, value) => put(file, JSON.stringify(value));
  put('DIRECTOR.md', 'Independent storyboard review. '.repeat(9));
  put('dist/episode-runtime.js', '// fixture');
  fs.writeFileSync(path.join(chars, 'hero.vrm'), 'fixture');
  json('episode_3d.json', {
    slug, durationSec: 1, title: 'Review fixture', cast: [{ id: 'hero', vrmFile: 'hero.vrm' }],
    cuts: [{ id: 'C01', room: 'room', startSec: 0, endSec: 1, camera: { cam: 'close', on: 'hero', move: 'snap' }, actors: [{ id: 'hero' }] }],
  });
  json('scenes_compiled.json', { room: { items: [] } });
  json('staging_cards.json', { cards: [{ id: 'C01', see: 'The subject appears' }], issues: [] });
  const { episodeRenderFiles, hashRenderFiles } = await import('../studio-3d/episode-assets.mjs');
  json('out/qa_summary.json', { total: 1, passCount: 1, inputHash: hashRenderFiles(episodeRenderFiles(episode)) });
  put('out/board.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aVxkAAAAASUVORK5CYII=', 'base64'));

  const tool = studio3dTools.find(({ name }) => name === 'studio3d_request_review');
  const ctx = { projectId: slug, projectRoot: root, dataRoot: root, skillDir: null, log() {} };
  assert.match((await tool.run({ slug }, ctx)).summary, /Select an enabled vision reviewer/);
  const result = await tool.run({ slug }, {
    ...ctx,
    reviewProvider: () => ({
      id: selection.provider,
      model: selection.model,
      async chat(request) {
        assert.deepEqual(request.tools, []);
        assert.equal(request.requireImages, true);
        assert.equal(request.messages[0].images.length, 1);
        assert.match(request.messages[0].content, /Review fixture/);
        return { text: '{"pass":true,"blocking":[],"warnings":[]}', toolCalls: [] };
      },
    }),
  });
  assert.equal(result.ok, true, result.summary);
  const verdict = JSON.parse(fs.readFileSync(path.join(reviews, slug + '.verdict.json'), 'utf8'));
  assert.equal(verdict.pass, true, JSON.stringify(verdict.blocking));
  assert.equal(verdict.visionReviewUsed, true);
  assert.deepEqual(verdict.reviewer, { provider: 'codex', model: 'codex-review' });
  assert.match(verdict.signature, /^[0-9a-f]{64}$/);
});
