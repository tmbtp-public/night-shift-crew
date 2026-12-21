import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTools } from '../src/tools.mjs';
import { createLogger } from '../src/log.mjs';
import { createState } from '../src/state.mjs';

const config = (root) => ({
  root,
  runsDir: join(root, 'runs'),
  tirion: { bin: 'tirion', provider: 'openrouter', model: 'test-model' },
  sonar: { host: 'https://sonarcloud.io', token: '', projectKey: '', enabled: false },
  watchTargets: [],
  cycleMinutes: 20,
  runUntil: '08:00'
});

const harness = () => {
  const root = mkdtempSync(join(tmpdir(), 'nsc-tools-'));
  const logger = createLogger({ runsDir: join(root, 'runs'), epoch: 'e' });
  const state = createState({ runsDir: join(root, 'runs'), epoch: 'e' });
  const { tools, counters } = createTools({ config: config(root), logger, state, epochDir: join(root, 'runs', 'e'), model: null });
  return { root, tools, counters, logger, state };
};

const byName = (tools, name) => tools.find((t) => t.name === name);

test('the crew exposes exactly the four hands it needs', () => {
  const { tools } = harness();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['run_gate', 'sonar_issues', 'tirion_fix', 'watch_pages']);
});

test('without SonarQube the scan falls back to dependency updates instead of doing nothing', async () => {
  const { tools, logger } = harness();
  const result = await byName(tools, 'sonar_issues').execute({ limit: 5 });
  assert.equal(result.ok, true);
  assert.equal(result.source, 'dependencies');
  assert.ok(Array.isArray(result.issues));
  assert.ok(logger.readEvents().some((e) => e.text === 'deps.scanned' || e.text === 'sonar.scanned'));
});

test('tirion_fix refuses an empty instruction and never starts the coding agent', async () => {
  const { tools, logger } = harness();
  const result = await byName(tools, 'tirion_fix').execute({ instruction: 'NONE', issueKey: 'x' });
  assert.equal(result.ran, false);
  assert.equal(result.skipped, true);
  assert.ok(logger.readEvents().some((e) => e.text === 'tirion.skipped'));
});

test('watch_pages records its results in state', async () => {
  const { tools, state } = harness();
  const result = await byName(tools, 'watch_pages').execute({});
  assert.equal(result.checked, 0);
  assert.deepEqual(state.get('watch', []), []);
});
