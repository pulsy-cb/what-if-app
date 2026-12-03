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

  if (urlPath === '/api/episodes') {
    const episodes = [];
    if (fs.existsSync(EPISODES_DIR)) {
      for (const entry of fs.readdirSync(EPISODES_DIR, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const slug = entry.name;
        const epDir = path.join(EPISODES_DIR, slug);
        const epPath = path.join(epDir, 'episode_3d.json');
        if (!fs.existsSync(epPath)) continue;
        try {
          const ep = JSON.parse(fs.readFileSync(epPath, 'utf8'));
          const stat = fs.statSync(epPath);
          const finalMp4 = path.join(epDir, 'out', `${slug}-final.mp4`);
          const previewMp4 = path.join(epDir, 'out', `${slug}-preview.mp4`);
          const videoUrl = fs.existsSync(finalMp4)
            ? `/episodes-3d/${slug}/out/${slug}-final.mp4`
            : fs.existsSync(previewMp4)
              ? `/episodes-3d/${slug}/out/${slug}-preview.mp4`
              : null;
          episodes.push({
            slug,
            title: ep.title || slug,
            aspect: ep.aspect || '9:16',
            fps: ep.fps || 30,
            durationSec: Number(ep.durationSec || 0),
            cutsCount: Array.isArray(ep.cuts) ? ep.cuts.length : 0,
            castCount: Array.isArray(ep.cast) ? ep.cast.length : 0,
            look: ep.look || 'vibrant',
            hasBundle: fs.existsSync(path.join(epDir, 'dist', 'episode-runtime.js')),
            hasBoard: fs.existsSync(path.join(epDir, 'out', 'board.png')),
            hasMotionStrips: fs.existsSync(path.join(epDir, 'out', 'motion_strips.png')),
            videoUrl,
            previewUrl: `/preview/${slug}/`,
            updatedAtMs: stat.mtimeMs,
          });
        } catch {}
      }
    }
    episodes.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, episodes }));
    return;
  }

  let filePath = null;
  const preview = /^\/preview\/([a-z0-9][a-z0-9_-]{0,63})\/?$/.exec(urlPath);
  const episodeFile = /^\/preview\/([a-z0-9][a-z0-9_-]{0,63})\/(episode_3d\.json|scenes_compiled\.json|words\.json|audio\.wav|dist\/episode-runtime\.js)$/.exec(urlPath);
  if (urlPath.startsWith('/characters/')) {
    filePath = resolveInside(CHARS_DIR, urlPath.slice('/characters/'.length));
  } else if (urlPath.startsWith('/gestures/')) {
    filePath = resolveInside(GESTURES_DIR, urlPath.slice('/gestures/'.length));
  } else if (urlPath.startsWith('/props3d/')) {
    filePath = resolveInside(path.join(STUDIO_DIR, 'polypizza', 'models'), urlPath.slice('/props3d/'.length));
  } else if (urlPath.startsWith('/episodes-3d/')) {
    filePath = resolveInside(EPISODES_DIR, urlPath.slice('/episodes-3d/'.length));
  } else if (preview && fs.existsSync(path.join(EPISODES_DIR, preview[1], 'episode_3d.json'))) {
    filePath = path.join(STUDIO_DIR, 'episode.html');
  } else if (episodeFile) {
    filePath = path.join(EPISODES_DIR, episodeFile[1], episodeFile[2]);
  } else {
    filePath = resolveInside(STUDIO_DIR, urlPath === '/' ? 'studio-preview.html' : urlPath.slice(1));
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
