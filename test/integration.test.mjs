import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { createTools } from '../src/tools.mjs';
import { createLogger } from '../src/log.mjs';
import { createState } from '../src/state.mjs';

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

/** A fake SonarQube that answers the two endpoints the crew uses, and loses one issue after a fix. */
function sonarServer(state) {
  return async (url) => {
    if (String(url).includes('/api/issues/search')) {
      const issues = state.issues.slice(0, state.issues.length);
      return { ok: true, status: 200, json: async () => ({ total: issues.length, issues }) };
    }
    if (String(url).includes('/api/qualitygates/project_status')) {
      return { ok: true, status: 200, json: async () => ({ projectStatus: { status: 'OK', conditions: [{ metricKey: 'bugs', status: 'OK', actualValue: '0' }] } }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
}

test('scan, fix and gate work together, and the gate reads SonarQube again afterwards', async () => {
  const dir = repo();
  const sonarState = {
    issues: [
      { key: 'AZ-1', rule: 'js:S1128', message: 'unused import', component: 'fixture:a.mjs', line: 1, severity: 'MINOR', type: 'CODE_SMELL' },
      { key: 'AZ-2', rule: 'js:S1481', message: 'unused variable', component: 'fixture:a.mjs', line: 2, severity: 'MINOR', type: 'CODE_SMELL' }
    ]
  };
  const fetchImpl = async (url, init) => {
    const response = await sonarServer(sonarState)(url, init);
    // After the fix has run, SonarQube reports one issue fewer: the crew must notice.
    if (String(url).includes('/api/issues/search') && existsSync(join(dir, 'tirion-touched.txt'))) {
      sonarState.issues = sonarState.issues.slice(0, 1);
      return { ok: true, status: 200, json: async () => ({ total: sonarState.issues.length, issues: sonarState.issues }) };
    }
    return response;
  };

  const logger = createLogger({ runsDir: join(dir, 'runs'), epoch: 'e' });
  const state = createState({ runsDir: join(dir, 'runs'), epoch: 'e' });
  const config = {
    root: dir,
    runsDir: join(dir, 'runs'),
    tirion: { bin: process.execPath, provider: 'test', model: 'test' },
    sonar: { host: 'https://sonar.example', token: 't', projectKey: 'p', enabled: true },
    watchTargets: [],
    cycleMinutes: 1,
    runUntil: '08:00'
  };
  // The fake coding agent is a node script; give the tool the script as the binary's first argument.
  const fakeTirion = join(process.cwd(), 'test/fixtures/fake-tirion.mjs');
  chmodSync(fakeTirion, 0o755);
  const spawnImpl = (cmd, args, options) => spawn(cmd, [fakeTirion, ...args], options);

  const { tools } = createTools({ config, logger, state, epochDir: join(dir, 'runs', 'e'), model: null, fetchImpl, spawnImpl });
  const byName = (name) => tools.find((t) => t.name === name);

  const scan = await byName('sonar_issues').execute({ limit: 10 });
  assert.equal(scan.ok, true);
  assert.equal(scan.issues.length, 2);

  const fix = await byName('tirion_fix').execute({ instruction: 'remove the unused import in a.mjs. Do not change anything else.', issueKey: 'AZ-1' });
  assert.equal(fix.ran, true);
  assert.ok(fix.changedFiles.some((f) => f.includes('tirion-touched.txt')), 'the change is visible to the crew');

  const gate = await byName('run_gate').execute({ issueKey: 'AZ-1' });
  assert.equal(gate.testsOk, true);
  assert.equal(gate.gate.status, 'OK');
  assert.equal(gate.kept, true);
  assert.equal(gate.changed, true, 'the fixer touched the tree, so the gate had something real to judge');
  assert.deepEqual(gate.issueDelta, { before: 2, after: 1 }, 'the crew re-reads SonarQube and sees the issue count move');
});

test('a gate on an unchanged tree says nothing was kept, and the runs/ log does not count as a change', async () => {
  const dir = repo();
  const logger = createLogger({ runsDir: join(dir, 'runs'), epoch: 'e' });
  const state = createState({ runsDir: join(dir, 'runs'), epoch: 'e' });
  const config = {
    root: dir,
    runsDir: join(dir, 'runs'),
    tirion: { bin: process.execPath, provider: 'test', model: 'test' },
    sonar: { host: 'https://sonar.example', token: 't', projectKey: 'p', enabled: false },
    watchTargets: [],
    cycleMinutes: 1,
    runUntil: '08:00'
  };
  const { tools } = createTools({ config, logger, state, epochDir: join(dir, 'runs', 'e'), model: null });

  const gate = await tools.find((t) => t.name === 'run_gate').execute({ issueKey: 'AZ-1' });
  assert.equal(gate.changed, false, 'an untouched tree is not a change');
  const log = readFileSync(join(dir, 'runs', 'night-shift.log'), 'utf8');
  assert.match(log, /gate\.nothing/, 'the log says nothing was kept');
  assert.doesNotMatch(log, /gate\.kept/, 'a keep that never happened is not logged');
});
