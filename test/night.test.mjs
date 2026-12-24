import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLogger } from '../src/log.mjs';
import { createState } from '../src/state.mjs';
import { loadBudget } from '../src/budget.mjs';
import { budgetedModel } from '../src/model.mjs';
import { cycleStatus, runNight } from '../src/night.mjs';

test('a cycle is named for what the gate did, not for what the runtime said', () => {
  assert.deepEqual(cycleStatus({ workflowStatus: 'succeeded', gateOutput: { changed: true, kept: true } }), { status: 'succeeded', changed: true, kept: true });
  assert.deepEqual(cycleStatus({ workflowStatus: 'succeeded', gateOutput: { changed: true, kept: false } }), { status: 'reverted', changed: true, kept: false });
  assert.deepEqual(cycleStatus({ workflowStatus: 'succeeded', gateOutput: { changed: false, kept: false } }), { status: 'no-change', changed: false, kept: false });
  assert.deepEqual(cycleStatus({ workflowStatus: 'failed', gateOutput: null }), { status: 'failed', changed: null, kept: null });
  assert.deepEqual(cycleStatus({}), { status: 'failed', changed: null, kept: null });
});

const config = (root) => ({
  root,
  runsDir: join(root, 'runs'),
  model: 'test-model',
  sonar: { enabled: false },
  watchTargets: [],
  budget: { crewRequests: 14, tirionRuns: 1, scans: 2, maxCycles: 3 }
});

/**
 * The night with a fake workflow runner: the runner calls the real budgeted model, so a 429 travels
 * the same path it travels in production (model -> quota note -> cycle.failed -> night.stop).
 */
function harness({ generate, outcomes = [], maxCycles = 2, limits = { crewRequests: 14, tirionRuns: 1, scans: 2 }, slice = 'a', epoch = 'e1', root: sharedRoot } = {}) {
  const root = sharedRoot ?? mkdtempSync(join(tmpdir(), 'nsc-night-'));
  const runsDir = join(root, 'runs');
  const epochDir = join(runsDir, epoch);
  const logger = createLogger({ runsDir, epoch });
  const state = createState({ runsDir, epoch });
  const budget = loadBudget({ runsDir, limits });
  const base = { id: 'crew-model', generate: generate ?? (async () => ({ content: 'تقرير الليل: ما تبدل والو.' })) };
  const { model, state: modelState } = budgetedModel({ base, budget, logger });
  const queue = [...outcomes];
  const makeRunner = () => ({
    run: async (workflow) => {
      if (workflow?.id === 'morning-report') {
        const text = await model.generate({ messages: [] });
        return { status: 'succeeded', output: text?.content ?? text };
      }
      const next = queue.shift() ?? { status: 'succeeded', output: { changed: false, kept: false } };
      await model.generate({ messages: [] });
      return { status: next.status ?? 'succeeded', output: next.output ?? null };
    },
    resume: async () => ({ status: 'succeeded', output: { changed: false, kept: false } })
  });
  const deps = {
    config: config(root), epoch, sliceLabel: slice, runsDir, epochDir, logger, state,
    tools: [{ name: 'watch_pages', execute: async () => ({ checked: 0, changed: [] }) }],
    model, modelState, budget,
    agents: [], makeRunner,
    cycleWorkflow: () => ({ id: 'night-cycle' }),
    reportWorkflow: () => ({ id: 'morning-report' }),
    until: new Date(Date.now() + 3600000), cycleMinutes: 30, maxCycles,
    sleep: async () => {}
  };
  return { root, runsDir, logger, budget, deps };
}

test('a 429 ends the night with the provider words in the log, and the report says nothing changed', async () => {
  const { runsDir, logger, deps } = harness({
    generate: async () => { throw new Error('Model provider crew-model failed: 429 Rate limit exceeded: free-models-per-day'); },
    outcomes: [{ status: 'failed' }]
  });
  const result = await runNight(deps);
  const log = readFileSync(join(runsDir, 'night-shift.log'), 'utf8');
  assert.match(log, /cycle\.failed .*429/, 'the failed cycle carries the error');
  assert.match(log, /night\.stop .*reason=quota/, 'the night stops on quota instead of burning empty cycles');
  assert.equal(result.counts.failed, 1);
  assert.equal(result.counts.cycles, 1, 'no second cycle after the quota stop');
  assert.equal(result.stop.reason, 'quota');
  const report = readFileSync(join(runsDir, 'morning-report.md'), 'utf8');
  assert.match(report, /^# تقرير الليل — /);
  assert.match(report, /هاد الليل ما تبدل والو: 1 دورات، 0 إصلاحات بقات، 0 ترجعو\./);
  assert.match(readFileSync(join(runsDir, 'night-facts-' + new Date().toISOString().slice(0, 10) + '.json'), 'utf8'), /quota/);
});

test('a night where nothing changed logs gate-style no-change cycles, never succeeded', async () => {
  const { runsDir, deps } = harness({ outcomes: [{ output: { changed: false, kept: false } }, { output: { changed: false, kept: false } }], maxCycles: 2 });
  const result = await runNight(deps);
  const log = readFileSync(join(runsDir, 'night-shift.log'), 'utf8');
  assert.equal(result.counts.noChange, 2);
  assert.equal(result.counts.kept, 0);
  assert.match(log, /cycle\.done .*status=no-change/);
  assert.doesNotMatch(log, /cycle\.done .*status=succeeded/, 'an untouched tree is not a success');
  const report = readFileSync(join(runsDir, 'morning-report.md'), 'utf8');
  assert.match(report, /هاد الليل ما تبدل والو: 2 دورات، 0 إصلاحات بقات، 0 ترجعو\./);
});

test('a reverted change is logged with kept=false and changed=true, and the report counts it', async () => {
  const { runsDir, deps } = harness({ outcomes: [{ output: { changed: true, kept: false } }], maxCycles: 1 });
  const result = await runNight(deps);
  const log = readFileSync(join(runsDir, 'night-shift.log'), 'utf8');
  assert.match(log, /cycle\.done changed=true cycle=1 kept=false minutes=0 status=reverted/);
  assert.equal(result.counts.reverted, 1);
  assert.match(readFileSync(join(runsDir, 'morning-report.md'), 'utf8'), /هاد الليل ما تبدل والو: 1 دورات، 0 إصلاحات بقات، 1 ترجعو\./);
});

test('a kept fix is the only thing that makes the night a success', async () => {
  const { runsDir, deps } = harness({ outcomes: [{ output: { changed: true, kept: true } }], maxCycles: 1 });
  const result = await runNight(deps);
  assert.equal(result.counts.kept, 1);
  assert.match(readFileSync(join(runsDir, 'morning-report.md'), 'utf8'), /هاد الليل: 1 إصلاحات بقات، 0 ترجعو، 1 دورات\./);
});

test('both slices land in one report, so the second does not overwrite the first', async () => {
  const first = harness({ slice: 'a', epoch: 'run-a', outcomes: [{ output: { changed: true, kept: false } }], maxCycles: 1 });
  await runNight(first.deps);
  // Slice b runs in a fresh job on the same checkout: same runs/ directory, same night budget.
  const second = harness({
    slice: 'b', epoch: 'run-b', root: first.root,
    outcomes: [{ output: { changed: false, kept: false } }], maxCycles: 1
  });
  await runNight(second.deps);
  const report = readFileSync(join(first.runsDir, 'morning-report.md'), 'utf8');
  assert.match(report, /## a — run-a/);
  assert.match(report, /## b — run-b/);
  assert.match(report, /هاد الليل ما تبدل والو: 2 دورات، 0 إصلاحات بقات، 1 ترجعو\./);
});
