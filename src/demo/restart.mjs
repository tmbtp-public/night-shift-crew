#!/usr/bin/env node
/**
 * The pull-the-plug test, for the demo and for CI.
 *
 * Starts one cycle, waits until the crew is in the middle of a job, kills the process with SIGKILL
 * (no cleanup, no graceful stop), then starts a new process on the same epoch. The second process
 * resumes from the checkpoint: the steps that finished are not run again, and the tool journal
 * proves it.
 *
 *     node src/demo/restart.mjs
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkpointFile, readJson } from '../state.mjs';

const ROOT = process.cwd();
const epoch = `demo-restart-${new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19)}`;
const eventsFile = join(ROOT, 'runs', epoch, 'events.jsonl');
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const readEvents = () => (existsSync(eventsFile)
  ? readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean).flatMap((row) => { try { return [JSON.parse(row)]; } catch { return []; } })
  : []);
const countOf = (text) => readEvents().filter((e) => e.text === text).length;

function startCycle() {
  const child = spawn(process.execPath, ['src/run.mjs', '--once', '--epoch', epoch], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', () => {});
  child.stderr.on('data', () => {});
  return child;
}

async function waitFor(predicate, { timeoutMs = 180000, label = 'condition' } = {}) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return true;
    await sleep(500);
  }
  throw new Error(`timed out waiting for ${label}`);
}

console.log(`epoch ${epoch}`);
const first = startCycle();
await waitFor(() => countOf('scout.picked') >= 1 || countOf('tirion.start') >= 1, { label: 'the crew to be mid-job' });
first.kill('SIGKILL');
const killedAt = new Date().toISOString();
console.log(`killed the process with SIGKILL at ${killedAt} (no cleanup, no graceful stop)`);
await sleep(1500);

// The checkpoint is written before the next superstep starts; give the disk a moment after SIGKILL.
let saved = readJson(checkpointFile(ROOT, epoch, 1), null);
for (let i = 0; i < 20 && !saved?.checkpoint; i += 1) {
  await sleep(250);
  saved = readJson(checkpointFile(ROOT, epoch, 1), null);
}
const describe = (cp) => `superstep ${cp.superstep}, completed [${(cp.completedNodeIds ?? []).join(', ')}], next [${(cp.nextNodeIds ?? []).join(', ')}]`;
if (saved?.checkpoint) console.log(`checkpoint on disk right after the kill: ${describe(saved.checkpoint)}`);
else console.log('the kill landed before a checkpoint was on disk; the restart will show what it could recover');

const before = { scan: countOf('sonar.scanned'), scout: countOf('scout.picked'), instruct: countOf('fixer.instructed') };
const second = startCycle();
const code = await new Promise((resolve) => second.on('close', resolve));
console.log(`second process exited ${code}`);

const after = { scan: countOf('sonar.scanned'), scout: countOf('scout.picked'), instruct: countOf('fixer.instructed') };
const finalCheckpoint = readJson(checkpointFile(ROOT, epoch, 1), null);
if (finalCheckpoint?.checkpoint) console.log(`the restart resumed from: ${describe(finalCheckpoint.checkpoint)}`);
const resumed = readEvents().some((e) => e.text === 'cycle.resume');
const done = readEvents().some((e) => e.text === 'cycle.done');

console.log('');
console.log('what the second process did:');
console.log(`  resumed from a checkpoint: ${resumed}`);
console.log(`  cycle finished:            ${done}`);
for (const key of ['scan', 'scout', 'instruct']) {
  console.log(`  ${key}: ran ${before[key]} time(s) before the kill, ${after[key]} time(s) after the restart`);
}
const repeated = ['scan', 'scout', 'instruct'].filter((k) => before[k] > 0 && after[k] > before[k]);
console.log(repeated.length === 0
  ? 'PASS: nothing that finished before the kill ran again.'
  : `FAIL: these steps ran again after the restart: ${repeated.join(', ')}`);
process.exit(repeated.length === 0 ? 0 : 1);
