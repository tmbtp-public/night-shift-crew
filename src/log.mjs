import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const LOCAL_TZ = 'Africa/Casablanca';

export function localClock(date) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: LOCAL_TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
}

/** Two logs, one story: events.jsonl for machines, night-shift.log for a human reading it hour by hour. */
export function createLogger({ runsDir, epoch, now = () => new Date() }) {
  const epochDir = join(runsDir, epoch);
  mkdirSync(epochDir, { recursive: true });
  const eventsFile = join(epochDir, 'events.jsonl');
  const humanFile = join(runsDir, 'night-shift.log');

  function event(obj) {
    const row = { ts: now().toISOString(), ...obj };
    try { appendFileSync(eventsFile, `${JSON.stringify(row)}\n`); } catch { /* logging never stops the night */ }
    return row;
  }

  function line(text, fields = {}) {
    const d = now();
    const pairs = Object.keys(fields).sort().map((k) => `${k}=${fields[k]}`).join(' ');
    const human = `${d.toISOString()} ${localClock(d)} ${text}${pairs ? ` ${pairs}` : ''}`;
    try { appendFileSync(humanFile, `${human}\n`); } catch { /* same */ }
    return event({ kind: 'line', text, ...fields });
  }

  function readEvents() {
    if (!existsSync(eventsFile)) return [];
    return readFileSync(eventsFile, 'utf8').split('\n').filter(Boolean).flatMap((row) => {
      try { return [JSON.parse(row)]; } catch { return []; }
    });
  }

  const api = {
    epoch, epochDir, eventsFile, humanFile, event, line, readEvents,
    child: (fields) => ({
      ...api,
      event: (obj) => event({ ...fields, ...obj }),
      line: (text, more = {}) => line(text, { ...fields, ...more })
    })
  };
  return api;
}
