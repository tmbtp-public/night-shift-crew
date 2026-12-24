/** A very small SonarQube Cloud client: open issues, a scan of the working tree, and the state of one issue after it. */
import { existsSync, readdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';

export const available = ({ token, projectKey } = {}) => Boolean(token && projectKey);
const auth = (token) => ({ Authorization: `Bearer ${token}`, Accept: 'application/json' });

export async function listIssues({ host = 'https://sonarcloud.io', token, projectKey, limit = 20, types = 'CODE_SMELL,BUG', fetchImpl = fetch } = {}) {
  if (!available({ token, projectKey })) return { ok: false, skipped: true, error: 'sonar not configured', issues: [] };
  const params = new URLSearchParams({ componentKeys: projectKey, statuses: 'OPEN', types, ps: String(limit) });
  try {
    const response = await fetchImpl(`${host}/api/issues/search?${params}`, { headers: auth(token) });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}`, issues: [] };
    const body = await response.json();
    const issues = (body.issues ?? []).map((issue) => ({
      key: issue.key, rule: issue.rule, message: issue.message, component: issue.component,
      line: issue.line ?? null, severity: issue.severity, type: issue.type, effort: issue.effort ?? null
    }));
    return { ok: true, total: body.total ?? issues.length, issues };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error), issues: [] };
  }
}

/** The scanner the workflow unpacks into /tmp, or one the environment names. */
export function findScanner({ env = process.env, tmpDir = '/tmp' } = {}) {
  if (env.SONAR_SCANNER_BIN && existsSync(env.SONAR_SCANNER_BIN)) return env.SONAR_SCANNER_BIN;
  try {
    const dirs = readdirSync(tmpDir).filter((name) => name.startsWith('sonar-scanner-')).sort().reverse();
    for (const name of dirs) {
      const bin = join(tmpDir, name, 'bin', 'sonar-scanner');
      if (existsSync(bin)) return bin;
    }
  } catch { /* no /tmp listing on this host */ }
  return null;
}

function runCommand({ cmd, args, cwd, timeoutMs = 240000, spawnImpl = spawn }) {
  return new Promise((resolve) => {
    let output = '';
    let child;
    try {
      child = spawnImpl(cmd, args, { cwd, env: process.env });
    } catch (error) {
      resolve({ code: 127, output: error?.message ?? String(error) });
      return;
    }
    const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } }, timeoutMs);
    child.stdout?.on('data', (chunk) => { output += chunk; });
    child.stderr?.on('data', (chunk) => { output += chunk; });
    child.on('error', (error) => { clearTimeout(timer); resolve({ code: 127, output: error.message }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code: code ?? 1, output }); });
  });
}

/** Scan the working tree so the analysis holds the change the gate is about to judge. */
export async function runScan({ cwd, host = 'https://sonarcloud.io', token, projectKey, scannerBin, spawnImpl, timeoutMs = 240000 } = {}) {
  const bin = scannerBin ?? findScanner();
  if (!bin) return { ok: false, error: 'no sonar-scanner on this host, so the change cannot be verified' };
  const args = [`-Dsonar.token=${token}`, `-Dsonar.host.url=${host}`, `-Dsonar.projectKey=${projectKey}`];
  const { code, output } = await runCommand({ cmd: bin, args, cwd, timeoutMs, spawnImpl });
  const task = /api\/ce\/task\?id=([A-Za-z0-9_-]+)/.exec(output);
  if (code !== 0) return { ok: false, error: `sonar-scanner exited ${code}: ${output.slice(-300)}`, taskId: task?.[1] ?? null };
  if (!task) return { ok: false, error: `the scan printed no report task: ${output.slice(-300)}` };
  return { ok: true, taskId: task[1] };
}

/** Wait for SonarQube to finish processing that scan before asking it anything about the issues. */
export async function waitForAnalysis({ host = 'https://sonarcloud.io', token, taskId, fetchImpl = fetch, timeoutMs = 180000, intervalMs = 3000, sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); }) } = {}) {
  if (!taskId) return { ok: false, error: 'no analysis task to wait for' };
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      const response = await fetchImpl(`${host}/api/ce/task?id=${encodeURIComponent(taskId)}`, { headers: auth(token) });
      if (response.ok) {
        const body = await response.json();
        const task = body.task ?? {};
        if (task.status === 'SUCCESS') return { ok: true, status: task.status, analysisId: task.analysisId ?? null };
        if (task.status === 'FAILED' || task.status === 'CANCELED') {
          return { ok: false, status: task.status, error: `analysis ${task.status}: ${task.errorMessage ?? 'no message'}` };
        }
      }
    } catch (error) {
      return { ok: false, error: error?.message ?? String(error) };
    }
    if (Date.now() > deadline) return { ok: false, status: 'timeout', error: `analysis ${taskId} did not finish in ${Math.round(timeoutMs / 1000)}s` };
    await sleep(intervalMs);
  }
}

/** The state of one issue after the analysis: CLOSED means the fix landed, absent means it is gone entirely. */
export async function issueState({ host = 'https://sonarcloud.io', token, issueKey, fetchImpl = fetch } = {}) {
  if (!issueKey) return { ok: false, error: 'no issue key to check' };
  try {
    const response = await fetchImpl(`${host}/api/issues/search?issues=${encodeURIComponent(issueKey)}`, { headers: auth(token) });
    if (!response.ok) return { ok: false, error: `HTTP ${response.status}` };
    const body = await response.json();
    const issue = (body.issues ?? []).find((entry) => entry.key === issueKey);
    if (!issue) return { ok: true, state: 'absent' };
    return { ok: true, state: issue.status ?? 'UNKNOWN', rule: issue.rule, line: issue.line ?? null };
  } catch (error) {
    return { ok: false, error: error?.message ?? String(error) };
  }
}
