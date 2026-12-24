import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createTools } from '../src/tools.mjs';
import { createLogger } from '../src/log.mjs';
import { createState } from '../src/state.mjs';
import { loadBudget } from '../src/budget.mjs';

const fakeTirion = join(process.cwd(), 'test/fixtures/fake-tirion.mjs');
const fakeScanner = join(process.cwd(), 'test/fixtures/fake-sonar-scanner.mjs');

/** A repo with one source file and a test that passes, so the gate has something real to judge. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'nsc-int-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'fixture', scripts: { test: 'node -e "process.exit(0)"' } }, null, 2));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'crew@example.test'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'crew'], { cwd: dir });
  writeFileSync(join(dir, 'a.mjs'), 'export const a = 1;\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });
  return dir;
}

/**
 * A fake SonarQube. `issueAfterFix` is the state the issue carries once the fix touched the tree,
 * which is the only thing the new gate asks about: the project's own quality gate is not read.
 */
function sonarFetch({ issueAfterFix, touched }) {
  return async (url) => {
    const text = String(url);
    if (text.includes('/api/ce/task')) {
      return { ok: true, status: 200, json: async () => ({ task: { status: 'SUCCESS', analysisId: 'AN-1' } }) };
    }
    if (text.includes('issues=')) {
      const key = decodeURIComponent(/issues=([^&]+)/.exec(text)?.[1] ?? '');
      const status = touched() ? issueAfterFix : 'OPEN';
      return { ok: true, status: 200, json: async () => ({ issues: key === 'AZ-1' ? [{ key, status }] : [] }) };
    }
    if (text.includes('/api/issues/search')) {
      return { ok: true, status: 200, json: async () => ({ total: 2, issues: [
        { key: 'AZ-1', rule: 'js:S1128', message: 'unused import', component: 'fixture:a.mjs', line: 1, severity: 'MINOR', type: 'CODE_SMELL', status: 'OPEN' },
        { key: 'AZ-2', rule: 'js:S1481', message: 'unused variable', component: 'fixture:a.mjs', line: 2, severity: 'MINOR', type: 'CODE_SMELL', status: 'OPEN' }
      ] }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

function harness({ issueAfterFix = 'CLOSED', sonarEnabled = true, limits = { crewRequests: 14, tirionRuns: 1, scans: 2 } } = {}) {
  const dir = repo();
  chmodSync(fakeTirion, 0o755);
  chmodSync(fakeScanner, 0o755);
  const runsDir = join(dir, 'runs');
  const logger = createLogger({ runsDir, epoch: 'e' });
  const state = createState({ runsDir, epoch: 'e' });
  const budget = loadBudget({ runsDir, limits });
  const config = {
    root: dir,
    runsDir,
    tirion: { bin: process.execPath, provider: 'test', model: 'test' },
    sonar: { host: 'https://sonar.example', token: sonarEnabled ? 't' : '', projectKey: sonarEnabled ? 'p' : '', enabled: sonarEnabled },
    watchTargets: [],
    cycleMinutes: 1,
    runUntil: '08:00'
  };
  // Two different binaries behind one spawn: the fixer runs the fake coding agent, the gate runs
  // the fake scanner, and the crew's own code decides which one it asked for.
  const spawnImpl = (cmd, args, options) => spawn(process.execPath, [args.includes('--prompt') ? fakeTirion : fakeScanner, ...args], options);
  const { tools } = createTools({
    config, logger, state, epochDir: join(runsDir, 'e'), model: null, budget,
    fetchImpl: sonarFetch({ issueAfterFix, touched: () => existsSync(join(dir, 'tirion-touched.txt')) }),
    spawnImpl, scannerBin: fakeScanner
  });
  return { dir, tools, logger, budget, byName: (name) => tools.find((t) => t.name === name) };
}

test('a fix that closes the issue is kept, and the gate judges the change not the project', async () => {
  const { dir, byName } = harness({ issueAfterFix: 'CLOSED' });

  const scan = await byName('sonar_issues').execute({ limit: 10 });
  assert.equal(scan.ok, true);
  assert.equal(scan.issues.length, 2);

  const fix = await byName('tirion_fix').execute({ instruction: 'remove the unused import in a.mjs. Do not change anything else.', issueKey: 'AZ-1' });
  assert.equal(fix.ran, true);
  assert.ok(fix.changedFiles.some((f) => f.includes('tirion-touched.txt')), 'the change is visible to the crew');

  const gate = await byName('run_gate').execute({ issueKey: 'AZ-1' });
  assert.equal(gate.testsOk, true);
  assert.equal(gate.changed, true, 'the fixer touched the tree, so the gate had something real to judge');
  assert.equal(gate.fix.checked, true);
  assert.equal(gate.fix.state, 'CLOSED');
  assert.equal(gate.kept, true, 'tests pass and the issue is closed, so the change stays');
  assert.match(readFileSync(join(dir, 'runs', 'night-shift.log'), 'utf8'), /gate\.kept .*fix=CLOSED/);
});

test('a fix that leaves the issue open is reverted and said so', async () => {
  const { dir, byName } = harness({ issueAfterFix: 'OPEN' });
  await byName('tirion_fix').execute({ instruction: 'remove the unused import in a.mjs. Do not change anything else.', issueKey: 'AZ-1' });
  const gate = await byName('run_gate').execute({ issueKey: 'AZ-1' });
  assert.equal(gate.fix.state, 'OPEN');
  assert.equal(gate.kept, false);
  assert.equal(gate.changed, true);
  assert.match(readFileSync(join(dir, 'runs', 'night-shift.log'), 'utf8'), /gate\.reverted .*fix=OPEN/);
});

test('a gate on an unchanged tree says nothing was kept, and the runs/ log does not count as a change', async () => {
  const { dir, byName } = harness({ sonarEnabled: false });
  const gate = await byName('run_gate').execute({ issueKey: 'AZ-1' });
  assert.equal(gate.changed, false, 'an untouched tree is not a change');
  assert.equal(gate.kept, false);
  const log = readFileSync(join(dir, 'runs', 'night-shift.log'), 'utf8');
  assert.match(log, /gate\.nothing/, 'the log says nothing was kept');
  assert.doesNotMatch(log, /gate\.kept/, 'a keep that never happened is not logged');
});

test('scanner and coverage output are not mistaken for the work of the fixer', async () => {
  const { dir, byName } = harness({ sonarEnabled: false });
  // The workflow runs npm run coverage and the scanner before the crew, so both land in the tree.
  execFileSync('mkdir', ['-p', join(dir, 'coverage'), join(dir, '.scannerwork')]);
  writeFileSync(join(dir, 'coverage', 'lcov.info'), 'SF:src/a.mjs\n');
  writeFileSync(join(dir, '.scannerwork', 'report-task.txt'), 'task\n');
  const gate = await byName('run_gate').execute({ issueKey: 'AZ-1' });
  assert.equal(gate.changed, false, 'build output is not a change to the code');
  assert.match(readFileSync(join(dir, 'runs', 'night-shift.log'), 'utf8'), /gate\.nothing/);
});

test('the night budget stops the second Tirion run before it starts', async () => {
  const { dir, byName } = harness({ issueAfterFix: 'CLOSED' });
  const tirion = byName('tirion_fix');
  const first = await tirion.execute({ instruction: 'remove the unused import in a.mjs. Do not change anything else.', issueKey: 'AZ-1' });
  assert.equal(first.ran, true);
  const second = await tirion.execute({ instruction: 'remove the unused import in a.mjs. Do not change anything else.', issueKey: 'AZ-1' });
  assert.equal(second.ran, false);
  assert.equal(second.skipped, true);
  assert.match(second.reason, /budget/);
  assert.match(readFileSync(join(dir, 'runs', 'night-shift.log'), 'utf8'), /tirion\.skipped .*reason=night-budget/);
});
