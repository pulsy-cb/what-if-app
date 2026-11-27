import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

function spawnMcpClient(args, env) {
  const child = spawn(process.execPath, [path.resolve('dist/mcp/stdio.js'), ...args], {
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  let stdoutBuf = '';
  let stderrBuf = '';
  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8');
    let nl;
    while ((nl = stdoutBuf.indexOf('\n')) >= 0) {
      const line = stdoutBuf.slice(0, nl).trim();
      stdoutBuf = stdoutBuf.slice(nl + 1);
      if (!line) continue;
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        const resolve = pending.get(msg.id);
        pending.delete(msg.id);
        resolve(msg);
      }
    }
  });
  child.stderr.on('data', (chunk) => {
    stderrBuf += chunk.toString('utf8');
  });
  let nextId = 1;
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`RPC ${method} timed out; stderr=${stderrBuf.slice(0, 400)}`));
      }, 15_000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  const close = () =>
    new Promise((resolve) => {
      if (child.exitCode !== null || child.killed) return resolve();
      child.once('close', () => resolve());
      child.kill('SIGTERM');
      setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {}
        resolve();
      }, 2_000).unref?.();
    });
  return { child, rpc, close, getStderr: () => stderrBuf };
}

function runDockerExec(args, payload, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.resolve('dist/mcp/docker-exec.js'), ...args], {
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => (out += c.toString('utf8')));
    child.stderr.on('data', (c) => (err += c.toString('utf8')));
    child.on('error', reject);
    child.on('close', (code) => {
      const marker = out.split('\n').filter((l) => l.startsWith('RESULT_MCP_JSON:')).pop();
      if (!marker) return reject(new Error(`docker-exec exit=${code} stderr=${err}`));
      resolve(JSON.parse(marker.slice('RESULT_MCP_JSON:'.length)));
    });
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
}

test('LIMIT-01 Fail-Closed Default: HTTP /api/* refuses unauthenticated loopback requests (even header-stripping tunnel with rewritten Host) unless .auth-token or WHATIF_AUTH_TOKEN is presented', async () => {
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const { checkCommand } = await import('../dist/tools/shell-policy.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-fc-http-'));
  const app = createApp({
    ...loadConfig(),
    host: '127.0.0.1',
    port: 0,
    dataRoot: dir,
    dbPath: path.join(dir, 'app.db'),
    projectsDir: path.join(dir, 'projects'),
    authToken: null,
    mcpToken: null,
    mcpReviewerToken: null,
    allowUnauthenticatedLocal: false,
    allowedOrigins: [],
    skillDir: null,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    // 1. Raw loopback request simulating a header-stripping TCP tunnel with rewritten Host: 127.0.0.1:<port>
    //    and ZERO proxy/Origin/Referer/Sec-Fetch headers -> MUST fail closed with 401 on EVERY /api/* route!
    for (const [method, urlPath, body] of [
      ['GET', '/api/projects', undefined],
      ['GET', '/api/settings', undefined],
      ['POST', '/api/settings', JSON.stringify({ provider: 'mock' })],
      ['GET', '/api/file?project=x&path=a.txt', undefined],
      ['GET', '/api/mcp-tools', undefined],
      ['POST', '/api/mcp-tool', JSON.stringify({ name: 'whatif_status', arguments: { episode: 'x' } })],
    ]) {
      const r = await fetch(`${base}${urlPath}`, {
        method,
        headers: body ? { 'content-type': 'application/json' } : {},
        body,
      });
      assert.equal(r.status, 401, `default fail-closed server must reject unauthenticated ${method} ${urlPath} (even on raw loopback)`);
    }

    // 2. Public /api/health returns minimal liveness only (no skillDir/node path disclosure)
    const healthUnauth = await (await fetch(`${base}/api/health`)).json();
    assert.deepEqual(healthUnauth, { ok: true });

    // 3. Auto-generated <dataRoot>/.auth-token exists with mode 0600 and unlocks authorized local requests
    const authTokenPath = path.join(dir, '.auth-token');
    assert.equal(fs.existsSync(authTokenPath), true, 'server must persist <dataRoot>/.auth-token by default');
    const mode = fs.statSync(authTokenPath).mode & 0o777;
    assert.equal(mode, 0o600, `.auth-token must be mode 0600, got ${mode.toString(8)}`);
    const localAuthToken = fs.readFileSync(authTokenPath, 'utf8').trim();
    assert.ok(localAuthToken.length >= 32);

    const authedProjects = await fetch(`${base}/api/projects`, {
      headers: { 'x-whatif-token': localAuthToken },
    });
    assert.equal(authedProjects.status, 200, 'authorized local caller with .auth-token must succeed');

    const authedHealth = await (
      await fetch(`${base}/api/health`, { headers: { authorization: `Bearer ${localAuthToken}` } })
    ).json();
    assert.equal(authedHealth.ok, true);
    assert.ok(typeof authedHealth.node === 'string');

    // 4. .auth-token and .mcp-reviewer-token are protected from read_file, write_file, shell, and /api/file
    const projRoot = path.join(dir, 'projects', 'p1');
    fs.mkdirSync(projRoot, { recursive: true });
    fs.writeFileSync(path.join(projRoot, '.auth-token'), 'dummy-local-copy\n');
    fs.writeFileSync(path.join(projRoot, '.mcp-reviewer-token'), 'dummy-rev-copy\n');
    app.db.createProject('p1', 'p1', projRoot);

    for (const secretName of ['.auth-token', '.mcp-reviewer-token']) {
      const apiFile = await fetch(`${base}/api/file?project=p1&path=${secretName}`, {
        headers: { 'x-whatif-token': localAuthToken },
      });
      assert.equal(apiFile.status, 403, `/api/file must block ${secretName}`);
      assert.equal(checkCommand(`cat ${secretName}`).ok, false, `shell cat must block ${secretName}`);
      const reg = defaultRegistry();
      const ctx = { projectId: 'p1', projectRoot: projRoot, dataRoot: dir, skillDir: null, log: () => {} };
      assert.equal((await reg.run('read_file', { path: secretName }, ctx)).ok, false, `read_file must block ${secretName}`);
      assert.equal(
        (await reg.run('write_file', { path: secretName, content: 'x' }, ctx)).ok,
        false,
        `write_file must block ${secretName}`,
      );
    }

    // 5. Explicit opt-in allowUnauthenticatedLocal: true permits clean loopback ONLY (still blocks proxy/cross-site)
    const dirOpt = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-optin-local-'));
    const appOpt = createApp({
      ...loadConfig(),
      host: '127.0.0.1',
      port: 0,
      dataRoot: dirOpt,
      dbPath: path.join(dirOpt, 'app.db'),
      projectsDir: path.join(dirOpt, 'projects'),
      authToken: null,
      allowUnauthenticatedLocal: true,
      allowedOrigins: [],
      skillDir: null,
    });
    await new Promise((r) => appOpt.server.listen(0, '127.0.0.1', r));
    const baseOpt = `http://127.0.0.1:${appOpt.server.address().port}`;
    try {
      assert.equal((await fetch(`${baseOpt}/api/projects`)).status, 200, 'explicit allowUnauthenticatedLocal allows clean loopback');
      assert.equal(
        (await fetch(`${baseOpt}/api/projects`, { headers: { 'cf-connecting-ip': '203.0.113.9' } })).status,
        401,
        'allowUnauthenticatedLocal still blocks proxy headers',
      );
      assert.equal(
        (await fetch(`${baseOpt}/api/projects`, { headers: { 'sec-fetch-site': 'cross-site' } })).status,
        401,
        'allowUnauthenticatedLocal still blocks cross-site fetch',
      );
    } finally {
      await appOpt.close();
      fs.rmSync(dirOpt, { recursive: true, force: true });
    }
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('LIMIT-02 Fail-Closed Default Dual-Role MCP Separation: real coding & reviewer stdio.js subprocesses enforce bidirectional least privilege and block self-validation', async () => {
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');
  const { callMcpTool } = await import('../dist/mcp/service.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-fc-mcp-'));
  const skill = path.join(dir, 'skill');
  fs.mkdirSync(path.join(skill, 'studio', 'src', 'episodes'), { recursive: true });
  fs.writeFileSync(path.join(skill, 'studio', 'package.json'), JSON.stringify({ name: 'studio', private: true }));
  fs.writeFileSync(path.join(skill, 'studio', 'src', 'episodes', 'index.ts'), 'export const EPISODES = [];\n');

  const app = createApp({
    ...loadConfig(),
    host: '127.0.0.1',
    port: 0,
    dataRoot: dir,
    dbPath: path.join(dir, 'app.db'),
    projectsDir: path.join(dir, 'projects'),
    skillDir: skill,
    authToken: null,
    mcpToken: null,
    mcpReviewerToken: null,
    allowSharedMcpReview: false,
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;

  let codingClient = null;
  let reviewerClient = null;
  try {
    // Verify TWO distinct 0600 MCP token files are auto-generated by default
    const codingTokPath = path.join(dir, '.mcp-token');
    const reviewerTokPath = path.join(dir, '.mcp-reviewer-token');
    assert.equal(fs.existsSync(codingTokPath), true, '.mcp-token must exist by default');
    assert.equal(fs.existsSync(reviewerTokPath), true, '.mcp-reviewer-token must exist by default');
    assert.equal(fs.statSync(reviewerTokPath).mode & 0o777, 0o600);
    const codingTok = fs.readFileSync(codingTokPath, 'utf8').trim();
    const reviewerTok = fs.readFileSync(reviewerTokPath, 'utf8').trim();
    assert.notEqual(codingTok, reviewerTok, 'coding and reviewer MCP tokens must be distinct');

    const cleanEnv = {
      PATH: process.env.PATH ?? '',
      HOME: process.env.HOME ?? '',
      WHATIF_PORT: String(port),
      WHATIF_STUDIO_HOST: '127.0.0.1',
      WHATIF_HOST_DATA: dir,
    };
    codingClient = spawnMcpClient([], cleanEnv);
    reviewerClient = spawnMcpClient(['--role', 'reviewer'], cleanEnv);
    const initCoding = await codingClient.rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'coding-agent', version: '1.0' } });
    assert.equal(initCoding.result.serverInfo.name, 'whatif-studio');
    const initRev = await reviewerClient.rpc('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'reviewer-subagent', version: '1.0' } });
    assert.equal(initRev.result.serverInfo.name, 'whatif-reviewer');

    // 1. Least-privilege tool lists per role
    const codingTools = (await codingClient.rpc('tools/list')).result.tools.map((t) => t.name);
    assert.ok(codingTools.includes('whatif_create_project'));
    assert.ok(codingTools.includes('whatif_edit_shot'));
    assert.ok(codingTools.includes('whatif_run'));
    assert.equal(codingTools.includes('whatif_save_review'), false, 'coding MCP server must NOT advertise whatif_save_review');
    assert.equal(codingTools.includes('whatif_review_pack'), false, 'coding MCP server must NOT advertise whatif_review_pack');

    const reviewerTools = (await reviewerClient.rpc('tools/list')).result.tools.map((t) => t.name);
    assert.ok(reviewerTools.includes('whatif_review_pack'));
    assert.ok(reviewerTools.includes('whatif_save_review'));
    assert.ok(reviewerTools.includes('whatif_read_file'));
    assert.equal(reviewerTools.includes('whatif_write_file'), false, 'reviewer MCP server must NOT advertise whatif_write_file');
    assert.equal(reviewerTools.includes('whatif_edit_shot'), false, 'reviewer MCP server must NOT advertise whatif_edit_shot');
    assert.equal(reviewerTools.includes('whatif_run'), false, 'reviewer MCP server must NOT advertise whatif_run');

    // 2. Coding subprocess scaffolds & edits episode normally
    const created = await codingClient.rpc('tools/call', {
      name: 'whatif_create_project',
      arguments: { episode: 'dual-ep', aspect: '9:16' },
    });
    assert.equal(created.result.isError, false, created.result.content[0]?.text);
    const projRoot = path.join(dir, 'projects', 'dual-ep');
    const outDir = path.join(projRoot, 'out', 'dual-ep');
    fs.mkdirSync(path.join(outDir, 'sheets'), { recursive: true });
    fs.writeFileSync(path.join(outDir, 'storyboard.jpg'), Buffer.from('BOARD_1'));
    fs.writeFileSync(path.join(outDir, 'sheets', 'sheet-01.jpg'), Buffer.from('SHEET_1'));

    // 3. Coding subprocess CANNOT self-validate (both review_pack and save_review refused!)
    const codingPack = await codingClient.rpc('tools/call', {
      name: 'whatif_review_pack',
      arguments: { episode: 'dual-ep' },
    });
    assert.equal(codingPack.result.isError, true, 'coding subprocess must be refused whatif_review_pack');

    // 4. Reviewer subprocess CANNOT mutate project files or run pipeline steps!
    for (const [badTool, badArgs] of [
      ['whatif_write_file', { episode: 'dual-ep', path: 'out/dual-ep/hack.txt', content: 'x' }],
      ['whatif_edit_shot', { episode: 'dual-ep', id: 'S1', code: 'export const S1 = () => null;' }],
      ['whatif_run', { episode: 'dual-ep', step: 'render' }],
    ]) {
      const res = await reviewerClient.rpc('tools/call', { name: badTool, arguments: badArgs });
      assert.equal(res.result.isError, true, `reviewer subprocess must be refused mutating tool ${badTool}`);
    }

    // 5. Reviewer subprocess runs whatif_review_pack -> gets packToken
    const revPack = await reviewerClient.rpc('tools/call', {
      name: 'whatif_review_pack',
      arguments: { episode: 'dual-ep' },
    });
    assert.equal(revPack.result.isError, false, revPack.result.content[0]?.text);
    const packToken = /packToken:\s*([0-9a-f]+)/i.exec(revPack.result.content[0]?.text ?? '')?.[1];
    assert.ok(packToken);

    // 6. Even if coding subprocess somehow obtained that exact packToken, whatif_save_review STILL refuses coding role!
    const stolenSave = await codingClient.rpc('tools/call', {
      name: 'whatif_save_review',
      arguments: { episode: 'dual-ep', packToken, pass: true, summary: 'Stolen self-approval', issues: [] },
    });
    assert.equal(stolenSave.result.isError, true, 'coding subprocess MUST be refused whatif_save_review even with valid packToken');

    // 7. Reviewer subprocess submits verdict -> SUCCEEDS with roleSeparationEnforced: true & callerRole: 'reviewer'
    const revSave = await reviewerClient.rpc('tools/call', {
      name: 'whatif_save_review',
      arguments: { episode: 'dual-ep', packToken, pass: true, summary: 'Independent visual audit passed.', issues: [] },
    });
    assert.equal(revSave.result.isError, false, revSave.result.content[0]?.text);
    const saved = JSON.parse(fs.readFileSync(path.join(outDir, 'review.json'), 'utf8'));
    assert.equal(saved.pass, true);
    assert.equal(saved.callerRole, 'reviewer');
    assert.equal(saved.roleSeparationEnforced, true);

    // 8. Real docker-exec.js subprocess ALSO enforces role separation (cannot bypass!)
    const dockerEnv = {
      ...cleanEnv,
      WHATIF_DATA: dir,
      WHATIF_DB: path.join(dir, 'app.db'),
      WHATIF_SKILL_DIR: skill,
    };
    const deCodingSave = await runDockerExec([], { name: 'whatif_save_review', arguments: { episode: 'dual-ep', packToken, pass: true, summary: 'bypass' } }, dockerEnv);
    assert.equal(deCodingSave.ok, false, 'docker-exec default coding role must refuse whatif_save_review');
    const deRevWrite = await runDockerExec(['--role', 'reviewer'], { name: 'whatif_write_file', arguments: { episode: 'dual-ep', path: 'out/dual-ep/x.txt', content: 'x' } }, dockerEnv);
    assert.equal(deRevWrite.ok, false, 'docker-exec reviewer role must refuse whatif_write_file');

    // 9. A legacy unseparated review (roleSeparationEnforced: false) is REFUSED by render when separation is enforced!
    saved.roleSeparationEnforced = false;
    saved.callerRole = 'shared-mcp';
    fs.writeFileSync(path.join(outDir, 'review.json'), JSON.stringify(saved, null, 2));
    const renderAfterDowngrade = await callMcpTool(
      { db: app.db, bus: app.bus, config: app.config, registry: app.registry, callerRole: 'coding-mcp' },
      'whatif_run',
      { episode: 'dual-ep', step: 'render' },
    );
    assert.equal(renderAfterDowngrade.ok, false, 'render must refuse a review.json whose roleSeparationEnforced is false when server enforces separation');
    assert.match(renderAfterDowngrade.summary, /STOP BEFORE RENDER|independent reviewer/i);
  } finally {
    await Promise.all([codingClient?.close(), reviewerClient?.close()]);
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
