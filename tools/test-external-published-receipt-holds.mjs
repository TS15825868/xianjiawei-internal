import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {publishedPlatformReceiptHold,PUBLISHED_PLATFORM_RECEIPTS,partialPublishedReceiptHold,PARTIAL_PUBLIC_RECEIPT_HOLDS,withPartialPublicReceiptHolds,UPCOMING_SCHEDULE_MAPPING_HOLDS,upcomingScheduleMappingHold} from '../src/external-published-receipt-holds.js';
import {enqueueMetricool,metricoolImmediate,syncMetricool} from '../src/metricool-sync.js';
import {buildPlan} from './build-post-image-rework-queue.mjs';
import {duplicatePostErrors} from '../src/publishing-review-gate-entry.js';
test('real remote receipts hold two pre-published D1 drafts without modifying any row',()=>{
 assert.equal(PUBLISHED_PLATFORM_RECEIPTS.length,2);
 const rows=PUBLISHED_PLATFORM_RECEIPTS.map(r=>({id:r.postId,status:'draft',image_quality_status:'needs_rework',image_url:'https://example.invalid/old.jpg',title:'仙加味'}));
 const original=JSON.stringify(rows);
 for(const row of rows){
  const h=publishedPlatformReceiptHold(row);
  assert.equal(h.id,row.id);assert.match(h.reason,/禁止重製成新的待發文/);
 }
 assert.equal(publishedPlatformReceiptHold({id:rows[0].id,status:'published'}),null);
 assert.equal(publishedPlatformReceiptHold({id:'unrelated',status:'draft'}),null);
 // Public Metricool receipts (same copy posted twice 10 minutes apart) must
 // also hold a newly-created D1 ID, but not unrelated weather reminders.
 const already='🌧️ 風雨來了，平安最重要。\n\n仙加味想提醒大家：\n\n記得關好門窗、收好陽台物品，準備好飲水、食物與必要用品。\n\n風雨期間盡量避免外出，也別忘了關心家中的長輩，以及獨自居住的親友。\n\n希望大家都能平平安安地待在家裡。\n\n願風雨平息，大家一切安好。❤️\n\n仙加味｜補養，是一種節奏。\n\n#仙加味 #颱風天注意安全 #平安最重要';
 const duplicate=publishedPlatformReceiptHold({id:'future-new-id',copy:already,status:'pending_review'});
 assert.ok(duplicate);assert.match(duplicate.reason,/403318046/);
 assert.ok(publishedPlatformReceiptHold({id:'future-new-id',copy:already.replace(/\s+/g,''),status:'draft'}));
 assert.equal(publishedPlatformReceiptHold({id:'future-new-id',copy:'雨天記得帶傘',status:'draft'}),null);
 const plan=buildPlan([...rows,{id:'unrelated',status:'pending_review',title:'在家使用',image_quality_status:'needs_rework',image_url:'https://example.invalid/d.jpg'}]);
 assert.equal(plan.total,3);assert.equal(plan.externalReceiptReconciliationCount,2);
 assert.equal(plan.eligibleForImageReworkCount,1);
 assert.equal(plan.items.filter(x=>x.publicationReconciliationRequired&&x.safeToBeginImageRework===false).length,2);
 assert.equal(JSON.stringify(rows),original);
});
test('backend approval, regeneration and immediate publish all apply hold independent of image quality',()=>{
 const content=fs.readFileSync(new URL('../src/publishing-content-audit-entry.js',import.meta.url),'utf8');
 const gate=fs.readFileSync(new URL('../src/publishing-review-gate-entry.js',import.meta.url),'utf8');
 assert.match(content,/publishedPlatformReceiptHold\(row\)/);
 assert.match(content,/publication_reconciliation_required:Boolean\(receiptHold\)/);
 const ui=fs.readFileSync(new URL('../assets/js/publishing-review-gate.js',import.meta.url),'utf8');
 const buttons=fs.readFileSync(new URL('../assets/js/post-regenerate-buttons.js',import.meta.url),'utf8');
 const policy=fs.readFileSync(new URL('../assets/js/post-regenerate-policy-v1.js',import.meta.url),'utf8');
 assert.match(ui,/item\.publication_reconciliation_required===true/);
 assert.match(ui,/card\.dataset\.externalPublishedHold/);
 assert.match(buttons,/externalPublishedHold==='1'/);
 assert.match(policy,/externalPublishedHold==='1'/);
 assert.match(content,/\.\.\.\(receiptHold\?\[receiptHold\.reason\]/);
 for(const fn of ['regenerationStart','regenerationReady']){
  const a=gate.indexOf('async function '+fn+'('),b=gate.indexOf('async function ',a+20);
  assert.ok(a>=0);assert.match(gate.slice(a,b>0?b:undefined),/publishedPlatformReceiptHold\(before\)/);
 }
 assert.match(gate,/const priorPublic=publishedPlatformReceiptHold\(row\);if\(priorPublic\)return/);
 assert.match(gate,/async function saveGate\(env,row,body,profile\)\{const priorPublic=publishedPlatformReceiptHold\(row\)/);
 assert.match(content,/if\(publishMatch&&request\.method==='POST'\)/);
});
test('archived historical copy blocks duplicate publication but not shared headings or product images',async()=>{
 const sameCopy='在家準備一份熟悉的家常料理，備料、慢煮、端上餐桌，每個步驟都有不同的生活風味與家人記憶。';
 const row={id:'new-post',title:'家常料理',copy:sameCopy,image_url:'https://example.invalid/official-product.jpg'};
 const archived={id:'old-post',title:'家常料理',copy:sameCopy,image_url:row.image_url,status:'archived'};
 const calls=[];
 const env={DB:{prepare:sql=>{calls.push(sql);return{bind:()=>({all:async()=>({results:[archived]})})}}}};
 const issues=await duplicatePostErrors(env,row);
 assert.ok(calls[0].includes('FROM social_posts WHERE id<>?'));
 assert.ok(!calls[0].includes("status<>'archived'"));
 assert.ok(issues.some(issue=>issue.includes('內容')&&issue.includes('過度相似')));
 assert.ok(!issues.some(issue=>issue.includes('標題')||issue.includes('主圖')));
 const unrelatedArchived={...archived,copy:'另外一個完全不同的飲食文化分享內容，食材來源、品名與保存方式各有其重要性，需要慢慢確認再開始。'};
 assert.deepEqual(await duplicatePostErrors(env,row,[unrelatedArchived]),[]);
 const active={...unrelatedArchived,status:'pending_review'};
 const activeErrors=await duplicatePostErrors(env,row,[active]);
 assert.ok(activeErrors.some(issue=>issue.includes('標題')));
 assert.ok(activeErrors.some(issue=>issue.includes('主圖')));
});

test('image queue includes needs_review and orders equal-priority work deterministically',()=>{
 const rows=['b','a','c'].map((id,i)=>({id,status:i===2?'pending_review':'approved',title:'室內日常',image_quality_status:'needs_review'}));
 const a=buildPlan(rows),b=buildPlan([...rows].reverse());
 assert.deepEqual(a.items.map(x=>x.postId),['a','b','c']);
 assert.deepEqual(a.items.map(x=>x.postId),b.items.map(x=>x.postId));
 assert.equal(a.total,3);
});


test('Dec 1 Qing Shan procession external receipts hold both exact provider captions without inventing an ERP ID',()=>{
 const copy="【艋舺青山王正日｜一代又一代的萬華記憶】\n\n小老闆和表哥、表姐一起看青山王遶境啦！\n\n從白天的燈籠隊伍、騎馬陣頭，到夜晚的神轎與鞭炮聲，熟悉的萬華街道充滿熱鬧的廟會氣氛。\n\n大人們熟悉的傳統，也慢慢成為孩子們的童年記憶。\n\n仙加味自1978年在萬華起家，四代家族傳承。這片土地的人情、信仰與生活文化，也是我們品牌故事的一部分。\n\n恭祝青山靈安尊王聖誕千秋，祈願大家平安順遂。\n\n仙加味｜補養，是一種節奏。\n\n#仙加味 #艋舺青山王 #青山宮 #正日遶境 #艋舺大拜拜 #萬華 #在地文化 #四代傳承";
 const threads="【艋舺青山王正日｜一代又一代的萬華記憶】\n\n小老闆和表哥、表姐一起看青山王遶境啦！\n\n從白天的燈籠隊伍、騎馬陣頭，到夜晚的神轎與鞭炮聲，熟悉的萬華街道充滿熱鬧的廟會氣氛。\n\n大人們熟悉的傳統，也慢慢成為孩子們的童年記憶。\n\n仙加味自1978年在萬華起家，四代家族傳承。這片土地的人情、信仰與生活文化，也是我們品牌故事的一部分。\n\n恭祝青山靈安尊王聖誕千秋，祈願大家平安順遂。\n\n仙加味｜補養，是一種節奏。\n\n仙加味 #艋舺青山王 #青山宮 #正日遶境 #艋舺大拜拜 #萬華 #在地文化 #四代傳承";
 for(const caption of [copy,threads,copy.replace(/\s+/gu,'')]){
   for(const status of ['draft','pending_review','approved','scheduled']){
     const row={id:'future-unmapped-id',status,copy:caption};
     const before=JSON.stringify(row);
     const hold=publishedPlatformReceiptHold(row);
     assert.equal(hold?.metricoolId,448850371);
     assert.equal(hold?.publishedDate,'2026-12-01');
     assert.match(hold.reason,/禁止再排程/);
     assert.doesNotMatch(hold.reason,/發布兩次/);
     assert.equal(JSON.stringify(row),before);
   }
 }
 assert.equal(publishedPlatformReceiptHold({id:'different',status:'draft',copy:'仙加味在萬華分享傳統飲食文化。'}),null);
 for(const status of ['published','archived'])assert.equal(publishedPlatformReceiptHold({id:'historical',status,copy}),null);
});

test('Dec 22 exact public IG/Threads receipt holds old ID, exact copy, and conflicting stable UUID without asserting all platforms or media',()=>{
 const evidence=PARTIAL_PUBLIC_RECEIPT_HOLDS[0];
 assert.equal(evidence.postId,'XJW-CONV-chat-recipe-or-feel');
 assert.equal(evidence.contentFingerprint,'a86c1a4d2d5312db24c8c94481d878610b0c35d59ba274510ba5d9d1cea8f2f3');
 assert.equal(evidence.uuid,'4641565519081194798');
 assert.equal(evidence.localMetricoolId,447390821);
 assert.equal(evidence.metricoolId,472387814);
 assert.equal(evidence.proposedLocalDate,'2026-12-29T10:00:00+08:00');
 const old={id:evidence.postId,status:'pending_review',copy:evidence.copy,scheduled_at:null,published_at:null,approved_by:null,image_approved:0};
 const snapshot=JSON.stringify(old);
 for(const status of ['draft','pending_review','approved','scheduled','manual_required']){
   for(const row of [{...old,status},{...old,status,copy:'edited original ID'},{id:'new-exact-copy',status,copy:evidence.copy+' '},{id:'new-mapping',status,uuid:evidence.uuid}]){
     const hold=publishedPlatformReceiptHold(row);
     assert.equal(hold.partial,true);
     assert.equal(hold.metricoolId,472387814);
     assert.deepEqual(hold.verifiedPlatforms,['Instagram','Threads']);
     assert.deepEqual(hold.unverifiedPlatforms,['Facebook']);
     assert.equal(hold.transferredMediaVerified,false);
     assert.match(hold.reason,/Facebook 個別貼文回執及外部媒體位元尚未獨立核對/);
     assert.match(hold.reason,/禁止重新核准、排程、重製或立即發布/);
     assert.doesNotMatch(hold.reason,/三平台.*正式公開/);
   }
 }
 assert.equal(JSON.stringify(old),snapshot);
 assert.equal(publishedPlatformReceiptHold({id:'other-topic',status:'draft',copy:'今天我們一起看看家常料理筆記。'}),null);
 assert.equal(publishedPlatformReceiptHold({...old,status:'published'}),null);
 assert.equal(publishedPlatformReceiptHold({...old,status:'archived'}),null);
 assert.ok(partialPublishedReceiptHold({id:'different',status:'approved',copy:'another copy'},{uuid:evidence.uuid}));
 assert.ok(partialPublishedReceiptHold(null,{post_id:evidence.postId,uuid:evidence.uuid}));
});

test('Dec 22 held row rejects direct Metricool enqueue/immediate without DB or gate changes',async()=>{
 const evidence=PARTIAL_PUBLIC_RECEIPT_HOLDS[0],row={id:evidence.postId,status:'approved'};
 const forbidden=()=>{throw Error('No DB or gate mutation permitted')};
 const env={DB:{prepare:forbidden}},checks={gateState:forbidden,fingerprint:forbidden};
 for(const result of [await enqueueMetricool(env,row,checks),await metricoolImmediate(env,row,checks)]){
   assert.equal(result.ok,false);
   assert.equal(result.code,'external_partial_public_receipt_hold');
   assert.equal(result.externalScheduled,false);
 }
});
test('Dec 22 cron preserves existing old mapped row without retry or cancellation',async()=>{
 const evidence=PARTIAL_PUBLIC_RECEIPT_HOLDS[0];
 const oldLink={post_id:evidence.postId,metricool_id:evidence.localMetricoolId,uuid:evidence.uuid,
   state:'awaiting_work',publication_at:evidence.proposedLocalDate,content_fingerprint:evidence.contentFingerprint};
 const saved=JSON.stringify(oldLink),queries=[];
 const env={DB:{prepare(sql){
   queries.push(sql);
   if(sql.startsWith('CREATE TABLE IF NOT EXISTS'))return{run:async()=>({meta:{changes:0}})};
   if(sql.includes('WHERE setting_key='))return{first:async()=>({setting_value:'20261013-eight-recovery'})};
   if(sql.includes('LEFT JOIN social_metricool_sync'))return{all:async()=>({results:[]})};
   if(sql.includes("state IN ('awaiting_work','queued','blocked_config','scheduled','expired')"))return{all:async()=>({results:[oldLink]})};
   throw Error('Unexpected data read/write: '+sql);
 }}};
 const guard=(...args)=>{throw Error('held mapping must not be reviewed or queued')};
 const result=await syncMetricool(env,{gateState:guard,fingerprint:guard},new Date('2026-12-30T02:00:00Z'));
 assert.equal(result.ok,true);assert.equal(result.externalRequests,0);assert.equal(JSON.stringify(oldLink),saved);
 assert.ok(!queries.some(sql=>/^(?:UPDATE|INSERT|DELETE)/i.test(sql)));
});
test('Dec 22 extra mutation routes retain a hard gate, including delegation and edits',()=>{
 const gate=fs.readFileSync(new URL('../src/publishing-review-gate-entry.js',import.meta.url),'utf8');
 assert.match(gate,/partialHold&&request\.method==='POST'\)return json\(\{error:partialHold\.reason/);
 assert.match(gate,/authorization_current:false,blocker:partialHold\.reason/);
 const ai=gate.slice(gate.indexOf("if(aiMatch&&request.method==='POST')"),gate.indexOf('const imageReviewMatch'));
 const status=gate.slice(gate.indexOf("if(statusMatch&&request.method==='POST')"),gate.indexOf("if(publishMatch&&request.method==='POST')"));
 const edit=gate.slice(gate.indexOf("if(postMatch&&['PUT','PATCH']"));
 for(const segment of [ai,status,edit])assert.match(segment,/partialHoldFor\((?:row|before)\);if\(partialHold\)return json/);
});

test('presentation decorates only original ID, exact copy or conflicting stable UUID, without row or DB writes',async()=>{
 const e=PARTIAL_PUBLIC_RECEIPT_HOLDS[0];
 const rows=[{id:e.postId,status:'pending_review',copy:'edited'}, {id:'clone',status:'draft',copy:e.copy},
 {id:'same-uuid',status:'scheduled',copy:'different'}, {id:'not-held',status:'scheduled',copy:'different'},
 {id:'historical',status:'published',copy:e.copy}];
 const saved=JSON.stringify(rows),reads=[];
 const env={DB:{prepare(sql){reads.push(sql);assert.match(sql,/^SELECT post_id,uuid .* WHERE uuid IN /);return{bind(...args){assert.deepEqual(args,[e.uuid]);return{all:async()=>({results:[{post_id:'same-uuid',uuid:e.uuid}]})}}}}}};
 const result=await withPartialPublicReceiptHolds(env,rows);
 assert.equal(reads.length,1);
 assert.equal(JSON.stringify(rows),saved);
 for(const row of result.slice(0,3)){
  assert.equal(row.partial_public_receipt_hold.partial,true);
  assert.deepEqual(row.partial_public_receipt_hold.verifiedPlatforms,['Instagram','Threads']);
  assert.deepEqual(row.partial_public_receipt_hold.unverifiedPlatforms,['Facebook']);
  assert.equal(row.partial_public_receipt_hold.transferredMediaVerified,false);
 }
 assert.equal(result[3],rows[3]);assert.equal(result[4],rows[4]);
 assert.equal(result[2].status,'scheduled');
 const fallback=await withPartialPublicReceiptHolds({DB:{prepare(){throw Error('no legacy table')}}},rows);
 assert.ok(fallback[0].partial_public_receipt_hold);assert.ok(fallback[1].partial_public_receipt_hold);
 assert.equal(fallback[3],rows[3]);
});

test('production authenticated fast list derives hold before rendering and preserves filters/counts',async()=>{
 const source=fs.readFileSync(new URL('../src/production-entry.js',import.meta.url),'utf8');
 const start=source.indexOf('async function fastPostList('),end=source.indexOf('async function fastMe(',start);
 assert.ok(start>=0&&end>start);
 assert.match(source,/if\(request\.method==='GET'&&path==='\/api\/posts'\)return await fastPostList/);
 const rows=[{id:PARTIAL_PUBLIC_RECEIPT_HOLDS[0].postId,status:'pending_review',copy:'edited'},{id:'normal',status:'scheduled',copy:'normal'}];
 let authorized=false;const reads=[];
 const env={DB:{prepare(sql){assert.equal(authorized,true);reads.push(sql);
  const result=sql.includes('SELECT * FROM social_posts')?rows:sql.includes('GROUP BY status')?[{status:'pending_review',count:1},{status:'scheduled',count:1}]:[];
  const q={all:async()=>({results:result}),first:async()=>({count:2})};return{...q,bind(){return q}};
 }}};
 const fn=new Function('verifyFastAccess','int','clean','POST_STATUSES','mapFastPost','json','FAST_API_VERSION','withPartialPublicReceiptHolds',source.slice(start,end)+'\nreturn fastPostList;');
 const fastList=fn(async()=>{authorized=true},(v,f)=>v===null?f:Number(v),v=>String(v||''),new Set(['pending_review','scheduled']),row=>row,x=>x,'test',withPartialPublicReceiptHolds);
 const result=await fastList({url:'https://example.invalid/api/posts?limit=5&q=料理'},env);
 assert.equal(result.total,2);assert.equal(result.limit,5);assert.equal(result.query,'料理');
 assert.equal(result.counts.pending_review,1);assert.equal(result.counts.scheduled,1);
 assert.equal(result.items[0].partial_public_receipt_hold.partial,true);assert.equal(result.items[1],rows[1]);
 assert.equal(reads.length,4);assert.ok(reads.every(sql=>/^SELECT/.test(sql)));
});

test('deployed resilient fast-list exposes hold through full-system route with only authorized reads',async()=>{
 const source=fs.readFileSync(new URL('../src/publishing-only-entry.js',import.meta.url),'utf8');
 const full=fs.readFileSync(new URL('../src/full-system-entry.js',import.meta.url),'utf8');
 const contentEntry=fs.readFileSync(new URL('../src/publishing-content-audit-entry.js',import.meta.url),'utf8');
 const config=fs.readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8');
 assert.match(config,/"main":\s*"src\/full-system-entry.js"/);
 assert.match(contentEntry,/from '\.\/publishing-only-entry.js'/);
 assert.match(source,/path==='\/api\/posts'\)\{try\{return await fastPostList/);
 assert.match(full,/import publishingApp from '\.\/publishing-content-audit-entry\.js'/);
 assert.match(full,/await publishingApp\.fetch\(request,env,ctx\)/);
 const start=source.indexOf('function mapFastPost('),end=source.indexOf('async function fastMe(',start);
 assert.ok(start>=0&&end>start);
 const dependency="const {withPartialPublicReceiptHolds}=await import('./external-published-receipt-holds.js');";
 const exact=source.slice(start,end);
 assert.equal(exact.split(dependency).length,2);
 // Inject only the module boundary into executable source; use the real
 // mapper, list implementation, and actual hold helper.
 const fn=new Function('verifyResilientAccess','int','clean','POST_STATUSES','json','FAST_READ_VERSION','withPartialPublicReceiptHolds','withTimeout','D1_TIMEOUT_MS',exact.replace(dependency,'')+'\nreturn fastPostList;');
 const old=PARTIAL_PUBLIC_RECEIPT_HOLDS[0];
 const rows=[{id:old.postId,status:'pending_review',copy:'edited',platforms_json:'["Threads"]'},{id:'unaffected',status:'scheduled',copy:'other',platforms_json:'["Facebook"]'}];
 let authorized=false;const queries=[];
 const db={prepare(sql){assert.equal(authorized,true);queries.push(sql);
  const result=sql.includes('FROM social_posts WHERE')&&!sql.includes('COUNT(*)')?rows:sql.includes('GROUP BY status')?[{status:'pending_review',count:1},{status:'scheduled',count:1}]:[];
  const q={all:async()=>({results:result}),first:async()=>({count:2})};return{...q,bind(){return q}};
 }};
 const reader=fn(async()=>{authorized=true},(v,f)=>v===null?f:Number(v)||0,v=>String(v||'').trim(),new Set(['pending_review','scheduled']),x=>x,'2026-08-17-resilient-fast-read-v2',withPartialPublicReceiptHolds,async p=>p,1000);
 const result=await reader({url:'https://example.invalid/api/posts?limit=5&q=料理'},{DB:db});
 assert.equal(result.fast_api,'2026-08-17-resilient-fast-read-v2');
 assert.equal(result.items[0].id,old.postId);assert.equal(result.items[0].partial_public_receipt_hold.partial,true);
 assert.equal(result.items[0].status,'pending_review');assert.deepEqual(result.items[0].platforms,['Threads']);
 assert.equal(result.items[1].id,'unaffected');assert.equal(result.items[1].status,'scheduled');assert.equal(result.items[1].partial_public_receipt_hold,undefined);
 assert.equal(result.counts.scheduled,1);assert.equal(result.total,2);assert.equal(result.limit,5);
 assert.equal(queries.length,4);assert.ok(queries.every(sql=>/^SELECT/.test(sql)));
});

test('exact stale December 25 and January 1 local drafts hold without claiming published or blocking unrelated rows',async()=>{
 assert.equal(UPCOMING_SCHEDULE_MAPPING_HOLDS.length,2);
 const expected=[['XJW-CONV-chat-small-things-work',445764835,472848301,'4946143609391040391'],['XJW-FEST-2027-newyear-breakfast',395780595,472848195,'-4666029736018688758']];
 for(const [record,e] of UPCOMING_SCHEDULE_MAPPING_HOLDS.map((r,i)=>[r,expected[i]])){
  assert.deepEqual([record.postId,record.localMetricoolId,record.metricoolId,record.uuid],e);
  const row={id:record.postId,status:'draft',copy:'unrelated historical wording',scheduled_at:null,published_at:null};
  const original=JSON.stringify(row);
  for(const status of ['draft','pending_review','approved','scheduled','manual_required']){
   const held=publishedPlatformReceiptHold({...row,status});
   assert.equal(held.kind,'external_schedule_mapping');
   assert.equal(held.partial,true);
   assert.equal(held.publishedVerified,false);
   assert.equal(held.publishedDate,undefined);
   assert.deepEqual(held.verifiedPlatforms,[]);
   assert.equal(held.scheduledAt,record.scheduledAt);
   if(record.metricoolId===472848301){
     assert.equal(held.externalProviderPublishedVerified,true);
     assert.equal(held.externalPublishedDate,'2026-12-25');
     assert.deepEqual(held.externalProviderVerifiedPlatforms,['Facebook','Instagram','Threads']);
     assert.equal(held.externalPublicUrls.Facebook,'https://facebook.com/1475619177921633/posts/1585207593629457');
     assert.match(held.reason,/三平台供應商回執均為 PUBLISHED/);
     assert.match(held.reason,/正文不同，尚未核實原映射、內容指紋與外部媒體位元/);
     assert.doesNotMatch(held.reason,/尚待發布/);
   }else{
     assert.equal(held.externalProviderPublishedVerified,undefined);
     assert.match(held.reason,/目前尚未核實發布結果/);
   }
   assert.match(held.reason,/不重核准、不重製、不改期、不重發/);
  }
  assert.equal(publishedPlatformReceiptHold({...row,status:'published'}),null);
  assert.equal(publishedPlatformReceiptHold({...row,status:'archived'}),null);
  assert.equal(upcomingScheduleMappingHold({...row,id:'another-post',uuid:record.uuid}),null);
  assert.equal(partialPublishedReceiptHold({...row,id:'legitimate-other-post',uuid:record.uuid},{uuid:record.uuid,metricool_id:record.metricoolId}),null);
  assert.ok(partialPublishedReceiptHold(null,{post_id:record.postId,uuid:record.uuid,metricool_id:record.localMetricoolId}));
  const guard=()=>{throw Error('held stale candidate must not be queued')};
  const env={DB:{prepare:guard}},checks={gateState:guard,fingerprint:guard};
  for(const result of [await enqueueMetricool(env,{...row,status:'approved'},checks),await metricoolImmediate(env,{...row,status:'approved'},checks)]){
   assert.equal(result.ok,false);assert.equal(result.externalScheduled,false);
  }
  const [presented,other]=await withPartialPublicReceiptHolds({},[row,{...row,id:'normal'}]);
  assert.equal(presented.partial_public_receipt_hold.kind,'external_schedule_mapping');
  assert.equal(other.partial_public_receipt_hold,undefined);
  assert.equal(JSON.stringify(row),original);
 }
});
test('cron leaves only exact two stale schedule mappings untouched even after their local time',async()=>{
 const links=UPCOMING_SCHEDULE_MAPPING_HOLDS.map(record=>({post_id:record.postId,metricool_id:record.localMetricoolId,uuid:record.uuid,state:'awaiting_work',publication_at:record.scheduledAt}));
 const saved=JSON.stringify(links),queries=[];
 const env={DB:{prepare(sql){
   queries.push(sql);
   if(sql.startsWith('CREATE TABLE IF NOT EXISTS'))return{run:async()=>({meta:{changes:0}})};
   if(sql.includes('WHERE setting_key='))return{first:async()=>({setting_value:'20261013-eight-recovery'})};
   if(sql.includes('LEFT JOIN social_metricool_sync'))return{all:async()=>({results:[]})};
   if(sql.includes("state IN ('awaiting_work','queued','blocked_config','scheduled','expired')"))return{all:async()=>({results:links})};
   throw Error('Unexpected data read/write: '+sql);
 }}};
 const guard=()=>{throw Error('held mapping must not be reviewed or queued')};
 const result=await syncMetricool(env,{gateState:guard,fingerprint:guard},new Date('2027-03-10T02:00:00Z'));
 assert.equal(result.ok,true);assert.equal(result.externalRequests,0);assert.equal(JSON.stringify(links),saved);
 assert.ok(!queries.some(sql=>/^(?:UPDATE|INSERT|DELETE)/i.test(sql)));
});

test('Dec 25 verified external caption locks only the exact text, not a similar copy or unrelated UUID',()=>{
 const copy="有時候一天忙完，記得的都是一些小事：擦乾淨桌面、把鉛筆放回筆筒、回完手邊的訊息。\n\n仙加味小老闆今天也把工作桌一點一點收好。小鹿整理紙張，小烏龜守著收納籃，明天一坐下就知道東西在哪裡。\n\n補養，是一種節奏。你今天順手完成了哪件小事？";
 for(const status of ['draft','pending_review','approved','scheduled','manual_required']){
  const row={id:'new-exact-caption',status,copy};const before=JSON.stringify(row);
  const hold=publishedPlatformReceiptHold(row);
  assert.equal(hold.metricoolId,472848301);assert.equal(hold.publishedDate,'2026-12-25');
  assert.equal(publishedPlatformReceiptHold({...row,copy:copy.replace(/\s+/gu,'')}).metricoolId,472848301);
  assert.equal(publishedPlatformReceiptHold({...row,copy:copy+'不一樣'}),null);
  assert.equal(publishedPlatformReceiptHold({...row,copy:'另篇內容',uuid:'4946143609391040391'}),null);
  assert.equal(JSON.stringify(row),before);
 }
 for(const status of ['published','archived'])assert.equal(publishedPlatformReceiptHold({id:'old',copy,status}),null);
});
