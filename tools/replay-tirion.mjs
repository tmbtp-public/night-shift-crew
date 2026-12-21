#!/usr/bin/env node
/**
 * Print a real Tirion session from runs/build as it happened: the tool calls it made and the
 * answer it gave. This is a replay of a stored event stream, not a re-run.
 */
import { readFileSync } from 'node:fs';

const file = process.argv[2];
if (!file) {
  console.error('usage: node tools/replay-tirion.mjs runs/build/step2.jsonl');
  process.exit(1);
}
const rows = readFileSync(file, 'utf8').split('\n').filter(Boolean);
const events = rows.flatMap((row) => { try { return [JSON.parse(row)]; } catch { return []; } });
let toolCalls = 0;
for (const event of events) {
  if (event.type === 'tool_call_started') {
    toolCalls += 1;
    const args = event.data?.arguments ?? {};
    const target = args.path ?? args.command ?? '';
    console.log(`tirion> ${event.data?.name}(${String(target).slice(0, 60)})`);
  }
  if (event.type === 'completed') {
    const text = String(event.data?.text ?? '').replace(/\s+/g, ' ').slice(0, 240);
    console.log(`\ntirion: ${text}`);
    const cost = event.data?.cost ?? {};
    console.log(`\n${toolCalls} tool calls, ${cost.input_tokens ?? 0} in / ${cost.output_tokens ?? 0} out tokens, $${((cost.estimated_usd_micros ?? 0) / 1e6).toFixed(4)}`);
  }
}
