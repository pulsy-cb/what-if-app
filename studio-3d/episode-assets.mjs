import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { localModelPath } from './src/polypizza-registry.mjs';
import { charactersDir, gesturesDir, resolveInside, studioDir } from './paths.mjs';

export function episodeActorLists(cut) {
  const overlays = [cut.overlay, ...(cut.overlays || [])];
  return [cut.actors || [], ...overlays.map((overlay) => overlay?.phoneScene?.actors || [])];
}

export function gestureAsset(name) {
  const clean = String(name).replace(/^\/+/, '');
  const candidates = clean.includes('/') || /\.(vrma|glb|gltf)$/i.test(clean)
    ? [clean.replace(/^gestures\//, '')]
    : [`${clean}.vrma`, `external/${clean}.vrma`, `external/${clean}.glb`];
  return candidates.find((candidate) => {
    const file = resolveInside(gesturesDir, candidate);
    return file && fs.existsSync(file) && fs.statSync(file).isFile();
  });
}

export function episodeRenderFiles(epDir) {
  const ep = JSON.parse(fs.readFileSync(path.join(epDir, 'episode_3d.json'), 'utf8'));
  const files = new Map([
    ['episode.html', path.join(studioDir, 'episode.html')],
    ...['episode_3d.json', 'scenes_compiled.json', 'dist/episode-runtime.js'].map((name) => [name, path.join(epDir, name)]),
  ]);
  for (const name of ['words.json', 'audio.wav']) {
    const file = path.join(epDir, name);
    if (fs.existsSync(file)) files.set(name, file);
  }
  for (const actor of ep.cast || []) {
    files.set(`characters/${actor.vrmFile}`, resolveInside(charactersDir, actor.vrmFile));
  }
  const addGesture = (name) => {
    const asset = gestureAsset(name);
    if (!asset) throw new Error(`Gesture file not found: ${name}`);
    const source = path.join(gesturesDir, asset);
    files.set(`gestures/${asset}`, source);
    if (/\.gltf$/i.test(asset)) {
      const gltf = JSON.parse(fs.readFileSync(source, 'utf8'));
      for (const item of [...(gltf.buffers || []), ...(gltf.images || [])]) {
        if (!item.uri || item.uri.startsWith('data:')) continue;
        const uri = decodeURIComponent(item.uri);
        if (/^[a-z]+:|^\//i.test(uri)) throw new Error(`Gesture dependency must be local: ${asset}`);
        const relative = path.posix.normalize(path.posix.join(path.posix.dirname(asset), uri));
        files.set(`gestures/${relative}`, resolveInside(gesturesDir, relative));
      }
    }
  };
  for (const cut of ep.cuts || []) {
    for (const piece of cut.pieces || []) {
      if (piece?.kind !== 'glb') continue;
      const model = localModelPath(piece.model);
      if (!model) throw new Error(`GLB model not downloaded: ${piece.model} (call studio3d_get_polypizza first)`);
      files.set(`props3d/${piece.model}.glb`, model);
    }
    for (const actors of episodeActorLists(cut)) {
      for (const actor of actors) {
        if (actor.gesture) addGesture(actor.gesture);
        for (const beat of actor.beats || []) if (beat.gesture) addGesture(beat.gesture);
      }
    }
  }
  return files;
}

export function hashRenderFiles(files) {
  const hash = crypto.createHash('sha256');
  for (const [name, file] of [...files.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (!file) throw new Error(`Invalid render input: ${name}`);
    hash.update(JSON.stringify([name, crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')]));
  }
  return hash.digest('hex');
}

export function createRenderSnapshot(epDir) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whatif-3d-render-'));
  try {
    const files = episodeRenderFiles(epDir);
    const snapshot = new Map();
    for (const [name, file] of files) {
      const destination = resolveInside(root, name);
      if (!file || !destination) throw new Error(`Invalid render input: ${name}`);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(file, destination);
      snapshot.set(name, destination);
    }
    return { root, hash: hashRenderFiles(snapshot), dispose: () => fs.rmSync(root, { recursive: true, force: true }) };
  } catch (error) {
    fs.rmSync(root, { recursive: true, force: true });
    throw error;
  }
}
