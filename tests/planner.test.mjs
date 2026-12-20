import {test} from 'node:test';
import assert from 'node:assert/strict';
import {instant, parse, plan, triage, calendar, demo} from '../src/planner.js';
const D = 86_400_000;
const at = instant('2027-01-20T12:00:00Z');
const header = 'name,expiry,version\n';
const row = (name, time, version) => ({name, expiry:time, version});
const demoRecords = parse(demo.csv).records;

test('strict exact time supports positive and negative offsets plus Unix seconds',()=>{
  for(const s of ['2027-01-20T12:00Z','2027-01-20T07:00:00-05:00','2027-01-20T17:45:00+05:45',String(at/1000)]) assert.equal(instant(s),at);
  assert.equal(instant('0'),0);
  assert.equal(instant('2000-02-29T00:00Z'),Date.UTC(2000,1,29));
});
test('date-only, local times, rollover, offset -00:00 and Unix ms fail',()=>{
  for(const s of ['', '2027-01-20', '2027-01-20T12:00', '2027-02-29T00:00:00Z','2027-04-31T00:00Z','2027-01-20T24:00Z','2027-01-20T12:00:60Z','2027-01-20T12:00:00-00:00','2027-01-20T12:00:00+24:00','2027-01-20T12:00:00+00:60',String(at)]) assert.equal(instant(s),null,s);
});
test('CSV handles BOM, CRLF, reordering, quotes, whitespace and blank version',()=>{
  const out=parse('\uFEFF"version","name","expiry"\r\n,"Bay-View.eth","2027-01-20T12:00:00Z"\r\nensv2,clay-works.eth,'+at/1000+'\r\n');
  assert.equal(out.records.length,2);
  assert.equal(out.records[0].name,'bay-view.eth');
  assert.equal(out.records[0].version,'unknown');
  assert.equal(out.records[1].version,'v2');
  assert.equal(out.records[1].expiry,at);
});
test('strict malformed CSV and unsupported headers never partially apply',()=>{
  for(const s of ['', 'name,expiry,version', 'name,expiry,notes\nx,1,v2', header+'a,"b',' '+header+'r,"x"q,v1']) assert.ok(parse(s).error,s);
});
test('invalid rows and all case-folded duplicates are excluded, line numbers survive',()=>{
  const x=parse(header+[
    'BAY-View.eth,2027-01-20T12:00Z,v2','bay-view.eth,2027-01-21T12:00Z,v1','bay-view.eth,2027-01-22T12:00Z,v2',
    'inner.bay.eth,2027-01-23T12:00Z,v1','über.eth,2027-01-23T12:00Z,v2','xn--modern.eth,2027-01-23T12:00Z,v1',
    'bad-era.eth,2027-01-23T12:00Z,v3','bad-day.eth,2027-01-23,v2','good-one.eth,2027-01-23T12:00Z,v2',
    '=cell.eth,2027-01-23T12:00Z,v2','"aa\nbb.eth","7",v2'
  ].join('\n'));
  assert.deepEqual(x.records.map(r=>r.name),['good-one.eth']);
  assert.equal(x.errors.length,9);
  assert.match(x.errors[0],/Lines 2 and 3/);
});
test('a malformed version or expiry cannot mask a duplicate source name',()=>{
  const valid='october-light.eth,2027-01-20T12:00Z,v2';
  const invalid='october-light.eth,not-a-date,v2';
  for(const rows of [[valid,invalid],[invalid,valid]]) {
    const x=parse(header+rows.join('\n'));
    assert.deepEqual(x.records,[]);
    assert.ok(x.errors.some(e=>e.includes('all copies excluded')));
  }
});
test('input caps: 500 rows accepted, 501 and huge paste rejected',()=>{
  const rows=Array.from({length:500},(_,i)=>'name-'+i+'.eth,'+at/1000+',v1').join('\n');
  assert.equal(parse(header+rows).records.length,500);
  assert.ok(parse(header+rows+'\nnew-name.eth,0,v2').error);
  assert.ok(parse('x'.repeat(250001)).error);
});
test('included lead boundary and conservative equality at the grace deadline',()=>{
  const r=row('copper.eth',at,'v2');
  assert.equal(plan([r],at-30*D-1)[0].phase,'active');
  assert.equal(plan([r],at-30*D)[0].phase,'soon');
  assert.equal(plan([r],at-1)[0].phase,'soon');
  assert.equal(plan([r],at)[0].phase,'grace');
  assert.equal(plan([r],at+28*D-1)[0].phase,'grace');
  assert.equal(plan([r],at+28*D)[0].phase,'past');
});
test('same expiry, two grace windows; unknown version never guesses',()=>{
  const xs=plan([row('old.eth',at,'v1'),row('new.eth',at,'v2'),row('fog.eth',at,'unknown')],at+29*D);
  assert.equal(xs.find(x=>x.version==='v1').deadline,at+90*D);
  assert.equal(xs.find(x=>x.version==='v1').phase,'grace');
  assert.equal(xs.find(x=>x.version==='v2').phase,'past');
  assert.equal(xs.find(x=>x.version==='unknown').deadline,null);
  assert.equal(xs.find(x=>x.version==='unknown').phase,'review');
});
test('two migration timestamps preserve the derived grace deadline, not the expiry',()=>{
  const before=plan([row('old.eth',at,'v1')],at-D)[0];
  const after=plan([row('old.eth',at+62*D,'v2')],at-D)[0];
  assert.equal(before.deadline,after.deadline);
  assert.notEqual(before.expiry,after.expiry);
});
test('matrix of independent integer-second oracles across DST/years and both versions',()=>{
  const leads=[7,14,30,60,90]; let checks=0;
  for(let i=0;i<240;i++){
    const t=Date.UTC(1995+(i%65),i%12,1+(i%25),i%24,i%60);
    for(const [v,g] of [['v1',90],['v2',28]]) for(const lead of leads) for(const delta of [-lead-1,-lead,-1,0,1,g-1,g,g+1]){
      const real=plan([row('test.eth',t,v)],t+delta*D,lead)[0], want=delta>=g?'past':delta>=0?'grace':delta>=-lead?'soon':'active';
      assert.equal(real.phase,want);assert.equal(real.deadline/1000,t/1000+86400*g);checks++;
    }
  }
  assert.equal(checks,19200);
});
test('triage uses stable columns, known UTC windows and blank for unknown',()=>{
  const planned=plan(demoRecords,at);
  const csv=triage(planned,at);
  assert.equal(csv.split('\r\n').length,11);
  assert.match(csv,/"ember-museum.eth","2026-12-24T12:00:00Z","v2","2027-01-21T12:00:00Z","In grace"/);
  assert.match(csv,/"quartz-stair.eth","2027-01-25T12:00:00Z","unknown","","Check version"/);
});
test('calendar contains only future known-version events, folded, CRLF and unique',()=>{
  const r=calendar(plan(demoRecords,at),at,7,at);
  assert.equal(r.count,12);
  assert.ok(r.data.endsWith('\r\n'));
  assert.match(r.data,/^BEGIN:VCALENDAR\r\n/);
  assert.ok(r.data.split('\r\n').every(s=>Buffer.byteLength(s)<=75));
  assert.equal(r.data.split('\r\n').filter(s=>s.startsWith('UID:')).length,12);
  assert.equal(new Set(r.data.split('\r\n').filter(s=>s.startsWith('UID:'))).size,12);
  const unfolded=r.data.replace(/\r\n /g,'');
  assert.match(unfolded,/DTSTART:20270121T120000Z\r\nDURATION:PT15M\r\nSUMMARY:ENS grace ends: ember-museum.eth/);
  assert.ok(!unfolded.includes('quartz-stair.eth'));
  assert.ok(!unfolded.includes('linen-wharf.eth'));
  assert.equal((r.data.match(/^BEGIN:VALARM$/gm)??[]).length,10);
  const clock=calendar(plan(demoRecords,at),at,0,at);
  assert.ok(!clock.data.includes('VALARM'));
});
test('empty calendars, exact now is not a future event, and stable IDs',()=>{
  assert.equal(calendar(plan([row('none.eth',at-40*D,'v2')],at),at,7,at).count,0);
  const q=plan([row('still.eth',at,'v2')],at);
  const a=calendar(q,at,1,at),b=calendar(q,at,7,at+9001);
  assert.equal(a.count,1);
  assert.equal(a.data.match(/^UID:.*$/m)[0],b.data.match(/^UID:.*$/m)[0]);
  assert.match(b.data,/DTSTAMP:20270120T120009Z/);
});
