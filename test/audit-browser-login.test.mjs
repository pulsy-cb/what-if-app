import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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
  throw new Error('Playwright module not found in local Node environment');
}

function findChromeExecutable() {
  for (const p of ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser']) {
    if (fs.existsSync(p)) return p;
  }
  return undefined;
}

test('Browser TDD (First-Login & HttpOnly Session): fresh unauthenticated browser can open ⚙ settings, reject bad token, log in with valid dummy token without localStorage secret, reuse session across reload, enforce CSRF/Origin, and log out (network-isolated)', async () => {
  const { chromium } = loadPlaywright();
  const { createApp } = await import('../dist/orchestrator/main.js');
  const { loadConfig } = await import('../dist/orchestrator/config.js');

  const DUMMY_TOKEN = 'dummy-browser-auth-token-0123456789abcdef';
  const WRONG_TOKEN = 'dummy-wrong-token-9999999999999999999999';

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-browser-login-'));
  const app = createApp({
    ...loadConfig(),
    host: '127.0.0.1',
    port: 0,
    dataRoot: dir,
    dbPath: path.join(dir, 'app.db'),
    projectsDir: path.join(dir, 'projects'),
    skillDir: null,
    authToken: DUMMY_TOKEN,
    allowUnauthenticatedLocal: false,
    allowedOrigins: [],
  });
  // Seed provider='mock' and one isolated project so we verify settings/projects load & aren't clobbered on login
  app.db.setSetting('provider', 'mock');
  app.db.setSetting('model', 'mock-seed-model');
  const seedProjRoot = path.join(dir, 'projects', 'seed-demo');
  fs.mkdirSync(seedProjRoot, { recursive: true });
  app.db.createProject('seed-demo', 'Seed Demo', seedProjRoot);

  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const port = app.server.address().port;
  const base = `http://127.0.0.1:${port}`;

  const browser = await chromium.launch({
    headless: true,
    executablePath: findChromeExecutable(),
    args: [
      // Enforce DNS-level network isolation: every non-loopback host resolves to ~NOTFOUND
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
  const blockedExternalRequests = [];

  try {
    const context = await browser.newContext();
    // Second layer of enforced network isolation: abort any non-loopback HTTP/HTTPS request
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
      blockedExternalRequests.push(reqUrl);
      return route.abort('blockedbyclient');
    });

    const page = await context.newPage();
    page.on('console', (msg) => consoleLogs.push(msg.text()));
    page.on('pageerror', (err) => pageErrors.push(err.message));

    // 1. Fresh session load: unauthenticated browser gets 401 on /api/settings
    const bootSettingsPromise = page.waitForResponse((r) => r.url().includes('/api/settings'));
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    const bootSettingsResp = await bootSettingsPromise;
    assert.equal(bootSettingsResp.status(), 401, 'fresh unauthenticated browser must receive 401 on /api/settings');

    // Verify network isolation actually blocks external hosts from inside the browser
    const extBlocked = await page.evaluate(async () => {
      try {
        await fetch('https://example.com/');
        return false;
      } catch {
        return true;
      }
    });
    assert.equal(extBlocked, true, 'external network request must be actively blocked by isolation');
    assert.ok(blockedExternalRequests.some((u) => u.includes('example.com')), 'route guard must intercept external host');

    // 2. RED-TARGET: Clicking the settings gear ⚙ on a fresh unauthenticated session MUST open #settings dialog!
    await page.click('#settings-btn');
    await page.waitForFunction(
      () => {
        const dlg = document.querySelector('#settings');
        return Boolean(dlg && dlg.open);
      },
      null,
      { timeout: 3_000 },
    );
    const tokenInputVisible = await page.isVisible('#s-token');
    assert.equal(tokenInputVisible, true, '#s-token input must be visible inside opened settings dialog');

    // 3. Invalid token MUST be rejected (401), keep dialog open, and leave session unauthenticated
    await page.fill('#s-token', WRONG_TOKEN);
    const badLoginPromise = page.waitForResponse((r) => r.url().includes('/api/auth/login') && r.request().method() === 'POST');
    await page.click('#s-save');
    const badLoginResp = await badLoginPromise;
    assert.equal(badLoginResp.status(), 401, 'invalid token must be rejected with 401');
    const stillOpenAfterBad = await page.evaluate(() => Boolean(document.querySelector('#settings')?.open));
    assert.equal(stillOpenAfterBad, true, 'settings/login dialog must remain open on invalid token');
    const badCheckStatus = await page.evaluate(async () => (await fetch('/api/settings')).status);
    assert.equal(badCheckStatus, 401, 'browser must remain unauthenticated after invalid token');

    // 4. Valid dummy token MUST authenticate via HttpOnly session cookie (ZERO localStorage secrets!)
    await page.fill('#s-token', DUMMY_TOKEN);
    const okLoginPromise = page.waitForResponse((r) => r.url().includes('/api/auth/login') && r.request().method() === 'POST');
    await page.click('#s-save');
    const okLoginResp = await okLoginPromise;
    assert.equal(okLoginResp.status(), 200, 'valid token must authenticate with 200');

    // Verify dialog closed and seeded project + settings loaded without clobbering provider/model
    await page.waitForFunction(() => !document.querySelector('#settings')?.open, null, { timeout: 3_000 });
    await page.waitForSelector('#projects li', { timeout: 5_000 });
    const projText = await page.textContent('#projects');
    assert.match(projText ?? '', /Seed Demo/, 'authenticated browser must load existing projects');
    assert.equal(app.db.settings().provider, 'mock', 'first login must NOT overwrite existing provider setting');
    assert.equal(app.db.settings().model, 'mock-seed-model', 'first login must NOT overwrite existing model setting');

    // Verify HttpOnly session cookie exists at browser-context level, is INVISIBLE to document.cookie, and localStorage has NO token!
    const cookies = await context.cookies(base);
    const sessCookie = cookies.find((c) => c.name === 'whatif_session');
    assert.ok(sessCookie, 'server must set HttpOnly whatif_session cookie');
    assert.equal(sessCookie.httpOnly, true, 'session cookie must be HttpOnly');
    assert.equal(sessCookie.sameSite, 'Strict', 'session cookie must use SameSite=Strict');
    assert.notEqual(sessCookie.value, DUMMY_TOKEN, 'cookie value must be opaque server session id, never raw auth token');

    const jsVisible = await page.evaluate(() => ({
      docCookie: document.cookie,
      lsToken: localStorage.getItem('whatif.token'),
      lsKeys: Object.keys(localStorage),
      tokenInputVal: document.querySelector('#s-token')?.value ?? '',
    }));
    assert.equal(jsVisible.docCookie.includes('whatif_session'), false, 'HttpOnly cookie must NOT be readable from document.cookie');
    assert.equal(jsVisible.lsToken, null, 'auth token must NOT be persisted in localStorage');
    assert.equal(jsVisible.tokenInputVal, '', 'token input must be cleared immediately after login');

    // 5. Page reload MUST reuse the HttpOnly session cookie cleanly without re-entering token
    const reloadSettingsPromise = page.waitForResponse((r) => r.url().includes('/api/settings') && r.request().method() === 'GET');
    await page.reload({ waitUntil: 'domcontentloaded' });
    const reloadSettingsResp = await reloadSettingsPromise;
    assert.equal(reloadSettingsResp.status(), 200, 'reloaded page must reuse HttpOnly session cookie for /api/settings');
    await page.waitForSelector('#projects li', { timeout: 5_000 });

    // 6. Authenticated settings update via UI preserves existing provider workflow
    await page.click('#settings-btn');
    await page.waitForFunction(() => Boolean(document.querySelector('#settings')?.open), null, { timeout: 3_000 });
    await page.selectOption('#s-provider', 'local');
    await page.waitForFunction(
      () => {
        const sel = document.querySelector('#s-model-select');
        const inp = document.querySelector('#s-model');
        return Boolean((sel && !sel.hidden) || (inp && !inp.hidden));
      },
      null,
      { timeout: 5_000 },
    );
    const selectVisible = await page.isVisible('#s-model-select');
    if (selectVisible) {
      await page.selectOption('#s-model-select', '__custom__');
    }
    await page.waitForSelector('#s-model', { state: 'visible', timeout: 3_000 });
    await page.fill('#s-model', 'qwen2.5vl-test');
    const saveSettingsPromise = page.waitForResponse((r) => r.url().includes('/api/settings') && r.request().method() === 'POST');
    await page.click('#s-save');
    const saveSettingsResp = await saveSettingsPromise;
    assert.equal(saveSettingsResp.status(), 200, 'authenticated POST /api/settings must succeed');
    assert.equal(app.db.settings().provider, 'local');
    assert.equal(app.db.settings().model, 'qwen2.5vl-test');

    // 7. Server-side CSRF / Origin enforcement on cookie-authenticated requests
    const cookieHeader = `whatif_session=${sessCookie.value}`;
    const csrfCrossOrigin = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: cookieHeader,
        origin: 'https://evil.example',
      },
      body: JSON.stringify({ provider: 'mock' }),
    });
    assert.equal(csrfCrossOrigin.status, 403, 'cross-origin POST with valid session cookie must be blocked with 403');

    const csrfCrossSiteFetch = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: cookieHeader,
        'sec-fetch-site': 'cross-site',
      },
      body: JSON.stringify({ provider: 'mock' }),
    });
    assert.ok([401, 403].includes(csrfCrossSiteFetch.status), `Sec-Fetch-Site: cross-site POST must be rejected, got ${csrfCrossSiteFetch.status}`);

    const csrfMissingOrigin = await fetch(`${base}/api/settings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: cookieHeader,
      },
      body: JSON.stringify({ provider: 'mock' }),
    });
    assert.equal(csrfMissingOrigin.status, 403, 'cookie-authenticated POST without Origin or Sec-Fetch-Site: same-origin must be rejected with 403');

    // 8. Logout revokes the server-side session and clears the cookie
    await page.click('#settings-btn');
    await page.waitForFunction(() => Boolean(document.querySelector('#settings')?.open), null, { timeout: 3_000 });
    const logoutPromise = page.waitForResponse((r) => r.url().includes('/api/auth/logout') && r.request().method() === 'POST');
    await page.click('#s-logout');
    const logoutResp = await logoutPromise;
    assert.equal(logoutResp.status(), 200, 'logout must succeed with 200');

    // Replay of revoked session cookie MUST fail closed with 401
    const replayAfterLogout = await fetch(`${base}/api/settings`, {
      headers: { cookie: cookieHeader },
    });
    assert.equal(replayAfterLogout.status, 401, 'revoked session cookie must fail closed with 401 after logout');

    // 9. Zero leakage of dummy token into console logs, page errors, or URL query strings
    const allLogs = [...consoleLogs, ...pageErrors, ...requestedUrls].join('\n');
    assert.equal(allLogs.includes(DUMMY_TOKEN), false, 'auth token must NEVER appear in console logs, page errors, or request URLs');
    assert.equal(allLogs.includes(WRONG_TOKEN), false, 'submitted token must NEVER appear in console logs or request URLs');
  } finally {
    await browser.close();
    await app.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
