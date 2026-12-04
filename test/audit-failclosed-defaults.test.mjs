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

