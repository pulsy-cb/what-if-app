// The tool contract shared by the chat orchestrator, a future CLI and an MCP server.

export type Policy = 'auto' | 'ask' | 'deny';

export type Artifact = {
  kind: 'image' | 'video' | 'audio' | 'text' | 'file';
  /** Path relative to the project root. */
  path: string;
  mime: string;
  note?: string;
};

export type ToolResult = {
  ok: boolean;
  /** What the model reads back. Keep it compact and factual. */
  summary: string;
  /** Structured facts (also shown in the UI). */
  data?: unknown;
  /** Files the UI can render; images are re-attached to the next model turn. */
  artifacts?: Artifact[];
  /** ElevenLabs credits spent by this call, if any. */
  credits?: number;
};

export type ToolContext = {
  projectId: string;
  /** The studio folder of the project: contains src/episodes, public/, out/. */
  projectRoot: string;
  dataRoot: string;
  /** Skill folder (the upstream what-if-animation repo) used to scaffold and to run its scripts. */
  skillDir: string | null;
  log: (line: string) => void;
  signal?: AbortSignal;
  /** Optional server-private review state directory (defaults to <dataRoot>/.review-state). */
  reviewStateDir?: string | null;
  /** Optional server-only authoritative verdict store (never exposed to agent tools). */
  verdictStore?: import('../orchestrator/review-verdicts.js').ReviewVerdictStore;
  /** When true (default for render), enforce authoritative HMAC-signed verdict + immutable staging snapshot. */
  requireAuthoritativeReview?: boolean;
  /** Server-side project reviewer, independent of the model calling tools. */
  reviewProvider?: () => import('../orchestrator/providers/types.js').Provider | null;
  /** Whether reviewer role separation is enforced by server policy (default true). */
  roleSeparationEnforced?: boolean;
};

export type Tool = {
  name: string;
  description: string;
  schema: JsonSchema;
  policy: Policy;
  /** Whether a checkpoint (git commit) must be taken before running it. */
  mutating?: boolean;
  cost?: (input: Record<string, unknown>) => number;
  validate?: (input: Record<string, unknown>) => string | null;
  run: (input: any, ctx: ToolContext) => Promise<ToolResult>;
};

export type JsonSchema = {
  type?: 'object' | 'string' | 'number' | 'integer' | 'boolean' | 'array';
  description?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  additionalProperties?: boolean;
};

/**
 * Coerce JSON-stringified objects/arrays into real JS values when the tool schema expects an object or array
 * (common LLM tool-call quirk for `plan_shots` and `stage_shots`). Leaves malformed JSON untouched so
 * `validateSchema` reports a clear error.
 */
export function coerceSchemaArgs(schema: JsonSchema, value: unknown): unknown {
  if (!schema || typeof schema !== 'object' || value === undefined || value === null) return value;

  let cur = value;
  if (typeof cur === 'string') {
    const trimmed = cur.trim();
    if (schema.type === 'array' && trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) cur = parsed;
      } catch {
        /* leave as string for validateSchema to reject */
      }
    } else if (schema.type === 'object' && trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) cur = parsed;
      } catch {
        /* leave as string for validateSchema to reject */
      }
    } else if (!schema.type && (trimmed.startsWith('{') || trimmed.startsWith('['))) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed && typeof parsed === 'object') cur = parsed;
      } catch {
        /* leave as plain string (e.g. shorthand fx kind or clip name) */
      }
    }
  }

  if (schema.type === 'object' && cur && typeof cur === 'object' && !Array.isArray(cur)) {
    const src = cur as Record<string, unknown>;
    const out: Record<string, unknown> = { ...src };
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (Object.prototype.hasOwnProperty.call(src, key) && src[key] !== undefined) {
        out[key] = coerceSchemaArgs(sub, src[key]);
      }
    }
    return out;
  }

  if (schema.type === 'array' && Array.isArray(cur)) {
    if (!schema.items) return cur;
    return cur.map((item) => coerceSchemaArgs(schema.items!, item));
  }

  return cur;
}

/** Minimal JSON Schema validation: enough for tool inputs, no dependency, no surprises. */
export function validateSchema(schema: JsonSchema, value: unknown, path = '$'): string[] {
  const errors: string[] = [];
  if (!schema || typeof schema !== 'object') return errors;

  if (schema.enum && !schema.enum.some((v) => v === value)) {
    errors.push(`${path}: must be one of ${schema.enum.map((v) => JSON.stringify(v)).join(', ')}`);
  }
  switch (schema.type) {
    case 'object': {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        errors.push(`${path}: expected an object`);
        break;
      }
      const obj = value as Record<string, unknown>;
      for (const req of schema.required ?? []) {
        if (obj[req] === undefined) errors.push(`${path}.${req}: required`);
      }
      for (const [key, sub] of Object.entries(schema.properties ?? {})) {
        if (obj[key] !== undefined) errors.push(...validateSchema(sub, obj[key], `${path}.${key}`));
      }
      if (schema.additionalProperties === false) {
        for (const key of Object.keys(obj)) {
          if (!schema.properties || !Object.hasOwn(schema.properties, key)) errors.push(`${path}.${key}: unexpected property`);
        }
      }
      break;
    }
    case 'array': {
      if (!Array.isArray(value)) {
        errors.push(`${path}: expected an array`);
        break;
      }
      if (schema.items) value.forEach((v, i) => errors.push(...validateSchema(schema.items!, v, `${path}[${i}]`)));
      break;
    }
    case 'string':
      if (typeof value !== 'string') errors.push(`${path}: expected a string`);
      break;
    case 'number':
      if (typeof value !== 'number' || Number.isNaN(value)) errors.push(`${path}: expected a number`);
      break;
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) errors.push(`${path}: expected an integer`);
      break;
    case 'boolean':
      if (typeof value !== 'boolean') errors.push(`${path}: expected a boolean`);
      break;
  }
  return errors;
}
