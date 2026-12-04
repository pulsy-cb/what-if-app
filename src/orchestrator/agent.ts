import crypto from 'node:crypto';
import type { Bus } from './bus.js';
import type { Config } from './config.js';
import type { Db } from './db.js';
import type { Approvals } from './approvals.js';
import type { ToolRegistry, ToolResult, ToolContext } from '../tools/index.js';
import type { Provider } from './providers/types.js';
import { buildMessages, pipelineTodo, toolMessageContent } from './context.js';
import { pickImages } from './image-pick.js';

export type AgentDeps = {
  db: Db;
  bus: Bus;
  config: Config;
  registry: ToolRegistry;
  approvals: Approvals;
  provider: () => Provider;
  reviewProvider?: () => Provider | null;
};

const IMAGE_PATH = /\.(png|jpe?g|webp)$/i;
/** the tools that only look: a run of them alone is a loop, and they may run side by side */
const LOOKUPS = new Set(['read_file', 'list_files', 'search_files', 'repo_map', 'view_image', 'film_status', 'film_words']);

function errText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** One user turn: the agent loops (model -> tool calls -> results) until it stops asking for tools. */
export async function runTurn(deps: AgentDeps, threadId: string, signal: AbortSignal): Promise<void> {
  const { db, bus, config, registry } = deps;
  const thread = db.getThread(threadId);
  if (!thread) throw new Error(`unknown thread ${threadId}`);
  const project = db.getProject(thread.project_id);
  if (!project) throw new Error(`thread ${threadId} has no project`);

  const ctx: ToolContext = {
    projectId: project.id,
    projectRoot: project.root,
    dataRoot: config.dataRoot,
    skillDir: config.skillDir,
    log: (line) => bus.emit(threadId, 'log', { line }),
    signal,
    reviewProvider: deps.reviewProvider,
  };

  let provider: Provider;
  try {
    provider = deps.provider();
  } catch (e) {
    const message = `Configuration du modèle: ${errText(e)}`;
    const id = db.addMessage(threadId, 'assistant', message);
    bus.emit(threadId, 'assistant_message', { id, text: message });
    bus.emit(threadId, 'turn_end', { steps: 0, aborted: false });
    return;
  }

  const turnStartedAt = Date.now();
  const finishTurn = (steps: number, aborted: boolean, limitReached = false) => {
    const elapsedMs = Math.max(0, Date.now() - turnStartedAt);
    db.addRunDuration(project.id, threadId, elapsedMs, steps, provider.model);
    const timing = db.projectTiming(project.id);
    bus.emit(threadId, 'turn_end', { steps, aborted, limitReached, elapsedMs, totalProjectMs: timing.totalMs });
    bus.emit('global', 'projects_changed', { id: project.id });
  };
  const say = (text: string) => {
    const id = db.addMessage(threadId, 'assistant', text);
    bus.emit(threadId, 'assistant_message', { id, text });
  };
  const nudge = (text: string) => {
    db.addMessage(threadId, 'user', text);
    bus.emit(threadId, 'notice', { text });
  };

  bus.emit(threadId, 'turn_start', { provider: provider.label, model: provider.model, project: project.id, startedAt: turnStartedAt });

  try {
    let ranStage = false;
    let nudges = 0;
    let lastTodoKey = '';
    let emptyTurns = 0;
    let lastFailSig = '';
    let consecutiveFails = 0;
    let readOnlyStreak = 0;
    let checkpointedThisTurn = false;

    for (let step = 0; step < config.maxSteps; step++) {
      if (signal.aborted) return finishTurn(step, true);
      bus.emit(threadId, 'thinking', { step: step + 1 });
      const history = db.listMessages(threadId);
      const messages = buildMessages({ projectRoot: project.root, history, maxChars: config.contextChars });
      const res = await provider.chat({
        messages,
        tools: registry.schemas(),
        signal,
        onText: (delta) => bus.emit(threadId, 'assistant_delta', { text: delta }),
      });

      if (!res.toolCalls.length && (res.truncatedToolCall || res.finishReason === 'length' || !res.text.trim())) {
        if (res.finishReason === 'length' && !res.truncatedToolCall && res.text.trim()) say(res.text);
        emptyTurns++;
        nudge(
          res.truncatedToolCall
            ? `[orchestrateur] L'appel d'outil "${res.truncatedToolCall}" a été coupé par la limite de tokens. Écris en plusieurs fois (write_file avec append) et reprends immédiatement.`
            : `[orchestrateur] Réponse coupée par le budget de tokens (${provider.model}, WHATIF_MAX_TOKENS=${config.maxTokens}). Avance par petits appels ciblés.`,
        );
        if (emptyTurns <= 5) continue;
        return finishTurn(step + 1, false);
      }

      const assistantId = db.addMessage(threadId, 'assistant', res.text, res.toolCalls.length ? { toolCalls: res.toolCalls } : undefined);
      bus.emit(threadId, 'assistant_message', { id: assistantId, text: res.text, toolCalls: res.toolCalls });

      const todo = pipelineTodo(project.root, history);
      if (todo.join(',') !== lastTodoKey) {
        lastTodoKey = todo.join(',');
        nudges = 0;
      }

      if (!res.toolCalls.length) {
        const firstUserMsg = [...history].reverse().find((m) => m.role === 'user' && !m.content.startsWith('[orchestrateur]'));
        const isPureQuestion = !ranStage && firstUserMsg && /\?\s*$/.test(firstUserMsg.content.trim());
        if (!isPureQuestion && ranStage && todo.length && nudges < 4) {
          nudges++;
          nudge(`[orchestrateur] L'étape n'est pas terminée (reste : ${todo.join(', ')}). Appelle directement l'outil suivant (film_status si besoin).`);
          continue;
        }
        return finishTurn(step + 1, false);
      }

      emptyTurns = 0;
      const producedImages: string[] = [];
      // a user message between two tool results of one assistant turn is rejected by OpenAI-style APIs: hold them until all results are in
      const heldNotes: string[] = [];
      const record = (call: { id: string; name: string }, result: ToolResult, durationMs: number) => {
        db.addMessage(threadId, 'tool', toolMessageContent(result), {
          toolCallId: call.id,
          name: call.name,
          ok: result.ok,
          artifacts: result.artifacts ?? [],
          credits: result.credits ?? 0,
        });
        if (result.credits) db.addCredits(project.id, threadId, call.name, result.credits);
        bus.emit(threadId, 'tool_result', {
          id: call.id,
          name: call.name,
          ok: result.ok,
          summary: result.summary,
          artifacts: result.artifacts ?? [],
          credits: result.credits ?? 0,
          durationMs,
        });
        for (const a of result.artifacts ?? []) if (a.kind === 'image' && IMAGE_PATH.test(a.path)) producedImages.push(a.path);
      };

      const allLookups = res.toolCalls.length > 1 && res.toolCalls.every((c) => registry.get(c.name)?.policy === 'auto' && !registry.get(c.name)?.mutating);
      if (allLookups) {
        const started = Date.now();
        for (const call of res.toolCalls) bus.emit(threadId, 'tool_call', { id: call.id, name: call.name, input: call.args, policy: 'auto', mustAsk: false });
        const results = await Promise.all(res.toolCalls.map((call) => registry.run(call.name, call.args, ctx)));
        res.toolCalls.forEach((call, i) => record(call, results[i]!, Date.now() - started));
      } else {
        for (let callIdx = 0; callIdx < res.toolCalls.length; callIdx++) {
          const call = res.toolCalls[callIdx]!;
          if (signal.aborted) {
            for (const rem of res.toolCalls.slice(callIdx)) record(rem, { ok: false, summary: 'skipped (turn stopped)' }, 0);
            return finishTurn(step + 1, true);
          }
          const tool = registry.get(call.name);
          const started = Date.now();
          const mustAsk = Boolean(
            tool &&
              tool.policy !== 'deny' &&
              ((config.approvalsMode === 'all' && (tool.policy === 'ask' || tool.mutating)) || (config.approvalsMode === 'pipeline' && tool.policy === 'ask')),
          );
          bus.emit(threadId, 'tool_call', { id: call.id, name: call.name, input: call.args, policy: tool?.policy ?? 'deny', mustAsk });

          let result: ToolResult;
          if (!tool) result = { ok: false, summary: `unknown tool "${call.name}"` };
          else if (tool.policy === 'deny') result = { ok: false, summary: `tool "${call.name}" is disabled by policy` };
          else {
            const decision = mustAsk ? await deps.approvals.request(threadId, call.name, call.args, config.approvalTimeoutMs, signal) : 'approved';
            if (decision !== 'approved') {
              result = {
                ok: false,
                summary: decision === 'timeout' ? `no answer from the user, ${call.name} was not run` : `the user refused ${call.name}; propose another approach or ask why`,
              };
            } else {
              // one git checkpoint per turn before the first change (not on every chunked write_file append)
              const isAppendChunk = call.name === 'write_file' && call.args?.append === true;
              if (tool.mutating && !isAppendChunk && !checkpointedThisTurn && registry.get('git')) {
                checkpointedThisTurn = true;
                const checkpoint = await registry.run('git', { action: 'checkpoint', message: `agent: before ${call.name}` }, ctx);
                bus.emit(threadId, 'checkpoint', { tool: call.name, ok: checkpoint.ok, summary: checkpoint.summary });
              }
              if (call.name.startsWith('film_') && tool.mutating) ranStage = true;
              try {
                result = await registry.run(call.name, call.args, ctx);
              } catch (e) {
                result = { ok: false, summary: `${call.name} failed: ${errText(e)}` };
              }
              if (call.name.startsWith('film_') && tool.mutating) bus.emit('global', 'projects_changed', { id: project.id });
            }
          }
          record(call, result, Date.now() - started);

          // loop-breaker: the same call failing with the same arguments
          if (!result.ok) {
            const sig = `${call.name}:${crypto.createHash('sha1').update(JSON.stringify(call.args ?? {})).digest('hex')}`;
            consecutiveFails = sig === lastFailSig ? consecutiveFails + 1 : 1;
            lastFailSig = sig;
            if (consecutiveFails >= 3) {
              const loopNote = `[orchestrateur] "${call.name}" a échoué ${consecutiveFails} fois de suite avec les mêmes arguments : corrige d'abord ce qui est en cause avant de le relancer.`;
              heldNotes.push(loopNote);
              bus.emit(threadId, 'notice', { text: loopNote });
              if (consecutiveFails >= 5) {
                for (const rem of res.toolCalls.slice(callIdx + 1)) record(rem, { ok: false, summary: 'skipped (turn stopped after repeated failure)' }, 0);
                for (const n of heldNotes) db.addMessage(threadId, 'user', n);
                say(`Arrêt : l'outil "${call.name}" a échoué ${consecutiveFails} fois de suite (${(result.summary ?? '').split('\n')[0]}).`);
                return finishTurn(step + 1, false, true);
              }
            }
          } else if (!LOOKUPS.has(call.name) || lastFailSig.startsWith(`${call.name}:`)) {
            lastFailSig = '';
            consecutiveFails = 0;
          }
        }
      }

      for (const n of heldNotes) db.addMessage(threadId, 'user', n);

      // a run of pure lookups without any change is a loop
      if (res.toolCalls.some((c) => registry.get(c.name)?.mutating || !LOOKUPS.has(c.name))) readOnlyStreak = 0;
      else if (++readOnlyStreak === 8) nudge(`[orchestrateur] ${readOnlyStreak} étapes de lecture seule de suite : passe à la prochaine action (écrire, ou l'outil d'étape suivant).`);
      else if (readOnlyStreak >= 16) {
        say(`Arrêt : ${readOnlyStreak} étapes de lecture seule de suite sans faire avancer le projet.`);
        return finishTurn(step + 1, false, true);
      }

      if (producedImages.length) {
        const unique = pickImages(producedImages, [], 3);
        db.addMessage(threadId, 'user', `Artefacts produits — regarde-les (view_image si besoin): ${unique.join(', ')}`, { images: unique });
        bus.emit(threadId, 'artifacts', { images: unique });
      }
    }
    say(`Limite de ${config.maxSteps} étapes atteinte: je m'arrête ici. Dis-moi comment continuer.`);
    finishTurn(config.maxSteps, false, true);
  } catch (e) {
    const message = `Erreur: ${errText(e)}`;
    try {
      say(message);
      bus.emit(threadId, 'error', { message });
      finishTurn(0, signal.aborted, false);
    } catch {
      bus.emit(threadId, 'error', { message });
      bus.emit(threadId, 'turn_end', { steps: 0, aborted: signal.aborted, limitReached: false, elapsedMs: 0, totalProjectMs: 0 });
    }
  }
}
