import { join } from 'node:path';
import { atomicWriteJson, readJson } from './state.mjs';

export const nightKey = (date = new Date()) => date.toISOString().slice(0, 10);
export const budgetFile = (runsDir, date = new Date()) => join(runsDir, `night-budget-${nightKey(date)}.json`);

/**
 * One budget for the whole night, shared by both slices: slice b checks out what slice a spent.
 * The free model allows 50 requests a day for the key and a single Tirion run can eat most of
 * them, so the crew has to stop itself before the provider stops it.
 */
export function loadBudget({ runsDir, date = new Date(), limits = {} } = {}) {
  const file = budgetFile(runsDir, date);
  const data = readJson(file, null) ?? {};
  data.date = nightKey(date);
  data.crewRequests = Number(data.crewRequests) || 0;
  data.tirionRuns = Number(data.tirionRuns) || 0;
  data.scans = Number(data.scans) || 0;
  data.quotaHit = Boolean(data.quotaHit);
  data.error = data.error ?? null;

  const maxCrew = Number(limits.crewRequests) || 14;
  const maxTirion = Number(limits.tirionRuns) || 1;
  const maxScans = Number(limits.scans) || 2;
  const save = () => atomicWriteJson(file, data);

  return {
    file,
    data,
    limits: { crewRequests: maxCrew, tirionRuns: maxTirion, scans: maxScans },
    save,
    crewLeft: () => Math.max(0, maxCrew - data.crewRequests),
    canSpendCrew: () => !data.quotaHit && data.crewRequests < maxCrew,
    spendCrew(n = 1) { data.crewRequests += n; save(); },
    canRunTirion: () => !data.quotaHit && data.tirionRuns < maxTirion,
    spendTirion() { data.tirionRuns += 1; save(); },
    canScan: () => data.scans < maxScans,
    spendScan() { data.scans += 1; save(); },
    noteQuota(error) { data.quotaHit = true; data.error = String(error ?? '').slice(0, 400); save(); },
    // Two model calls make a cycle (scout, fixer) and the morning report needs one after them,
    // so a cycle may only start while three requests are still in hand.
    canStartCycle: () => !data.quotaHit && data.tirionRuns < maxTirion && (maxCrew - data.crewRequests) >= 3,
    stopReason() {
      if (data.quotaHit) return 'quota';
      if (data.tirionRuns >= maxTirion) return 'fix-budget';
      return 'request-budget';
    }
  };
}
