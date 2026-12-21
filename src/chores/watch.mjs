import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { atomicWriteJson, readJson } from '../state.mjs';

/** Public pages the crew watches. No logins, no personal data. */
export function defaultTargets() {
  return [
    { id: 'competitions', url: 'https://www.wemakedevs.org/hackathons', label: 'Hackathon listings' },
    { id: 'aiart', url: 'https://aicontest.info/', label: 'AI art competitions' },
    { id: 'visa-pt', url: 'https://morocco.blsportugal.com/', label: 'Portugal visa portal' },
    { id: 'visa-es', url: 'https://morocco.blsinternational.com/', label: 'Spain visa portal' },
    { id: 'repo', url: 'https://github.com/future-agi/omega', label: 'Omega repository' }
  ];
}

export function normalizeText(html) {
  return String(html)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

export const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** Fetch each target, hash its text, compare with last night's snapshot. Failures keep the old snapshot. */
export async function checkTargets({ targets = defaultTargets(), snapshotDir, fetchImpl = fetch, logger, timeoutMs = 20000 } = {}) {
  mkdirSync(snapshotDir, { recursive: true });
  const results = [];
  for (const target of targets) {
    const file = join(snapshotDir, `${target.id}.json`);
    const previous = readJson(file, null);
    const started = Date.now();
    try {
      const response = await fetchImpl(target.url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
      const raw = await response.text();
      const text = normalizeText(raw);
      const hash = digest(text);
      const changed = Boolean(previous?.hash) && previous.hash !== hash;
      const title = normalizeText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw)?.[1] ?? '').slice(0, 120);
      results.push({
        id: target.id, url: target.url, ok: response.ok, status: response.status,
        changed, first: !previous?.hash, hash, previousHash: previous?.hash ?? null,
        title, bytes: text.length, excerpt: changed ? text.slice(0, 300) : '', ms: Date.now() - started
      });
      if (response.ok) atomicWriteJson(file, { hash, url: target.url, checkedAt: new Date().toISOString(), bytes: text.length });
      logger?.line('watch.checked', { target: target.id, ok: response.ok, changed, status: response.status });
    } catch (error) {
      results.push({
        id: target.id, url: target.url, ok: false, status: 0, changed: false, first: !previous?.hash,
        hash: null, previousHash: previous?.hash ?? null, error: error?.message ?? String(error), ms: Date.now() - started
      });
      logger?.line('watch.failed', { target: target.id, error: error?.message ?? 'fetch failed' });
    }
  }
  return results;
}
