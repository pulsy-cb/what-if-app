// A minimal MCP client for CozyClay's server (stdio, newline-delimited JSON-RPC): the studio drives CozyClay through
// its public tools, so the files it writes are CozyClay's own — nothing of CozyClay's code is copied here (AGPL).
//
//   const cc = await openCozy({ projectRoot }); await cc.call('add_scene', {...}); cc.close();
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const cozyDir = () => path.resolve(process.env.COZYCLAY_DIR || path.join(os.homedir(), 'Musique', '2d', 'CozyClay'));

/** CozyClay's MCP server, headless: its project tools write into `projectRoot` */
export async function openCozy({ projectRoot, timeoutMs = 60_000 } = {}) {
  const server = path.join(cozyDir(), 'mcp', 'server.mjs');
  if (!fs.existsSync(server)) throw new Error(`CozyClay's MCP server is not at ${server} (set COZYCLAY_DIR)`);
  // its own live port (not the editor's 5184): an editor the user has open never receives the studio's edits
  const child = spawn(process.execPath, [server, '--live-port', String(process.env.COZYCLAY_STUDIO_LIVE_PORT || 5199)], {
    cwd: projectRoot,
    env: { ...process.env, COZYCLAY_PROJECT_ROOT: projectRoot },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buf = '', seq = 0, err = '';
  const waiting = new Map();
  child.stdout.on('data', (d) => {
    buf += d;
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line) continue;
      let msg;
      try { msg = JSON.parse(line); } catch { continue; }
      const w = msg.id != null && waiting.get(msg.id);
      if (!w) continue;
      waiting.delete(msg.id);
      clearTimeout(w.timer);
      msg.error ? w.reject(new Error(`CozyClay ${w.method}: ${msg.error.message}`)) : w.resolve(msg.result);
    }
  });
  child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
  child.on('exit', (code) => {
    for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new Error(`CozyClay's MCP server stopped (${code}): ${err.trim().slice(-400)}`)); }
    waiting.clear();
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++seq;
    const timer = setTimeout(() => { waiting.delete(id); reject(new Error(`CozyClay ${method}: no answer in ${timeoutMs} ms`)); }, timeoutMs);
    waiting.set(id, { resolve, reject, timer, method });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });
  await request('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'whatif-studio', version: '1' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
  return {
    tools: async () => (await request('tools/list', {})).tools,
    /** a tool's text answer; a refusal (isError) throws with CozyClay's own words */
    async call(name, args = {}) {
      const r = await request('tools/call', { name, arguments: args });
      const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      if (r.isError) throw new Error(`CozyClay ${name}: ${text}`);
      return text;
    },
    close: () => { child.stdin.end(); child.kill(); },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const cc = await openCozy({ projectRoot: process.cwd() });
  for (const t of await cc.tools()) console.log(`${t.name}: ${JSON.stringify(t.inputSchema.properties)}\n`);
  cc.close();
}
