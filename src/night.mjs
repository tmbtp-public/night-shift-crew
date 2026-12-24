import { hostname } from 'node:os';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FileOmegaDurableTaskJournalStore } from '@future-agi/omega-core';
import { checkpointFile, loadCheckpoint, saveCheckpoint } from './state.mjs';
import { addSliceFacts, renderReport } from './report.mjs';

const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * A cycle's outcome, decided from the gate's own answer instead of the workflow runtime's word:
 * a change the gate sent back is not a success, and an untouched tree is not one either.
 */
export function cycleStatus({ workflowStatus, gateOutput } = {}) {
  const output = gateOutput && typeof gateOutput === 'object' ? gateOutput : {};
  const changed = typeof output.changed === 'boolean' ? output.changed : null;
  const kept = typeof output.kept === 'boolean' ? output.kept : null;
  if (workflowStatus !== 'succeeded') return { status: 'failed', changed, kept };
  if (changed === false) return { status: 'no-change', changed, kept: false };
  if (kept === true) return { status: 'succeeded', changed, kept: true };
  return { status: 'reverted', changed, kept: false };
}

/** A model that is down must not cost the human the facts: the fallback is plain and honest. */
export function fallbackReport({ counts, sonar, pages, stop } = {}) {
  const changed = Array.isArray(pages) ? pages : [];
  return [
    'تقرير ماشي مكتوب بالذكاء الاصطناعي، هاد الليل:',
    `- دورات: ${counts.cycles}`,
    `- إصلاحات بقات: ${counts.kept}`,
    `- إصلاحات ترجعو: ${counts.reverted}`,
    `- دورات بلا تبديل: ${counts.noChange}`,
    `- دورات فشلات: ${counts.failed}`,
    `- صونار: ${sonar}`,
    `- صفحات تبدلو: ${changed.length ? changed.join(', ') : 'والو'}`,
    stop ? `- وقف الليل: ${stop.reason}` : null,
    'خاصك: شوف السجل ف runs/'
  ].filter(Boolean).join('\n');
}

/**
 * One slice of the night. Every stop is named and every failure carries its own error, so the
 * morning log never shows a failed cycle without saying why.
 */
export async function runNight({
  config, epoch, sliceLabel = 'a', runsDir, epochDir, logger, state, tools, model, modelState,
  budget, agents, makeRunner, cycleWorkflow, reportWorkflow,
  until, cycleMinutes, maxCycles, once = false, reportOnly = false, sleep = defaultSleep, now = () => new Date()
}) {
  const startedAt = now();
  logger.line('run.start', {
    epoch, slice: sliceLabel, pid: process.pid, host: hostname(), node: process.version,
    model: config.model, sonar: config.sonar.enabled ? 'on' : 'off', until: until.toISOString(),
    cycle_minutes: cycleMinutes, max_cycles: maxCycles,
    budget: `${budget?.limits.crewRequests ?? '?'} requests, ${budget?.limits.tirionRuns ?? '?'} tirion runs`
  });

  const cycles = [];
  let stop = null;
  const stopNight = (reason, error) => {
    stop = { reason, error: error ?? null };
    logger.line('night.stop', { reason, ...(error ? { error: String(error).slice(0, 240) } : {}) });
  };

  if (reportOnly) stopNight('report-only');
  else if (budget?.data.quotaHit) stopNight('quota', budget.data.error ?? 'the free model allowance was already spent tonight');

  let cycle = state.load().cyclesDone.length + 1;
  while (!stop) {
    if (cycles.length >= maxCycles) { stopNight('cycle-limit'); break; }
    if (budget && !budget.canStartCycle()) { stopNight(budget.stopReason()); break; }
    if (state.isCycleDone(cycle)) { cycle += 1; continue; }

    const cycleStarted = Date.now();
    const cycleLogger = logger.child({ cycle });
    try {
      const watch = tools.find((t) => t.name === 'watch_pages');
      if (watch) await watch.execute({});
    } catch (error) {
      cycleLogger.line('watch.failed', { error: error?.message ?? String(error) });
    }

    const file = checkpointFile(runsDir, epoch, cycle);
    const runner = makeRunner({
      tools, model, agents,
      // A file-backed tool journal: a resumed cycle does not re-run a tool that already finished.
      journal: {
        store: new FileOmegaDurableTaskJournalStore(join(epochDir, `journal-cycle-${cycle}.json`)),
        runId: `${epoch}-cycle-${cycle}`
      },
      onEvent: (event) => {
        if (event.kind === 'workflow.checkpointed') {
          saveCheckpoint(file, { cycle, workflowRunId: event.workflowRunId, checkpoint: event.checkpoint, savedAt: now().toISOString() });
        }
      }
    });

    const saved = loadCheckpoint(file);
    let result = null;
    let failure = null;
    try {
      if (saved?.checkpoint) {
        cycleLogger.line('cycle.resume', { from_superstep: saved.checkpoint.superstep });
        result = await runner.resume(cycleWorkflow({ model }), { input: saved.checkpoint.state?.input ?? { cycle } }, { checkpoint: saved.checkpoint });
      } else {
        cycleLogger.line('cycle.start', {});
        result = await runner.run(cycleWorkflow({ model }), { input: { cycle, startedAt: now().toISOString() } });
      }
    } catch (error) {
      failure = error?.message ?? String(error);
    }

    const gateOutput = result?.output ?? null;
    const outcome = failure
      ? { status: 'failed', changed: null, kept: null }
      : cycleStatus({ workflowStatus: result?.status, gateOutput });
    if (outcome.status === 'failed') {
      const error = failure ?? modelState?.lastError ?? 'the workflow failed and left no error message';
      cycleLogger.line('cycle.failed', { error: String(error).slice(0, 300) });
    }
    const minutes = Math.round((Date.now() - cycleStarted) / 60000);
    cycleLogger.line('cycle.done', { status: outcome.status, changed: outcome.changed, kept: outcome.kept, minutes });
    cycles.push({ cycle, status: outcome.status, changed: outcome.changed, kept: outcome.kept, minutes });
    state.markCycleDone(cycle);

    if (modelState?.quotaHit) stopNight('quota', modelState.lastError);
    else if (budget?.data.quotaHit) stopNight('quota', budget.data.error);
    cycle += 1;
    if (stop) break;
    if (once) { stopNight('once'); break; }
    if (cycles.length >= maxCycles) { stopNight('cycle-limit'); break; }
    if (budget && !budget.canStartCycle()) { stopNight(budget.stopReason()); break; }

    const remaining = until.getTime() - Date.now();
    if (remaining <= 0) { stopNight('slice-time'); break; }
    const waitMs = Math.min(cycleMinutes * 60000, remaining);
    logger.line('cycle.sleep', { minutes: Math.round(waitMs / 60000) });
    await sleep(waitMs);
    if (Date.now() >= until.getTime()) { stopNight('slice-time'); break; }
  }

  const counts = {
    cycles: cycles.length,
    kept: cycles.filter((c) => c.status === 'succeeded').length,
    reverted: cycles.filter((c) => c.status === 'reverted').length,
    noChange: cycles.filter((c) => c.status === 'no-change').length,
    failed: cycles.filter((c) => c.status === 'failed').length
  };
  const pages = (state.get('watch', []) ?? []).filter((w) => w.changed).map((w) => w.id);
  const sonar = config.sonar.enabled ? 'configured' : 'not configured';

  let report = '';
  try {
    const reportRunner = makeRunner({
      tools, model, agents,
      journal: { store: new FileOmegaDurableTaskJournalStore(join(epochDir, 'journal-report.json')), runId: `${epoch}-report` }
    });
    const result = await reportRunner.run(reportWorkflow({ model }), {
      input: { facts: JSON.stringify({ epoch, cycles, counts, stop, watch: state.get('watch', []), sonar, budget: budget?.data ?? null }) }
    });
    const raw = result.output;
    const text = typeof raw === 'string' ? raw : (raw?.text ?? raw?.content ?? (raw ? JSON.stringify(raw) : ''));
    // An error payload is not a report: say so in the log and fall through to the factual summary.
    if (/^\s*\{/.test(text) || text.includes('"error"')) {
      logger.line('report.failed', { error: 'the model answered with an error payload instead of a report' });
    } else {
      report = text;
    }
  } catch (error) {
    logger.line('report.failed', { error: (error?.message ?? String(error)).slice(0, 240) });
  }
  if (!report.trim()) report = fallbackReport({ counts, sonar, pages, stop });

  const slice = {
    epoch, slice: sliceLabel, from: startedAt.toISOString(), to: now().toISOString(),
    ...counts, pages, stop, report
  };
  const night = addSliceFacts({ runsDir, date: new Date(), slice });
  const sliceBody = renderReport({ facts: { date: night.date, slices: [slice], totals: counts } });
  const nightBody = renderReport({ facts: night });
  writeFileSync(join(epochDir, 'morning-report.md'), sliceBody);
  writeFileSync(join(runsDir, 'morning-report.md'), nightBody);
  logger.line('run.end', { epoch, slice: sliceLabel, cycles: counts.cycles, report: `runs/${epoch}/morning-report.md` });
  return { counts, stop, report, slice, night };
}
