import type { Config } from '../orchestrator/config.js';
import type { Db } from '../orchestrator/db.js';
import type { Bus } from '../orchestrator/bus.js';
import type { Provider } from '../orchestrator/providers/types.js';
import type { JsonSchema, ToolRegistry } from '../tools/index.js';
import { createFilmProject, slugify } from '../orchestrator/projects.js';
import { filmProgress } from '../orchestrator/context.js';

/**
 * The studio over MCP: an outside agent (agy, Codex, Claude...) creates a project and runs the same film tools as the
 * studio's own agent, on a project named by `project`. Every call is journaled in the project's "MCP · journal" thread.
 */
export type McpToolSpec = { name: string; description: string; inputSchema: JsonSchema };

export type McpToolResponse = {
  ok: boolean;
  summary: string;
  data?: unknown;
  artifacts?: { kind: string; path: string; mime?: string }[];
  projectRoot?: string;
};

export type McpCallerRole = 'reviewer' | 'coding-mcp' | 'shared-mcp';

/** the project tools an outside agent gets, on top of the studio's own: read and write files, and the film stages */
const PASSED_THROUGH = ['read_file', 'write_file', 'edit_file', 'list_files'];
const isPassed = (name: string) => name.startsWith('film_') || PASSED_THROUGH.includes(name);

const PROJECT_PROP = { project: { type: 'string', description: 'the project id (data/projects/<project>)' } } as const;

export function listMcpTools(registry: ToolRegistry, _role?: McpCallerRole): McpToolSpec[] {
  const own: McpToolSpec[] = [
    {
      name: 'studio_create_project',
      description:
        'Create a film project (visible in the studio web app). With a :8005 video id the source is imported at once: text, voice and the word sheet the shots are cut on.',
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'project name' },
          video: { type: 'string', description: 'the :8005 / YouTube video id' },
          aspect: { type: 'string', enum: ['9:16', '16:9'] },
        },
        required: ['name'],
        additionalProperties: false,
      },
    },
    {
      name: 'studio_projects',
      description: 'The projects and where each stands (stages done, to run again, next).',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    },
  ];
  const passed = registry
    .list()
    .filter((t) => t.policy !== 'deny' && isPassed(t.name))
    .map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: { ...t.schema, properties: { ...PROJECT_PROP, ...(t.schema.properties ?? {}) }, required: ['project', ...(t.schema.required ?? [])] },
    }));
  return [...own, ...passed];
}

export const MCP_JOURNAL_TITLE = 'MCP · journal';
let mcpCallSeq = 0;

/** long strings (a whole file in write_file) are cut: the journal says what was asked, it is not a second copy */
function journalArgs(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return value.length > 4000 ? `${value.slice(0, 4000)}… [${value.length} chars]` : value;
  if (Array.isArray(value)) return depth > 4 ? '[…]' : value.slice(0, 60).map((v) => journalArgs(v, depth + 1));
  if (value && typeof value === 'object') {
    if (depth > 4) return '{…}';
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, journalArgs(v, depth + 1)]));
  }
  return value;
}

/** two rows per call in the project's journal thread, the shape the studio's own agent writes; never fails the call */
function journalMcpCall(db: Db, projectId: string | null, name: string, rawArgs: Record<string, unknown>, res: McpToolResponse, ms: number): void {
  try {
    const project = projectId ? db.getProject(projectId) : null;
    if (!project) return;
    const thread = db.listThreads(project.id).find((t) => t.title === MCP_JOURNAL_TITLE) ?? db.createThread(project.id, MCP_JOURNAL_TITLE);
    const id = `mcp-${Date.now().toString(36)}-${++mcpCallSeq}`;
    db.addMessage(thread.id, 'assistant', '', { toolCalls: [{ id, name, args: journalArgs(rawArgs) }], via: 'mcp' });
    const summary = String(res.summary ?? '');
    db.addMessage(thread.id, 'tool', summary.length > 8000 ? `${summary.slice(0, 8000)}… [${summary.length} chars]` : summary, {
      toolCallId: id,
      name,
      ok: res.ok,
      artifacts: res.artifacts ?? [],
      credits: 0,
      ms,
      via: 'mcp',
    });
  } catch {
    /* the journal is a trace, not a condition */
  }
}

export type McpCallDeps = {
  db: Db;
  bus: Bus;
  config: Config;
  registry: ToolRegistry;
  callerRole?: McpCallerRole;
  reviewProvider?: (projectId: string) => Provider | null;
};

export async function callMcpTool(deps: McpCallDeps, name: string, rawArgs: Record<string, unknown> = {}, signal?: AbortSignal): Promise<McpToolResponse> {
  const { db, bus, config, registry } = deps;
  const t0 = Date.now();
  let projectId: string | null = null;
  let res: McpToolResponse;
  try {
    if (name === 'studio_create_project') {
      const { project, source } = await createFilmProject(db, config, registry, {
        name: String(rawArgs.name ?? 'projet'),
        ...(rawArgs.video ? { video: String(rawArgs.video) } : {}),
        ...(rawArgs.aspect ? { aspect: String(rawArgs.aspect) } : {}),
      });
      projectId = project.id;
      bus.emit('global', 'projects_changed', { id: project.id });
      res = {
        ok: source ? source.ok : true,
        summary: `project ${project.id} created${source ? `\n${source.summary}` : ''}`,
        projectRoot: project.root,
      };
    } else if (name === 'studio_projects') {
      const rows = db.listProjects().map((p) => {
        const st = filmProgress(p.root);
        return `${p.id}: done ${st.done.join(' ') || '-'} | to run again ${st.stale.join(' ') || '-'} | next ${st.next ?? '-'}`;
      });
      res = { ok: true, summary: rows.join('\n') || 'no project yet' };
    } else if (isPassed(name) && registry.get(name)) {
      const { project: rawId, ...args } = rawArgs;
      const project = db.getProject(String(rawId ?? '')) ?? db.getProject(slugify(String(rawId ?? '')));
      if (!project) throw new Error(`no project "${String(rawId ?? '')}": pass "project" (studio_projects lists them)`);
      projectId = project.id;
      const r = await registry.run(name, args, {
        projectId: project.id,
        projectRoot: project.root,
        dataRoot: config.dataRoot,
        skillDir: config.skillDir,
        log: () => {},
        signal,
      });
      if (name.startsWith('film_')) bus.emit('global', 'projects_changed', { id: project.id });
      res = { ok: r.ok, summary: r.summary, data: r.data, artifacts: r.artifacts, projectRoot: project.root };
    } else {
      res = { ok: false, summary: `unknown tool "${name}"` };
    }
  } catch (e) {
    res = { ok: false, summary: `ERROR ${e instanceof Error ? e.message : String(e)}` };
  }
  journalMcpCall(db, projectId, name, rawArgs, res, Date.now() - t0);
  return res;
}
