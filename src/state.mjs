import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function atomicWriteJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  renameSync(tmp, file);
}

export function readJson(file, fallback = null) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; }
}

export function createState({ runsDir, epoch }) {
  const file = join(runsDir, epoch, 'state.json');
  const data = readJson(file, { cyclesDone: [], values: {} });
  data.cyclesDone ??= [];
  data.values ??= {};
  const save = () => atomicWriteJson(file, data);
  return {
    file,
    load: () => data,
    save,
    markCycleDone(n) { if (!data.cyclesDone.includes(n)) { data.cyclesDone.push(n); save(); } },
    isCycleDone: (n) => data.cyclesDone.includes(n),
    get: (key, fallback = null) => (key in data.values ? data.values[key] : fallback),
    set(key, value) { data.values[key] = value; save(); }
  };
}

export const checkpointFile = (runsDir, epoch, cycle) => join(runsDir, epoch, `checkpoint-cycle-${cycle}.json`);
export const saveCheckpoint = (file, payload) => atomicWriteJson(file, payload);
export const loadCheckpoint = (file) => readJson(file, null);
