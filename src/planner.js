/* Pure, deterministic snapshot planning. Time arithmetic is integer UTC milliseconds. */
const DAY = 86_400_000;
const MIN = Date.UTC(1970, 0, 1);
const MAX = Date.UTC(9999, 11, 31, 23, 59, 59);
const GRACE = {v1: 90, v2: 28};
const LABELS = {
  grace: 'In grace', soon: 'Expires soon', active: 'Active',
  review: 'Check version', past: 'Deadline passed',
};
const PRIORITY = {grace: 0, review: 1, soon: 2, active: 3, past: 4};

function validClock(t, margin = 0) {
  return Number.isSafeInteger(t) && t >= MIN && t <= MAX - margin;
}

export function instant(raw) {
  const s = String(raw ?? '').trim();
  if (/^\d{1,12}$/.test(s)) {
    const ms = Number(s) * 1000;
    if (validClock(ms)) return ms;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:\d{2})$/i.exec(s);
  if (!match) return null;
  const [, year, month, day, hour, minute, second = '0', tz] = match;
  const parts = [year, month, day, hour, minute, second].map(Number);
  const [y, m, d, hh, mm, ss] = parts;
  const local = Date.UTC(y, m - 1, d, hh, mm, ss);
  const date = new Date(local);
  if ([date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(),
    date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()].some((n, i) => n !== parts[i])) return null;
  let offset = 0;
  if (tz.toUpperCase() !== 'Z') {
    const h = Number(tz.slice(1, 3)), m = Number(tz.slice(4));
    if (h > 23 || m > 59 || tz === '-00:00') return null;
    offset = (h * 60 + m) * (tz[0] === '+' ? 1 : -1);
  }
  const ms = local - offset * 60_000;
  return validClock(ms) ? ms : null;
}

function splitCSV(raw) {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const rows = [];
  let row = [], value = '', quote = false, closed = false, line = 1, start = 1;
  const col = () => { row.push(value.trim()); value = ''; closed = false; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (c === '"') { quote = false; closed = true; }
      else { value += c; if (c === '\n') line++; }
    } else if (c === ',' || c === '\n') {
      col();
      if (c === '\n') {
        if (row.some(Boolean)) rows.push({line: start, cells: row});
        row = []; start = ++line;
      }
    } else if (closed) {
      if (c !== ' ' && c !== '\t') return {error: `Unexpected character after a quote on line ${line}.`};
    } else if (c === '"') {
      if (value.trim()) return {error: `Unexpected quote on line ${line}.`};
      quote = true; value = '';
    } else value += c;
  }
  if (quote) return {error: `Unclosed quoted field starting on line ${start}.`};
  col();
  if (row.some(Boolean)) rows.push({line: start, cells: row});
  return {rows};
}

export function parse(raw) {
  if (typeof raw !== 'string' || raw.length > 250_000) return {error: 'Use a CSV under 250,000 characters.'};
  const {rows, error} = splitCSV(raw);
  if (error) return {error};
  if (!rows.length) return {error: 'Add a CSV header and at least one name.'};
  const header = rows[0].cells.map(c => c.toLowerCase());
  if (header.length !== 3 || !['name', 'expiry', 'version'].every(h => header.includes(h))) {
    return {error: 'Use the three CSV columns name, expiry, version.'};
  }
  if (rows.length < 2 || rows.length > 501) return {error: 'Include between 1 and 500 names.'};
  const pick = (cells, key) => cells[header.indexOf(key)] ?? '';
  const good = new Map(), seen = new Map(), duplicates = new Set(), errors = [];
  for (const {cells, line} of rows.slice(1)) {
    if (cells.length !== 3) { errors.push(`Line ${line}: expected three columns.`); continue; }
    const name = pick(cells, 'name').toLowerCase();
    const expiry = instant(pick(cells, 'expiry'));
    const v = pick(cells, 'version').toLowerCase();
    const version = v === 'ensv1' ? 'v1' : v === 'ensv2' ? 'v2' : v || 'unknown';
    if (!/^[a-z0-9](?:[a-z0-9-]{1,61})[a-z0-9]\.eth$/.test(name) || name.startsWith('xn--')) {
      errors.push(`Line ${line}: enter a supported ASCII second-level .eth name.`); continue;
    }
    if (duplicates.has(name)) { errors.push(`Line ${line}: duplicate ${name} remains excluded.`); continue; }
    if (seen.has(name)) {
      errors.push(`Lines ${seen.get(name)} and ${line}: duplicate ${name}; all copies excluded.`);
      good.delete(name); duplicates.add(name); continue;
    }
    seen.set(name,line);
    if (expiry === null || !validClock(expiry, 90 * DAY)) {
      errors.push(`Line ${line}: enter an exact expiry with Z, an offset, or Unix seconds.`); continue;
    }
    if (!['v1', 'v2', 'unknown'].includes(version)) {
      errors.push(`Line ${line}: version must be v1, v2, or unknown.`); continue;
    }
    good.set(name, {name, expiry, version, line});
  }
  return {records: [...good.values()], errors};
}

export function plan(records, asOf, lead = 30) {
  if (!validClock(asOf) || ![7, 14, 30, 60, 90].includes(lead)) throw new RangeError('Invalid planning time or horizon.');
  return records.map(r => {
    const grace = GRACE[r.version] ?? null;
    const deadline = grace === null ? null : r.expiry + grace * DAY;
    let phase;
    if (r.version === 'unknown') phase = 'review';
    else if (asOf >= deadline) phase = 'past';
    else if (asOf >= r.expiry) phase = 'grace';
    else if (r.expiry <= asOf + lead * DAY) phase = 'soon';
    else phase = 'active';
    const actionAt = phase === 'grace' ? deadline : phase === 'past' ? null : r.expiry;
    return {...r, grace, deadline, phase, status: LABELS[phase], actionAt};
  }).sort((a, b) => PRIORITY[a.phase] - PRIORITY[b.phase] ||
    (a.actionAt ?? a.expiry) - (b.actionAt ?? b.expiry) || a.name.localeCompare(b.name));
}

const csvCell = s => '"' + String(s ?? '').replaceAll('"', '""') + '"';
const iso = ms => ms === null ? '' : new Date(ms).toISOString().replace('.000Z', 'Z');

export function triage(rows, asOf) {
  return ['name,expiry,version,grace_end_utc,status,as_of_utc', ...rows.map(r =>
    [r.name, iso(r.expiry), r.version, iso(r.deadline), r.status, iso(asOf)].map(csvCell).join(',')
  )].join('\r\n') + '\r\n';
}

const icsDate = ms => iso(ms).replace(/[-:]/g, '');
const icsText = s => s.replaceAll('\\', '\\\\').replaceAll(';', '\\;').replaceAll(',', '\\,').replaceAll('\n', '\\n');

function fold(line) {
  // All dynamic fields are restricted ASCII. Do not split a content line past 75 octets.
  const parts = [line.slice(0, 75)];
  for (let i = 75; i < line.length; i += 74) parts.push(' ' + line.slice(i, i + 74));
  return parts.join('\r\n');
}

export function calendar(rows, asOf, reminderDays = 7, clock = Date.now()) {
  if (![0, 1, 7, 14, 30].includes(reminderDays)) throw new RangeError('Invalid reminder lead.');
  let count = 0;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Namespan Atlas//ENS Renewal Planner 1.0//EN', 'CALSCALE:GREGORIAN'];
  const stamp = icsDate(Math.floor(clock / 1000) * 1000);
  for (const r of rows) {
    if (r.version === 'unknown') continue;
    for (const [at, kind, label] of [
      [r.expiry, 'expiry', 'ENS expiry'], [r.deadline, 'grace', 'ENS grace ends'],
    ]) {
      if (at === null || at <= asOf) continue;
      count++;
      lines.push('BEGIN:VEVENT', `UID:${r.name}-${kind}-${at / 1000}@namespan-atlas.invalid`,
        `DTSTAMP:${stamp}`, `DTSTART:${icsDate(at)}`, 'DURATION:PT15M',
        `SUMMARY:${icsText(label + ': ' + r.name)}`,
        'DESCRIPTION:' + icsText(`Planning snapshot only (ENS${r.version}). Verify the current name in the official ENS App. Re-import updated timestamps after a renewal or migration. Do not wait until the deadline.`),
        'TRANSP:TRANSPARENT');
      if (reminderDays && at - reminderDays * DAY > asOf) {
        lines.push('BEGIN:VALARM', `TRIGGER:-P${reminderDays}D`, 'ACTION:DISPLAY',
          `DESCRIPTION:${icsText(label + ': ' + r.name)}`, 'END:VALARM');
      }
      lines.push('END:VEVENT');
    }
  }
  lines.push('END:VCALENDAR');
  return {count, data: lines.map(fold).join('\r\n') + '\r\n'};
}

export const demo = {
  asOf: '2027-01-20T12:00:00Z',
  csv: `name,expiry,version
ember-museum.eth,2026-12-24T12:00:00Z,v2
brass-arcade.eth,2026-11-03T12:00:00Z,v1
paper-jetty.eth,2027-01-23T16:00:00Z,v2
dune-press.eth,2027-02-02T14:00:00Z,v1
moss-lantern.eth,2027-02-14T18:00:00Z,v2
folded-tide.eth,2027-03-18T12:00:00Z,v2
tamarind-studio.eth,2027-04-02T12:00:00Z,v1
quartz-stair.eth,2027-01-25T12:00:00Z,unknown
linen-wharf.eth,2026-11-12T12:00:00Z,v2`,
};
