import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chatCompletionsModel } from '@future-agi/omega-core';
import { loadConfig } from './config.mjs';
import { createLogger } from './log.mjs';
import { createState } from './state.mjs';
import { createTools } from './tools.mjs';
import { createRunner, crewAgents, cycleWorkflow, reportWorkflow } from './workflow.mjs';
import { loadBudget } from './budget.mjs';
import { budgetedModel } from './model.mjs';
import { runNight } from './night.mjs';
import { renderReport } from './report.mjs';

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
  const budget = loadBudget({ runsDir, limits: config.budget });
  const { model, state: modelState } = budgetedModel({ base: makeModel(config), budget, logger });
  const { tools } = createTools({ config, logger, state, epochDir, model, budget });
  const agents = crewAgents(model);
  // A slice is a bounded shift (used by CI): stop after N minutes instead of at a wall-clock time.
  const until = args.minutes
    ? new Date(Date.now() + args.minutes * 60000)
    : resolveUntil(args.until ?? config.runUntil);
  const cycleMinutes = args.cycleMinutes ?? config.cycleMinutes;

  const night = await runNight({
    config, epoch, sliceLabel: process.env.NIGHT_SHIFT_SLICE ?? 'a', runsDir, epochDir, logger, state, tools,
    model, modelState, budget, agents,
    makeRunner: createRunner, cycleWorkflow, reportWorkflow,
    until, cycleMinutes, maxCycles: args.once ? 1 : config.budget.maxCycles, once: args.once,
    reportOnly: args.reportOnly
  });
  // The job log is where a human looks first, so the report goes there too, not only into runs/.
  console.log(night.night ? renderReport({ facts: night.night }) : '');
}

// Only start a night when this file is the entry point, so tests can import it.
if (process.argv[1] && process.argv[1].endsWith('run.mjs')) {
  main().catch((error) => {
    console.error(`night-shift-crew stopped: ${error?.message ?? error}`);
    process.exit(1);
  });
}
