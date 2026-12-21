import { join } from 'node:path';
import { tool } from '@future-agi/omega-core';
import { listIssues } from './chores/sonar.mjs';
import { gitChangedFiles, gitDiff, runTirion } from './chores/tirion.mjs';
import { checkGate, revertWorktree, runTests } from './chores/gate.mjs';
import { checkTargets } from './chores/watch.mjs';
import { askModel, fixerAgent, scoutAgent, scribeAgent } from './agents.mjs';

const looksEmpty = (text) => !text || /^\s*(none|nothing|no issues|\[\s*\])\s*$/i.test(String(text).trim());

/** The crew's hands: plain JSON in, plain JSON out, never a thrown exception past a tool. */
export function createTools({ config, logger, state, epochDir, model, fetchImpl = fetch, spawnImpl }) {
  const counters = { sonar_issues: 0, tirion_fix: 0, run_gate: 0, watch_pages: 0 };

  const sonarIssues = tool({
    name: 'sonar_issues',
    description: 'List the open SonarQube issues of this repository. Returns {ok, issues, skipped}.',
    inputSchema: { limit: 'number' },
    execute: async ({ limit = 20 } = {}) => {
      counters.sonar_issues += 1;
      const result = await listIssues({ ...config.sonar, limit, fetchImpl });
      logger.line('sonar.scanned', { ok: result.ok, issues: result.issues?.length ?? 0, skipped: Boolean(result.skipped) });
      return result;
    }
  });

  const tirionFix = tool({
    name: 'tirion_fix',
    description: 'Hand one instruction to Tirion, the coding agent, and return what it changed.',
    inputSchema: { instruction: 'string', issueKey: 'string' },
    execute: async ({ instruction = '', issueKey = '' } = {}) => {
      counters.tirion_fix += 1;
      if (looksEmpty(instruction)) {
        logger.line('tirion.skipped', { issue: issueKey || 'none' });
        return { ran: false, skipped: true, reason: 'nothing safe to fix this cycle' };
      }
      const logFile = join(epochDir, 'tirion', `fix-${counters.tirion_fix}.jsonl`);
      logger.line('tirion.start', { issue: issueKey || 'none' });
      const result = await runTirion({ prompt: instruction, cwd: config.root, config, logFile, spawnImpl });
      const changedFiles = await gitChangedFiles({ cwd: config.root });
      const diff = await gitDiff({ cwd: config.root });
      logger.line('tirion.done', { issue: issueKey || 'none', ok: result.ok, files: changedFiles.length, seconds: Math.round(result.durationMs / 1000), usd: result.costUsd });
      return { ran: true, ok: result.ok, text: result.text, costUsd: result.costUsd, durationMs: result.durationMs, changedFiles, diff, timedOut: result.timedOut };
    }
  });

  const runGate = tool({
    name: 'run_gate',
    description: 'Run the tests and the SonarQube quality gate on the change; stash the work when either fails.',
    inputSchema: { issueKey: 'string' },
    execute: async ({ issueKey = '' } = {}) => {
      counters.run_gate += 1;
      const tests = await runTests({ cwd: config.root });
      const gate = await checkGate({ config, fetchImpl });
      const gateOk = !gate.checked || gate.status === 'OK';
      const kept = tests.ok && gateOk;
      const reverted = kept ? null : await revertWorktree({ cwd: config.root });
      logger.line(kept ? 'gate.kept' : 'gate.reverted', { issue: issueKey || 'none', tests: tests.ok, gate: gate.status, stash: reverted?.ok ?? '-' });
      return {
        kept, issueKey, testsOk: tests.ok, testsTail: tests.output.slice(-800),
        gate: { checked: gate.checked, status: gate.status, conditions: gate.conditions, error: gate.error },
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

  const triage = tool({
    name: 'triage_issues',
    description: 'The scout reads the SonarQube issue list and picks at most three safe ones.',
    inputSchema: { issues: 'string' },
    execute: async ({ issues = '[]' } = {}) => {
      const picks = await askModel({ model, agent: scoutAgent(model), input: `Open SonarQube issues, as JSON: ${issues}` });
      logger.line('scout.picked', { chars: picks.length });
      return { picks };
    }
  });

  const instruct = tool({
    name: 'write_instruction',
    description: 'The fixer turns the scout picks into the single instruction Tirion will run.',
    inputSchema: { picks: 'string' },
    execute: async ({ picks = '' } = {}) => {
      const instruction = await askModel({ model, agent: fixerAgent(model), input: `The scout picked these issues: ${picks}. Write the single instruction for Tirion.` });
      logger.line('fixer.instructed', { chars: instruction.length, none: looksEmpty(instruction) });
      return { instruction };
    }
  });

  const writeReport = tool({
    name: 'write_report',
    description: 'The scribe writes the morning report in Moroccan Darija from the night facts.',
    inputSchema: { facts: 'string' },
    execute: async ({ facts = '{}' } = {}) => {
      const report = await askModel({ model, agent: scribeAgent(model), input: `The night, as JSON: ${facts}`, maxOutputTokens: 3000 });
      return { report };
    }
  });

  return { tools: [sonarIssues, tirionFix, runGate, watchPages, triage, instruct, writeReport], counters };
}
