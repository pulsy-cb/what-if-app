// A minimal MCP client for CozyClay's server (stdio, newline-delimited JSON-RPC): the studio drives CozyClay through
// its public tools, so the files it writes are CozyClay's own — nothing of CozyClay's code is copied here (AGPL).
//
//   const cc = await openCozy({ projectRoot }); await cc.call('add_scene', {...}); cc.close();
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const READS = new Set(['describe_scene', 'motion_scene', 'describe_shot', 'live_status', 'describe_camera_move', 'studio_commands']);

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
      const t0 = Date.now();
      let r = await request('tools/call', { name, arguments: args });
      // a live editor busy drawing can miss a read's deadline: a read changes nothing, so it is asked again
      for (let k = 0; k < 3 && r.isError && READS.has(name) && /timed out/.test(JSON.stringify(r.content || '')); k++) {
        await new Promise((ok) => setTimeout(ok, 1500));
        r = await request('tools/call', { name, arguments: args });
      }
      if (process.env.COZYCLAY_TRACE) process.stderr.write(`  ${name}${args.action ? ' ' + args.action : ''} ${Date.now() - t0} ms\n`);
      const text = (r.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
      if (r.isError) throw new Error(`CozyClay ${name}: ${text}`);
      return text;
    },
    /** the whole answer, pictures included ({ content: [{ type: 'image', data, mimeType }, ...], isError }) */
    raw: (name, args = {}) => request('tools/call', { name, arguments: args }),
    close: () => { child.stdin.end(); child.kill(); },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const cc = await openCozy({ projectRoot: process.cwd() });
  for (const t of await cc.tools()) console.log(`${t.name}: ${JSON.stringify(t.inputSchema.properties)}\n`);
  cc.close();
}
