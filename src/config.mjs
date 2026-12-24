import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultTargets } from './chores/watch.mjs';

function parseEnvFile(file) {
  const out = {};
  let text = '';
  try { text = readFileSync(file, 'utf8'); } catch { return out; }
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (key) out[key] = value;
  }
  return out;
}

export function loadConfig({ env = process.env, root = process.cwd() } = {}) {
  const fromFile = parseEnvFile(join(root, '.env'));
  for (const [key, value] of Object.entries(fromFile)) {
    if (!(key in process.env)) process.env[key] = value;
  }
  const merged = { ...fromFile, ...env };
  const sonar = {
    host: merged.SONAR_HOST_URL || 'https://sonarcloud.io',
    token: merged.SONAR_TOKEN || '',
    projectKey: merged.SONAR_PROJECT_KEY || ''
  };
  sonar.enabled = Boolean(sonar.token && sonar.projectKey);
  return {
    root,
    runsDir: join(root, 'runs'),
    model: merged.OMEGA_MODEL || merged.TIRION_MODEL || 'nvidia/nemotron-3.5-lightning:free',
    backend: merged.OMEGA_BACKEND || 'openrouter',
    tirion: {
      bin: merged.TIRION_BIN || 'tirion',
      model: merged.TIRION_MODEL || 'nvidia/nemotron-3.5-lightning:free',
      provider: merged.TIRION_PROVIDER || 'openrouter'
    },
    sonar,
    cycleMinutes: Number(merged.CYCLE_MINUTES) || 20,
    runUntil: merged.RUN_UNTIL || '08:00',
    // The free model allows 50 requests a day for the key and one Tirion run can spend most of
    // them, so the night gets a budget it cannot exceed: 14 crew requests (two per cycle plus the
    // report), one Tirion run, two verification scans, and three cycles per slice.
    budget: {
      crewRequests: Number(merged.NIGHT_CREW_REQUESTS) || 14,
      tirionRuns: Number(merged.NIGHT_TIRION_RUNS) || 1,
      scans: Number(merged.NIGHT_SCANS) || 2,
      maxCycles: Number(merged.NIGHT_MAX_CYCLES) || 3
    },
    watchTargets: defaultTargets()
  };
}
