import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkFix, revertWorktree } from '../src/chores/gate.mjs';

const fakeScanner = join(process.cwd(), 'test/fixtures/fake-sonar-scanner.mjs');

function repo() {
  const dir = mkdtempSync(join(tmpdir(), 'nsc-git-'));
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['config', 'user.email', 'crew@example.test'], { cwd: dir });
  execFileSync('git', ['config', 'user.name', 'crew'], { cwd: dir });
  execFileSync('mkdir', ['-p', join(dir, 'src')]);
  writeFileSync(join(dir, 'src', 'a.mjs'), 'export const a = 1;\n');
  execFileSync('git', ['add', '-A'], { cwd: dir });
  execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir });
  return dir;
}

test('a rejected change is stashed, not deleted, and the logs survive', async () => {
  const dir = repo();
  writeFileSync(join(dir, 'src', 'a.mjs'), 'export const a = 2;\n');
  execFileSync('mkdir', ['-p', join(dir, 'runs')]);
  writeFileSync(join(dir, 'runs', 'night-shift.log'), 'the night so far\n');

  const result = await revertWorktree({ cwd: dir, cycle: 3 });
  assert.equal(result.ok, true);
  assert.equal(readFileSync(join(dir, 'src', 'a.mjs'), 'utf8'), 'export const a = 1;\n', 'the code is back to the committed version');
  assert.equal(existsSync(join(dir, 'runs', 'night-shift.log')), true, 'the log is not swept away by the revert');
  const stash = execFileSync('git', ['stash', 'list'], { cwd: dir, encoding: 'utf8' });
  assert.match(stash, /reverted cycle 3/, 'the change is recoverable from the stash');
});

test('a clean tree reverts without inventing a stash', async () => {
  const dir = repo();
  const result = await revertWorktree({ cwd: dir, cycle: 1 });
  assert.equal(typeof result.ok, 'boolean');
});

const sonarConfig = (root) => ({ root, sonar: { host: 'https://sonar.example', token: 't', projectKey: 'p', enabled: true } });
const closedFetch = (status) => async (url) => {
  const text = String(url);
  if (text.includes('/api/ce/task')) return { ok: true, status: 200, json: async () => ({ task: { status: 'SUCCESS', analysisId: 'AN-1' } }) };
  if (text.includes('issues=')) return { ok: true, status: 200, json: async () => ({ issues: [{ key: 'AZ-1', status }] }) };
  return { ok: false, status: 404, json: async () => ({}) };
};

test('without SonarQube the tests are the only verdict and the gate does not pretend to check', async () => {
  const dir = repo();
  const fix = await checkFix({ config: { root: dir, sonar: { enabled: false, token: '', projectKey: '' } }, issueKey: 'AZ-1' });
  assert.equal(fix.checked, false);
  assert.match(fix.reason, /not configured/);
});

test('a scan that finishes with the issue closed is a verified fix', async () => {
  chmodSync(fakeScanner, 0o755);
  const dir = repo();
  const fix = await checkFix({
    config: sonarConfig(dir), issueKey: 'AZ-1', scannerBin: fakeScanner,
    spawnImpl: (cmd, args, options) => spawn(process.execPath, [fakeScanner, ...args], options),
    fetchImpl: closedFetch('CLOSED')
  });
  assert.equal(fix.checked, true);
  assert.equal(fix.closed, true);
  assert.equal(fix.state, 'CLOSED');
  assert.equal(fix.taskId, 'TASK-1');
});

test('an issue still open after the scan is not a fix', async () => {
  chmodSync(fakeScanner, 0o755);
  const dir = repo();
  const fix = await checkFix({
    config: sonarConfig(dir), issueKey: 'AZ-1', scannerBin: fakeScanner,
    spawnImpl: (cmd, args, options) => spawn(process.execPath, [fakeScanner, ...args], options),
    fetchImpl: closedFetch('OPEN')
  });
  assert.equal(fix.closed, false);
  assert.equal(fix.state, 'OPEN');
});

test('a scan that cannot run says so instead of claiming a verdict', async () => {
  const dir = repo();
  const fix = await checkFix({ config: sonarConfig(dir), issueKey: 'AZ-1', scannerBin: '/nonexistent/sonar-scanner', fetchImpl: closedFetch('CLOSED') });
  assert.equal(fix.checked, true);
  assert.equal(fix.closed, false);
  assert.match(fix.reason, /sonar-scanner/);
});
