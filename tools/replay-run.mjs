#!/usr/bin/env node
/**
 * Replay a recorded run from its own log: every line with the timestamp it was written at, and the
 * checkpoint the restart used. This prints stored evidence; it does not re-run anything.
 */
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

const epoch = process.argv[2];
if (!epoch) {
  console.error('usage: node tools/replay-run.mjs <epoch>');
  process.exit(1);
}
const file = join('runs', epoch, 'events.jsonl');
if (!existsSync(file)) {
  console.error(`no log at ${file}`);
  process.exit(1);
}
const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((r) => { try { return [JSON.parse(r)]; } catch { return []; } });
const start = rows.length ? Date.parse(rows[0].ts) : Date.now();
for (const row of rows) {
  const t = (Date.parse(row.ts) - start) / 1000;
  const fields = Object.entries(row).filter(([k]) => !['ts', 'kind', 'text'].includes(k)).map(([k, v]) => `${k}=${String(v).slice(0, 40)}`).join(' ');
  console.log(`[+${t.toFixed(0).padStart(4)}s] ${row.text ?? row.kind} ${fields}`.trimEnd());
}
console.log(`\n(replay of runs/${epoch}/events.jsonl, ${rows.length} events, real timestamps)`);
