import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger, localClock } from '../src/log.mjs';
import { atomicWriteJson, checkpointFile, createState, loadCheckpoint, readJson, saveCheckpoint } from '../src/state.mjs';
import { checkTargets, digest, normalizeText } from '../src/chores/watch.mjs';
import { issueState, listIssues } from '../src/chores/sonar.mjs';
import { parseTirionStream } from '../src/chores/tirion.mjs';
import { resolveUntil } from '../src/run.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'nsc-'));

test('logger writes a human line and a machine event with the same fields', () => {
  const dir = tmp();
  const logger = createLogger({ runsDir: dir, epoch: 'e1', now: () => new Date('2026-12-21T22:04:11Z') });
  logger.line('cycle.start', { cycle: 3, ok: true });
  const human = readFileSync(join(dir, 'night-shift.log'), 'utf8').trim();
  assert.match(human, /^2026-12-21T22:04:11\.000Z \d{2}:\d{2} cycle\.start cycle=3 ok=true$/);
  assert.ok(human.includes(` ${localClock(new Date('2026-12-21T22:04:11Z'))} `), 'the human log carries the owner local clock');
  const events = logger.readEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].kind, 'line');
  assert.equal(events[0].cycle, 3);
});

test('local clock follows the Casablanca tz data', () => {
  const formatted = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Casablanca', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date('2026-12-21T22:04:00Z'));
  assert.equal(localClock(new Date('2026-12-21T22:04:00Z')), formatted);
  assert.match(formatted, /^\d{2}:\d{2}$/);
});

test('state marks cycles once and survives a reload', () => {
  const dir = tmp();
  const state = createState({ runsDir: dir, epoch: 'e1' });
  assert.equal(state.isCycleDone(1), false);
  state.markCycleDone(1);
  state.markCycleDone(1);
  state.set('cycles', [{ cycle: 1 }]);
  const again = createState({ runsDir: dir, epoch: 'e1' });
  assert.deepEqual(again.load().cyclesDone, [1]);
  assert.deepEqual(again.get('cycles'), [{ cycle: 1 }]);
});

test('checkpoints round trip atomically', () => {
  const dir = tmp();
  const file = checkpointFile(dir, 'e1', 4);
  saveCheckpoint(file, { cycle: 4, checkpoint: { superstep: 2, nextNodeIds: ['fix'] } });
  assert.deepEqual(loadCheckpoint(file).checkpoint.nextNodeIds, ['fix']);
  assert.equal(readJson(file, null).cycle, 4);
  atomicWriteJson(file, { cycle: 4, checkpoint: { superstep: 3 } });
  assert.equal(loadCheckpoint(file).checkpoint.superstep, 3);
});

test('watch: first run is not a change, a new body is, a failed fetch keeps the snapshot', async () => {
  const dir = tmp();
  const target = { id: 'x', url: 'https://example.test/', label: 'x' };
  const page = (body) => async () => ({ ok: true, status: 200, text: async () => `<html><title>T</title><body>${body}</body></html>` });
  const first = await checkTargets({ targets: [target], snapshotDir: dir, fetchImpl: page('hello') });
  assert.equal(first[0].changed, false);
  assert.equal(first[0].first, true);
  const same = await checkTargets({ targets: [target], snapshotDir: dir, fetchImpl: page('hello') });
  assert.equal(same[0].changed, false);
  assert.equal(same[0].first, false);
  const changed = await checkTargets({ targets: [target], snapshotDir: dir, fetchImpl: page('hello again') });
  assert.equal(changed[0].changed, true);
  const broken = await checkTargets({ targets: [target], snapshotDir: dir, fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(broken[0].ok, false);
  assert.match(broken[0].error, /offline/);
  const after = await checkTargets({ targets: [target], snapshotDir: dir, fetchImpl: page('hello again') });
  assert.equal(after[0].changed, false, 'the snapshot must survive a failed fetch');
});

test('watch helpers strip markup and hash stably', () => {
  assert.equal(normalizeText('<b>a</b>\n<script>x</script><i>b</i>'), 'a b');
  assert.equal(digest('abc'), digest('abc'));
  assert.notEqual(digest('abc'), digest('abd'));
});

test('sonar: parses issues and the state of one issue, and reports errors instead of throwing', async () => {
  const fetchIssues = async () => ({ ok: true, status: 200, json: async () => ({ total: 1, issues: [{ key: 'AZ1', rule: 'js:S1234', message: 'unused', component: 'p:src/a.js', line: 4, severity: 'MINOR', type: 'CODE_SMELL' }] }) });
  const issues = await listIssues({ token: 't', projectKey: 'p', fetchImpl: fetchIssues });
  assert.equal(issues.ok, true);
  assert.equal(issues.issues[0].line, 4);
  const closed = await issueState({ token: 't', issueKey: 'AZ1', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ issues: [{ key: 'AZ1', status: 'CLOSED' }] }) }) });
  assert.equal(closed.state, 'CLOSED');
  const gone = await issueState({ token: 't', issueKey: 'AZ1', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ issues: [] }) }) });
  assert.equal(gone.state, 'absent');
  const down = await listIssues({ token: 't', projectKey: 'p', fetchImpl: async () => ({ ok: false, status: 500 }) });
  assert.equal(down.ok, false);
  assert.match(down.error, /500/);
  const skipped = await listIssues({});
  assert.equal(skipped.skipped, true);
});

test('tirion stream parsing picks the completed answer and the cost', () => {
  const stream = [
    JSON.stringify({ type: 'tool_call_started', data: { name: 'write_file' } }),
    JSON.stringify({ type: 'text_delta', data: 'thinking' }),
    JSON.stringify({ type: 'completed', data: { text: 'done', cost: { input_tokens: 10, output_tokens: 5, estimated_usd_micros: 0 } } }),
    JSON.stringify({ type: 'run_outcome', data: { outcome: { status: 'completed' } } })
  ].join('\n');
  const parsed = parseTirionStream(stream);
  assert.equal(parsed.text, 'done');
  assert.equal(parsed.status, 'completed');
  assert.equal(parsed.toolCalls, 1);
  assert.equal(parsed.inputTokens, 10);
  assert.equal(parseTirionStream('not json').status, 'unknown');
});

test('until resolves to the next local 06:00 in the owner timezone', () => {
  const now = new Date('2026-12-21T22:00:00Z');
  const until = resolveUntil('06:00', now);
  const local = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Casablanca', hour: '2-digit', minute: '2-digit', hour12: false }).format(until);
  assert.equal(local, '06:00');
  assert.ok(until.getTime() > now.getTime());
  assert.ok(until.getTime() - now.getTime() <= 24 * 3600 * 1000);
});
