import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { qualityGate } from './sonar.mjs';

function run(cmd, args, { cwd, timeoutMs }) {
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

export async function runTests({ cwd, timeoutMs = 300000 } = {}) {
  const { code, output } = await run('npm', ['test', '--silent'], { cwd, timeoutMs });
  return { ok: code === 0, code, output: output.slice(-4000) };
}

/**
 * A rejected fix is stashed, never deleted: the work stays recoverable with `git stash list`.
 * Only the code paths are stashed, so the night's own logs and checkpoints are never swept away.
 */
export async function revertWorktree({ cwd, cycle = 0, paths = ['src', 'test'] } = {}) {
  // A pathspec that names a directory this repo does not have makes git refuse the whole stash.
  const present = paths.filter((p) => existsSync(join(cwd, p)));
  const spec = present.length ? ['--', ...present] : [];
  const stash = await run('git', ['stash', 'push', '--include-untracked', '-m', `night-shift-crew: reverted cycle ${cycle}`, ...spec], { cwd, timeoutMs: 120000 });
  return { ok: stash.code === 0, output: stash.output.trim() };
}

export const gatePassed = (gate) => gate?.status === 'OK';

export async function checkGate({ config, fetchImpl = fetch } = {}) {
  const { host, token, projectKey } = config.sonar;
  if (!token || !projectKey) return { checked: false, status: 'not-configured', conditions: [] };
  const gate = await qualityGate({ host, token, projectKey, fetchImpl });
  if (!gate.ok) return { checked: false, status: 'unavailable', error: gate.error, conditions: [] };
  return { checked: true, status: gate.status, conditions: gate.conditions };
}
