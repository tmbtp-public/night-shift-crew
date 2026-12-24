import { join } from 'node:path';
import { tool } from '@future-agi/omega-core';
import { listIssues } from './chores/sonar.mjs';
import { gitChangedFiles, gitDiff, runTirion } from './chores/tirion.mjs';
import { checkFix, revertWorktree, runTests } from './chores/gate.mjs';
import { checkTargets } from './chores/watch.mjs';
import { listOutdated } from './chores/deps.mjs';

const looksEmpty = (text) => !text || /^\s*(none|nothing|no issues|\[\s*\])\s*$/i.test(String(text).trim());

/**
 * The crew writes its own log into runs/ and the tooling drops build output (.scannerwork/ from
 * the Sonar scanner, coverage/ from the coverage step), so a dirty tree there proves nothing.
 * Only a change outside those counts as the fixer having touched the code.
 */
const BUILD_NOISE = /(^|\s)"?(runs|\.scannerwork|coverage|node_modules)\//;
const worktreeChanges = async (cwd) => (await gitChangedFiles({ cwd })).filter((line) => !BUILD_NOISE.test(line));

/** The crew's hands: plain JSON in, plain JSON out, never a thrown exception past a tool. */
export function createTools({ config, logger, state, epochDir, model, budget, fetchImpl = fetch, spawnImpl, scannerBin }) {
  const counters = { sonar_issues: 0, tirion_fix: 0, run_gate: 0, watch_pages: 0 };

  const sonarIssues = tool({
    name: 'sonar_issues',
    description: 'List the open SonarQube issues of this repository. Returns {ok, issues, skipped}.',
    inputSchema: { limit: 'number' },
    execute: async ({ limit = 20 } = {}) => {
      counters.sonar_issues += 1;
      const result = await listIssues({ ...config.sonar, limit, fetchImpl });
      if (result.ok) {
        const count = result.issues?.length ?? 0;
        state.set('lastScanCount', count);
        logger.line('sonar.scanned', { ok: true, issues: count, skipped: false });
        return result;
      }
      // No SonarQube yet? There is still a real chore to do: patch-level dependency updates.
      const deps = await listOutdated({ cwd: config.root });
      const issues = deps.packages.filter((p) => p.patchOnly).slice(0, 5).map((p) => ({
        key: `dep:${p.name}`,
        rule: 'deps/patch-update',
        message: `${p.name} ${p.current} -> ${p.wanted} (patch, ${p.type})`,
        component: 'package.json',
        line: null,
        severity: 'MINOR',
        type: 'DEPENDENCY',
        effort: null
      }));
      state.set('lastScanCount', issues.length);
      logger.line('deps.scanned', { ok: deps.ok, candidates: issues.length, total: deps.packages.length });
      return { ok: true, skipped: false, source: 'dependencies', issues, note: deps.ok ? 'sonar not configured, using dependency updates' : deps.error };
    }
  });

  const tirionFix = tool({
    name: 'tirion_fix',
    description: 'Hand one instruction to Tirion, the coding agent, and return what it changed.',
    inputSchema: { instruction: 'string', issueKey: 'string' },
    execute: async ({ instruction = '', issueKey = '' } = {}) => {
      counters.tirion_fix += 1;
      if (looksEmpty(instruction)) {
        logger.line('tirion.skipped', { issue: issueKey || 'none', reason: 'nothing-safe' });
        return { ran: false, skipped: true, reason: 'nothing safe to fix this cycle' };
      }
      // One Tirion run can spend most of the free model allowance for the whole day, so the night
      // decides how many it can afford before the coding agent starts, not after.
      if (budget && !budget.canRunTirion()) {
        logger.line('tirion.skipped', { issue: issueKey || 'none', reason: 'night-budget' });
        return { ran: false, skipped: true, reason: 'the night has no Tirion run left in its budget' };
      }
      budget?.spendTirion();
      const logFile = join(epochDir, 'tirion', `fix-${counters.tirion_fix}.jsonl`);
      logger.line('tirion.start', { issue: issueKey || 'none' });
      const result = await runTirion({ prompt: instruction, cwd: config.root, config, logFile, spawnImpl });
      const changedFiles = await worktreeChanges(config.root);
      const diff = await gitDiff({ cwd: config.root });
      logger.line('tirion.done', { issue: issueKey || 'none', ok: result.ok, files: changedFiles.length, seconds: Math.round(result.durationMs / 1000), usd: result.costUsd });
      return { ran: true, ok: result.ok, text: result.text, costUsd: result.costUsd, durationMs: result.durationMs, changedFiles, diff, timedOut: result.timedOut };
    }
  });

  const runGate = tool({
    name: 'run_gate',
    description: 'Run the tests and check that the issue the crew set out to fix is closed; stash the work when either fails.',
    inputSchema: { issueKey: 'string' },
    execute: async ({ issueKey = '' } = {}) => {
      counters.run_gate += 1;
      // Did anything change at all? A gate that "keeps" an empty tree has judged nothing.
      const changed = (await worktreeChanges(config.root)).length > 0;
      const tests = await runTests({ cwd: config.root });
      let fix = { checked: false, closed: null, reason: 'nothing changed, so there was nothing to verify' };
      if (changed) {
        budget?.spendScan();
        fix = await checkFix({ config, issueKey, fetchImpl, spawnImpl, scannerBin });
      }
      const kept = changed && tests.ok && (!fix.checked || fix.closed === true);
      const reverted = kept ? null : await revertWorktree({ cwd: config.root });
      if (!changed) {
        // Nothing was changed, so nothing was kept: say that instead of logging a keep that never happened.
        logger.line('gate.nothing', { issue: issueKey || 'none', tests: tests.ok });
      } else {
        const verdict = fix.state ?? (fix.checked ? 'unverified' : 'not-checked');
        logger.line(kept ? 'gate.kept' : 'gate.reverted', {
          issue: issueKey || 'none', tests: tests.ok, fix: verdict, stash: reverted?.ok ?? '-'
        });
      }
      return {
        kept, changed, issueKey, testsOk: tests.ok, testsTail: tests.output.slice(-800),
        fix: { checked: fix.checked, closed: fix.closed, state: fix.state ?? null, reason: fix.reason ?? null, analysisId: fix.analysisId ?? null },
        reverted: reverted?.ok ?? null
      };
    }
  });

  const watchPages = tool({
    name: 'watch_pages',
    description: 'Check the public pages the crew watches and report which ones changed.',
    inputSchema: {},
    execute: async () => {
      counters.watch_pages += 1;
      const results = await checkTargets({ targets: config.watchTargets, snapshotDir: join(epochDir, 'snapshots'), fetchImpl, logger });
      const changed = results.filter((r) => r.changed).map((r) => r.id);
      state.set('watch', results.map(({ id, ok, status, changed: c, title, error }) => ({ id, ok, status, changed: c, title, error: error ?? null })));
      return { checked: results.length, changed, results };
    }
  });

  return { tools: [sonarIssues, tirionFix, runGate, watchPages], counters };
}
