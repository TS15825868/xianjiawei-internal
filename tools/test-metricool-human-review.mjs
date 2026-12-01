import assert from 'node:assert/strict';
import {gateState,fingerprint,REQUIRED_CHECKS} from '../src/publishing-review-gate-entry.js';
import {nextMetricoolSlot,metricoolBody,metricoolConfiguration,syncMetricool,requiresDatedSchedule,enqueueMetricool,metricoolScheduleCapacity,metricoolImmediate,aiScheduleFresh,externalPublishedReservations} from '../src/metricool-sync.js';
const row={id:'SAFE-TEST',title:'仙加味',headline:'萬華日常',copy:'仙加味的日常工藝',category:'品牌',image_url:'https://example.com/a.jpg',image_alt:'萬華日常',image_source:'情境',image_width:1254,image_height:1254,image_quality_status:'ok',status:'approved',approved_at:new Date().toISOString(),approved_by:'human@example.com',platforms_json:'["Facebook","Instagram","Threads"]'};
let gate={post_id:row.id,content_fingerprint:await fingerprint(row),checklist_json:JSON.stringify(Object.fromEntries(REQUIRED_CHECKS.map(x=>[x,true]))),copy_image_match:1,reviewed_by:'human@example.com',reviewed_at:new Date().toISOString()};
const env={DB:{exec:async()=>({}),prepare:()=>({run:async()=>({meta:{changes:0}}),bind:()=>({first:async()=>gate})})}};
assert.equal((await gateState(env,row)).ok,true);
gate={...gate,reviewed_by:'chatgpt:owner-delegated-reviewed'};assert.equal((await gateState(env,row)).ok,false);
gate={...gate,reviewed_by:'human@example.com',checklist_json:'{}'};assert.equal((await gateState(env,row)).ok,false);
gate={...gate,checklist_json:JSON.stringify(Object.fromEntries(REQUIRED_CHECKS.map(x=>[x,true])))};assert.equal((await gateState(env,{...row,copy:'版本已變更'})).ok,false);
assert.equal((await gateState(env,{...row,approved_by:null})).ok,false);
assert.equal(nextMetricoolSlot(new Date('2026-10-13T10:00:00Z')),'2026-10-16T02:00:00.000Z');
assert.equal(nextMetricoolSlot(new Date('2026-10-13T10:00:00Z'),['2026-10-16T10:00:00+08:00']),'2026-10-20T02:00:00.000Z');
const body=metricoolBody(row,{uuid:'stable-uuid',metricool_id:1,template_json:'{"twitterData":{"type":"POST"}}'},'2026-10-16T10:00:00+08:00');
assert.equal(body.uuid,'stable-uuid');assert.equal(body.publicationDate.dateTime,'2026-10-16T10:00:00');assert.equal(body.twitterData,undefined);assert.equal(body.instagramData.autoPublish,true);assert.deepEqual(body.providers.map(p=>p.network),['facebook','instagram','threads']);
// People tags are owner-authorized Instagram metadata; shared copy stays
// byte-for-byte unchanged. Threads-specific mentions require a separate
// verified caption route; never add the username to all three networks.
assert.equal(body.text,row.copy);
const q={ok:true,decision:'AI_APPROVED',review_id:'review-multi',image_sha256:'a'.repeat(64),channels:['facebook','instagram','threads'],media_set:[{url:row.image_url,sha256:'a'.repeat(64),alt:row.image_alt},{url:'https://example.com/b.jpg',sha256:'b'.repeat(64),alt:'另一場景'}]};
const limits={facebook:10,instagram:10,threads:10};
const multi=metricoolBody(row,null,'2026-11-20T10:00:00+08:00',{verifiedQuality:q,verifiedPlatformLimits:limits});
assert.deepEqual(multi.media,[row.image_url,'https://example.com/b.jpg']);
assert.deepEqual(multi.mediaAltText,[row.image_alt,'另一場景']);
assert.throws(()=>metricoolBody(row,null,'2026-11-20T10:00:00+08:00',{verifiedQuality:q}),/輪播上限/);
assert.throws(()=>metricoolBody(row,null,'2026-11-20T10:00:00+08:00',{verifiedQuality:{...q,ok:false},verifiedPlatformLimits:limits}),/完整現版/);
assert.throws(()=>metricoolBody(row,null,'2026-11-20T10:00:00+08:00',{verifiedQuality:q,verifiedPlatformLimits:{...limits,instagram:1}}),/輪播上限/);
const remapped=metricoolBody(row,{template_json:JSON.stringify({media:['https://example.com/b.jpg',row.image_url],instagramData:{carouselTags:{'0':[{username:'other-permitted'}]}}})},'2026-11-20T10:00:00+08:00',{verifiedQuality:q,verifiedPlatformLimits:limits});
assert.equal(remapped.instagramData.carouselTags['1'][0].username,'other-permitted');

assert.deepEqual(body.instagramData.carouselTags['0'],[{username:'ct314069',x:0.88,y:0.88,deleted:false}]);
const withTags=metricoolBody(row,{uuid:'same',template_json:JSON.stringify({media:[row.image_url],instagramData:{carouselTags:{'0':[{username:'other-permitted',x:0.1,y:0.2},{username:'ct314069',x:0.2,y:0.7}]}}})},'2026-11-20T10:00:00+08:00');
assert.equal(withTags.instagramData.carouselTags['0'].length,2);
assert.equal(withTags.instagramData.carouselTags['0'][1].x,0.2);
assert.throws(()=>metricoolBody(row,{template_json:JSON.stringify({media:['https://example.com/old.jpg'],instagramData:{carouselTags:{'0':[{username:'other-permitted'}]}}})},'2026-11-20T10:00:00+08:00'),/媒體映射/);
assert.throws(()=>metricoolBody(row,{template_json:JSON.stringify({instagramData:{carouselTags:{'1':[{username:'other-permitted'}]}}})},'2026-11-20T10:00:00+08:00'),/輪播/);
const noIG=metricoolBody({...row,platforms_json:'["Facebook","Threads"]'},{template_json:JSON.stringify({instagramData:{carouselTags:{'0':[{username:'ct314069'}]}}})},'2026-11-20T10:00:00+08:00');
assert.equal(noIG.instagramData,undefined);assert.equal(noIG.text,row.copy);
const threadOnly=metricoolBody({...row,platforms_json:'["Threads"]',copy:row.copy+'\n\n@ct314069'},null,'2026-11-20T10:00:00+08:00');
assert.equal(threadOnly.text,row.copy+'\n\n@ct314069');
console.log('PASS owner Instagram tagging metadata, preserve authorized existing tags, fail closed on media mismatch, unchanged shared caption');
assert.equal(metricoolConfiguration({}).enabled,false);
let unboundQueries=0;
const unbound={METRICOOL_API_TOKEN:'unit-test-not-a-real-credential',DB:{prepare:sql=>({run:async()=>({}),first:async()=>null,all:async()=>{unboundQueries++;throw Error('Must not discover before existing UUIDs are bound')}})}};
assert.equal((await syncMetricool(unbound,{})).blocked,'METRICOOL_EXISTING_UUID_BOOTSTRAP_REQUIRED');
assert.equal(unboundQueries,0);
const nativeFetch=globalThis.fetch;
async function simulate(link,{gateOK=true,gateThrows=false,now='2026-10-13T12:00:00Z'}={}){
  const writes=[],calls=[];
  const scheduledRow={...row,status:'scheduled'};
  const db={prepare:sql=>{const statement={bind(...args){this.args=args;return this},async first(){if(sql.includes('social_metricool_control'))return{setting_value:'20261013-eight-recovery'};if(sql.includes('FROM social_posts'))return scheduledRow;throw Error(sql)},async all(){if(sql.includes('LEFT JOIN'))return{results:[]};if(sql.includes('SELECT * FROM social_metricool_sync'))return{results:['scheduled','queued','blocked_config','awaiting_work'].includes(link.state)?[link]:[]};throw Error(sql)},async run(){writes.push({sql,args:this.args});return{meta:{changes:1}}}};return statement}};
  globalThis.fetch=async()=>{calls.push(1);throw Error('Free Worker must never call Metricool')};
  try{await syncMetricool({DB:db,METRICOOL_API_TOKEN:'ignored'}, {gateState:async()=>{if(gateThrows)throw Error('temporary lookup failure');return{ok:gateOK,reason:'test invalid review'}},fingerprint:async()=>link.content_fingerprint},new Date(now));return{writes,calls}}finally{globalThis.fetch=nativeFetch}
}
const baseLink={post_id:row.id,metricool_id:1,uuid:'stable-uuid',state:'scheduled',content_fingerprint:'fp',publication_at:'2026-11-06T10:00:00+08:00',attempts:0};
const future=await simulate(baseLink);assert.equal(future.calls.length,0);assert.equal(future.writes.filter(x=>x.sql.startsWith('UPDATE')).length,0);
const elapsed=await simulate(baseLink,{now:'2026-11-07T00:00:00Z'});assert(elapsed.writes.some(x=>x.args?.includes('awaiting_verification')));assert.equal(elapsed.calls.length,0);assert(!elapsed.writes.some(x=>x.sql.includes("SET status='published'")));
const invalid=await simulate(baseLink,{gateOK:false});assert(invalid.writes.some(x=>x.args?.includes('cancel_required')));assert.equal(invalid.calls.length,0);
const queued=await simulate({...baseLink,state:'blocked_config'});assert(queued.writes.some(x=>x.args?.includes('awaiting_work')));
const unknown=await simulate({...baseLink,state:'unknown'});assert.equal(unknown.calls.length,0);assert.equal(unknown.writes.filter(x=>x.sql.startsWith('UPDATE')).length,0);
assert.equal(metricoolConfiguration({METRICOOL_API_TOKEN:'ignored'}).serverApiEnabled,false);
assert.equal(metricoolConfiguration().monthlyPublishedPlatformLimit,20);
console.log('PASS: free plan never calls server API; existing schedules unchanged; elapsed dates await verification, not success; invalid review needs cancellation; unknown writes never retry; AI approval still requires current evidence');
assert.equal(requiresDatedSchedule({...row,title:'元宵，一起把湯圓搓好'}),true);
assert.equal(requiresDatedSchedule(row),false);
const festivalDB={prepare:sql=>({bind(){return this},run:async()=>({}),first:async()=>null,all:async()=>{throw Error('Seasonal post must not reserve an arbitrary weekday')}})};
const festival=await enqueueMetricool({DB:festivalDB},{...row,status:'approved',title:'除夕，替家人留一個位置'},{gateState:async()=>({ok:true}),fingerprint:async()=> 'fp'},new Date('2026-10-14T00:00:00Z'));
assert.equal(festival.ok,false);assert.match(festival.error,/節慶/);
console.log('PASS holiday posts without explicit dates cannot enter ordinary October slots');

assert.equal(metricoolConfiguration().humanReviewRequired,true);
assert.deepEqual(metricoolConfiguration().approvalModes,['AI_QUALITY_THEN_HUMAN_APPROVED']);
assert.equal((await gateState(env,{...row,approved_by:'ai:model',review_note:'AI審核：AI_APPROVED；'})).ok,false);
assert.equal((await gateState(env,{...row,review_note:'AI審核：AI_APPROVED；'})).ok,true);


const duplicatedPost={...row,id:'fresh-approved',status:'approved',
 copy:'仙加味萬華的漢方飲食文化，以每天準備溫熱飲品的生活情境傳達給大家。'};
const archivedSibling={id:'older',copy:duplicatedPost.copy+'  ',image_url:'https://example.com/unrelated.jpg'};
const peers=[archivedSibling],writes=[],externalRows=[];
const duplicateDb={prepare(sql){return{
 bind(){return this},
 async first(){return null},
 async all(){
  if(sql.includes('FROM social_posts WHERE id<>?'))return{results:peers};
  if(sql.includes('SELECT publication_at,state,metricool_id,uuid FROM social_metricool_sync'))return{results:[]};
  if(sql.includes('FROM social_metricool_evidence'))return{results:externalRows};
  throw Error('Unexpected query '+sql);
 },
 async run(){writes.push(sql);return{meta:{changes:1}}}
}}};
const duplicateChecks={gateState:async()=>({ok:true}),fingerprint:async()=> 'new-fingerprint'};
const blockedCopy=await enqueueMetricool({DB:duplicateDb},duplicatedPost,duplicateChecks,new Date('2026-10-14T00:00:00Z'));
assert.equal(blockedCopy.ok,false);assert.match(blockedCopy.error,/重複/);
assert.equal(writes.filter(sql=>sql.includes('INSERT INTO social_metricool_sync')).length,0);
peers[0].copy='內容完全不同的先前貼文';
peers[0].image_url=duplicatedPost.image_url+'?v=earlier';
const blockedImage=await enqueueMetricool({DB:duplicateDb},duplicatedPost,duplicateChecks,new Date('2026-10-14T00:00:00Z'));
assert.equal(blockedImage.ok,false);assert.match(blockedImage.error,/重複/);
assert.equal(writes.filter(sql=>sql.includes('INSERT INTO social_metricool_sync')).length,0);
peers[0].image_url='https://example.com/unrelated.jpg';
const unique=await enqueueMetricool({DB:duplicateDb},duplicatedPost,duplicateChecks,new Date('2026-10-14T00:00:00Z'));
assert.equal(unique.ok,true);assert.equal(unique.queued,true);
assert.equal(unique.externalScheduled,false);
assert.equal(writes.filter(sql=>sql.includes('INSERT INTO social_metricool_sync')).length,1);
const externalReceipt={post_id:'METRICOOL-123',evidence_json:JSON.stringify({source:'Metricool live readback',external_id:123,uuid:'external-uuid',copy:duplicatedPost.copy,media:['https://example.com/external.jpg'],publicationDate:{dateTime:'2026-12-01T12:52:00',timezone:'Asia/Taipei'},providers:['facebook','instagram','threads'].map(network=>({network,status:'PUBLISHED',id:'verified-'+network,publicUrl:'https://example.com/'+network}))})};
externalRows.push(externalReceipt);
const externalBlocked=await enqueueMetricool({DB:duplicateDb},duplicatedPost,duplicateChecks,new Date('2026-10-14T00:00:00Z'));
assert.equal(externalBlocked.code,'external_publication_duplicate');
assert.equal(writes.filter(sql=>sql.includes('INSERT INTO social_metricool_sync')).length,1);
const externalReserve=externalPublishedReservations([externalReceipt,externalReceipt]);
assert.equal(externalReserve.reservations.length,1);
assert.equal(externalReserve.reservations[0].publication_at,'2026-12-01T04:52:00.000Z');
assert.equal(metricoolScheduleCapacity(externalReserve.reservations,'2026-12-04T10:00:00+08:00').usedKnown,3);
assert.equal(externalPublishedReservations([externalReceipt],[{uuid:'external-uuid',metricool_id:123}]).reservations.length,0);
assert.throws(()=>externalPublishedReservations([{...externalReceipt,evidence_json:'{}'}]));
externalRows.length=0;
console.log('PASS changed post-approval sibling copy or image blocks duplicate enqueue; unique still awaits Work; external receipts block duplicates and reserve quota once');

const quotaLinks=Array.from({length:6},(_,i)=>({publication_at:`2026-11-${String(2+i*3).padStart(2,'0')}T10:00:00+08:00`,state:'scheduled'}));
const enough=metricoolScheduleCapacity(quotaLinks.slice(0,5),'2026-11-22T10:00:00+08:00');
assert.equal(enough.ok,true);assert.equal(enough.withCandidate,18);
const full=metricoolScheduleCapacity(quotaLinks,'2026-11-22T10:00:00+08:00');
assert.equal(full.ok,false);assert.equal(full.reason,'local_free_quota_exceeded');assert.equal(full.withCandidate,21);
assert.equal(metricoolScheduleCapacity(quotaLinks,'2026-12-02T10:00:00+08:00').ok,true);
const collision=metricoolScheduleCapacity([{publication_at:'2026-10-26T09:00:00+08:00',state:'scheduled'}],'2026-10-26T10:00:00+08:00');
assert.equal(collision.slotConflict,true);
assert.equal(metricoolScheduleCapacity([{publication_at:'not-a-date',state:'unknown'}],'2026-10-26T10:00:00+08:00').ok,false);
const quotaTests=[];
const quotaDB={prepare(sql){return{
  bind(){return this},first:async()=>null,
  async all(){
   if(sql.includes('FROM social_posts WHERE id<>?'))return{results:[]};
   if(sql.includes('SELECT publication_at,state,metricool_id,uuid FROM social_metricool_sync'))return{results:quotaLinks};
   if(sql.includes('FROM social_metricool_evidence'))return{results:[]};
   throw Error('Unexpected local quota SQL '+sql);
  },async run(){quotaTests.push(sql);return{meta:{changes:1}}}
}}};
const quotaBlocked=await enqueueMetricool({DB:quotaDB},
 {...row,id:'quota-verified',status:'approved',scheduled_at:'2026-11-22T10:00:00+08:00'},
 {gateState:async()=>({ok:true}),fingerprint:async()=> 'safe-fp'},
 new Date('2026-10-23T00:00:00Z'));
assert.equal(quotaBlocked.ok,false);assert.equal(quotaBlocked.code,'local_free_quota_exceeded');
assert.equal(quotaTests.filter(q=>q.includes('INSERT INTO social_metricool_sync')).length,0);
// Expired proposed slots must not strand a human-approved evergreen post when
// the current month is full. Only a new month with local headroom may be queued;
// the external Metricool counter is still mandatory at the Work handoff.
const rollover=await enqueueMetricool({DB:quotaDB},
 {...row,id:'quota-rolling',status:'approved',scheduled_at:null,proposed_scheduled_at:null},
 {gateState:async()=>({ok:true,reviewer_type:'HUMAN',reviewed_at:'2026-11-15T00:00:00Z'}),fingerprint:async()=> 'safe-fp'},
 new Date('2026-11-16T00:00:00Z'));
assert.equal(rollover.ok,true);
assert.equal(rollover.externalScheduled,false);
assert.equal(rollover.scheduledAt,'2026-12-01T02:00:00.000Z');
assert.equal(quotaTests.filter(q=>q.includes('INSERT INTO social_metricool_sync')).length,1);
assert.equal(nextMetricoolSlot(new Date('2026-11-16T00:00:00Z'),
 quotaLinks.map(x=>x.publication_at),{
 canUseSlot:at=>metricoolScheduleCapacity(quotaLinks,at,{postCost:3}).ok
}), '2026-12-01T02:00:00.000Z');
console.log('PASS Metricool: 20 published platform slots maximum, multi-network slots counted, same-day collisions detectable and fail closed; external counter must be verified');

const immediateWrites=[];
const existingScheduled={id:'already-scheduled',status:'scheduled',scheduled_at:'2026-10-26T10:00:00+08:00',platforms_json:'["Facebook"]'};
const alreadyScheduledDB={prepare(sql){return{
 bind(...args){this.args=args;return this},
 async first(){if(sql==='SELECT * FROM social_metricool_sync WHERE post_id=?')return{state:'scheduled',content_fingerprint:'same',metricool_id:9,uuid:'stable-existing'};throw Error('Unexpected lookup '+sql)},
 async run(){immediateWrites.push({sql,args:this.args});return{meta:{changes:1}}}
}}};
const immediate=await metricoolImmediate({DB:alreadyScheduledDB},existingScheduled,
 {gateState:async()=>({ok:true}),fingerprint:async()=> 'same'});
assert.equal(immediate.ok,true);
assert.ok(Number.isFinite(Date.parse(immediate.scheduledAt)));
assert.equal(immediate.externalScheduled,false);
assert.equal(immediateWrites.at(-1).args[1],'already-scheduled');
assert.ok(Number.isFinite(Date.parse(immediateWrites.at(-1).args[0])));
console.log('PASS immediate updates the original externally scheduled UUID with a valid future timestamp, never claims publishing');

// Expired or unreadable approval after external due time never implies a
// canceled post: the same UUID must be reconciled, not sent a second time.
const dueInvalid=await simulate(baseLink,{gateOK:false,now:'2026-11-07T00:00:00Z'});
assert(dueInvalid.writes.some(x=>x.args?.includes('awaiting_verification')));
assert(!dueInvalid.writes.some(x=>x.args?.includes('cancel_required')));
const dueUnreadable=await simulate(baseLink,{gateThrows:true,now:'2026-11-07T00:00:00Z'});
assert(dueUnreadable.writes.some(x=>x.args?.includes('awaiting_verification')));
const futureUnreadable=await simulate(baseLink,{gateThrows:true});
assert.equal(futureUnreadable.writes.filter(x=>x.sql.startsWith('UPDATE')).length,0);
assert.equal(aiScheduleFresh({},'2026-11-16T12:00:00Z','2026-11-17T02:00:00Z',{reviewerType:'AI_DELEGATED'}).ok,true);
assert.equal(aiScheduleFresh({},'2026-11-13T12:00:00Z','2026-11-17T02:00:00Z',{reviewerType:'AI_DELEGATED'}).ok,false);
console.log('PASS: preserve external UUIDs on transient failure; due results reconcile before review checks; delegated quality freshness is mandatory');

// A remote draft proven non-publishing is excluded from local quota, while
// the old UUID remains owned and cannot be reused by enqueue or immediate.
{
 const archived={publication_at:'2026-11-22T10:00:00+08:00',state:'archived_draft'};
 const capacity=metricoolScheduleCapacity([...quotaLinks.slice(0,5),archived],archived.publication_at);
 assert.equal(capacity.ok,true);assert.equal(capacity.usedKnown,15);assert.equal(capacity.slotConflict,false);
 const activeHold=metricoolScheduleCapacity([...quotaLinks.slice(0,5),{...archived,state:'cancel_required'}],archived.publication_at);
 assert.equal(activeHold.ok,false);assert.equal(activeHold.slotConflict,true);
 let writes=0;
 const db={prepare(sql){return{bind(){return this},async first(){return{state:'archived_draft',uuid:'stable-archived',metricool_id:123}},async run(){if(sql.startsWith('INSERT'))writes++;return{meta:{changes:0}}},async all(){throw Error('Archived draft must not enter queue')}}}};
 const held=await enqueueMetricool({DB:db},row,{gateState:async()=>({ok:true}),fingerprint:async()=> 'fp'},new Date('2026-11-01T00:00:00Z'));
 assert.equal(held.ok,false);assert.match(held.error,/封存/);assert.equal(writes,0);
}

// Actual SQLite verifies that a concurrent external reconciliation cannot
// be overwritten by a stale enqueue, even if the older gate was valid.
{
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(':memory:');
 const initial={state:'pending_review',uuid:'kept-uuid',metricool_id:42,content_fingerprint:'fp',publication_at:'2026-12-04T10:00:00+08:00',updated_at:'2026-11-30 00:00:00'};
 const candidate={...row,id:'cas-test',proposed_scheduled_at:initial.publication_at};
 const instant=new Date('2026-11-30T00:00:00Z');
 db.exec("CREATE TABLE social_metricool_sync(post_id TEXT PRIMARY KEY,uuid TEXT UNIQUE,metricool_id INTEGER,publication_at TEXT,content_fingerprint TEXT NOT NULL,state TEXT NOT NULL,attempts INTEGER DEFAULT 0,last_error TEXT DEFAULT '',updated_at TEXT DEFAULT CURRENT_TIMESTAMP,lease_until TEXT)");
 const restore=()=>{db.exec("DELETE FROM social_metricool_sync");db.prepare("INSERT INTO social_metricool_sync(post_id,uuid,metricool_id,publication_at,content_fingerprint,state,updated_at) VALUES(?,?,?,?,?,?,?)").run(candidate.id,initial.uuid,initial.metricool_id,initial.publication_at,initial.content_fingerprint,initial.state,initial.updated_at)};
 let race='none';
 const DB={prepare(sql){return{bind(...args){return{first:async()=>db.prepare(sql).get(...args),all:async()=>({results:[]}),run:async()=>{
   if(race==='published')db.prepare("UPDATE social_metricool_sync SET state='published' WHERE post_id=?").run(candidate.id);
   if(race==='lease')db.prepare("UPDATE social_metricool_sync SET lease_until='2026-12-01T00:00:00Z' WHERE post_id=?").run(candidate.id);
   const r=db.prepare(sql).run(...args);return{meta:{changes:r.changes}};
 }}},all:async()=>({results:[]}),run:async()=>({meta:{changes:0}})}}};
 const checks={gateState:async()=>({ok:true,reviewer_type:'HUMAN'}),fingerprint:async()=> 'fp'};
 try{
  restore();race='published';const held=await enqueueMetricool({DB},candidate,checks,instant);assert.equal(held.code,'mapping_changed_or_leased');assert.equal(db.prepare("SELECT state FROM social_metricool_sync").get().state,'published');
  restore();race='lease';assert.equal((await enqueueMetricool({DB},candidate,checks,instant)).ok,false);
  restore();race='none';assert.equal((await enqueueMetricool({DB},candidate,checks,instant)).ok,true);assert.equal(db.prepare("SELECT uuid FROM social_metricool_sync").get().uuid,'kept-uuid');
 }finally{db.close()}
}
