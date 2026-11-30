#!/usr/bin/env node
/**
 * Isolated HTTP Preview & Health Server for What If 3D Studio (port 3105 ONLY).
 * Never conflicts with what-if-app-studio-1 (port 3000), :8005, or :8787.
 */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { studioDir as STUDIO_DIR, charactersDir as CHARS_DIR, episodesDir as EPISODES_DIR, gesturesDir as GESTURES_DIR, resolveInside } from './paths.mjs';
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

const server = http.createServer((req, res) => {
  let urlPath;
  try {
    urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  } catch {
    res.writeHead(400).end('Invalid URL');
    return;
  }

  if (urlPath === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ ok: true, service: 'whatif-studio-3d', port: PORT }));
    return;
  }

  let filePath = null;
  const preview = /^\/preview\/([a-z0-9][a-z0-9_-]{0,63})\/?$/.exec(urlPath);
  const episodeFile = /^\/preview\/([a-z0-9][a-z0-9_-]{0,63})\/(episode_3d\.json|scenes_compiled\.json|words\.json|audio\.wav|dist\/episode-runtime\.js)$/.exec(urlPath);
  if (urlPath.startsWith('/characters/')) {
    filePath = resolveInside(CHARS_DIR, urlPath.slice('/characters/'.length));
  } else if (urlPath.startsWith('/gestures/')) {
    filePath = resolveInside(GESTURES_DIR, urlPath.slice('/gestures/'.length));
  } else if (urlPath.startsWith('/episodes-3d/')) {
    filePath = resolveInside(EPISODES_DIR, urlPath.slice('/episodes-3d/'.length));
  } else if (preview && fs.existsSync(path.join(EPISODES_DIR, preview[1], 'episode_3d.json'))) {
    filePath = path.join(STUDIO_DIR, 'episode.html');
  } else if (episodeFile) {
    filePath = path.join(EPISODES_DIR, episodeFile[1], episodeFile[2]);
  } else {
    filePath = resolveInside(STUDIO_DIR, urlPath === '/' ? 'episode.html' : urlPath.slice(1));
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
