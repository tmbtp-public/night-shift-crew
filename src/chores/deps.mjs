import { spawn } from 'node:child_process';

/**
 * The fallback chore: when SonarQube is not configured yet, the crew still has real work to do.
 * Patch-level dependency updates are the safest kind of change a machine can make at night, and the
 * tests are the judge.
 */
export function parseOutdated(json) {
  if (!json || typeof json !== 'object') return [];
  return Object.entries(json).flatMap(([name, info]) => {
    const current = info?.current ?? null;
    const wanted = info?.wanted ?? null;
    if (!current || !wanted || current === wanted) return [];
    const [curMajor] = String(current).split('.');
    const [wantMajor] = String(wanted).split('.');
    const patchOnly = curMajor === wantMajor;
    return [{ name, current, wanted, latest: info?.latest ?? wanted, type: info?.type ?? 'dependencies', patchOnly }];
  });
}

export function listOutdated({ cwd, timeoutMs = 120000, spawnImpl = spawn } = {}) {
  return new Promise((resolve) => {
    let output = '';
    const child = spawnImpl('npm', ['outdated', '--json'], { cwd, env: process.env });
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
    child.stdout?.on('data', (c) => { output += c; });
    child.stderr?.on('data', (c) => { output += c; });
    child.on('error', (error) => { clearTimeout(timer); resolve({ ok: false, error: error.message, packages: [] }); });
    // npm exits 1 when something is outdated; that is not a failure for us.
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const parsed = JSON.parse(output.slice(output.indexOf('{')));
        resolve({ ok: true, packages: parseOutdated(parsed) });
      } catch {
        resolve({ ok: false, error: 'npm outdated did not return JSON', packages: [] });
      }
    });
  });
}
