import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

export function tirionArgs({ prompt, provider, model, cwd }) {
  return ['--prompt', prompt, '--format', 'jsonl', '--access', 'workspace', '--prompt-permission-mode', 'auto-approve-ask',
    '--build-provider-profile', provider, '--build-base-model', model, '-C', cwd];
}

/** Pull the answer, the tool calls and the cost out of Tirion's JSONL event stream. */
export function parseTirionStream(stdout) {
  let completed = null; let outcome = null; let lastError = null; let toolCalls = 0;
  for (const row of String(stdout).split('\n')) {
    if (!row.trim()) continue;
    let event;
    try { event = JSON.parse(row); } catch { continue; }
    if (event.type === 'tool_call_started') toolCalls += 1;
    if (event.type === 'completed') completed = event.data ?? null;
    if (event.type === 'run_outcome') outcome = event.data?.outcome ?? null;
    if (event.type === 'error') lastError = event.data?.message ?? JSON.stringify(event.data ?? {});
  }
  const cost = completed?.cost ?? {};
  return {
    text: completed?.text ?? '', status: outcome?.status ?? (completed ? 'completed' : 'unknown'),
    costUsd: (cost.estimated_usd_micros ?? 0) / 1e6, inputTokens: cost.input_tokens ?? 0,
    outputTokens: cost.output_tokens ?? 0, toolCalls, error: lastError
  };
}

/** The only way the crew changes code: a coding agent writes the change, the crew decides what to ask and what to keep. */
export function runTirion({ prompt, cwd, config, logFile, timeoutMs = 600000, spawnImpl = spawn } = {}) {
  const args = tirionArgs({ prompt, provider: config.tirion.provider, model: config.tirion.model, cwd });
  const started = Date.now();
  return new Promise((resolve) => {
    let stdout = ''; let stderr = ''; let timedOut = false;
    const child = spawnImpl(config.tirion.bin, args, { cwd, env: { ...process.env, NO_COLOR: '1' } });
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => { clearTimeout(timer); resolve({ ok: false, timedOut, durationMs: Date.now() - started, stderr: error.message, text: '', costUsd: 0 }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (logFile) { try { mkdirSync(dirname(logFile), { recursive: true }); writeFileSync(logFile, stdout); } catch { /* best effort */ } }
      const parsed = parseTirionStream(stdout);
      resolve({ ok: !timedOut && code === 0, code, timedOut, durationMs: Date.now() - started, stderr: stderr.slice(-2000), ...parsed });
    });
  });
}

function run(cmd, args, { cwd, timeoutMs = 120000 } = {}) {
  return new Promise((resolve) => {
    let output = '';
    const child = spawn(cmd, args, { cwd, env: process.env });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout?.on('data', (c) => { output += c; });
    child.stderr?.on('data', (c) => { output += c; });
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: 127, output: error.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, output }); });
  });
}

export async function gitChangedFiles({ cwd }) {
  const { code, output } = await run('git', ['status', '--porcelain'], { cwd, timeoutMs: 30000 });
  return code === 0 ? output.split('\n').map((l) => l.trim()).filter(Boolean) : [];
}

export async function gitDiff({ cwd, maxChars = 4000 }) {
  const { output } = await run('git', ['diff'], { cwd, timeoutMs: 30000 });
  return output.slice(0, maxChars);
}
