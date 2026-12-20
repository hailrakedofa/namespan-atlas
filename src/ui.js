/* Interaction, presentation and local downloads only. No persistence or HTTP. */
import {instant, parse, plan, triage, calendar, demo} from './planner.js';

const $$ = id => document.getElementById(id);
const node = (tag, text, cls) => {
  const elt = document.createElement(tag);
  if (text != null) elt.textContent = text;
  if (cls) elt.className = cls;
  return elt;
};
const DAY_MS = 86_400_000;
const PHASES = [['grace','In grace'],['soon','Expires soon'],['active','Active'],['review','Check version'],['past','Past deadline']];
const shortDate = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',month:'short',day:'numeric'});
const ymd = t => new Date(t).toISOString().slice(0,10);
const utc = t => new Date(t).toISOString().replace('.000Z','Z');
const clockText = () => utc(Math.floor(Date.now() / 1000) * 1000);
const clip = n => Math.max(0, Math.min(100,n));
let data = [], asOf = instant(demo.asOf), scope = 'all', source = 'DEMO';
let dirty = false, clockIsValid = true, current = [], reminders, lastExportMessage = '';
let uploadToken = 0;

function stateMessage(text, negative = false) {
  $$('intake-status').textContent = text;
  $$('intake-status').classList.toggle('negative',negative);
}

function build(next = 'LOCAL CSV') {
  const result = parse($$('records').value);
  const rows = result.errors ?? [];
  $$('issues').hidden = rows.length === 0;
  $$('issues-head').textContent = `${rows.length} CSV ${rows.length === 1 ? 'line warning' : 'line warnings'}`;
  $$('issue-list').replaceChildren(...rows.map(s => node('li',s)));
  if (result.error || !result.records.length) {
    dirty = true;
    stateMessage((result.error ?? 'No usable names. Correct the line warnings.') + (data.length ? ' Previous chart retained; exports paused.' : ''), true);
    render();
    return false;
  }
  data = result.records;
  scope = 'all';
  source = next;
  dirty = false;
  stateMessage(`${data.length} ${data.length === 1 ? 'name' : 'names'} loaded${rows.length ? ' with exclusions' : ''}.`, Boolean(rows.length));
  render();
  return true;
}

function resetDemo() {
  uploadToken++;
  $$('records').value = demo.csv;
  $$('asof').value = demo.asOf;
  $$('horizon').value = '30';
  $$('remind').value = '7';
  asOf = instant(demo.asOf);
  clockIsValid = true;
  stateClock('Exact time; date-only entries are not used.');
  $$('issues').open = false;
  build('DEMO');
}

function stateClock(message, negative = false) {
  $$('clock-status').textContent = message;
  $$('clock-status').classList.toggle('negative',negative);
  $$('asof').setAttribute('aria-invalid',String(negative));
}

function updateClock() {
  const t = instant($$('asof').value);
  clockIsValid = t !== null;
  if (clockIsValid) {
    asOf = t;
    stateClock(`Using ${utc(t).replace('T',' ').replace('Z',' UTC')}.`);
  } else stateClock('Enter an exact timestamp with Z, an offset, or Unix seconds. Exports paused.',true);
  render();
}

function button(key,label,n) {
  const b = node('button',null,'stat stat-'+key);
  b.type = 'button';
  b.setAttribute('aria-pressed',String(scope === key));
  b.dataset.phase = key;
  b.append(node('b',String(n)),node('span',label));
  b.addEventListener('click', () => {
    scope = scope === key ? 'all' : key;
    render();
    $$('stats').querySelector(`[data-phase="${key}"]`).focus();
  });
  return b;
}

function point(el,p) {el.style.setProperty('--point',clip(p) + '%');return el;}
function chart(rows) {
  const el = $$('chart');
  el.replaceChildren();
  if (!rows.length) {el.append(node('p','No names in this view.','empty'));return;}
  const lo = Math.floor(asOf / DAY_MS) * DAY_MS - 28 * DAY_MS;
  const hi = lo + 119 * DAY_MS;
  const ratio = t => (t-lo)*100/(hi-lo);
  const tickDays = [0, 28, 56, 84, 119];
  const setPlot = isAxis => {
    const plot = node('div',null,'chart-plot');
    if (isAxis) {
      for (const [i, d] of tickDays.entries()) plot.append(point(node('span',shortDate.format(lo + d*DAY_MS),'axis-tick ' + (i === 0 ? 'first' : i === 4 ? 'last' : i % 2 ? 'secondary' : '')),ratio(lo+d*DAY_MS)));
    } else {
      for (const d of tickDays) plot.append(point(node('i',null,'gridline'),ratio(lo+d*DAY_MS)));
      plot.append(point(node('i',null,'nowline'),ratio(asOf)));
    }
    return plot;
  };
  const axis = node('div',null,'chart-axis');
  axis.append(node('span','Name / UTC'),setPlot(true)); el.append(axis);
  for (const r of rows.slice(0, 12)) {
    const row = node('div',null,'chart-row stat-'+r.phase), plot = setPlot(false);
    const a = ratio(r.expiry), b = r.deadline === null ? null : ratio(r.deadline);
    if (b !== null && b >= 0 && a <= 100) {
      const band = point(node('span',null,'band'),a);
      band.style.setProperty('--width',(clip(b)-clip(a))+'%'); plot.append(band);
    }
    if (a >= 0 && a <= 100) plot.append(point(node('span',null,'mark diamond'),a));
    if (b !== null && b >= 0 && b <= 100) plot.append(point(node('span',null,'mark ring'),b));
    if (a < 0 || (b !== null && b < 0)) plot.append(node('span','‹', 'outside left'));
    if (a > 100 || (b !== null && b > 100)) plot.append(node('span','›','outside'));
    row.append(node('strong',r.name),plot); el.append(row);
  }
}

function queueTime(label,value,fallback,extra) {
  const el = node('div',null,'queue-time');
  el.append(node('span',label));
  if (value === null) el.append(node('small',fallback));
  else {
    const t = node('time',ymd(value)+' '+utc(value).slice(11,19)+'Z');
    t.dateTime = utc(value);
    el.append(t);
    if (extra) el.append(node('small',extra));
  }
  return el;
}

function queue(rows) {
  const el = $$('queue');
  if (rows.length === 0) {el.replaceChildren(node('li','Nothing matches this view.','empty'));return;}
  el.replaceChildren(...rows.map(r => {
    const item = node('li',null,'stat-'+r.phase), name = node('div',r.name,'queue-name');
    name.append(node('span',r.status+' · '+(r.version==='unknown'?'Version unknown':'ENS'+r.version),'row-meta'));
    item.append(name,queueTime('Registration expiry',r.expiry,'Unavailable'),
      queueTime('Grace end',r.deadline,'Verify registrar version',r.grace === null ? null : `${r.grace} days after expiry`));
    return item;
  }));
}

function render() {
  const rows = plan(data,asOf,Number($$('horizon').value));
  current = scope === 'all' ? rows : rows.filter(r => r.phase === scope);
  $$('snapshot-tag').textContent = dirty ? 'UNAPPLIED' : source;
  $$('clock-tag').textContent = 'AS OF '+ymd(asOf)+' UTC';
  $$('record-count').textContent = `${current.length} / ${rows.length} NAMES`;
  const counts = Object.fromEntries(PHASES.map(([k]) => [k,0]));
  for (const r of rows) counts[r.phase]++;
  $$('stats').replaceChildren(...PHASES.map(([k,l]) => button(k,l,counts[k])));
  $$('all').setAttribute('aria-disabled',String(scope === 'all'));
  $$('chart-note').textContent = current.length > 12
    ? 'First 12 rows charted; all matching rows are in the action queue.'
    : 'Bars span grace. Arrows mark dates outside the plot; exact UTC deadlines are below.';
  chart(current);
  queue(current);
  reminders = calendar(current,asOf,Number($$('remind').value));
  $$('scope-note').textContent = scope === 'all'
    ? 'All names · exact UTC deadlines'
    : `${PHASES.find(([k])=>k===scope)[1]} only · exact UTC deadlines`;
  $$('download-calendar').disabled = dirty || !clockIsValid || reminders.count === 0;
  $$('download-csv').disabled = dirty || !clockIsValid || current.length === 0;
  lastExportMessage = dirty || !clockIsValid
    ? 'Apply valid CSV and planning time to enable downloads.'
    : `${reminders.count} future calendar ${reminders.count===1?'event':'events'} in this view. Unknown versions excluded from calendar.`;
  $$('export-status').textContent = lastExportMessage;
}

function save(data,name,mime) {
  const u = URL.createObjectURL(new Blob([data],{type:mime}));
  const a = document.createElement('a'); a.href = u; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(u),1000);
}

$$('build').addEventListener('click',() => {uploadToken++; build();});
$$('choose').addEventListener('click',() => $$('file').click());
$$('file').addEventListener('change',async () => {
  const file = $$('file').files[0], token = ++uploadToken;
  $$('file').value='';
  if (!file) return;
  if (file.size > 250_000) {
    stateMessage('File is over 250 KB. Split the CSV and try again.',true);
    return;
  }
  try {
    const contents = await file.text();
    if (token !== uploadToken) return;
    $$('records').value = contents;
    build();
  } catch { if (token === uploadToken) stateMessage('Could not read this file. Paste the CSV instead.',true); }
});
$$('records').addEventListener('input',() => {
  uploadToken++;
  dirty = true;
  stateMessage('CSV changed. Build the timeline to apply it.');
  render();
});
$$('demo').addEventListener('click',resetDemo);
$$('now').addEventListener('click',() => {$$('asof').value=clockText();updateClock();});
$$('asof').addEventListener('input',updateClock);
for (const id of ['horizon','remind']) $$(id).addEventListener('change',render);
$$('all').addEventListener('click',() => {if(scope !== 'all'){scope='all';render();}});
$$('download-calendar').addEventListener('click',() => {
  if (dirty || !clockIsValid || !reminders.count) return;
  save(reminders.data,'Namespan-Atlas.ics','text/calendar;charset=utf-8');
  $$('export-status').textContent = `Downloaded ${reminders.count} events. ${lastExportMessage}`;
});
$$('download-csv').addEventListener('click',() => {
  if (dirty || !clockIsValid || !current.length) return;
  save(triage(current,asOf),'Namespan-Atlas-Triage.csv','text/csv;charset=utf-8');
  $$('export-status').textContent = `Downloaded ${current.length} triage rows. ${lastExportMessage}`;
});

resetDemo();
