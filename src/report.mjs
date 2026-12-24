import { join } from 'node:path';
import { atomicWriteJson, readJson } from './state.mjs';

export const nightFactsFile = (runsDir, date = new Date()) => join(runsDir, `night-facts-${date.toISOString().slice(0, 10)}.json`);

/**
 * The night's facts, kept across slices. Slice b runs in a fresh job and checks out what slice a
 * left behind, so both slices append to one file instead of one overwriting the other: the report
 * the owner reads must carry every cycle of the night, not the last slice's seven.
 */
export function addSliceFacts({ runsDir, date = new Date(), slice } = {}) {
  const file = nightFactsFile(runsDir, date);
  const facts = readJson(file, null) ?? { date: date.toISOString().slice(0, 10), slices: [] };
  facts.date = date.toISOString().slice(0, 10);
  facts.slices = (facts.slices ?? []).filter((s) => s.epoch !== slice.epoch);
  facts.slices.push(slice);
  facts.slices.sort((a, b) => String(a.from ?? '').localeCompare(String(b.from ?? '')));
  facts.totals = facts.slices.reduce((total, s) => ({
    cycles: total.cycles + (s.cycles ?? 0),
    kept: total.kept + (s.kept ?? 0),
    reverted: total.reverted + (s.reverted ?? 0),
    noChange: total.noChange + (s.noChange ?? 0),
    failed: total.failed + (s.failed ?? 0)
  }), { cycles: 0, kept: 0, reverted: 0, noChange: 0, failed: 0 });
  atomicWriteJson(file, facts);
  return facts;
}

/** The first line under the title is counted from the logs, never written by the model. */
export function headline(facts) {
  const { cycles, kept, reverted } = facts.totals;
  return kept === 0
    ? `هاد الليل ما تبدل والو: ${cycles} دورات، 0 إصلاحات بقات، ${reverted} ترجعو.`
    : `هاد الليل: ${kept} إصلاحات بقات، ${reverted} ترجعو، ${cycles} دورات.`;
}

export function renderReport({ facts, dateLabel = facts.date } = {}) {
  const lines = [`# تقرير الليل — ${dateLabel}`, '', headline(facts), ''];
  for (const slice of facts.slices ?? []) {
    lines.push(`## ${slice.slice ?? '?'} — ${slice.epoch}`);
    lines.push(`من ${slice.from ?? '?'} إلى ${slice.to ?? '?'}`);
    lines.push(`- دورات: ${slice.cycles ?? 0} (بلا تبديل: ${slice.noChange ?? 0}، ترجعو: ${slice.reverted ?? 0}، فشلات: ${slice.failed ?? 0})`);
    lines.push(`- إصلاحات بقات: ${slice.kept ?? 0}`);
    lines.push(`- إصلاحات ترجعو: ${slice.reverted ?? 0}`);
    if (slice.stop) {
      const reason = slice.stop.error ? `${slice.stop.reason} (${String(slice.stop.error).slice(0, 160)})` : slice.stop.reason;
      lines.push(`- وقف الليل: ${reason}`);
    }
    if (slice.report) lines.push('', String(slice.report).trim());
    lines.push('');
  }
  lines.push('---');
  lines.push('السجل: runs/night-shift.log و runs/<epoch>/events.jsonl');
  return `${lines.join('\n').trim()}\n`;
}
