import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const studioDir = path.dirname(fileURLToPath(import.meta.url));
export const repoRoot = path.resolve(process.env.WHATIF_3D_REPO_ROOT || path.join(studioDir, '..'));
export const episodesDir = path.resolve(process.env.STUDIO3D_EPISODES_DIR || path.join(repoRoot, 'data', 'episodes-3d'));
export const charactersDir = path.resolve(process.env.STUDIO3D_CHARS_DIR || path.join(repoRoot, 'data', 'characters'));
export const roomsDir = path.resolve(process.env.STUDIO3D_ROOMS_DIR || path.join(repoRoot, 'data', 'rooms-3d'));
export const propsDir = path.resolve(process.env.STUDIO3D_PROPS_DIR || path.join(repoRoot, 'data', 'props-3d'));
export const gesturesDir = path.resolve(process.env.STUDIO3D_GESTURES_DIR || path.join(studioDir, 'gestures'));

export function resolveInside(root, relativePath) {
  const target = path.resolve(root, relativePath);
  const relative = path.relative(root, target);
  return relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative) ? null : target;
}
