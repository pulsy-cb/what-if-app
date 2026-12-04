import fs from 'node:fs';
import path from 'node:path';
import type { Config } from './config.js';
import type { Db, Project } from './db.js';
import type { ToolRegistry, ToolResult } from '../tools/index.js';

export function slugify(s: string): string {
  return (
    String(s)
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'projet'
  );
}

export type NewProject = {
  name: string;
  id?: string;
  video?: string;
  aspect?: string;
  provider?: string | null;
  model?: string | null;
  reviewProvider?: string | null;
  reviewModel?: string | null;
};

/**
 * A new film project: its folder (the episode), a PROJECT.md that remembers the video and the format, the row in the
 * database, and — when a :8005 video is given — the source imported right away, so the project opens on its word sheet.
 */
export async function createFilmProject(
  db: Db,
  config: Config,
  registry: ToolRegistry,
  p: NewProject,
): Promise<{ project: Project; source: ToolResult | null }> {
  const id = slugify(p.id ?? p.name);
  if (db.getProject(id)) throw Object.assign(new Error(`project ${id} already exists`), { status: 409 });
  const root = path.join(config.projectsDir, id);
  fs.mkdirSync(root, { recursive: true });
  const aspect = p.aspect === '16:9' ? '16:9' : '9:16';
  if (!fs.existsSync(path.join(root, 'PROJECT.md'))) {
    fs.writeFileSync(
      path.join(root, 'PROJECT.md'),
      `# ${p.name}\n\n- created ${new Date().toISOString()}\n- format: ${aspect}\n${p.video ? `- video :8005: ${p.video}\n` : ''}`,
    );
  }
  const project = db.createProject(id, p.name, root, {
    provider: p.provider ?? null,
    model: p.model ?? null,
    review_provider: p.reviewProvider ?? null,
    review_model: p.reviewModel ?? null,
  });
  let source: ToolResult | null = null;
  if (p.video) {
    source = await registry.run('film_source', { video: p.video }, { projectId: id, projectRoot: root, dataRoot: config.dataRoot, skillDir: config.skillDir, log: () => {} });
  }
  return { project, source };
}
