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

// Only exact server-decorated partial public receipt holds are outside the
// automatic visible scope. No hold is a quality pass; full-history scanning
// and all actionable-version checks remain unchanged.
{
 const app=fs.readFileSync(new URL('../assets/js/publishing-app-v2.js',import.meta.url),'utf8');
 assert.match(app,/const partialHold=post\.partial_public_receipt_hold\?\.partial===true/);
 assert.match(app,/data-partial-public-receipt-hold="1"/);
 const nodes=new Map(),calls=[],warnings=[];
 const root={querySelector(sel){return nodes.get(sel)||null},appendChild(n){for(const k of Object.keys(n.dataset))nodes.set('[data-'+k.replace(/[A-Z]/g,x=>'-'+x.toLowerCase())+']',n)}};
 const makeChip=()=>({dataset:{},textContent:'',className:'',remove(){for(const [k,v] of nodes)if(v===this)nodes.delete(k)}});
 const makeCard=(id,held=false,version='v1')=>{
   const action={dataset:{contentAuditDisabled:'1'},disabled:true,title:'圖文檢查中'};
   let removed=0;
   const extension={remove(){removed++}};
   return {id,action,box:{className:'xjw-warning',innerHTML:'外部發布回執核對中｜僅供查看'},pill:{textContent:'待審核'},removed:()=>removed,
    dataset:{status:'pending_review',auditUpdatedAt:version,contentAudit:'pending',...(held?{partialPublicReceiptHold:'1',externalPublishedHold:'1'}:{})},
    querySelector(sel){if(sel==='[data-post-view]')return {dataset:{postView:id}};if(sel==='.status-pill')return this.pill;if(sel==='.xjw-danger,.xjw-warning,.xjw-ok')return this.box;return null},
    querySelectorAll(sel){return sel.includes('[data-post-approve-now]')?[action]:sel.includes('[data-ai-evidence]')?[extension]:[]}};
 };
 let cards=[],mode='normal',resolve,reject;
 const doc={documentElement:{dataset:{}},querySelectorAll:()=>cards,querySelector:sel=>root.querySelector(sel),getElementById:id=>id==='readinessSummary'?root:null,createElement:makeChip};
 const response=(id,version='v1',ok=true)=>({items:[{id,ok,errors:ok?[]:['不合格'],post_status:'pending_review',post_updated_at:version,quality_flow:{state:'AI_EVIDENCE_REQUIRED',quality_complete:false,reason:'缺證'}}],total:1,problem_count:ok?0:1});
 const sandbox={document:doc,console:{warn(...args){warnings.push(args)}},Date,Set,Number,Error,encodeURIComponent,esc:String,api:async path=>{
   calls.push(path);
   const id=new URL('https://example.test'+path).searchParams.get('ids');
   if(mode==='wait')return new Promise((res,rej)=>{resolve=res;reject=rej});
   if(mode==='error')throw Error('HTTP 503');
   return response(id,mode==='stale'?'old':'v1');
 }};
 vm.createContext(sandbox);
 vm.runInContext(isolate('  function validateAudit(', '  async function submitForReview(')+';this.auditVisible=auditVisible;this.applyAudit=applyAudit;',sandbox);
 const chip=()=>nodes.get('[data-visible-content-audit]');
 const quality=()=>nodes.get('[data-ai-quality-flow-summary]');
 const error=()=>nodes.get('[data-content-audit-error]');
 const held=makeCard('old-external',true,'missing-version');
 cards=[held];await sandbox.auditVisible();
 assert.equal(calls.length,0,'held-only scope never needs content-audit API');
 assert.equal(held.dataset.contentAudit,'held');
 assert.equal(held.action.disabled,true);
 assert.ok(held.removed()>0);
 assert.match(chip().textContent,/1 篇回執待核對（僅供查看；不列入圖文檢查）/);
 assert.doesNotMatch(chip().className,/\bok\b/);
 assert.equal(quality(),undefined);assert.equal(error(),undefined);
 sandbox.applyAudit(response(held.id,'missing-version').items[0]);
 assert.equal(held.dataset.contentAudit,'held','even a late exact-version success does not release a server-decorated hold');
 assert.equal(held.action.disabled,true);
 assert.match(held.box.innerHTML,/僅供查看/);
 const normal=makeCard('normal');cards=[held,normal];
 await sandbox.auditVisible();
 assert.match(calls.at(-1),/\?ids=normal$/);
 assert.equal(normal.dataset.contentAudit,'ok');assert.equal(normal.action.disabled,false);
 assert.equal(held.dataset.contentAudit,'held');assert.equal(held.action.disabled,true);
 assert.match(chip().textContent,/0／1 篇需修正.*1 篇回執待核對/);
 assert.match(quality().textContent,/不含回執待核對稿.*0／1/);
 // Genuine version-mismatch still fails closed for every eligible card.
 mode='stale';cards=[held,makeCard('new-normal')];await sandbox.auditVisible();
 assert.equal(cards[1].dataset.contentAudit,'blocked');assert.ok(cards[1].action.disabled);
 assert.equal(held.dataset.contentAudit,'held');assert.ok(error());
 assert.equal(quality(),undefined);
 // Switching to held-only clears stale error/quality and makes no call.
 const count=calls.length;cards=[held];await sandbox.auditVisible();assert.equal(calls.length,count);
 assert.equal(error(),undefined);assert.equal(quality(),undefined);assert.equal(held.dataset.contentAudit,'held');
 // A filter switch while a request is in flight cannot show the old error.
 mode='wait';const other=makeCard('pending');cards=[other];const pending=sandbox.auditVisible();
 assert.ok(other.action.disabled);cards=[held];const filtered=sandbox.auditVisible();
 reject(Error('HTTP 503'));mode='normal';await pending;await filtered;
 assert.equal(error(),undefined);assert.equal(held.dataset.contentAudit,'held');
 assert.match(chip().textContent,/回執待核對/);
 // A newly rendered same ID/version with no server hold must be audited.
 const fresh=makeCard(held.id,false,held.dataset.auditUpdatedAt);cards=[fresh];
 mode='stale';await sandbox.auditVisible();
 assert.match(calls.at(-1),/\?ids=old-external$/);
 assert.equal(fresh.dataset.contentAudit,'blocked');assert.ok(fresh.action.disabled);
 cards=[];await sandbox.auditVisible();assert.equal(error(),undefined);assert.equal(chip(),undefined);
 assert.equal(warnings.length,2,'only genuine current-scope version mismatches warned');
 console.log('PASS held-only/mixed visible scopes, no false PASS, stale current version fails closed, filter-race error ignored, hold change invalidates cache');
}

// Real browser-script integration: background diagnostic renders replace
// readiness markup. Scoped audit chips must survive only for the exact DOM
// scope they describe, without changing their class/text or creating a pass.
{
 const readinessSource=fs.readFileSync(new URL('../assets/js/publishing-readiness-ui.js',import.meta.url),'utf8');
 const children=[],listeners=new Map(),timers=new Map();
 let html='',timerId=0,cards=[],requests=[],auditMode='ok';
 const attr=(node,sel)=>sel.split(',').some(s=>Object.keys(node.dataset).some(k=>s==='[data-'+k.replace(/[A-Z]/g,ch=>'-'+ch.toLowerCase())+']'));
 const root={dataset:{},get innerHTML(){return html},set innerHTML(v){html=v;children.splice(0)},
   querySelectorAll(sel){return children.filter(n=>attr(n,sel))},querySelector(sel){return this.querySelectorAll(sel)[0]||null},
   appendChild(n){children.push(n)},append(...nodes){children.push(...nodes)}};
 const chip=()=>({dataset:{},textContent:'',className:'',remove(){const i=children.indexOf(this);if(i>=0)children.splice(i,1)}});
 const card=(id,version,held=false)=>({dataset:{status:'pending_review',auditUpdatedAt:version,contentAudit:'pending',...(held?{partialPublicReceiptHold:'1',externalPublishedHold:'1'}:{})},
   querySelector(sel){return sel==='[data-post-view]'?{dataset:{postView:id}}:null},querySelectorAll(){return []}});
 const doc={readyState:'loading',documentElement:{dataset:{}},
   getElementById:id=>id==='readinessSummary'?root:null,
   querySelector(sel){return sel==='#readinessSummary'?root:root.querySelector(sel)},
   querySelectorAll(sel){return sel==='.publish-card,.xjw-row'?cards:[]},createElement:chip,
   addEventListener(name,fn){const list=listeners.get(name)||[];list.push(fn);listeners.set(name,list)},
   dispatchEvent(event){for(const fn of listeners.get(event.type)||[])fn(event)}};
 const window={},fixture={ok:true,worker:{ok:true},d1:{ok:true},access:{ok:true},login:{ok:true}};
 const sandbox={document:doc,window,Date,Set,Number,Error,encodeURIComponent,AbortController,Response,navigator:{onLine:true},
   fetch:async url=>{
     requests.push(url);
     if(url.includes('content-audit')){
       const ids=new URL('https://example.test'+url).searchParams.get('ids').split(',');
       const items=ids.map(id=>({id,ok:true,errors:[],post_status:'pending_review',post_updated_at:auditMode==='stale'?'old':cards.find(c=>c.querySelector('[data-post-view]').dataset.postView===id).dataset.auditUpdatedAt,
         quality_flow:{state:'AI_QUALITY_COMPLETE',quality_complete:true,reason:'現版品質證據完成'}}));
       return Response.json({items,total:items.length,problem_count:0});
     }
     return Response.json(fixture);
   },
   setTimeout(fn,ms){const i=++timerId;timers.set(i,{fn,ms});return i},clearTimeout(id){timers.delete(id)},setInterval:()=>0,queueMicrotask,
   MutationObserver:class{observe(){}},CustomEvent:class{constructor(type,options){this.type=type;this.detail=options?.detail}},
   console:{warn(){}}};
 vm.createContext(sandbox);vm.runInContext(source,sandbox);vm.runInContext(readinessSource,sandbox);
 const get=(key)=>root.querySelector('[data-'+key+']');
 const show=()=>doc.dispatchEvent(new sandbox.CustomEvent('xjw-publishing-list-rendered'));
 const runAudit=async()=>{const pending=[...timers.entries()].find(([,t])=>t.fn.name==='auditVisible');assert.ok(pending);timers.delete(pending[0]);await pending[1].fn()};
 const refresh=()=>window.XJWPublishingReadiness.runBlocking({full:false});
 cards=[card('normal','v1'),card('held','no-version',true)];
 show();await runAudit();
 const full=chip();full.dataset.contentAuditSummary='1';full.textContent='獨立全庫結果（測試）';root.appendChild(full);
 const visible=get('visible-content-audit'),quality=get('ai-quality-flow-summary');
 assert.ok(window.XJWPublishingReviewGate.isScopedSummaryCurrent());
 const snapshot=[visible.textContent,visible.className,quality.textContent,quality.className];
 assert.match(snapshot[0],/1 篇回執待核對/);
 assert.doesNotMatch(snapshot[1],/\bok\b/);
 assert.match(snapshot[2],/1／1（不等於發布授權）/);
 await refresh();
 assert.strictEqual(get('content-audit-summary'),full,'the independently generated full-library result remains present');
 assert.strictEqual(get('visible-content-audit'),visible);
 assert.strictEqual(get('ai-quality-flow-summary'),quality);
 assert.deepEqual([visible.textContent,visible.className,quality.textContent,quality.className],snapshot);
 assert.equal(requests.filter(x=>x.includes('content-audit')).length,1,'diagnostics refresh does not audit or re-request posts');
 // Readiness catches a changed version even before the debounced list event.
 cards=[card('normal','v2'),card('held','no-version',true)];
 assert.equal(window.XJWPublishingReviewGate.isScopedSummaryCurrent(),false);
 await refresh();assert.equal(get('visible-content-audit'),null);assert.equal(get('ai-quality-flow-summary'),null);
 show();await runAudit();assert.ok(window.XJWPublishingReviewGate.isScopedSummaryCurrent());
 const newQuality=get('ai-quality-flow-summary');assert.notStrictEqual(newQuality,quality);
 // A filter change invalidates immediately, before any queued audit callback.
 cards=[card('held','no-version',true)];show();
 assert.equal(get('visible-content-audit'),null);assert.equal(get('ai-quality-flow-summary'),null);
 const previous=requests.filter(x=>x.includes('content-audit')).length;
 await runAudit();const held=get('visible-content-audit');
 assert.match(held.textContent,/回執待核對.*僅供查看/);
 assert.doesNotMatch(held.className,/\bok\b/);assert.equal(get('ai-quality-flow-summary'),null);
 await refresh();assert.strictEqual(get('visible-content-audit'),held);
 assert.equal(requests.filter(x=>x.includes('content-audit')).length,previous,'held-only refresh never scans the library');
 // Genuine current-scope version mismatch still shows its warning; diagnostics
 // preserve this exact warning, and a changed scope never retains it.
 auditMode='stale';cards=[card('normal','v3')];show();await runAudit();
 const warning=get('content-audit-error');assert.ok(warning);assert.equal(get('ai-quality-flow-summary'),null);
 assert.match(get('visible-content-audit').textContent,/檢查未完成/);
 await refresh();assert.strictEqual(get('content-audit-error'),warning);
 cards=[];show();assert.equal(get('content-audit-error'),null);
 assert.equal(get('visible-content-audit'),null);await refresh();
 assert.equal(get('content-audit-error'),null);assert.equal(get('ai-quality-flow-summary'),null);
 assert.doesNotMatch(html,/核准|已發布/);
 console.log('PASS background readiness retains exact-scope audit/quality/error nodes verbatim, clears stale scopes immediately, preserves hold-only without extra requests');
}
