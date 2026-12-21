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
    watchTargets: defaultTargets()
  };
}
