import { hostname } from 'node:os';
import { join } from 'node:path';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { FileOmegaDurableTaskJournalStore, chatCompletionsModel } from '@future-agi/omega-core';
import { loadConfig } from './config.mjs';
import { createLogger } from './log.mjs';
import { checkpointFile, createState, loadCheckpoint, saveCheckpoint } from './state.mjs';
import { createTools } from './tools.mjs';
import { createRunner, crewAgents, cycleWorkflow, reportWorkflow } from './workflow.mjs';

const OPENROUTER_BASE = 'https://openrouter.ai/api/v1';

export function parseArgs(argv) {
  const args = { until: null, cycleMinutes: null, once: false, reportOnly: false, epoch: null, minutes: null };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === '--once') args.once = true;
    else if (flag === '--report-only') args.reportOnly = true;
    else if (flag === '--until') args.until = argv[++i];
    else if (flag === '--cycle-minutes') args.cycleMinutes = Number(argv[++i]);
    else if (flag === '--epoch') args.epoch = argv[++i];
    else if (flag === '--minutes') args.minutes = Number(argv[++i]);
  }
  return args;
}

/** Offset of the owner's timezone at that moment, in minutes (read from the system tz data, not guessed). */
export function zoneOffsetMinutes(date, timeZone = 'Africa/Casablanca') {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'longOffset' }).formatToParts(date);
  const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? 'GMT';
  const match = /GMT([+-])(\d{2}):(\d{2})/.exec(name);
  if (!match) return 0;
  const sign = match[1] === '-' ? -1 : 1;
  return sign * (Number(match[2]) * 60 + Number(match[3]));
}

/** "06:00" in the owner's timezone, as the next moment it happens. */
export function resolveUntil(hhmm, now = new Date(), timeZone = 'Africa/Casablanca') {
  const [hours, minutes] = String(hhmm).split(':').map(Number);
  const offset = zoneOffsetMinutes(now, timeZone);
  const target = new Date(now);
  target.setUTCHours(hours, minutes - offset, 0, 0);
  if (target.getTime() <= now.getTime()) target.setUTCDate(target.getUTCDate() + 1);
  return target;
}

export const defaultEpoch = (now = new Date()) => now.toISOString().replace(/[:.]/g, '-').slice(0, 19);
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function makeModel(config) {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new Error('OPENROUTER_API_KEY is not set. Copy .env.example to .env and fill it in.');
  const modelId = String(config.model).replace(/^openrouter:/, '');
  return chatCompletionsModel({ id: 'crew-model', baseUrl: OPENROUTER_BASE, model: modelId, apiKey });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const config = loadConfig({ root: process.cwd() });
  const epoch = args.epoch ?? process.env.EPOCH ?? defaultEpoch();
  const runsDir = config.runsDir;
  const epochDir = join(runsDir, epoch);
  mkdirSync(epochDir, { recursive: true });

  const logger = createLogger({ runsDir, epoch });
  const state = createState({ runsDir, epoch });
  const model = makeModel(config);
  const { tools } = createTools({ config, logger, state, epochDir, model });
  const agents = crewAgents(model);
  // A slice is a bounded shift (used by CI): stop after N minutes instead of at a wall-clock time.
  const until = args.minutes
    ? new Date(Date.now() + args.minutes * 60000)
    : resolveUntil(args.until ?? config.runUntil);
  const cycleMinutes = args.cycleMinutes ?? config.cycleMinutes;

  logger.line('run.start', {
    epoch, pid: process.pid, host: hostname(), node: process.version, model: config.model,
    sonar: config.sonar.enabled ? 'on' : 'off', until: until.toISOString(), cycle_minutes: cycleMinutes
  });

  if (!args.reportOnly) {
    let cycle = state.load().cyclesDone.length + 1;
    for (;;) {
      if (state.isCycleDone(cycle)) { cycle += 1; continue; }
      const started = Date.now();
      const file = checkpointFile(runsDir, epoch, cycle);
      const runner = createRunner({
        tools, model, agents,
        // A file-backed tool journal: a resumed cycle does not re-run a tool that already finished.
        journal: {
          store: new FileOmegaDurableTaskJournalStore(join(epochDir, `journal-cycle-${cycle}.json`)),
          runId: `${epoch}-cycle-${cycle}`
        },
        onEvent: (event) => {
          if (event.kind === 'workflow.checkpointed') {
            saveCheckpoint(file, { cycle, workflowRunId: event.workflowRunId, checkpoint: event.checkpoint, savedAt: new Date().toISOString() });
          }
        }
      });
      const workflow = cycleWorkflow({ model });
      const saved = loadCheckpoint(file);
      const cycleLogger = logger.child({ cycle });
      // Watching the public pages does not depend on the model, so it runs even when the crew is
      // rate limited and the cycle itself cannot think.
      try {
        const watch = tools.find((t) => t.name === 'watch_pages');
        if (watch) await watch.execute({});
      } catch (error) {
        cycleLogger.line('watch.failed', { error: error?.message ?? String(error) });
      }
      try {
        let result;
        if (saved?.checkpoint) {
          cycleLogger.line('cycle.resume', { from_superstep: saved.checkpoint.superstep });
          result = await runner.resume(workflow, { input: saved.checkpoint.state?.input ?? { cycle } }, { checkpoint: saved.checkpoint });
        } else {
          cycleLogger.line('cycle.start', {});
          result = await runner.run(workflow, { input: { cycle, startedAt: new Date().toISOString() } });
        }
        // A cycle that changed nothing is not a success, whatever the workflow runtime called it.
        const gateOutput = result.output && typeof result.output === 'object' ? result.output : {};
        const changed = typeof gateOutput.changed === 'boolean' ? gateOutput.changed : null;
        const status = changed === false ? 'no-change' : result.status;
        const facts = { cycle, status, changed, output: result.output ?? null, minutes: Math.round((Date.now() - started) / 60000) };
        const history = state.get('cycles', []);
        history.push(facts);
        state.set('cycles', history);
        state.markCycleDone(cycle);
        cycleLogger.line('cycle.done', { status, changed, minutes: facts.minutes });
      } catch (error) {
        cycleLogger.line('cycle.failed', { error: error?.message ?? String(error) });
        state.markCycleDone(cycle);
      }
      cycle += 1;
      if (args.once) break;
      const remaining = until.getTime() - Date.now();
      if (remaining <= 0) break;
      const waitMs = Math.min(cycleMinutes * 60000, remaining);
      logger.line('cycle.sleep', { minutes: Math.round(waitMs / 60000) });
      await sleep(waitMs);
      if (Date.now() >= until.getTime()) break;
    }
  }

  // Count the whole night, not the last forty log lines: a long night must not undercount its fixes.
  const lines = logger.readEvents().filter((e) => e.kind === 'line');
  const countOf = (kind) => lines.filter((e) => e.text === kind).length;
  const kept = countOf('gate.kept');
  const reverted = countOf('gate.reverted');
  const unchanged = countOf('gate.nothing');
  const cyclesRun = state.get('cycles', []).length;
  const facts = {
    epoch, cycles: state.get('cycles', []), watch: state.get('watch', []),
    counts: { cycles: cyclesRun, fixes_kept: kept, fixes_reverted: reverted, cycles_with_no_change: unchanged },
    sonar: config.sonar.enabled ? 'configured' : 'not configured',
    events: lines.slice(-40).map((e) => ({ ts: e.ts, text: e.text }))
  };
  let report = '';
  try {
    const runner = createRunner({ tools, model, agents, journal: { store: new FileOmegaDurableTaskJournalStore(join(epochDir, 'journal-report.json')), runId: `${epoch}-report` } });
    const result = await runner.run(reportWorkflow({ model }), { input: { facts: JSON.stringify(facts) } });
    const raw = result.output;
    const text = typeof raw === 'string' ? raw : (raw?.text ?? raw?.content ?? (raw ? JSON.stringify(raw) : ''));
    // An error payload is not a report: fall through to the factual summary instead of printing it.
    report = /^\s*\{/.test(text) || text.includes('"error"') ? '' : text;
  } catch (error) {
    logger.line('report.failed', { error: error?.message ?? String(error) });
  }
  if (!report.trim()) {
    // A model that is down must not cost the human the facts: fall back to a plain, honest summary.
    const cycles = facts.cycles.length;
    const changed = facts.watch.filter((w) => w.changed).map((w) => w.id);
    report = [
      'تقرير ماشي مكتوب بالذكاء الاصطناعي، هاد الليل:',
      `- دورات: ${cycles}`,
      `- إصلاحات بقات: ${kept}`,
      `- إصلاحات ترجعو: ${reverted}`,
      `- صونار: ${facts.sonar}`,
      `- صفحات تبدلو: ${changed.length ? changed.join(', ') : 'والو'}`,
      'خاصك: شوف السجل ف runs/'
    ].join('\n');
  }
  // The first line is counted from the log, not written by the model, so a night with no fixes says so.
  const headline = kept === 0
    ? `هاد الليل ما تبدل والو: ${cyclesRun} دورات، 0 إصلاحات بقات، ${reverted} ترجعو.`
    : `هاد الليل: ${kept} إصلاحات بقات، ${reverted} ترجعو، ${cyclesRun} دورات.`;
  const startEvent = lines.find((e) => e.text === 'run.start');
  const body = `# تقرير الليل — ${epoch}\n\n${headline}\n\n${report.trim()}\n\n---\nمن ${startEvent?.ts ?? '?'} إلى ${new Date().toISOString()}\nالسجل: runs/${epoch}/events.jsonl و runs/night-shift.log\n`;
  writeFileSync(join(epochDir, 'morning-report.md'), body);
  copyFileSync(join(epochDir, 'morning-report.md'), join(runsDir, 'morning-report.md'));
  logger.line('run.end', { epoch, cycles: state.load().cyclesDone.length, report: `runs/${epoch}/morning-report.md` });
  console.log(body);
}

// Only start a night when this file is the entry point, so tests can import it.
if (process.argv[1] && process.argv[1].endsWith('run.mjs')) {
  main().catch((error) => {
    console.error(`night-shift-crew stopped: ${error?.message ?? error}`);
    process.exit(1);
  });
}
