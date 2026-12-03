// Turn child_process failures into short, actionable messages for the agent.
//
// Node's execFile error message is "Command failed: <argv>\n<stderr>", so:
//  - Python pipeline scripts that report failures as `RESULT_JSON: {"ok": false, ...}`
//    on STDOUT (then exit non-zero) lost their real cause entirely;
//  - Node scripts produced a raw stack trace padded with blank lines, which the model
//    then had to parse (and often could not).

const MAX_LEN = 1600;

function lastResultJson(stdout) {
  const lines = String(stdout || '').split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line.startsWith('RESULT_JSON:')) continue;
    try {
      return JSON.parse(line.slice('RESULT_JSON:'.length));
    } catch {
      return null;
    }
  }
  return null;
}

/** Extract "<Name>Error: message" (plus continuation lines, minus the stack) from stderr. */
export function extractThrownMessage(stderr) {
  const lines = String(stderr || '').split(/\r?\n/);
  let start = -1;
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^(\w+)?(Error|Exception)\b.*?:\s/.test(lines[i].trim()) || /^Traceback \(most recent call last\)/.test(lines[i])) {
      start = i;
      break;
    }
  }
  if (start < 0) {
    const tail = lines.map((l) => l.trim()).filter(Boolean);
    return tail.slice(-4).join('\n');
  }
  const out = [];
  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s+at\s/.test(line) || /^Node\.js v\d/.test(line.trim())) break;
    if (line.trim()) out.push(line.trim());
  }
  return out.join('\n');
}

/**
 * Build a clean Error from an execFile rejection, keeping stdout/stderr/code on it
 * so callers that inspect them keep working.
 */
export function cleanExecError(err, label) {
  if (!err || typeof err !== 'object') return err;
  const cmd = label || String(err.cmd || '').split(/\s+/).slice(0, 2).map((p) => p.split('/').pop()).join(' ');
  let reason;
  if (err.killed && (err.signal === 'SIGTERM' || err.signal === 'SIGKILL')) {
    reason = `timed out (killed by ${err.signal})`;
  }
  const result = lastResultJson(err.stdout);
  const resultReason = result && result.ok === false ? String(result.error || result.reason || JSON.stringify(result)) : '';
  const thrown = extractThrownMessage(err.stderr);
  const parts = [reason, resultReason, thrown].filter(Boolean);
  let message = `${cmd} failed${err.code != null && !reason ? ` (exit ${err.code})` : ''}: ${parts.join('\n') || 'no error output'}`;
  if (message.length > MAX_LEN) message = `${message.slice(0, MAX_LEN)}…`;
  const clean = new Error(message);
  for (const key of ['stdout', 'stderr', 'code', 'killed', 'signal', 'cmd']) {
    if (err[key] !== undefined) clean[key] = err[key];
  }
  return clean;
}

/** Wrap a promisified execFile so every rejection is cleaned. */
export function withCleanExecErrors(execFileAsync) {
  return async (file, args, options) => {
    try {
      return await execFileAsync(file, args, options);
    } catch (err) {
      const first = Array.isArray(args) && args[0] ? String(args[0]) : '';
      const script = /\.(py|mjs|js)$/.test(first) || first === 'run' ? first.split('/').pop() : '';
      throw cleanExecError(err, [String(file).split('/').pop(), script].filter(Boolean).join(' '));
    }
  };
}
