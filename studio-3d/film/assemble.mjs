// The film of one place as the player draws it: the dressed preview (stage 5) with the layers the later stages add —
// the cameras (camera.json), the faces (face.json), the visual effects (vfx.json). Each stage pictures its own work with
// the layers before it, and the render takes them all. The result is cut/<place>.json, which dressing/play.html plays.
import fs from 'node:fs';
import path from 'node:path';
import { episodeDir, readJson } from './episode.mjs';

export const LAYERS = ['camera', 'face', 'vfx'];

/** every place's assembled preview, written to cut/<place>.json: [{ place, file, shots, frameCount }] */
export function assemble(slug, { layers = LAYERS } = {}) {
  const dir = episodeDir(slug), dress = readJson(path.join(dir, 'dress.json'));
  if (!dress?.places) throw new Error('nothing dressed yet: film_dress first');
  const camera = layers.includes('camera') ? readJson(path.join(dir, 'camera.json')) : null;
  const face = layers.includes('face') ? readJson(path.join(dir, 'face.json')) : null;
  const vfx = layers.includes('vfx') ? readJson(path.join(dir, 'vfx.json')) : null;
  fs.mkdirSync(path.join(dir, 'cut'), { recursive: true });
  const out = [];
  for (const [place, p] of Object.entries(dress.places)) {
    const preview = readJson(path.join(dir, p.preview));
    if (!preview) throw new Error(`${place}: ${p.preview} is missing — run film_dress again`);
    for (const s of preview.shots) {
      const c = camera?.shots?.[s.name];
      if (c?.cams?.length === s.to - s.from + 1) s.cams = c.cams;
    }
    if (face?.places?.[place]) preview.face = face.places[place];
    if (vfx?.places?.[place]) preview.vfx = vfx.places[place];
    const file = path.join(dir, 'cut', `${place}.json`);
    fs.writeFileSync(file, JSON.stringify(preview));
    out.push({ place, file, shots: preview.shots, frameCount: preview.frameCount });
  }
  return out;
}
