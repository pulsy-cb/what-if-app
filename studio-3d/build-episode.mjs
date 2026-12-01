import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ensurePolyforkAssets } from './src/polyfork-registry.mjs';
import { studioDir } from './paths.mjs';

export async function buildEpisode(episodeDir, { inspector = false } = {}) {
  let scenes = {};
  if (episodeDir) {
    try {
      scenes = JSON.parse(await fs.readFile(path.join(episodeDir, 'scenes_compiled.json'), 'utf8'));
    } catch (err) {
      if (!inspector || err?.code !== 'ENOENT') throw err;
    }
  }
  const assets = [...new Set(Object.values(scenes).flatMap((room) => (room.items || []).map((item) => item.asset)).filter(Boolean))].sort();
  const polyforkAssets = assets.filter((id) => id !== 'prop_recipe');
  await ensurePolyforkAssets(polyforkAssets);
  const imports = polyforkAssets.map((id, index) => `import { createAsset as asset${index} } from ${JSON.stringify(`../polyfork/${id}.mjs`)};`);
  imports.push(`import { createPropFromRecipe } from './prop-recipe.js';`);
  const entries = polyforkAssets.map((id, index) => `${JSON.stringify(id)}:asset${index}`);
  entries.push(`'prop_recipe': createPropFromRecipe`);
  const source = `${imports.join('\n')}\nexport const FACTORIES = {${entries.join(',')}};`;
  const name = inspector ? 'room-inspector' : 'episode-runtime';
  const out = path.join(episodeDir || studioDir, 'dist', `${name}.js`);
  const result = await build({
    entryPoints: [path.join(studioDir, 'src', `${name}.js`)],
    bundle: true,
    format: 'esm',
    outfile: out,
    write: false,
    plugins: [{
      name: 'episode-factories',
      setup(plugin) {
        plugin.onLoad({ filter: /[/\\]factories-episode\.js$/ }, () => ({
          contents: source,
          resolveDir: path.join(studioDir, 'src'),
        }));
      },
    }],
  });
  await fs.mkdir(path.dirname(out), { recursive: true });
  const temporary = `${out}.${randomUUID()}.tmp`;
  try {
    await fs.writeFile(temporary, result.outputFiles[0].contents);
    await fs.rename(temporary, out);
  } finally {
    await fs.rm(temporary, { force: true });
  }
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const episodeDir = process.argv.find((arg, index) => process.argv[index - 1] === '--episode-dir');
  console.log(await buildEpisode(episodeDir, { inspector: process.argv.includes('--inspector') }));
}
