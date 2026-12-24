import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { available, issueState, runScan, waitForAnalysis } from './sonar.mjs';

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
  // A pathspec that names a directory this repo does not have makes git refuse the whole stash,
  // and an empty pathspec makes git sweep the night's own logs away with the change. So: the code
  // paths that exist, and an explicit exclusion for runs/ either way.
  const present = paths.filter((p) => existsSync(join(cwd, p)));
  const spec = ['--', ...(present.length ? present : ['.']), ':(exclude)runs', ':(exclude).scannerwork', ':(exclude)coverage'];
  const stash = await run('git', ['stash', 'push', '--include-untracked', '-m', `night-shift-crew: reverted cycle ${cycle}`, ...spec], { cwd, timeoutMs: 120000 });
  return { ok: stash.code === 0, output: stash.output.trim() };
}

/**
 * Judge the change, not the project. The repository's overall quality gate has been failing on
 * new-code coverage for days (42.9 against 80), and reading it meant every fix was reverted for a
 * reason that had nothing to do with the fix. So: scan the working tree, wait for SonarQube to
 * process it, and ask whether the one issue the crew set out to fix is closed.
 */
export async function checkFix({ config, issueKey, fetchImpl = fetch, spawnImpl, scannerBin, scanTimeoutMs, analysisTimeoutMs } = {}) {
  const { host, token, projectKey } = config.sonar;
  if (!available(config.sonar)) return { checked: false, closed: null, reason: 'sonar is not configured, so the tests are the only verdict' };
  if (!issueKey) return { checked: true, closed: false, reason: 'the crew had no issue key to verify' };
  const scan = await runScan({ cwd: config.root, host, token, projectKey, scannerBin, spawnImpl, timeoutMs: scanTimeoutMs });
  if (!scan.ok) return { checked: true, closed: false, reason: scan.error, taskId: scan.taskId ?? null };
  const done = await waitForAnalysis({ host, token, taskId: scan.taskId, fetchImpl, timeoutMs: analysisTimeoutMs });
  if (!done.ok) return { checked: true, closed: false, reason: done.error, taskId: scan.taskId };
  const state = await issueState({ host, token, issueKey, fetchImpl });
  if (!state.ok) return { checked: true, closed: false, reason: state.error, taskId: scan.taskId, analysisId: done.analysisId };
  return {
    checked: true,
    closed: state.state === 'CLOSED' || state.state === 'absent',
    state: state.state,
    taskId: scan.taskId,
    analysisId: done.analysisId
  };
}
