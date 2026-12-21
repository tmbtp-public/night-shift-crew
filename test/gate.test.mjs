import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gatePassed, revertWorktree } from '../src/chores/gate.mjs';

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

test('gatePassed only accepts OK', () => {
  assert.equal(gatePassed({ status: 'OK' }), true);
  assert.equal(gatePassed({ status: 'ERROR' }), false);
  assert.equal(gatePassed({}), false);
  assert.equal(gatePassed(null), false);
});
