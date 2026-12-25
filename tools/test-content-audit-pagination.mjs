import fs from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';
const source=fs.readFileSync(new URL('../assets/js/publishing-review-gate.js',import.meta.url),'utf8');
const isolate=(start,end)=>source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
const functions=isolate('  function validateAudit(', '  function cardId(')+isolate('  async function auditIds(', '  function scheduleAudit(');
const rows=Array.from({length:83},(_,i)=>({id:`post-${i}`,ok:i%3!==0,errors:i%3===0?['image review required']:[]}));
let mode='normal',calls=[];
const ctx={Date,Set,Number,Error,encodeURIComponent,api:async path=>{
 calls.push(path); const u=new URL('https://example.test'+path);const offset=Number(u.searchParams.get('offset')||0);
 const ids=u.searchParams.get('ids');let items=ids?rows.filter(r=>ids.split(',').includes(r.id)):rows.slice(offset,offset+4);
 if(mode==='truncate')items=items.slice(0,1);
 const next=offset+items.length<rows.length?offset+items.length:null;
 return{items,total:items.length,problem_count:items.filter(r=>!r.ok).length,offset,library_total:rows.length,next_offset:mode==='stuck'?offset:next};
}};
vm.createContext(ctx);vm.runInContext(functions+';this.auditIds=auditIds;this.fullAudit=fullAudit;this.clearCache=()=>{fullAuditCache={at:0,result:null}}',ctx);
let result=await ctx.auditIds(rows.map(r=>r.id));assert.equal(result.total,83);assert.equal(calls.length,21);
assert.ok(calls.every(p=>new URL('https://example.test'+p).searchParams.get('ids').split(',').length<=4));
calls=[];const paired=await Promise.all([ctx.fullAudit(),ctx.fullAudit()]);result=paired[0];assert.equal(paired[1].total,83);assert.equal(result.total,83);assert.equal(calls.length,21);assert.equal(result.problem_count,28);
await ctx.fullAudit();assert.equal(calls.length,21,'complete scan is cached without duplicate full-library calls');
ctx.clearCache();mode='stuck';await assert.rejects(()=>ctx.fullAudit(),/分頁不完整/);
mode='truncate';await assert.rejects(()=>ctx.auditIds(rows.slice(0,4).map(r=>r.id)),/結果不完整/);
console.log('PASS 83 posts across 21 bounded batches; complete cache; truncated and non-progressing responses fail closed');


// The production content-audit wrapper runs before the inner publication gate.
// Exercise its actual preflight function with the existing canonical role set.
// Mock all D1 and publication dependencies; never query real posts.
{
 const auditSource=fs.readFileSync(new URL('../src/publishing-content-audit-entry.js',import.meta.url),'utf8');
 const gateSource=fs.readFileSync(new URL('../src/publishing-review-gate-entry.js',import.meta.url),'utf8');
 const roleDeclaration=gateSource.split('\n').find(line=>line.startsWith('const REGENERATION_ROLES='));
 const start=auditSource.indexOf('async function enforceBeforeWrite(');
 const end=auditSource.indexOf('export default',start);
 assert.ok(roleDeclaration&&start>=0&&end>start);
 assert.ok(auditSource.includes("import { REGENERATION_ROLES } from './publishing-review-gate-entry.js';"));
 let auth,reads=0,scans=0,audits=0;
 const row={id:'isolated'};
 const sandbox={
  authorize:async()=>auth,
  postRow:async()=>{reads++;return row;},
  liveRows:async()=>{scans++;return [row];},
  auditOne:async()=>{audits++;return {ok:true};},
  clean:value=>String(value??'').trim(),
  json:(body,status=200)=>Response.json(body,{status})
 };
 vm.createContext(sandbox);
 vm.runInContext(roleDeclaration+'\n'+auditSource.slice(start,end)+'\nthis.preflight=enforceBeforeWrite;',sandbox);
 for(const role of ['viewer','sales','warehouse','accounting','unknown','',null]){
  auth=Response.json({role});
  assert.equal((await sandbox.preflight({}, {}, {}, row.id)).status,403);
 }
 auth=new Response('not JSON');
 assert.equal((await sandbox.preflight({}, {}, {}, row.id)).status,403);
 auth=Response.json({error:'unauthenticated'},{status:401});
 assert.equal((await sandbox.preflight({}, {}, {}, row.id)).status,401);
 assert.deepEqual([reads,scans,audits],[0,0,0]);
 for(const role of ['owner','admin','content']){
  auth=Response.json({role});
  assert.equal(await sandbox.preflight({}, {}, {}, row.id),null);
 }
 assert.deepEqual([reads,scans,audits],[3,3,3]);
 console.log('PASS unauthorized content-audit mutations stop before any post lookup or full-library scan; authorized audit unchanged');
}

 
// Reproduce a changed draft card during the full-audit cache TTL. Run the real
// browser auditVisible and applyAudit implementations against an isolated DOM.
{
 const ui=fs.readFileSync(new URL('../assets/js/publishing-app-v2.js',import.meta.url),'utf8');
 const backend=fs.readFileSync(new URL('../src/publishing-content-audit-entry.js',import.meta.url),'utf8');
 assert.ok(ui.includes('data-audit-updated-at='));
 assert.ok(backend.includes('post_updated_at:row?.updated_at||null,post_status:row?.status||null'));
 let version='v1', fetches=0;
 const card={dataset:{status:'draft',auditUpdatedAt:'v1'},pill:{textContent:'草稿'},box:{className:'xjw-ok',innerHTML:''},
  querySelector(sel){if(sel==='[data-post-view]')return {dataset:{postView:'draft-1'}};if(sel==='.status-pill')return this.pill;if(sel==='.xjw-danger,.xjw-warning,.xjw-ok')return this.box;return null;},
  querySelectorAll(){return []}};
 const doc={documentElement:{dataset:{}},querySelectorAll:()=>[card],querySelector:()=>null,getElementById:()=>null};
 const completed={state:'AI_QUALITY_COMPLETE_WITH_ACCEPTED_GAPS',quality_complete:true,reason:'現版品質已通過'};
 const pending={state:'AI_EVIDENCE_REQUIRED',quality_complete:false,reason:'目前版本缺少AI證據'};
 const sandbox={document:doc,console:{warn(){}},Date,Set,Number,Error,encodeURIComponent,esc:String,api:async path=>{
  assert.match(path,/ids=draft-1$/);fetches++;return{items:[{id:'draft-1',ok:true,errors:[],post_status:'draft',post_updated_at:version,quality_flow:version==='v1'?completed:pending}],total:1,problem_count:0,offset:0,library_total:1,next_offset:null};
 }};
 vm.createContext(sandbox);
 vm.runInContext(isolate('  function validateAudit(', '  async function submitForReview(')+';this.auditVisible=auditVisible;this.applyAudit=applyAudit;',sandbox);
 await sandbox.auditVisible();assert.equal(card.pill.textContent,'AI審核完成（保留缺件）');assert.equal(fetches,1);
 assert.ok(card.box.innerHTML.includes('此結果不代表已取得發布授權'));
 version='v2';card.dataset.auditUpdatedAt='v2';card.pill.textContent='草稿';card.box.innerHTML='';
 await sandbox.auditVisible();assert.equal(fetches,2,'changed draft must invalidate cached review');assert.equal(card.pill.textContent,'AI自動補證');
 sandbox.applyAudit({id:'draft-1',ok:true,errors:[],post_status:'draft',post_updated_at:'v1',quality_flow:completed});
 assert.equal(card.pill.textContent,'AI自動補證','late previous-version audit cannot repaint current card');
 console.log('PASS old quality cache expires on edited draft and late old-version evidence cannot repaint the card');
}

// A fresh DOM may reuse exactly the same card signature; audit success is
// version-bound, not proof that the new controls were already opened.
{
 let active,mode='hold',pendingResolve,fetches=0,stamp='v1';
 const makeCard=(version='v1')=>{
  const actions=Array.from({length:5},()=>({dataset:{contentAuditDisabled:'1'},disabled:true,title:'圖文檢查中'}));
  return {dataset:{status:'pending_review',auditUpdatedAt:version,contentAudit:'pending'},actions,
   querySelector(sel){if(sel==='[data-post-view]')return{dataset:{postView:'r'}};return null;},
   querySelectorAll(sel){return sel.includes('[data-post-approve-now]')?actions:[];}};
 };
 active=makeCard();
 const response=(ok=true,version=stamp)=>({items:[{id:'r',ok,errors:ok?[]:['不合格'],post_status:'pending_review',post_updated_at:version}],total:1,problem_count:ok?0:1,offset:0,library_total:1,next_offset:null});
 const doc={documentElement:{dataset:{}},querySelectorAll:()=>[active],querySelector:()=>null,getElementById:()=>null};
 const sandbox={document:doc,console:{warn(){}},Date,Set,Number,Error,encodeURIComponent,esc:String,api:async()=>{
  fetches++;
  if(mode==='hold')return new Promise(resolve=>{pendingResolve=resolve;});
  if(mode==='fail')throw Error('HTTP 503');
  return response();
 }};
 vm.createContext(sandbox);
 vm.runInContext(isolate('  function validateAudit(', '  async function submitForReview(')+';this.auditVisible=auditVisible;this.applyAudit=applyAudit;',sandbox);
 const first=sandbox.auditVisible();const duplicate=sandbox.auditVisible();assert.equal(active.dataset.contentAudit,'pending');
 assert.ok(active.actions.every(b=>b.disabled&&b.dataset.contentAuditDisabled==='1'));
 mode='normal';pendingResolve(response());await first;await duplicate;assert.equal(fetches,1,'simultaneous renders share a single selected audit');
 assert.equal(active.dataset.contentAudit,'ok');assert.ok(active.actions.every(b=>!b.disabled&&!b.dataset.contentAuditDisabled));
 // Same-signature replacement must unlock from matching cached audit, not skip forever.
 active=makeCard();active.actions[0].dataset.xjwSafetyDisabled='1';active.actions[1].dataset.xjwPlatformDisabled='1';active.actions[2].dataset.xjwActionBusy='1';active.actions[3].dataset.contentAuditLocalDisabled='1';
 await sandbox.auditVisible();assert.equal(fetches,1,'matching complete cache can validate new DOM without additional requests');
 assert.deepEqual(active.actions.map(b=>b.disabled),[true,true,true,true,false]);
 // Changed version clears old cache; server failure locks every action.
 stamp='v2';active=makeCard('v2');mode='fail';await sandbox.auditVisible();
 assert.equal(active.dataset.contentAudit,'blocked');assert.ok(active.actions.every(b=>b.disabled));
 sandbox.applyAudit(response(true,'v1').items[0]);assert.ok(active.actions.every(b=>b.disabled),'old-version result cannot unlock');
 mode='normal';await sandbox.auditVisible();assert.ok(active.actions.every(b=>!b.disabled),'current-version retry recovers');
 active.dataset.imageBroken='true';sandbox.applyAudit(response(true,'v2').items[0]);assert.ok(active.actions.every(b=>b.disabled),'broken-image marker cannot be erased by an audit pass');
 delete active.dataset.imageBroken;sandbox.applyAudit({...response(true,'v2').items[0],publication_reconciliation_required:true});
 assert.ok(active.actions.every(b=>b.disabled),'external receipt hold cannot be erased by an audit pass');
 console.log('PASS initial lock, deferred response, current version cache/re-render, 503, stale version, recovery, local and independent safety locks');
}

// A detail GET is authenticated BEFORE the single indexed row lookup; it reuses
// the old strict mapper, ordered carousel, and partial-public receipt decoration.
{
 const detailSource=fs.readFileSync(new URL('../src/publishing-only-entry.js',import.meta.url),'utf8');
 const workerSource=fs.readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
 assert.match(detailSource,/import \{ mapPost \} from '.\/worker.js'/);
 const f=detailSource.slice(detailSource.indexOf('async function fastPostDetail('),detailSource.indexOf('function fastReadError('));
 let auth=false,reads=0,holds=0;
 let row={id:'test',updated_at:'now',media_set_json:JSON.stringify([{id:'two'},{id:'one'}])};
 const fixture={DB:{prepare(sql){assert.match(sql,/WHERE id=\? LIMIT 1/);return{bind(id){assert.equal(id,'test');return{first:async()=>{reads++;return row}}}}}}};
 const run=new Function('verifyResilientAccess','withTimeout','D1_TIMEOUT_MS','json','mapPost','holds',f.replace("await import('./external-published-receipt-holds.js')",'holds')+';return fastPostDetail')(
  async()=>{if(!auth)throw Error('no login')},async p=>p,3500,(x,code=200)=>Response.json(x,{status:code}),r=>({id:r.id,updated_at:r.updated_at,media_set:JSON.parse(r.media_set_json||'[]')}),
  {withPartialPublicReceiptHolds:async(env,rows)=>{holds++;return rows.map(r=>({...r,partial_public_receipt_hold:true}))}});
 await assert.rejects(()=>run({},fixture,'test'),/no login/);assert.equal(reads,0);
 auth=true;const ok=await run({},fixture,'test');assert.equal(ok.status,200);
 const body=await ok.json();assert.deepEqual(body.media_set,[{id:'two'},{id:'one'}]);assert.equal(body.partial_public_receipt_hold,true);
 for(const damaged of ['invalid','{}']){row.media_set_json=damaged;assert.equal((await run({},fixture,'test')).status,503);}
 delete row.media_set_json;assert.equal((await run({},fixture,'test')).status,503);
 assert.equal(holds,1);
 assert.ok(workerSource.includes('export function mapPost(row)'));
 console.log('PASS authenticated indexed detail keeps ordered media and receipt holds; malformed data stays locked');
}

// Length bound is mathematically necessary (bigrams count = string.length-1).
// Compare exact legacy scorer and bounded result across varied sizes and content.
{
 const src=fs.readFileSync(new URL('../src/publishing-review-gate-entry.js',import.meta.url),'utf8');
 const f=src.slice(src.indexOf('function diceSimilarity('),src.indexOf('function customerCopyErrors('));
 const dice=new Function(f+'return diceSimilarity')();
 const vals=['甲乙丙丁'.repeat(20),'甲乙戊丁'.repeat(18),'甲'.repeat(40),'甲'.repeat(44),'甲'.repeat(100)];
 for(const a of vals)for(const b of vals){
  const old=dice(a,b)>=0.90;
  const bound=2*Math.min(a.length-1,b.length-1)/(a.length+b.length-2)>=0.90;
  assert.equal(bound&&old,old,'dedup threshold must remain exactly equivalent');
 }
}
