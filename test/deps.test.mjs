import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseOutdated } from '../src/chores/deps.mjs';

test('only real upgrades are candidates, and patch-level is flagged', () => {
  const packages = parseOutdated({
    'left-pad': { current: '1.0.0', wanted: '1.0.3', latest: '2.0.0', type: 'dependencies' },
    'big-jump': { current: '1.2.0', wanted: '2.0.0', latest: '2.0.0', type: 'dependencies' },
    'up-to-date': { current: '3.0.0', wanted: '3.0.0', latest: '3.0.0', type: 'devDependencies' },
    'missing-current': { wanted: '1.1.0' }
  });
  assert.equal(packages.length, 2);
  const leftPad = packages.find((p) => p.name === 'left-pad');
  assert.equal(leftPad.patchOnly, true);
  assert.equal(leftPad.wanted, '1.0.3');
  const bigJump = packages.find((p) => p.name === 'big-jump');
  assert.equal(bigJump.patchOnly, false, 'a major jump is not a safe night change');
});

test('junk input is not a crash', () => {
  assert.deepEqual(parseOutdated(null), []);
  assert.deepEqual(parseOutdated({}), []);
  assert.deepEqual(parseOutdated({ a: null }), []);
});
