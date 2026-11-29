#!/usr/bin/env node
/**
 * Isolated HTTP Preview & Health Server for What If 3D Studio (port 3105 ONLY).
 * Never conflicts with what-if-app-studio-1 (port 3000), :8005, or :8787.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STUDIO_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(STUDIO_DIR, '..', '..', '..');
const CHARS_DIR = process.env.STUDIO3D_CHARS_DIR || path.join(REPO_ROOT, 'data', 'characters');
const EPISODES_DIR = process.env.STUDIO3D_EPISODES_DIR || path.join(REPO_ROOT, 'data', 'episodes-3d');
const PORT = Number(process.env.STUDIO3D_PORT || 3105);
const HOST = process.env.STUDIO3D_HOST || '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.vrm': 'model/gltf-binary',
  '.glb': 'model/gltf-binary',
  '.vrma': 'model/gltf-binary',
  '.mp4': 'video/mp4',
  '.wav': 'audio/wav',
};

function safeResolve(baseDir, relPath) {
  const full = path.resolve(baseDir, relPath.replace(/^\/+/, ''));
  return full.startsWith(path.resolve(baseDir)) ? full : null;
}

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);

  if (urlPath === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, service: 'whatif-studio-3d', port: PORT }));
    return;
  }

  let filePath = null;
  if (urlPath.startsWith('/characters/')) {
    filePath = safeResolve(CHARS_DIR, urlPath.slice('/characters/'.length));
  } else if (urlPath.startsWith('/episodes-3d/')) {
    filePath = safeResolve(EPISODES_DIR, urlPath.slice('/episodes-3d/'.length));
  } else {
    filePath = safeResolve(STUDIO_DIR, urlPath === '/' ? 'episode.html' : urlPath);
  }

  if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`[whatif-studio-3d] Preview server listening on http://${HOST}:${PORT}`);
});
