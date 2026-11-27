import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

function httpReq(port, method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), 'utf8') : undefined;
    const reqHeaders = { Accept: 'application/json', ...headers };
    if (payload) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = String(payload.length);
    }
    const req = http.request({ hostname: '127.0.0.1', port, path: urlPath, method, headers: reqHeaders }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try {
          json = JSON.parse(raw);
        } catch {
          json = null;
        }
        resolve({ status: res.statusCode, raw, json });
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

test('Lot 2a: HTTP & MCP auth boundary blocks tunnelled/proxied, non-loopback, and unauthenticated /api/mcp-tool calls while keeping authorized workflows working', async () => {
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  // 1. Default loopback server with NO WHATIF_AUTH_TOKEN (fail-closed by default):
  //    - unauthenticated /api/projects is REFUSED (401) even on loopback
  //    - auto-provisioned <dataRoot>/.auth-token (0600) authorizes direct local UI routes
  //    - tunnelled/proxied requests (Cloudflare / X-Forwarded-*) are REJECTED (401)
  //    - /api/mcp-tool and /api/mcp-tools ALWAYS require MCP token (401 without it, 200 with dataRoot/.mcp-token)
  const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot2-auth-local-'));
  const app1 = createApp({
    ...loadConfig(),
    host: '127.0.0.1',
    allowedOrigins: [],
    authToken: null,
    mcpToken: null,
    allowUnauthenticatedLocal: false,
    dataRoot: dir1,
    dbPath: path.join(dir1, 'app.db'),
    projectsDir: path.join(dir1, 'projects'),
    skillDir: null,
  });
  await new Promise((r) => app1.server.listen(0, '127.0.0.1', r));
  const port1 = app1.server.address().port;
  try {
    // Public /api/health returns minimal {ok:true}; /api/projects fails closed (401) without .auth-token
    const localHealth = await httpReq(port1, 'GET', '/api/health');
    assert.equal(localHealth.status, 200);
    assert.deepEqual(localHealth.json, { ok: true });
    const unauthLocalProjects = await httpReq(port1, 'GET', '/api/projects');
    assert.equal(unauthLocalProjects.status, 401, 'default fail-closed server rejects unauthenticated GET /api/projects even on loopback');

    const authTokPath = path.join(dir1, '.auth-token');
    assert.equal(fs.existsSync(authTokPath), true, 'createApp provisions dataRoot/.auth-token by default');
    const localAuthToken = fs.readFileSync(authTokPath, 'utf8').trim();
    const localProjects = await httpReq(port1, 'GET', '/api/projects', {
      headers: { 'x-whatif-token': localAuthToken },
    });
    assert.equal(localProjects.status, 200, 'authorized local UI request with .auth-token succeeds');

    // Public tunnel forwarding to localhost (e.g. cloudflared --http-host-header 127.0.0.1:3000) MUST be blocked without WHATIF_AUTH_TOKEN
    for (const proxyHeaders of [
      { 'cf-connecting-ip': '203.0.113.10', 'cf-ray': 'abc123-CDG' },
      { 'x-forwarded-for': '203.0.113.10' },
      { 'x-forwarded-host': 'public.trycloudflare.com', 'x-forwarded-proto': 'https' },
      { forwarded: 'for=203.0.113.10;proto=https' },
    ]) {
      const rProj = await httpReq(port1, 'GET', '/api/projects', { headers: proxyHeaders });
      assert.equal(rProj.status, 401, `proxied GET /api/projects must be rejected with 401 for ${JSON.stringify(proxyHeaders)}`);
      const rMcp = await httpReq(port1, 'POST', '/api/mcp-tool', {
        headers: proxyHeaders,
        body: { name: 'whatif_status', arguments: { episode: 'x' } },
      });
      assert.equal(rMcp.status, 401, `proxied POST /api/mcp-tool must be rejected with 401 for ${JSON.stringify(proxyHeaders)}`);
    }

    // Even direct loopback WITHOUT proxy headers MUST reject unauthenticated /api/mcp-tool and /api/mcp-tools
    const unauthMcpTools = await httpReq(port1, 'GET', '/api/mcp-tools');
    assert.equal(unauthMcpTools.status, 401, 'unauthenticated GET /api/mcp-tools must return 401');
    const unauthMcpCall = await httpReq(port1, 'POST', '/api/mcp-tool', {
      body: { name: 'whatif_status', arguments: { episode: 'x' } },
    });
    assert.equal(unauthMcpCall.status, 401, 'unauthenticated POST /api/mcp-tool must return 401');

    // Auto-provisioned local MCP token in dataRoot/.mcp-token unlocks /api/mcp-tools with mode 0600
    const mcpTokPath = path.join(dir1, '.mcp-token');
    assert.equal(fs.existsSync(mcpTokPath), true, 'createApp provisions dataRoot/.mcp-token when no explicit token is set');
    const localMcpToken = fs.readFileSync(mcpTokPath, 'utf8').trim();
    assert.ok(localMcpToken.length >= 32, 'local MCP token has high entropy');
    const authMcpTools = await httpReq(port1, 'GET', '/api/mcp-tools', {
      headers: { 'x-whatif-mcp-token': localMcpToken },
    });
    assert.equal(authMcpTools.status, 200, 'authorized GET /api/mcp-tools succeeds with local MCP token');
    assert.ok(Array.isArray(authMcpTools.json?.tools) && authMcpTools.json.tools.length > 0);
  } finally {
    await app1.close();
    fs.rmSync(dir1, { recursive: true, force: true });
  }

  // 2. Non-loopback host (0.0.0.0) or configured public allowedOrigins WITHOUT authToken MUST fail closed (401)
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot2-auth-remote-'));
  const app2 = createApp({
    ...loadConfig(),
    host: '0.0.0.0',
    allowedOrigins: ['https://demo.trycloudflare.com'],
    authToken: null,
    mcpToken: null,
    dataRoot: dir2,
    dbPath: path.join(dir2, 'app.db'),
    projectsDir: path.join(dir2, 'projects'),
    skillDir: null,
  });
  await new Promise((r) => app2.server.listen(0, '127.0.0.1', r));
  const port2 = app2.server.address().port;
  try {
    const r = await httpReq(port2, 'GET', '/api/projects');
    assert.equal(r.status, 401, 'non-loopback bind without WHATIF_AUTH_TOKEN must refuse unauthenticated /api calls');
  } finally {
    await app2.close();
    fs.rmSync(dir2, { recursive: true, force: true });
  }

  // 3. Explicit WHATIF_AUTH_TOKEN + public tunnel headers: valid token succeeds, wrong/missing token fails
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-lot2-auth-tok-'));
  const dummyTok = 'tok-dummy-audit-test-value-1234567890';
  const app3 = createApp({
    ...loadConfig(),
    host: '127.0.0.1',
    allowedOrigins: ['https://demo.trycloudflare.com'],
    authToken: dummyTok,
    mcpToken: null,
    dataRoot: dir3,
    dbPath: path.join(dir3, 'app.db'),
    projectsDir: path.join(dir3, 'projects'),
    skillDir: null,
  });
  await new Promise((r) => app3.server.listen(0, '127.0.0.1', r));
  const port3 = app3.server.address().port;
  try {
    const noTok = await httpReq(port3, 'GET', '/api/projects', {
      headers: { 'cf-connecting-ip': '203.0.113.10', origin: 'https://demo.trycloudflare.com' },
    });
    assert.equal(noTok.status, 401);
    const badTok = await httpReq(port3, 'GET', '/api/projects', {
      headers: { 'x-whatif-token': 'wrong-token', 'cf-connecting-ip': '203.0.113.10' },
    });
    assert.equal(badTok.status, 401);
    const okTok = await httpReq(port3, 'GET', '/api/projects', {
      headers: { 'x-whatif-token': dummyTok, 'cf-connecting-ip': '203.0.113.10', origin: 'https://demo.trycloudflare.com' },
    });
    assert.equal(okTok.status, 200);
    const okMcp = await httpReq(port3, 'GET', '/api/mcp-tools', {
      headers: { authorization: `Bearer ${dummyTok}` },
    });
    assert.equal(okMcp.status, 200);
  } finally {
    await app3.close();
    fs.rmSync(dir3, { recursive: true, force: true });
  }
});

test('Lot 2b: shell-policy blocks arbitrary script execution, remotion lambda/--config, flag-attached path escapes, and npm arbitrary packages', async () => {
  const { checkCommand } = await import('../dist/tools/shell-policy.js');

  // RCE vectors that MUST be refused
  assert.equal(checkCommand('python3 /data/projects/p/src/episodes/ep/scripts/evil.py').ok, false, 'agent-writable episode scripts path must be refused');
  assert.equal(checkCommand('python3 /tmp/scripts/evil.py').ok, false, 'arbitrary /tmp/scripts/*.py must be refused');
  assert.equal(checkCommand('python3 scripts/evil_custom.py').ok, false, 'unknown python script in scripts/ must be refused');
  assert.equal(checkCommand('npx remotion lambda sites create').ok, false, 'remotion lambda cloud deploy must be refused');
  assert.equal(checkCommand('npx remotion studio').ok, false, 'remotion studio server must be refused');
  assert.equal(checkCommand('npx remotion still --config src/episodes/ep/evil.mjs src/index.ts Ep out/a.png').ok, false, 'remotion --config RCE must be refused');
  assert.equal(checkCommand('npx remotion still -c evil.js src/index.ts Ep out/a.png').ok, false, 'remotion -c RCE must be refused');
  assert.equal(checkCommand('ffmpeg -i/etc/passwd out/x.mp4').ok, false, 'flag-attached absolute path in ffmpeg must be refused');
  assert.equal(checkCommand('find . -fprintf /tmp/pwn.txt %p').ok, false, 'find -fprintf arbitrary file write must be refused');
  assert.equal(checkCommand('npm install evil-backdoor-pkg').ok, false, 'npm install arbitrary external package must be refused');
  assert.equal(checkCommand('cat .mcp-token').ok, false, 'reading .mcp-token must be refused');
  assert.equal(checkCommand('git diff --ext-diff').ok, false, 'git --ext-diff must be refused');

  // Legitimate commands that MUST keep working
  assert.equal(checkCommand('npx tsc --noEmit').ok, true);
  assert.equal(checkCommand('git status').ok, true);
  assert.equal(checkCommand('ls -la').ok, true);
  assert.equal(checkCommand('npm install').ok, true);
  assert.equal(checkCommand('npm install --include=dev').ok, true);
  assert.equal(checkCommand('python3 scripts/plan.py my-ep').ok, true);
  assert.equal(checkCommand('python3 /skill/scripts/plan.py my-ep').ok, true);
  assert.equal(checkCommand('ffprobe out/ep/ep-final.mp4').ok, true);
});

test('Lot 2c: per-tool environment allowlist strips secrets from shell/git/unrelated steps and passes only required dummy keys to sfx/modal/source', async () => {
  const { exec, buildSubprocessEnv } = await import('../dist/tools/exec.js');
  const { stepSubprocessEnv } = await import('../dist/tools/whatif.js');
  const { defaultRegistry } = await import('../dist/tools/index.js');

  const dummyEnv = {
    PATH: process.env.PATH || '/usr/bin:/bin',
    HOME: process.env.HOME || '/tmp',
    WHATIF_API_KEY: 'dummy-llm-api-key',
    WHATIF_REVIEW_API_KEY: 'dummy-review-api-key',
    WHATIF_AUTH_TOKEN: 'dummy-auth-token',
    WHATIF_MCP_TOKEN: 'dummy-mcp-token',
    ELEVENLABS_API_KEY: 'dummy-elevenlabs-key',
    MODAL_TOKEN_ID: 'dummy-modal-id',
    MODAL_TOKEN_SECRET: 'dummy-modal-secret',
    WHATIF_NOUVEAU_URL: 'http://127.0.0.1:18005',
    WHATIF_VOICE_TEMPO: '1.3',
    OPENAI_API_KEY: 'dummy-openai-key',
  };

  // 1. Default safe env strips ALL secrets
  const baseEnv = buildSubprocessEnv([], dummyEnv);
  for (const secretKey of [
    'WHATIF_API_KEY',
    'WHATIF_REVIEW_API_KEY',
    'WHATIF_AUTH_TOKEN',
    'WHATIF_MCP_TOKEN',
    'ELEVENLABS_API_KEY',
    'MODAL_TOKEN_ID',
    'MODAL_TOKEN_SECRET',
    'OPENAI_API_KEY',
  ]) {
    assert.equal(baseEnv[secretKey], undefined, `base env must not contain ${secretKey}`);
  }
  assert.equal(baseEnv.PATH, dummyEnv.PATH);

  // 2. Per-step allowlist passes ONLY the keys needed for each pipeline step
  const sfxEnv = stepSubprocessEnv('sfx', 'modal', dummyEnv);
  assert.equal(sfxEnv.ELEVENLABS_API_KEY, 'dummy-elevenlabs-key', 'sfx step must receive ELEVENLABS_API_KEY');
  assert.equal(sfxEnv.MODAL_TOKEN_SECRET, undefined, 'sfx step must NOT receive MODAL_TOKEN_SECRET');
  assert.equal(sfxEnv.WHATIF_API_KEY, undefined, 'sfx step must NOT receive WHATIF_API_KEY');
  assert.equal(sfxEnv.WHATIF_AUTH_TOKEN, undefined, 'sfx step must NOT receive WHATIF_AUTH_TOKEN');

  const modalRenderEnv = stepSubprocessEnv('render', 'modal', dummyEnv);
  assert.equal(modalRenderEnv.MODAL_TOKEN_ID, 'dummy-modal-id', 'modal render must receive MODAL_TOKEN_ID');
  assert.equal(modalRenderEnv.MODAL_TOKEN_SECRET, 'dummy-modal-secret', 'modal render must receive MODAL_TOKEN_SECRET');
  assert.equal(modalRenderEnv.ELEVENLABS_API_KEY, undefined, 'modal render must NOT receive ELEVENLABS_API_KEY');
  assert.equal(modalRenderEnv.WHATIF_API_KEY, undefined, 'modal render must NOT receive WHATIF_API_KEY');

  const localRenderEnv = stepSubprocessEnv('render', 'local', dummyEnv);
  assert.equal(localRenderEnv.MODAL_TOKEN_SECRET, undefined, 'local render must NOT receive MODAL_TOKEN_SECRET');
  assert.equal(localRenderEnv.ELEVENLABS_API_KEY, undefined);

  const voiceEnv = stepSubprocessEnv('voice', 'modal', dummyEnv);
  assert.equal(voiceEnv.WHATIF_NOUVEAU_URL, 'http://127.0.0.1:18005');
  assert.equal(voiceEnv.WHATIF_VOICE_TEMPO, '1.3');
  assert.equal(voiceEnv.ELEVENLABS_API_KEY, undefined);
  assert.equal(voiceEnv.MODAL_TOKEN_SECRET, undefined);
  assert.equal(voiceEnv.WHATIF_API_KEY, undefined);

  // 3. Real subprocess test: default exec() does NOT leak process.env secrets into child process
  const prevApiKey = process.env.WHATIF_API_KEY;
  const prevElKey = process.env.ELEVENLABS_API_KEY;
  const prevModalSec = process.env.MODAL_TOKEN_SECRET;
  process.env.WHATIF_API_KEY = 'dummy-live-llm-secret';
  process.env.ELEVENLABS_API_KEY = 'dummy-live-el-secret';
  process.env.MODAL_TOKEN_SECRET = 'dummy-live-modal-secret';
  try {
    const resDefault = await exec(
      ['python3', '-c', 'import os, json; print(json.dumps({k: os.environ.get(k) for k in ["WHATIF_API_KEY", "ELEVENLABS_API_KEY", "MODAL_TOKEN_SECRET"]}))'],
      { cwd: os.tmpdir(), timeoutMs: 10_000 },
    );
    assert.equal(resDefault.code, 0);
    const seenDefault = JSON.parse(resDefault.stdout.trim());
    assert.deepEqual(seenDefault, {
      WHATIF_API_KEY: null,
      ELEVENLABS_API_KEY: null,
      MODAL_TOKEN_SECRET: null,
    });

    // Functional passing of needed key with explicit stepSubprocessEnv('sfx', ...)
    const resSfx = await exec(
      ['python3', '-c', 'import os, json; print(json.dumps({k: os.environ.get(k) for k in ["WHATIF_API_KEY", "ELEVENLABS_API_KEY", "MODAL_TOKEN_SECRET"]}))'],
      { cwd: os.tmpdir(), timeoutMs: 10_000, env: stepSubprocessEnv('sfx', 'modal') },
    );
    assert.equal(resSfx.code, 0);
    const seenSfx = JSON.parse(resSfx.stdout.trim());
    assert.deepEqual(seenSfx, {
      WHATIF_API_KEY: null,
      ELEVENLABS_API_KEY: 'dummy-live-el-secret',
      MODAL_TOKEN_SECRET: null,
    });
  } finally {
    if (prevApiKey === undefined) delete process.env.WHATIF_API_KEY;
    else process.env.WHATIF_API_KEY = prevApiKey;
    if (prevElKey === undefined) delete process.env.ELEVENLABS_API_KEY;
    else process.env.ELEVENLABS_API_KEY = prevElKey;
    if (prevModalSec === undefined) delete process.env.MODAL_TOKEN_SECRET;
    else process.env.MODAL_TOKEN_SECRET = prevModalSec;
  }
});
