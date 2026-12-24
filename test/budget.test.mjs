import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadBudget, nightKey } from '../src/budget.mjs';

const runs = () => join(mkdtempSync(join(tmpdir(), 'nsc-budget-')), 'runs');

test('the budget survives a reload, so slice b knows what slice a spent', () => {
  const dir = runs();
  const a = loadBudget({ runsDir: dir, limits: { crewRequests: 6, tirionRuns: 1, scans: 1 } });
  assert.equal(a.canStartCycle(), true);
  a.spendCrew(2);
  a.spendTirion();
  const b = loadBudget({ runsDir: dir, limits: { crewRequests: 6, tirionRuns: 1, scans: 1 } });
  assert.equal(b.data.crewRequests, 2);
  assert.equal(b.data.tirionRuns, 1);
  assert.equal(b.canRunTirion(), false, 'the night already spent its Tirion run');
  assert.equal(b.canStartCycle(), false);
  assert.equal(b.stopReason(), 'fix-budget');
});

test('a cycle may only start while the report still has a request left', () => {
  const dir = runs();
  const budget = loadBudget({ runsDir: dir, limits: { crewRequests: 4, tirionRuns: 1, scans: 1 } });
  budget.spendCrew(2);
  assert.equal(budget.canStartCycle(), false, 'two requests left are not enough for a cycle plus the report');
  assert.equal(budget.stopReason(), 'request-budget');
});

test('a 429 is remembered for the whole night, both slices', () => {
  const dir = runs();
  const budget = loadBudget({ runsDir: dir, limits: { crewRequests: 14, tirionRuns: 1, scans: 1 } });
  budget.noteQuota('Model provider crew-model failed: 429 free-models-per-day');
  const again = loadBudget({ runsDir: dir, limits: { crewRequests: 14, tirionRuns: 1, scans: 1 } });
  assert.equal(again.data.quotaHit, true);
  assert.match(again.data.error, /429/);
  assert.equal(again.canStartCycle(), false);
  assert.equal(again.canRunTirion(), false);
  assert.equal(again.stopReason(), 'quota');
});

test('the budget file is keyed to the night it belongs to', () => {
  const dir = runs();
  const budget = loadBudget({ runsDir: dir, date: new Date('2026-12-24T00:56:00Z'), limits: {} });
  assert.match(budget.file, /night-budget-2026-12-24\.json$/);
  assert.equal(nightKey(new Date('2026-12-24T23:59:00Z')), '2026-12-24');
});
