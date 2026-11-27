import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';

function loadPlaywright() {
  const candidates = [
    path.dirname(path.dirname(process.execPath)) + '/lib/node_modules/',
    '/home/azy/.nvm/versions/node/v24.14.0/lib/node_modules/',
    process.cwd() + '/node_modules/',
  ];
  for (const base of candidates) {
    try {
      const req = createRequire(base);
      const pw = req('playwright');
      if (pw?.chromium) return pw;
    } catch {
      /* try next */
    }
  }
  return null;
}

function findChromeExecutable() {
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

function httpRaw(port, method, urlPath, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const payload =
      body === undefined
        ? undefined
        : typeof body === 'string'
          ? Buffer.from(body, 'utf8')
          : Buffer.isBuffer(body)
            ? body
            : Buffer.from(JSON.stringify(body), 'utf8');
    const reqHeaders = { ...headers };
    if (payload !== undefined && !Object.keys(reqHeaders).some((k) => k.toLowerCase() === 'content-length')) {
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
        resolve({ status: res.statusCode, headers: res.headers, raw, json });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function runInviteCli(args, env = {}) {
  const cliPath = path.resolve('dist/cli/invite.js');
  return execFileSync(process.execPath, [cliPath, ...args], {
    env: { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', ...env },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function extractSetCookies(headers) {
  const sc = headers['set-cookie'];
  if (!sc) return [];
  return Array.isArray(sc) ? sc : [sc];
}

function findCookieHeader(setCookies, name) {
  return setCookies.find((c) => c.startsWith(`${name}=`)) ?? null;
}

function cookiePair(setCookieStr) {
  return setCookieStr.split(';')[0];
}

function extractMetaCsrf(html) {
  const m = /<meta\s+name="whatif-csrf"\s+content="([^"]+)"/i.exec(html);
  return m?.[1] ?? '';
}

async function fetchInviteCsrf(port, extraHeaders = {}) {
  const res = await httpRaw(port, 'GET', '/invite', { headers: extraHeaders });
  assert.equal(res.status, 200, `GET /invite failed with ${res.status}: ${res.raw}`);
  const csrfToken = extractMetaCsrf(res.raw);
  const csrfSetCookie = findCookieHeader(extractSetCookies(res.headers), 'whatif_invite_csrf');
  assert.ok(csrfToken.length >= 32, 'GET /invite must embed high-entropy CSRF meta token');
  assert.ok(csrfSetCookie, 'GET /invite must set HttpOnly whatif_invite_csrf cookie');
  assert.match(csrfSetCookie, /HttpOnly/i);
  assert.match(csrfSetCookie, /SameSite=Strict/i);
  return { csrfToken, csrfCookie: cookiePair(csrfSetCookie), csrfSetCookie, res };
}

test('Owner Invite CLI & Storage: local-CLI-only issuance, 0600 private store, hash-only persistence, zero permanent token disclosure, and secret file guards', async () => {
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');
  const { defaultRegistry } = await import('../dist/tools/index.js');
  const { checkCommand } = await import('../dist/tools/shell-policy.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-inv-cli-'));
  try {
    const outJson = runInviteCli([
      'create',
      '--data',
      dir,
      '--origin',
      'https://studio.example.test',
      '--ttl',
      '600',
      '--label',
      'fixture-owner',
      '--json',
    ]);
    const issued = JSON.parse(outJson);
    assert.ok(issued.id.startsWith('inv_'));
    assert.equal(issued.origin, 'https://studio.example.test');
    assert.ok(issued.url.startsWith('https://studio.example.test/invite#'), 'invite URL must use fragment (#<token>) so proxies/referrers do not log the secret');
    const rawToken = issued.url.split('#')[1];
    assert.ok(rawToken && rawToken.length >= 40, 'invite token must have high entropy');

    // Store file must exist with strict mode 0600
    const storePath = path.join(dir, '.owner-invites.db');
    assert.equal(fs.existsSync(storePath), true);
    const mode = fs.statSync(storePath).mode & 0o777;
    assert.equal(mode, 0o600, `.owner-invites.db must be mode 0600, got ${mode.toString(8)}`);

    // Raw DB bytes must NEVER contain the plaintext token — only its SHA-256 hash
    const rawBytes = fs.readFileSync(storePath).toString('latin1');
    assert.equal(rawBytes.includes(rawToken), false, 'plaintext invite token must NEVER be stored in .owner-invites.db');
    const expectedHash = crypto.createHash('sha256').update(rawToken, 'utf8').digest('hex');
    assert.equal(rawBytes.includes(expectedHash), true, 'SHA-256 hash of invite token must be stored server-side');

    // CLI `list` must never disclose plaintext token or hash (no permanent token disclosure)
    const listOut = runInviteCli(['list', '--data', dir, '--json']);
    assert.equal(listOut.includes(rawToken), false, 'CLI list must never disclose plaintext token');
    assert.equal(listOut.includes(expectedHash), false, 'CLI list must never disclose token hash');
    const listJson = JSON.parse(listOut);
    assert.equal(listJson.invites.length, 1);
    assert.equal(listJson.invites[0].id, issued.id);
    assert.equal(listJson.invites[0].status, 'pending');

    // Invalid --origin must fail loudly
    assert.throws(
      () => runInviteCli(['create', '--data', dir, '--origin', 'https://studio.example.test/evil']),
      /invalid --origin/i,
    );
    assert.throws(
      () => runInviteCli(['create', '--data', dir, '--origin', 'javascript:alert(1)']),
      /invalid --origin/i,
    );

    // No HTTP issuance/list/revoke endpoints exist, and .owner-invites.db is protected from /api/file, read_file, write_file, shell
    const app = createApp({
      ...loadConfig(),
      host: '127.0.0.1',
      port: 0,
      dataRoot: dir,
      dbPath: path.join(dir, 'app.db'),
      projectsDir: path.join(dir, 'projects'),
      authToken: 'dummy-admin-token-0123456789abcdef',
      allowUnauthenticatedLocal: false,
      allowedOrigins: [],
      skillDir: null,
    });
    const projRoot = path.join(dir, 'projects', 'p1');
    fs.mkdirSync(projRoot, { recursive: true });
    fs.writeFileSync(path.join(projRoot, '.owner-invites.db'), 'dummy-copy\n');
    app.db.createProject('p1', 'Fixture P1', projRoot);
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const port = app.server.address().port;
    try {
      for (const [m, p] of [
        ['POST', '/api/auth/invite/create'],
        ['POST', '/api/auth/invites'],
        ['GET', '/api/auth/invites'],
        ['DELETE', `/api/auth/invites/${issued.id}`],
      ]) {
        const r = await httpRaw(port, m, p, {
          headers: { 'x-whatif-token': 'dummy-admin-token-0123456789abcdef', 'content-type': 'application/json' },
          body: m === 'POST' ? {} : undefined,
        });
        assert.equal(r.status, 404, `HTTP ${m} ${p} must not exist (local CLI issuance only)`);
      }

      const fileRes = await httpRaw(port, 'GET', '/api/file?project=p1&path=.owner-invites.db', {
        headers: { 'x-whatif-token': 'dummy-admin-token-0123456789abcdef' },
      });
      assert.equal(fileRes.status, 403, '/api/file must block .owner-invites.db');
      assert.equal(checkCommand('cat .owner-invites.db').ok, false, 'shell cat must block .owner-invites.db');
      const reg = defaultRegistry();
      const ctx = { projectId: 'p1', projectRoot: projRoot, dataRoot: dir, skillDir: null, log: () => {} };
      assert.equal((await reg.run('read_file', { path: '.owner-invites.db' }, ctx)).ok, false);
      assert.equal((await reg.run('write_file', { path: '.owner-invites.db', content: 'x' }, ctx)).ok, false);
    } finally {
      await app.close();
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Owner Invite HTTP Security: preview (GET/HEAD) never consumes, bad Origin/CSRF/proxy blocked without consuming, concurrent one-time activation, replay, expiry, revoke, fixture data, logout, and existing login preserved', async () => {
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-inv-http-'));
  const DUMMY_AUTH_TOKEN = 'dummy-existing-auth-token-0123456789abcdef';
  const app = createApp({
    ...loadConfig(),
    host: '127.0.0.1',
    port: 0,
    dataRoot: dir,
    dbPath: path.join(dir, 'app.db'),
    projectsDir: path.join(dir, 'projects'),
    skillDir: null,
    authToken: DUMMY_AUTH_TOKEN,
    allowUnauthenticatedLocal: false,
    allowedOrigins: [],
  });

  // Seed isolated fixture data
  app.db.setSetting('provider', 'mock');
  app.db.setSetting('model', 'mock-fixture-v1');
  const fixtureRoot = path.join(dir, 'projects', 'fixture-ep');
  fs.mkdirSync(fixtureRoot, { recursive: true });
  fs.writeFileSync(path.join(fixtureRoot, 'NOTES.md'), 'Isolated fixture secret note #42\n');
  app.db.createProject('fixture-ep', 'Fixture Episode', fixtureRoot);

  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const exactLocalOrigin = `http://127.0.0.1:${port}`;

  try {
    // Issue invite via real local CLI
    const issued = JSON.parse(
      runInviteCli(['create', '--data', dir, '--origin', exactLocalOrigin, '--ttl', '600', '--json']),
    );
    const token = issued.url.split('#')[1];

    // 1. Messaging preview & GET/HEAD requests MUST NEVER consume the token!
    const previewAgents = [
      'WhatsApp/2.23.20.0',
      'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
      'facebookexternalhit/1.1',
      'TelegramBot (like TwitterBot)',
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_11_1) AppleWebKit/601.2.4 (KHTML, like Gecko) Version/9.0.1 Safari/601.2.4 facebookexternalhit/1.1 Facebot Twitterbot/1.0',
    ];
    for (const ua of previewAgents) {
      const hRes = await httpRaw(port, 'HEAD', '/invite', { headers: { 'user-agent': ua } });
      assert.equal(hRes.status, 200);
      assert.match(String(hRes.headers['cache-control'] ?? ''), /no-store/i);
      assert.equal(hRes.headers['referrer-policy'], 'no-referrer');
      assert.match(String(hRes.headers['x-robots-tag'] ?? ''), /noindex/i);
      assert.equal(hRes.headers['x-frame-options'], 'DENY');
      assert.match(String(hRes.headers['content-security-policy'] ?? ''), /frame-ancestors 'none'/);

      const gQuery = await httpRaw(port, 'GET', `/invite?token=${encodeURIComponent(token)}`, { headers: { 'user-agent': ua } });
      assert.equal(gQuery.status, 200);
      assert.equal(gQuery.raw.includes(token), false, 'GET /invite must never reflect query token into HTML');

      const gPath = await httpRaw(port, 'GET', `/invite/${encodeURIComponent(token)}`, { headers: { 'user-agent': ua } });
      assert.equal(gPath.status, 404);
      assert.equal(gPath.raw.includes(token), false);
    }

    // GET / HEAD to activation endpoint -> 405 Method Not Allowed, never consumes!
    const getAct = await httpRaw(port, 'GET', `/api/auth/invite/activate?token=${encodeURIComponent(token)}`);
    assert.equal(getAct.status, 405);
    assert.equal(getAct.headers['allow'], 'POST');
    const headAct = await httpRaw(port, 'HEAD', '/api/auth/invite/activate');
    assert.equal(headAct.status, 405);

    assert.equal(app.invites.peekStatus(token), 'pending', 'GET/HEAD and messaging previews must NEVER consume the invite');

    // 2. Bad Origin, missing Origin, wrong port/host/scheme, cross-site, missing/bad CSRF, wrong Content-Type, untrusted proxy
    //    MUST ALL BE REJECTED WITHOUT CONSUMING THE INVITE!
    const { csrfToken, csrfCookie } = await fetchInviteCsrf(port);

    // 2a. Missing Origin
    const noOrigin = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
      headers: {
        'content-type': 'application/json',
        cookie: csrfCookie,
        'x-whatif-csrf': csrfToken,
      },
      body: { token },
    });
    assert.equal(noOrigin.status, 403, 'missing Origin must be rejected with 403');

    // 2b. Bad Origins (evil host, wrong port, wrong loopback alias, wrong scheme, null)
    for (const badOrigin of [
      'https://evil.example',
      `http://127.0.0.1:${port + 1}`,
      `http://localhost:${port}`,
      `https://127.0.0.1:${port}`,
      'null',
    ]) {
      const r = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
        headers: {
          'content-type': 'application/json',
          origin: badOrigin,
          cookie: csrfCookie,
          'x-whatif-csrf': csrfToken,
        },
        body: { token },
      });
      assert.equal(r.status, 403, `bad Origin "${badOrigin}" must be rejected with 403`);
    }

    // 2c. Sec-Fetch-Site: cross-site & same-site
    for (const badSfs of ['cross-site', 'same-site']) {
      const r = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
        headers: {
          'content-type': 'application/json',
          origin: exactLocalOrigin,
          'sec-fetch-site': badSfs,
          cookie: csrfCookie,
          'x-whatif-csrf': csrfToken,
        },
        body: { token },
      });
      assert.equal(r.status, 403, `Sec-Fetch-Site: ${badSfs} must be rejected with 403`);
    }

    // 2d. Missing CSRF header / missing CSRF cookie / wrong CSRF header
    const noCsrfHeader = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
      headers: {
        'content-type': 'application/json',
        origin: exactLocalOrigin,
        cookie: csrfCookie,
      },
      body: { token },
    });
    assert.equal(noCsrfHeader.status, 403, 'missing X-Whatif-CSRF must be rejected with 403');

    const noCsrfCookie = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
      headers: {
        'content-type': 'application/json',
        origin: exactLocalOrigin,
        'x-whatif-csrf': csrfToken,
      },
      body: { token },
    });
    assert.equal(noCsrfCookie.status, 403, 'missing CSRF cookie must be rejected with 403');

    const badCsrfHeader = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
      headers: {
        'content-type': 'application/json',
        origin: exactLocalOrigin,
        cookie: csrfCookie,
        'x-whatif-csrf': 'wrong-csrf-token-0123456789abcdefghijklmnopqrstuvwxyz',
      },
      body: { token },
    });
    assert.equal(badCsrfHeader.status, 403, 'mismatched CSRF token must be rejected with 403');

    // 2e. Non-JSON Content-Type (simple form CSRF)
    const badCt = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        origin: exactLocalOrigin,
        cookie: csrfCookie,
        'x-whatif-csrf': csrfToken,
      },
      body: `token=${encodeURIComponent(token)}`,
    });
    assert.equal(badCt.status, 415, 'form content-type must be rejected with 415');

    // 2f. Spoofed proxy headers on local-only server (allowedOrigins is empty -> untrusted proxy!)
    const untrustedProxy = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
      headers: {
        'content-type': 'application/json',
        origin: exactLocalOrigin,
        'x-forwarded-proto': 'https',
        'x-forwarded-for': '203.0.113.5',
        cookie: csrfCookie,
        'x-whatif-csrf': csrfToken,
      },
      body: { token },
    });
    assert.equal(untrustedProxy.status, 403, 'untrusted proxy headers must be rejected with 403');

    // Verify invite is STILL pending after ALL rejected attempts!
    assert.equal(app.invites.peekStatus(token), 'pending', 'failed Origin/CSRF/proxy checks must NEVER consume the invite');

    // 3. Concurrent One-Time Consumption: 12 simultaneous requests with distinct valid CSRF pairs -> EXACTLY 1 succeeds!
    const csrfPairs = await Promise.all(Array.from({ length: 12 }, () => fetchInviteCsrf(port)));
    const raceResults = await Promise.all(
      csrfPairs.map((pair) =>
        httpRaw(port, 'POST', '/api/auth/invite/activate', {
          headers: {
            'content-type': 'application/json',
            origin: exactLocalOrigin,
            'sec-fetch-site': 'same-origin',
            cookie: pair.csrfCookie,
            'x-whatif-csrf': pair.csrfToken,
          },
          body: { token },
        }),
      ),
    );
    const winners = raceResults.filter((r) => r.status === 200);
    const losers = raceResults.filter((r) => r.status === 401);
    assert.equal(winners.length, 1, `concurrent activation must allow STRICTLY 1 winner, got ${winners.length}`);
    assert.equal(losers.length, 11, `remaining 11 concurrent attempts must return 401, got ${losers.length}`);
    assert.equal(app.invites.peekStatus(token), 'consumed');

    const winner = winners[0];
    assert.deepEqual(winner.json, { ok: true, authenticated: true });
    const sessSetCookie = findCookieHeader(extractSetCookies(winner.headers), 'whatif_session');
    assert.ok(sessSetCookie, 'successful activation must set whatif_session cookie');
    assert.match(sessSetCookie, /HttpOnly/i);
    assert.match(sessSetCookie, /SameSite=Strict/i);
    assert.equal(sessSetCookie.includes(token), false, 'session cookie must be opaque sid, never invite token');
    const sessCookie = cookiePair(sessSetCookie);

    // 4. Sequential replay MUST fail with 401 and set no session cookie
    const replayCsrf = await fetchInviteCsrf(port);
    const replayRes = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
      headers: {
        'content-type': 'application/json',
        origin: exactLocalOrigin,
        'sec-fetch-site': 'same-origin',
        cookie: replayCsrf.csrfCookie,
        'x-whatif-csrf': replayCsrf.csrfToken,
      },
      body: { token },
    });
    assert.equal(replayRes.status, 401, 'replayed invite token must return 401');
    assert.equal(findCookieHeader(extractSetCookies(replayRes.headers), 'whatif_session'), null);

    // 5. Authenticated session can read actual isolated fixture data!
    const projRes = await httpRaw(port, 'GET', '/api/projects', { headers: { cookie: sessCookie } });
    assert.equal(projRes.status, 200);
    assert.ok(projRes.json.some((p) => p.id === 'fixture-ep' && p.name === 'Fixture Episode'));

    const settingsRes = await httpRaw(port, 'GET', '/api/settings', { headers: { cookie: sessCookie } });
    assert.equal(settingsRes.status, 200);
    assert.equal(settingsRes.json.provider, 'mock');
    assert.equal(settingsRes.json.model, 'mock-fixture-v1');

    const fileRes = await httpRaw(port, 'GET', '/api/file?project=fixture-ep&path=NOTES.md', { headers: { cookie: sessCookie } });
    assert.equal(fileRes.status, 200);
    assert.match(fileRes.raw, /Isolated fixture secret note #42/);

    // Authenticated mutation enforces exact Origin (rejects wrong port!)
    const badMutOrigin = await httpRaw(port, 'POST', '/api/settings', {
      headers: {
        'content-type': 'application/json',
        origin: `http://127.0.0.1:${port + 1}`,
        cookie: sessCookie,
      },
      body: { model: 'hijacked' },
    });
    assert.equal(badMutOrigin.status, 403, 'wrong loopback port Origin must be blocked on authenticated mutation');

    // 6. Logout revokes session server-side & clears cookie; subsequent replay fails closed with 401
    const logoutNoOrigin = await httpRaw(port, 'POST', '/api/auth/logout', {
      headers: { 'content-type': 'application/json', cookie: sessCookie },
      body: {},
    });
    assert.equal(logoutNoOrigin.status, 403, 'logout without Origin/Sec-Fetch-Site must fail CSRF');

    const logoutOk = await httpRaw(port, 'POST', '/api/auth/logout', {
      headers: {
        'content-type': 'application/json',
        origin: exactLocalOrigin,
        'sec-fetch-site': 'same-origin',
        cookie: sessCookie,
      },
      body: {},
    });
    assert.equal(logoutOk.status, 200);
    const clearedCookie = findCookieHeader(extractSetCookies(logoutOk.headers), 'whatif_session');
    assert.ok(clearedCookie && /Max-Age=0/i.test(clearedCookie), 'logout must expire whatif_session cookie');

    const afterLogout = await httpRaw(port, 'GET', '/api/projects', { headers: { cookie: sessCookie } });
    assert.equal(afterLogout.status, 401, 'revoked invite session cookie must return 401 after logout');

    // 7. Expiry: expired invite is rejected with 401
    const shortIssued = JSON.parse(
      runInviteCli(['create', '--data', dir, '--origin', exactLocalOrigin, '--ttl', '1', '--json']),
    );
    const shortToken = shortIssued.url.split('#')[1];
    await new Promise((r) => setTimeout(r, 1150));
    assert.equal(app.invites.peekStatus(shortToken), 'expired');
    const expCsrf = await fetchInviteCsrf(port);
    const expRes = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
      headers: {
        'content-type': 'application/json',
        origin: exactLocalOrigin,
        'sec-fetch-site': 'same-origin',
        cookie: expCsrf.csrfCookie,
        'x-whatif-csrf': expCsrf.csrfToken,
      },
      body: { token: shortToken },
    });
    assert.equal(expRes.status, 401, 'expired invite must be rejected with 401');

    // 8. Revocation via local CLI rejects pending invite with 401
    const revIssued = JSON.parse(
      runInviteCli(['create', '--data', dir, '--origin', exactLocalOrigin, '--ttl', '600', '--json']),
    );
    const revToken = revIssued.url.split('#')[1];
    runInviteCli(['revoke', revIssued.id, '--data', dir]);
    assert.equal(app.invites.peekStatus(revToken), 'revoked');
    const revCsrf = await fetchInviteCsrf(port);
    const revRes = await httpRaw(port, 'POST', '/api/auth/invite/activate', {
      headers: {
        'content-type': 'application/json',
        origin: exactLocalOrigin,
        'sec-fetch-site': 'same-origin',
        cookie: revCsrf.csrfCookie,
        'x-whatif-csrf': revCsrf.csrfToken,
      },
      body: { token: revToken },
    });
    assert.equal(revRes.status, 401, 'revoked invite must be rejected with 401');

    // 9. Existing auth is completely preserved (POST /api/auth/login + x-whatif-token + Bearer + logout)
    const loginRes = await httpRaw(port, 'POST', '/api/auth/login', {
      headers: { 'content-type': 'application/json', origin: exactLocalOrigin },
      body: { token: DUMMY_AUTH_TOKEN },
    });
    assert.equal(loginRes.status, 200, 'existing /api/auth/login must keep working');
    const loginSessCookie = cookiePair(findCookieHeader(extractSetCookies(loginRes.headers), 'whatif_session'));
    assert.equal((await httpRaw(port, 'GET', '/api/projects', { headers: { cookie: loginSessCookie } })).status, 200);
    assert.equal((await httpRaw(port, 'GET', '/api/projects', { headers: { 'x-whatif-token': DUMMY_AUTH_TOKEN } })).status, 200);
    assert.equal((await httpRaw(port, 'GET', '/api/projects', { headers: { authorization: `Bearer ${DUMMY_AUTH_TOKEN}` } })).status, 200);
  } finally {
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Owner Invite Strict Proxy Trust Boundary & Exact Origins: trusted HTTPS proxy sets Secure HttpOnly SameSite=Strict cookie, enforces exact origin & proto, blocks untrusted proxies and .auth-token over proxy', async () => {
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  const PUBLIC_ORIGIN = 'https://studio.example.test';
  const PUBLIC_HOST = 'studio.example.test';

  // Case A: Trusted loopback proxy with allowedOrigins=['https://studio.example.test'] and authToken=null
  //         -> .auth-token file fallback remains BLOCKED over proxy (401), while CLI-issued invite works over exact HTTPS origin with Secure cookie!
  const dirA = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-inv-proxy-a-'));
  const appA = createApp({
    ...loadConfig(),
    host: '127.0.0.1',
    port: 0,
    dataRoot: dirA,
    dbPath: path.join(dirA, 'app.db'),
    projectsDir: path.join(dirA, 'projects'),
    skillDir: null,
    authToken: null,
    allowUnauthenticatedLocal: false,
    allowedOrigins: [PUBLIC_ORIGIN, 'https://other.example.test'],
  });
  const proxiedProjRoot = path.join(dirA, 'projects', 'proxy-fixture');
  fs.mkdirSync(proxiedProjRoot, { recursive: true });
  appA.db.createProject('proxy-fixture', 'Proxied Fixture', proxiedProjRoot);
  await new Promise((r) => appA.server.listen(0, '127.0.0.1', r));
  const portA = appA.server.address().port;

  try {
    // Local .auth-token MUST still be refused over proxy when WHATIF_AUTH_TOKEN is unset!
    const localAuthToken = fs.readFileSync(path.join(dirA, '.auth-token'), 'utf8').trim();
    const localTokOverProxy = await httpRaw(portA, 'GET', '/api/projects', {
      headers: {
        host: PUBLIC_HOST,
        'cf-connecting-ip': '203.0.113.42',
        'x-forwarded-proto': 'https',
        'x-whatif-token': localAuthToken,
      },
    });
    assert.equal(localTokOverProxy.status, 401, 'local .auth-token fallback must stay blocked over proxy');

    // Issue invite via local CLI for the exact public origin
    const issued = JSON.parse(
      runInviteCli(['create', '--data', dirA, '--origin', PUBLIC_ORIGIN, '--ttl', '600', '--json']),
    );
    const token = issued.url.split('#')[1];

    // Downgraded HTTP proxy for HTTPS-only allowed origin must be rejected!
    const downgradedGet = await httpRaw(portA, 'GET', '/invite', {
      headers: {
        host: PUBLIC_HOST,
        'cf-connecting-ip': '203.0.113.42',
        'x-forwarded-proto': 'http',
      },
    });
    assert.equal(downgradedGet.status, 403, 'HTTP downgrade on HTTPS-only public origin must be rejected');

    // Forbidden Host header over proxy -> 403
    const badHost = await httpRaw(portA, 'GET', '/invite', {
      headers: {
        host: 'attacker.example.test',
        'cf-connecting-ip': '203.0.113.42',
        'x-forwarded-proto': 'https',
      },
    });
    assert.equal(badHost.status, 403, 'unlisted Host header must be rejected');

    // Trusted HTTPS proxy GET /invite -> sets Secure + HttpOnly + SameSite=Strict CSRF cookie
    const proxyHeaders = {
      host: PUBLIC_HOST,
      'cf-connecting-ip': '203.0.113.42',
      'x-forwarded-proto': 'https',
      'cf-visitor': '{"scheme":"https"}',
    };
    const { csrfToken, csrfCookie, csrfSetCookie } = await fetchInviteCsrf(portA, proxyHeaders);
    assert.match(csrfSetCookie, /;\s*Secure\b/i, 'CSRF cookie behind trusted HTTPS proxy must include Secure');

    // Wrong scheme / wrong port / cross-origin mismatch against Host / loopback origin on proxied POST must be rejected without consuming
    for (const badOrigin of [
      'http://studio.example.test',
      'https://studio.example.test:8443',
      'https://studio.example.test.evil.com',
      'https://other.example.test',
      `http://127.0.0.1:${portA}`,
    ]) {
      const r = await httpRaw(portA, 'POST', '/api/auth/invite/activate', {
        headers: {
          ...proxyHeaders,
          'content-type': 'application/json',
          origin: badOrigin,
          cookie: csrfCookie,
          'x-whatif-csrf': csrfToken,
        },
        body: { token },
      });
      assert.equal(r.status, 403, `proxied activation with bad Origin "${badOrigin}" must be rejected`);
    }

    // Protocol contradiction (Origin https://... with X-Forwarded-Proto: http) -> 403
    const protoMismatch = await httpRaw(portA, 'POST', '/api/auth/invite/activate', {
      headers: {
        host: PUBLIC_HOST,
        'cf-connecting-ip': '203.0.113.42',
        'x-forwarded-proto': 'http',
        'content-type': 'application/json',
        origin: PUBLIC_ORIGIN,
        cookie: csrfCookie,
        'x-whatif-csrf': csrfToken,
      },
      body: { token },
    });
    assert.equal(protoMismatch.status, 403, 'X-Forwarded-Proto: http contradicting https Origin must be rejected');
    assert.equal(appA.invites.peekStatus(token), 'pending');

    // Valid exact Origin behind trusted HTTPS proxy -> 200 with HttpOnly + Secure + SameSite=Strict session cookie!
    const actRes = await httpRaw(portA, 'POST', '/api/auth/invite/activate', {
      headers: {
        ...proxyHeaders,
        'content-type': 'application/json',
        origin: PUBLIC_ORIGIN,
        'sec-fetch-site': 'same-origin',
        cookie: csrfCookie,
        'x-whatif-csrf': csrfToken,
      },
      body: { token },
    });
    assert.equal(actRes.status, 200, `expected 200, got ${actRes.status}: ${actRes.raw}`);
    const sessSetCookie = findCookieHeader(extractSetCookies(actRes.headers), 'whatif_session');
    assert.ok(sessSetCookie);
    assert.match(sessSetCookie, /HttpOnly/i);
    assert.match(sessSetCookie, /SameSite=Strict/i);
    assert.match(sessSetCookie, /;\s*Secure\b/i, 'session cookie behind trusted HTTPS proxy MUST set Secure');
    const sessCookie = cookiePair(sessSetCookie);

    // Access fixture project through proxy using Secure HttpOnly session cookie
    const proxiedProjects = await httpRaw(portA, 'GET', '/api/projects', {
      headers: {
        ...proxyHeaders,
        'sec-fetch-site': 'same-origin',
        cookie: sessCookie,
      },
    });
    assert.equal(proxiedProjects.status, 200);
    assert.ok(proxiedProjects.json.some((p) => p.id === 'proxy-fixture'));

    // Logout through proxy -> clears cookie with Secure + Max-Age=0 and revokes server session
    const proxiedLogout = await httpRaw(portA, 'POST', '/api/auth/logout', {
      headers: {
        ...proxyHeaders,
        'content-type': 'application/json',
        origin: PUBLIC_ORIGIN,
        'sec-fetch-site': 'same-origin',
        cookie: sessCookie,
      },
      body: {},
    });
    assert.equal(proxiedLogout.status, 200);
    const cleared = findCookieHeader(extractSetCookies(proxiedLogout.headers), 'whatif_session');
    assert.ok(cleared && /Max-Age=0/i.test(cleared) && /;\s*Secure\b/i.test(cleared));

    const replayProxied = await httpRaw(portA, 'GET', '/api/projects', {
      headers: { ...proxyHeaders, cookie: sessCookie },
    });
    assert.equal(replayProxied.status, 401);
  } finally {
    await appA.close();
    fs.rmSync(dirA, { recursive: true, force: true });
  }

  // Case B: Explicit trustedProxies: [] (WHATIF_TRUSTED_PROXIES=none) rejects proxy headers even from 127.0.0.1!
  const dirB = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-inv-proxy-b-'));
  const appB = createApp({
    ...loadConfig(),
    host: '127.0.0.1',
    port: 0,
    dataRoot: dirB,
    dbPath: path.join(dirB, 'app.db'),
    projectsDir: path.join(dirB, 'projects'),
    skillDir: null,
    authToken: 'dummy-token-b-0123456789abcdef',
    allowUnauthenticatedLocal: false,
    allowedOrigins: [PUBLIC_ORIGIN],
    trustedProxies: [],
  });
  await new Promise((r) => appB.server.listen(0, '127.0.0.1', r));
  const portB = appB.server.address().port;
  try {
    const blockedInviteGet = await httpRaw(portB, 'GET', '/invite', {
      headers: { host: PUBLIC_HOST, 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.9' },
    });
    assert.equal(blockedInviteGet.status, 403, 'trustedProxies: [] must reject proxied GET /invite');
  } finally {
    await appB.close();
    fs.rmSync(dirB, { recursive: true, force: true });
  }
});

test('Browser E2E (Owner One-Time Invite): network-isolated Chromium opens fragment URL, scrubs hash without auto-consuming, activates via explicit POST+CSRF, loads fixture data, blocks replay, logs out, and preserves existing ⚙ login', async (t) => {
  const pw = loadPlaywright();
  if (!pw?.chromium) {
    t.skip('Playwright chromium not available in local environment');
    return;
  }
  const { chromium } = pw;
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  const DUMMY_AUTH_TOKEN = 'dummy-browser-existing-token-0123456789abcdef';
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-inv-browser-'));
  const app = createApp({
    ...loadConfig(),
    host: '127.0.0.1',
    port: 0,
    dataRoot: dir,
    dbPath: path.join(dir, 'app.db'),
    projectsDir: path.join(dir, 'projects'),
    skillDir: null,
    authToken: DUMMY_AUTH_TOKEN,
    allowUnauthenticatedLocal: false,
    allowedOrigins: [],
  });

  app.db.setSetting('provider', 'mock');
  app.db.setSetting('model', 'mock-invite-fixture');
  const seedRoot = path.join(dir, 'projects', 'invite-fixture');
  fs.mkdirSync(seedRoot, { recursive: true });
  app.db.createProject('invite-fixture', 'Seed Invite Fixture', seedRoot);

  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;

  // Issue invite via real local CLI (isolated temp dataRoot)
  const issued = JSON.parse(
    runInviteCli(['create', '--data', dir, '--origin', base, '--ttl', '600', '--label', 'browser-e2e', '--json']),
  );
  const inviteUrl = issued.url;
  const rawToken = inviteUrl.split('#')[1];
  assert.ok(rawToken && rawToken.length >= 40);

  const browser = await chromium.launch({
    headless: true,
    executablePath: findChromeExecutable(),
    args: [
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-domain-reliability',
      '--disable-sync',
      '--metrics-recording-only',
      '--no-sandbox',
    ],
  });

  const consoleLogs = [];
  const pageErrors = [];
  const requestedUrls = [];

  try {
    const context = await browser.newContext();
    await context.route('**/*', (route) => {
      const reqUrl = route.request().url();
      requestedUrls.push(reqUrl);
      try {
        const u = new URL(reqUrl);
        if (u.protocol === 'data:' || u.protocol === 'blob:') return route.continue();
        if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') return route.continue();
      } catch {
        /* block malformed */
      }
      return route.abort('blockedbyclient');
    });

    const page = await context.newPage();
    page.on('console', (msg) => consoleLogs.push(msg.text()));
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Open /invite#<token>: URL fragment MUST be scrubbed immediately and token MUST NOT be auto-consumed!
    await page.goto(inviteUrl, { waitUntil: 'networkidle' });
    const afterLoad = await page.evaluate(async () => ({
      href: window.location.href,
      hash: window.location.hash,
      docCookie: document.cookie,
      lsKeys: Object.keys(localStorage),
      ssKeys: Object.keys(sessionStorage),
      settingsStatus: (await fetch('/api/settings')).status,
    }));
    assert.equal(afterLoad.href, `${base}/invite`, 'URL fragment must be scrubbed immediately after load');
    assert.equal(afterLoad.hash, '', 'location.hash must be empty after scrub');
    assert.equal(afterLoad.settingsStatus, 401, 'loading /invite must NOT auto-authenticate or consume token');
    assert.equal(app.invites.peekStatus(rawToken), 'pending', 'invite must still be pending before explicit click');
    assert.equal(afterLoad.docCookie.includes('whatif_invite_csrf'), false, 'CSRF cookie must be HttpOnly');

    // 2. Click explicit Activate button -> POST /api/auth/invite/activate -> redirects to / and loads fixture data
    const actRespPromise = page.waitForResponse(
      (r) => r.url().includes('/api/auth/invite/activate') && r.request().method() === 'POST',
    );
    await page.click('#invite-activate-btn');
    const actResp = await actRespPromise;
    assert.equal(actResp.status(), 200, 'explicit POST activation must succeed with 200');

    await page.waitForURL(`${base}/`, { timeout: 5_000 });
    await page.waitForSelector('#projects li', { timeout: 5_000 });
    const projText = await page.textContent('#projects');
    assert.match(projText ?? '', /Seed Invite Fixture/, 'authenticated owner must see seeded fixture project');

    // Verify HttpOnly SameSite=Strict session cookie and zero localStorage/sessionStorage/document.cookie secrets
    const cookies = await context.cookies(base);
    const sessCookie = cookies.find((c) => c.name === 'whatif_session');
    assert.ok(sessCookie, 'whatif_session cookie must be present');
    assert.equal(sessCookie.httpOnly, true);
    assert.equal(sessCookie.sameSite, 'Strict');
    assert.notEqual(sessCookie.value, rawToken);
    assert.notEqual(sessCookie.value, DUMMY_AUTH_TOKEN);

    const browserState = await page.evaluate(() => ({
      docCookie: document.cookie,
      lsToken: localStorage.getItem('whatif.token'),
      lsAll: JSON.stringify(localStorage),
      ssAll: JSON.stringify(sessionStorage),
    }));
    assert.equal(browserState.docCookie.includes('whatif_session'), false);
    assert.equal(browserState.lsToken, null);
    assert.equal(browserState.lsAll.includes(rawToken), false);
    assert.equal(browserState.ssAll.includes(rawToken), false);

    // 3. Reload keeps authenticated session cleanly
    const reloadSettings = page.waitForResponse((r) => r.url().includes('/api/settings') && r.request().method() === 'GET');
    await page.reload({ waitUntil: 'domcontentloaded' });
    assert.equal((await reloadSettings).status(), 200);
    await page.waitForSelector('#projects li', { timeout: 5_000 });

    // 4. Logout via UI revokes session
    await page.click('#settings-btn');
    await page.waitForFunction(() => Boolean(document.querySelector('#settings')?.open), null, { timeout: 3_000 });
    const logoutPromise = page.waitForResponse((r) => r.url().includes('/api/auth/logout') && r.request().method() === 'POST');
    await page.click('#s-logout');
    assert.equal((await logoutPromise).status(), 200);
    const statusAfterLogout = await page.evaluate(async () => (await fetch('/api/settings')).status);
    assert.equal(statusAfterLogout, 401, 'session must be revoked after logout');

    // 5. Replaying the same invite link in the browser MUST fail with 401
    await page.goto(inviteUrl, { waitUntil: 'networkidle' });
    const replayPromise = page.waitForResponse(
      (r) => r.url().includes('/api/auth/invite/activate') && r.request().method() === 'POST',
    );
    await page.click('#invite-activate-btn');
    assert.equal((await replayPromise).status(), 401, 'replayed invite link must be rejected with 401');
    const stillUnauth = await page.evaluate(async () => (await fetch('/api/settings')).status);
    assert.equal(stillUnauth, 401);

    // 6. Existing ⚙ token login still works cleanly after invite flow
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.click('#settings-btn');
    await page.waitForFunction(() => Boolean(document.querySelector('#settings')?.open), null, { timeout: 3_000 });
    await page.fill('#s-token', DUMMY_AUTH_TOKEN);
    const loginPromise = page.waitForResponse((r) => r.url().includes('/api/auth/login') && r.request().method() === 'POST');
    await page.click('#s-save');
    assert.equal((await loginPromise).status(), 200, 'existing ⚙ token login must remain intact');
    await page.waitForSelector('#projects li', { timeout: 5_000 });

    // 7. Zero leakage of invite token or auth token into console logs, page errors, or network URLs
    //    (Note: Playwright's route.request().url() for page.goto(inviteUrl) strips fragments per Fetch/HTTP spec!)
    const allRecorded = [...consoleLogs, ...pageErrors, ...requestedUrls].join('\n');
    assert.equal(allRecorded.includes(rawToken), false, 'invite token must NEVER appear in console logs, page errors, or HTTP request URLs');
    assert.equal(allRecorded.includes(DUMMY_AUTH_TOKEN), false, 'auth token must NEVER appear in console logs, page errors, or HTTP request URLs');
    assert.equal(pageErrors.length, 0, `unexpected browser page errors: ${pageErrors.join('; ')}`);
  } finally {
    await browser.close();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
