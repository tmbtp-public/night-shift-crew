#!/usr/bin/env node
// A stand-in for Tirion in tests: it makes one small edit and prints a JSONL stream in the same shape.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';

const cwdIndex = process.argv.indexOf('-C');
const cwd = cwdIndex === -1 ? process.cwd() : process.argv[cwdIndex + 1];
writeFileSync(join(cwd, 'tirion-touched.txt'), 'the fake coding agent was here\n');
process.stdout.write(`${JSON.stringify({ type: 'tool_call_started', data: { name: 'write_file', arguments: { path: 'tirion-touched.txt' } } })}\n`);
process.stdout.write(`${JSON.stringify({ type: 'completed', data: { text: 'done', cost: { input_tokens: 5, output_tokens: 2, estimated_usd_micros: 0 } } })}\n`);
process.stdout.write(`${JSON.stringify({ type: 'run_outcome', data: { outcome: { status: 'completed' } } })}\n`);
