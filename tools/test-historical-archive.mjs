import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {historicalArchive,canonical,sha256,SCHEMA,MAX_BATCH} from '../src/historical-archive.js';
const base='https://erp.invalid/api/historical-archive';
const defaults={authenticate:async()=>({role:'owner',active:1})};
const config={risk_history:'historical_not_current',pending_review_history:'historical_not_current',operations_baseline:'source_seed_baseline_not_current_erp',content_hub_unverified_baseline:'browser_local_state_not_verified'};
const fixtureCommit='a'.repeat(40),fixtureSite='appgprj_synthetic_fixture';
const sql=readFileSync(new URL('../docs/cloudflare-historical-archive-schema.sql',import.meta.url),'utf8');
function database(){
  const sqlite=new DatabaseSync(':memory:');sqlite.exec(sql);
  const executed=[];
  const db={
    prepare(text){
      executed.push(text);
      const s=sqlite.prepare(text);
      return {bind(...args){return {run(){return {success:true,meta:{changes:Number(s.run(...args).changes)}}},first(){return s.get(...args)||null},all(){return {success:true,results:s.all(...args)}}}}};
    },
    async batch(stmts){sqlite.exec('BEGIN');try{const rows=stmts.map(s=>s.run());sqlite.exec('COMMIT');return rows}catch(e){sqlite.exec('ROLLBACK');throw e}}
  };
  return {DB:db,sqlite,executed};
}
async function fixture(name='risk-a', scope='risk_history', stamp='2026-11-01T01:02:03Z', status='old status',title='Synthetic title'){
  const record={note:'Synthetic historical content',labels:['only','fixture']};
  const item={scope,source_id:scope+':'+(await sha256(canonical([fixtureSite,'fixture_collection',name]))).slice(0,40),source_native_id:name,source_site_id:fixtureSite,source_site_version:1,source_commit:fixtureCommit,source_snapshot_at:stamp,source_collection:'fixture_collection',source_refs:[{source_native_id:name}],title,historical_status:status,historical:true,read_only:true,authority:config[scope],asset_hashes:[{kind:'declared',sha256:'b'.repeat(64)}],record,record_sha256:await sha256(canonical(record))};
  return item;
}
const envelope=records=>({schema:SCHEMA,archive_only:true,no_operational_overwrite:true,no_publish:true,records});
const post=(records=[],headers={})=>new Request(base,{method:'POST',headers:{origin:'https://erp.invalid','content-type':'application/json','x-xjw-archive-import':'confirm-v1',...headers},body:JSON.stringify(envelope(records))});
const get=(params='',headers={})=>new Request(base+'?'+params,{headers:{'x-xjw-archive-read':'1',...headers}});
const submit=(e,rows)=>historicalArchive(post(rows),e,defaults);
const count=e=>e.sqlite.prepare('SELECT count(*) AS n FROM xjw_historical_archive').get().n;

test('owner-only and same-origin headers before database; no update/delete/OPTIONS',async()=>{
  const e=database();
  const a=await fixture();
  for(const [request,options,status]of [
    [post([a],{origin:'https://untrusted.invalid'}),defaults,403],
    [post([a],{'sec-fetch-site':'cross-site'}),defaults,403],
    [post([a],{'x-xjw-archive-import':'x'}),defaults,403],
    [post([a]),{authenticate:async()=>({role:'admin',active:1})},403],
    [post([a]),{authenticate:async()=>({role:'owner',active:0})},403],
    [get('scope=risk_history'),{authenticate:async()=>{throw Error('no user')}},401],
    [get('scope=risk_history',{origin:'https://untrusted.invalid'}),defaults,403],
    [get('scope=risk_history',{'x-xjw-archive-read':''}),defaults,403],
    [new Request(base,{method:'DELETE'}),defaults,405],
    [new Request(base,{method:'OPTIONS'}),defaults,405],
  ])assert.equal((await historicalArchive(request,e,options)).status,status);
  assert.equal(e.executed.length,0);
  assert.equal(count(e),0);
});
test('exact insertion, identical no-op, changed envelope rolls back entire batch',async()=>{
  const e=database(), a=await fixture('A'), b=await fixture('B'), c=await fixture('C');
  let res=await submit(e,[a]);assert.equal(res.status,200);assert.deepEqual(await res.json(),{archive_only:true,inserted:1,already_identical:0,examined:1,source_ids:[a.source_id]});
  res=await submit(e,[a,b]);assert.equal(res.status,200);let data=await res.json();assert.equal(data.inserted,1);assert.equal(data.already_identical,1);
  const conflict={...a,title:'changed metadata despite same raw record'};
  res=await submit(e,[c,conflict]);assert.equal(res.status,409);assert.equal((await res.json()).code,'archive_conflict_batch_rolled_back');
  assert.equal(count(e),2);
  const saved=e.sqlite.prepare('SELECT title,envelope_json FROM xjw_historical_archive WHERE source_id=?').get(a.source_id);
  assert.equal(saved.title,a.title);assert.deepEqual(JSON.parse(saved.envelope_json),a);
});
test('reject inconsistent stable ID/hash, duplicate batch, authority and operational flags',async()=>{
  const e=database(), a=await fixture();
  for(const [items,code] of [
    [[{...a,source_id:a.scope+':'+('c'.repeat(40))}],'source_id_mismatch'],
    [[{...a,record:{...a.record,new:'tampered'}}],'record_hash_mismatch'],
    [[a,a],'duplicate_in_batch'],
    [[{...a,historical:false}],'invalid_item'],
    [[{...a,read_only:false}],'invalid_item'],
    [[{...a,authority:'active_post'}],'invalid_item'],
    [Array(MAX_BATCH+1).fill(a),'invalid_batch']
  ]){const res=await submit(e,items);assert.equal(res.status,400);assert.equal((await res.json()).code,code)}
  const bad=new Request(base,{method:'POST',headers:{origin:'https://erp.invalid','content-type':'application/json','x-xjw-archive-import':'confirm-v1'},body:JSON.stringify({...envelope([a]),no_publish:false})});
  assert.equal((await historicalArchive(bad,e,defaults)).status,400);
  assert.equal(count(e),0);assert.equal(e.executed.length,0);
});
test('bounded dated scope query, keyset with empty match and exact detail',async()=>{
  const e=database();const rows=await Promise.all(Array.from({length:24},(_,i)=>fixture('fixture-'+String(i).padStart(2,'0'),'risk_history','2026-11-'+String(i+1).padStart(2,'0')+'T01:02:03Z',i===0?'target state':'other state',i===0?'Matched title':'No hit')));
  const other=await fixture('other','operations_baseline');
  for(let i=0;i<rows.length;i+=10)assert.equal((await submit(e,rows.slice(i,i+10))).status,200);
  assert.equal((await submit(e,[other])).status,200);
  const first=await historicalArchive(get('scope=risk_history&status=target%20state&q=Matched&from=2026-11-01&to=2026-11-30'),e,defaults);assert.equal(first.status,200);
  const f=await first.json();assert.equal(f.scanned_window,20);assert.equal(f.records.length,0);assert.ok(f.next_cursor);
  const query=new URLSearchParams({scope:'risk_history',status:'target state',q:'Matched',cursor_at:f.next_cursor.at,cursor_id:f.next_cursor.id});
  const second=await historicalArchive(get(query.toString()),e,defaults);assert.equal(second.status,200);const s=await second.json();assert.equal(s.scanned_window,4);assert.equal(s.records.length,1);assert.equal(s.records[0].source_id,rows[0].source_id);assert.equal(s.next_cursor,null);
  assert.ok(!('envelope_json' in s.records[0]));
  const detail=await historicalArchive(get(new URLSearchParams({scope:'risk_history',source_id:rows[0].source_id}).toString()),e,defaults);
  assert.equal(detail.status,200);assert.deepEqual((await detail.json()).record,rows[0]);
  const separate=await historicalArchive(get('scope=operations_baseline'),e,defaults);assert.equal((await separate.json()).records.length,1);
  for(const filter of ['scope=untrusted','scope=risk_history&cursor_at=2026-11-01','scope=risk_history&from=2026-02-30','scope=risk_history&from=2026-12-01&to=2026-11-01','scope=risk_history&scope=operations_baseline']){
    assert.equal((await historicalArchive(get(filter),e,defaults)).status,400);
  }
  const plan=e.sqlite.prepare('EXPLAIN QUERY PLAN SELECT title FROM xjw_historical_archive INDEXED BY xjw_historical_archive_window WHERE scope=? AND (snapshot_at,source_id)<(?,?) ORDER BY snapshot_at DESC,source_id DESC LIMIT ?').all('risk_history',f.next_cursor.at,f.next_cursor.id,21);
  assert.ok(plan.some(x=>x.detail.includes('xjw_historical_archive_window')));
  assert.ok(!plan.some(x=>x.detail.includes('TEMP B-TREE')));
});
test('missing schema and oversized body fail without auto schema changes',async()=>{
  const e=database();e.sqlite.exec('DROP TABLE xjw_historical_archive');
  const res=await historicalArchive(get('scope=risk_history'),e,defaults);
  assert.equal(res.status,503);assert.equal((await res.json()).code,'archive_schema_not_ready');
  const oversized=new Request(base,{method:'POST',headers:{origin:'https://erp.invalid','content-type':'application/json','x-xjw-archive-import':'confirm-v1'},body:' '.repeat(105*1024)});
  const tooLarge=await historicalArchive(oversized,e,defaults);assert.equal(tooLarge.status,413);
  assert.ok(!e.executed.some(x=>/CREATE TABLE/.test(x)));
});
test('page is opt-in with escaped text, and full-system dispatch protects maintenance and owner',()=>{
  const html=readFileSync(new URL('../historical-archive.html',import.meta.url),'utf8');
  assert.match(html,/尚未讀取；按下查詢才會連線/);
  assert.match(html,/文字|原始|歷史/);
  assert.match(html,/addEventListener\('submit'.*query\(false\)/);
  assert.doesNotMatch(html,/innerHTML|setInterval|localStorage|sessionStorage/);
  const entry=readFileSync(new URL('../src/full-system-entry.js',import.meta.url),'utf8');
  assert.match(entry,/path===historicalArchiveApi\)\{if\(maintenance\)return maintenanceLocked/);
  assert.match(entry,/path==='\/historical-archive.html'[\s\S]*?(profile\?\.role!=='owner')[\s\S]*?serveAsset\(request,env,'\/historical-archive.html'\)/);
  assert.match(entry,/path===foodPlannerApiPath/);
  const home=readFileSync(new URL('../index.html',import.meta.url),'utf8');assert.match(home,/href="\/historical-archive.html"/);assert.match(home,/href="\/food-planner.html"/);
  const pkg=JSON.parse(readFileSync(new URL('../package.json',import.meta.url),'utf8'));assert.ok(pkg.scripts.check.includes('tools/test-historical-archive.mjs'));assert.ok(pkg.scripts['build:static'].includes('cp historical-archive.html dist/historical-archive.html'));
});

test('actual full-system entry denies unsigned archive HTML/API and locks maintenance',async()=>{
  const {default:full}=await import('../src/full-system-entry.js');
  let reads=0,assets=0;
  const env={DB:{prepare(){reads++;throw Error('no signed profile expected')},batch(){throw Error('no write expected')}},ASSETS:{fetch(){assets++;throw Error('must not serve private asset')}},POLICY_AUD:'synthetic',TEAM_DOMAIN:'https://access.invalid'};
  for(const path of ['/historical-archive.html','/historical-archive','/historical-archive/']){
    const req=new Request('https://erp.invalid'+path);
    assert.equal((await full.fetch(req,env,{})).status,401);
    assert.equal((await full.fetch(req,{...env,TEMP_DISABLE_ACCESS:'true'},{})).status,423);
  }
  const q=get('scope=risk_history');
  assert.equal((await full.fetch(q,env,{})).status,401);
  assert.equal((await full.fetch(q,{...env,TEMP_DISABLE_ACCESS:'true'},{})).status,423);
  assert.equal(reads,0);assert.equal(assets,0);
});
