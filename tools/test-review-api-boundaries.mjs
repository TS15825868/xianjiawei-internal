import fs from 'node:fs';
import assert from 'node:assert/strict';

// Execute the production gate with isolated auth, storage and publisher adapters.
// No credentials, production database or external network are used.
let source=fs.readFileSync(new URL('../src/publishing-review-gate-entry.js',import.meta.url),'utf8');
source=source.replace("'./product-equality-policy.js'",JSON.stringify(new URL('../src/product-equality-policy.js',import.meta.url).href));
source=source.replace("'./public-service-claim-policy.js'",JSON.stringify(new URL('../src/public-service-claim-policy.js',import.meta.url).href));
source=source.replace("'./ai-quality-flow.js'",JSON.stringify(new URL('../src/ai-quality-flow.js',import.meta.url).href));
source=source.replace("import {recordAiDeferral} from './ai-review-deferral.js';",'const recordAiDeferral=()=>{throw Error("unexpected defer write")};');
source=source.replace("import {assessAutopublishCandidate} from './ai-autopublish-policy.js';",'const assessAutopublishCandidate=()=>({ok:false,reasons:["Isolated test"]});');
assert.match(source,/const fullAudit=await auditOne\(env,row,/);
assert.ok(source.indexOf('const fullAudit=await auditOne(env,row,')<source.indexOf('const result=await recordAiReview(env,row,'),
  'AI approval must run full official content audit before writing any AI approval');
assert.match(source,/AI品質審核不能代替使用者人工核准/, 'AI review can never authorize publication without a HUMAN gate');
assert.match(source,/reviewer_type:'HUMAN'/, 'Only a verified HUMAN review gate may authorize publication');
assert.match(source,/auto_schedule:false,queued_for_work:/,
  'Local Work queue must never claim a remote scheduled publication');
source=source.replace("import app from './flexible-publish-entry.js';",`const app={fetch:async request=>new URL(request.url).pathname==='/api/me'?Response.json({email:'reviewer@example.com',role:globalThis.__reviewTest.role??'owner'}):(globalThis.__reviewTest.forwarded++,Response.json({ok:true}))};`);
source=source.replace("import {enqueueMetricool,metricoolOwns,metricoolImmediate} from './metricool-sync.js';",'const enqueueMetricool=async(...args)=>{globalThis.__reviewTest.lastEnqueue=args;return {ok:true,externalScheduled:false}},metricoolOwns=async()=>Boolean(globalThis.__reviewTest.externalLink),metricoolImmediate=async()=>{throw Error("unexpected publish")};');
source=source.replace("import {imageHash,recordAiReview,aiGate,ensureAiSchema} from './ai-quality-review.js';",'const imageHash=()=>"isolated",recordAiReview=()=>{throw Error("unexpected AI write")},aiGate=async()=>({ok:false,reason:"No AI evidence in isolated tests"});');
source=source.replace("import { publishedPlatformReceiptHold } from './external-published-receipt-holds.js';",'const publishedPlatformReceiptHold=(row)=>null; // isolated: external receipts exercised separately');
const {default:gate,REQUIRED_CHECKS,fingerprint,invalidateEditedPost,productMatchErrors,gateState}=await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
// A knowledge-card format is part of its reviewed version. Legacy posts must
// retain their previous fingerprint when the optional field is absent.
const legacyMaterial={title:'仙加味茶飲',headline:'泡茶準備',copy:'日常茶飲',category:'knowledge',image_url:'https://example.invalid/tea.webp'};
const legacyHash=await fingerprint(legacyMaterial);
assert.equal(await fingerprint({...legacyMaterial,knowledge_format:null}),legacyHash);
assert.notEqual(await fingerprint({...legacyMaterial,knowledge_format:'food_faq'}),legacyHash);
assert.notEqual(await fingerprint({...legacyMaterial,knowledge_format:'ingredient_guide'}),await fingerprint({...legacyMaterial,knowledge_format:'food_faq'}));
console.log('PASS knowledge-card format is version-bound without changing legacy fingerprints');
const videoMaterial={...legacyMaterial,video_url:'https://example.test/review.mp4',video_sha256:'a'.repeat(64),cover_sha256:'b'.repeat(64)};
const videoHash=await fingerprint(videoMaterial);
assert.notEqual(videoHash,legacyHash);
for(const change of [{video_url:'https://example.test/replacement.mp4'},{video_sha256:'c'.repeat(64)},{image_url:'https://example.test/cover.jpg'},{cover_sha256:'d'.repeat(64)}]){
  assert.notEqual(await fingerprint({...videoMaterial,...change}),videoHash);
}
assert.notEqual(await fingerprint({...legacyMaterial,media_url:'https://example.test/review.mp4'}),legacyHash);
console.log('PASS video and cover changes invalidate the prior fingerprint');


const state={forwarded:0,writes:[],externalLink:null,casFail:false,row:{id:'ISOLATED',title:'萬華日常',headline:'店裡的一天',copy:'分享今天的生活',category:'品牌',status:'draft',image_url:'https://example.invalid/unique.png',image_alt:'萬華店裡的一天',image_width:1200,image_height:1200,image_quality_status:'ok'},review:null};
globalThis.__reviewTest=state;
const env={DB:{
  exec:async()=>({}),
  prepare(sql){return{
    args:[],bind(...args){this.args=args;return this},
    async first(){if(sql.includes('FROM social_publish_deliveries'))return state.deliveryHold||null;if(sql.includes('FROM social_metricool_sync'))return state.externalLink;return sql.includes('social_post_review_gates')?state.review:state.row},
    async all(){return{results:[]}},
    async run(){
      state.writes.push(sql);
      if(state.casFail&&sql.startsWith('UPDATE social_posts'))return {meta:{changes:0}};
      if(sql.startsWith('UPDATE social_posts')&&sql.includes("status='draft'"))state.row={...state.row,status:'draft',approved_by:null,scheduled_at:null,image_approved:0};
      if(sql.includes("status='pending_review'"))state.row={...state.row,status:'pending_review',approved_by:null,scheduled_at:null,image_approved:0};
      return{meta:{changes:1}};
    }
  }}
}};
async function post(path,body={}){return gate.fetch(new Request(`https://isolated.invalid/api/posts/ISOLATED/${path}`,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}),env,{})}

const readinessBefore=state.writes.length;
const readinessResponse=await gate.fetch(
  new Request('https://isolated.invalid/api/posts/ISOLATED/autopublish-readiness'),
  env,{});
assert.equal(readinessResponse.status,200);
const readiness=await readinessResponse.json();
assert.equal(readiness.review_gate_passed,false);
assert.equal(readiness.auto_publish_enabled,false);
assert.equal(readiness.auto_schedule_enabled,false);
assert.equal(readiness.external_quota_verified,false);
assert.equal(readiness.external_platform_verified,false);
assert.equal(readiness.external_delivery_dedup_verified,false);
assert.ok(readiness.review_blocker);
assert.equal(state.writes.length,readinessBefore,'Readiness must not approve a draft or write posts');

for(const [path,body] of [['status',{status:'approved'}],['status',{status:'scheduled',scheduled_at:'2026-10-27T02:00:00Z'}],['publish-now',{}]]){assert.equal((await post(path,body)).status,409)}
state.row.status='pending_review';
assert.equal((await post('status',{status:'approved',review_checklist:{},copy_image_match:true})).status,409);
assert.equal(state.forwarded,0);assert.equal(state.writes.length,0);
state.row={...state.row,status:'approved',approved_by:'reviewer@example.com',approved_at:new Date().toISOString(),scheduled_at:'2026-10-27T02:00:00Z'};
state.review={content_fingerprint:await fingerprint(state.row),checklist_json:JSON.stringify(Object.fromEntries(REQUIRED_CHECKS.map(key=>[key,true]))),copy_image_match:1,reviewed_by:'reviewer@example.com',reviewed_at:new Date().toISOString()};
// The outer review gate must enforce the SAME write roles as the underlying
// Worker BEFORE saving/clearing approval or entering the Metricool handoff.
// Use a fully reviewed fixture so that an unrelated quality failure cannot
// disguise a missing role check. No real API, account or production data.
{
  const validRow={...state.row};
  const validReview={...state.review};
  const checklist=Object.fromEntries(REQUIRED_CHECKS.map(k=>[k,true]));
  const initialWrites=state.writes.length,initialForwarded=state.forwarded;
  for(const role of ['viewer','sales','warehouse','accounting','unknown','']){
    state.role=role;
    state.row={...validRow,status:'pending_review',approved_by:null,approved_at:null,scheduled_at:null};
    assert.equal((await post('status',{status:'approved',review_checklist:checklist,copy_image_match:true})).status,403,'unauthorized approval: '+role);
    state.row={...validRow};
    state.review={...validReview};
    for(const externalLink of [null,{metricool_id:99,state:'scheduled'}]){
      state.externalLink=externalLink;
      assert.equal((await post('publish-now')).status,403,'unauthorized immediate publication: '+role);
      assert.equal((await post('status',{status:'scheduled',scheduled_at:'2026-10-27T02:00:00Z'})).status,403);
      assert.equal((await post('status',{status:'draft'})).status,403);
      for(const method of ['PUT','PATCH']){
        const response=await gate.fetch(new Request('https://isolated.invalid/api/posts/ISOLATED',{method,headers:{'content-type':'application/json'},body:JSON.stringify({copy:'unauthorized edit'})}),env,{});
        assert.equal(response.status,403);
      }
    }
    assert.equal(state.writes.length,initialWrites,'denial must precede review writes: '+role);
    assert.equal(state.forwarded,initialForwarded,'denial must precede downstream publisher: '+role);
  }
  delete state.role;
  state.row=validRow;
  state.review=validReview;
  state.externalLink=null;
  assert.equal((await gateState(env,state.row)).ok,true,'authorized reviewed fixture remains valid');
}
console.log('PASS low-privilege roles cannot approve, schedule, edit or queue immediate publication, including Metricool-linked posts');

// User-facing status endpoint must route a local reservation through the
// atomic reschedule helper, never the older post-only status write.
{
  const before=state.forwarded;
  const date='2099-01-05T02:00:00Z';
  state.externalLink={metricool_id:null,state:'awaiting_work'};
  delete state.lastEnqueue;
  const response=await post('status',{status:'scheduled',scheduled_at:date});
  assert.equal(response.status,200);
  assert.equal((await response.json()).externalScheduled,false);
  assert.equal(state.forwarded,before);
  assert.equal(state.lastEnqueue[1].id,state.row.id);
  assert.equal(state.lastEnqueue[4].scheduleAt,date);
  assert.equal(state.lastEnqueue[4].actorEmail,'reviewer@example.com');
  delete state.lastEnqueue;
  state.externalLink={metricool_id:99,state:'scheduled'};
  assert.equal((await post('status',{status:'scheduled',scheduled_at:date})).status,409);
  assert.equal(state.lastEnqueue,undefined);
  assert.equal(state.forwarded,before);
  state.externalLink=null;
}
console.log('PASS local status scheduling routes atomically; remote schedule stays blocked');

// Explicitly rejected or needs_rework images must not pass 16-point
// approval, scheduled publishing or immediate publish through API bypasses.
const approvedSnapshot={...state.row};
const reviewSnapshot={...state.review};
for(const quality of ['needs_rework','needs_regeneration','rejected','low','missing']){
  state.row={...approvedSnapshot,image_quality_status:quality,status:'pending_review'};
  const n=state.writes.length,forwarded=state.forwarded;
  assert.ok(productMatchErrors(state.row).some(x=>/待重製|不合格/.test(x)),
    quality+' must fail backend product/media review');
  assert.equal((await post('status',{status:'approved',
    review_checklist:Object.fromEntries(REQUIRED_CHECKS.map(k=>[k,true])),
    copy_image_match:true})).status,409,'Fail approval for '+quality);
  state.row.status='approved';
  state.review={...reviewSnapshot,content_fingerprint:await fingerprint(state.row)};
  assert.equal((await gateState(env,state.row)).ok,false,
    quality+' must fail scheduled-publish gate even with a matching old review fingerprint');
  assert.equal((await post('status',{status:'scheduled',
    scheduled_at:'2026-10-27T02:00:00Z'})).status,409);
  assert.equal((await post('publish-now')).status,409,'No external publish for '+quality);
  assert.equal(state.writes.length,n,'Blocked requests must not mutate D1');
  assert.equal(state.forwarded,forwarded,'Blocked requests must not reach publisher');
}
state.row=approvedSnapshot;
state.review=reviewSnapshot;
const oldHumanApproval=state.row.approved_by;
state.row.approved_by='ai:unverified';
assert.equal((await gateState(env,state.row)).ok,false,'AI label alone cannot bypass missing evidence');
assert.equal((await post('publish-now')).status,409,'AI label without verified proof cannot publish');
state.row.approved_by=oldHumanApproval;
state.row.review_note='AI審核：AI_APPROVED；';
assert.equal((await gateState(env,state.row)).ok,true,
  'A legacy AI note must not block a separately verified HUMAN approval');
state.row.review_note='';



// Worker must preserve a blocked image status across a text-only edit,
// and only re-evaluate the quality metric when the actual media URL changes.
const workerSource=fs.readFileSync(new URL('../src/worker.js',import.meta.url),'utf8');
assert.match(workerSource,/imageUrl===clean\(before\.image_url\)/);
assert.match(workerSource,/imageNeedsRework\(before\.image_quality_status\)/);
assert.match(workerSource,/if\(imageNeedsRework\(before\.image_quality_status\)\)/);
assert.match(workerSource,/if\(imageNeedsRework\(post\.image_quality_status\)\)/);
const uiSource=fs.readFileSync(new URL('../assets/js/publishing-app-v2.js',import.meta.url),'utf8');
assert.match(uiSource,/needs_rework.*needs_regeneration.*rejected.*low.*missing/);
console.log('PASS rejected images cannot be approved, scheduled or published; text-only edits retain needs_rework');

// Immediate publishing must not depend on the future fixed schedule slot.
assert.equal((await post('publish-now')).status,200);assert.equal(state.forwarded,1);
state.row.copy='內容已修改';assert.equal((await post('publish-now')).status,409);assert.equal(state.forwarded,1);
// Every linked external slot, including a completed post, requires reconciliation.
for(const externalState of ['scheduled','awaiting_verification','unknown','published']){
  state.externalLink={metricool_id:399616481,state:externalState};
  const writes=state.writes.length;
  assert.equal((await post('regeneration-start',{mode:'image'})).status,409);
  assert.equal((await post('regeneration-ready',{mode:'image'})).status,409);
  assert.equal(state.writes.length,writes);
}
state.externalLink=null;
for(const receipt of [{platform:'Facebook',status:'published'},{platform:'Instagram',status:'sending'},{platform:'Threads',status:'retry'}]){
 state.deliveryHold=receipt;
 const previousStatus=state.row.status;
 const writes=state.writes.length;
 for(const path of ['regeneration-start','regeneration-ready']){
  // Each endpoint must be tested in a state it would otherwise accept.
  state.row.status=path==='regeneration-start'?'approved':'draft';
  const denied=await post(path,{mode:'image'});
  assert.equal(denied.status,409);
  assert.equal((await denied.json()).requires_platform_reconciliation,true);
 }
 assert.equal(state.writes.length,writes);
 state.row.status=previousStatus;
}
state.deliveryHold=null;
state.row.published_at='2026-10-21T01:00:00.000Z';
const publishedWrites=state.writes.length;
assert.equal((await post('regeneration-start',{mode:'image'})).status,409);
assert.equal((await post('regeneration-ready',{mode:'image'})).status,409);
assert.equal(state.writes.length,publishedWrites);
state.row.published_at=null;
state.casFail=true;
const beforeCas=state.writes.length;
assert.equal((await post('regeneration-start',{mode:'image'})).status,409);
assert.equal(state.row.status,'approved');
assert.equal(state.writes.length,beforeCas+1);
assert.match(state.writes.at(-1),/published_at IS NULL/);
assert.match(state.writes.at(-1),/updated_at IS \?/);
assert.match(state.writes.at(-1),/NOT EXISTS\(SELECT 1 FROM social_publish_deliveries/);
assert.match(state.writes.at(-1),/NOT EXISTS\(SELECT 1 FROM social_metricool_sync/);
state.casFail=false;
assert.equal((await post('regeneration-start',{mode:'image'})).status,200);assert.equal(state.row.status,'draft');assert.equal(state.row.approved_by,null);assert.equal(state.row.scheduled_at,null);
// A new image has not been uploaded yet: the old URL is still present,
// but an explicit rework flag means regeneration is NOT finished.
for(const quality of ['needs_rework','needs_regeneration','rejected','low','missing']){
  state.row.image_quality_status=quality;
  const writesBefore=state.writes.length, forwardedBefore=state.forwarded;
  for(const body of [{mode:'image'},{mode:'all'},{mode:'copy'},{mode:''},{}, {mode:'invalid'}]){
    const denied=await post('regeneration-ready',body);
    assert.equal(denied.status,409,'Unresolved '+quality+' image must be blocked regardless of untrusted mode: '+JSON.stringify(body));
    assert.equal(state.row.status,'draft','Keep rework in draft');
    assert.equal(state.writes.length,writesBefore,'No D1 write after failed rework readiness');
    assert.equal(state.forwarded,forwardedBefore,'No platform publishing after failed rework');
  }
}
// New image quality has been re-checked after an actual replacement.
state.row.image_quality_status='clear'; // Mock a replacement upload and fresh quality check.
assert.equal((await post('regeneration-ready',{mode:'image'})).status,200);assert.equal(state.row.status,'pending_review');assert.equal(state.row.image_approved,0);
console.log('PASS regeneration-ready refuses unchanged rejected images; new quality checked image returns to human review');
state.row.status='scheduled';
assert.equal((await post('regeneration-ready',{mode:'image'})).status,409);

async function editPost(method='PUT'){return gate.fetch(new Request('https://isolated.invalid/api/posts/ISOLATED',{method,headers:{'content-type':'application/json'},body:JSON.stringify({copy:'isolated safe edit'})}),env,{})}
for(const historicalStatus of ['published','archived','manual_required']){
 state.row={...state.row,status:historicalStatus,published_at:historicalStatus==='published'?'2026-10-20T08:00:00Z':null};
 const count=state.writes.length,forwarded=state.forwarded;
 for(const method of ['PUT','PATCH'])assert.equal((await editPost(method)).status,409);
 assert.equal(state.writes.length,count);
 assert.equal(state.forwarded,forwarded);
}
state.row={...state.row,status:'draft',published_at:'2026-10-20T08:00:00Z'};
const historicWrites=state.writes.length;
assert.equal((await post('status',{status:'pending_review'})).status,409);
assert.equal((await post('status',{status:'draft'})).status,409);
assert.equal((await editPost()).status,409);
assert.equal(state.writes.length,historicWrites);
state.row={...state.row,status:'pending_review',published_at:'2026-10-20T08:00:00Z'};
assert.equal((await post('status',{status:'approved',review_checklist:Object.fromEntries(REQUIRED_CHECKS.map(k=>[k,true])),copy_image_match:true})).status,409);
assert.equal(state.writes.length,historicWrites);
state.row={...state.row,status:'draft',published_at:null};
state.externalLink={metricool_id:99,state:'scheduled'};
assert.equal((await post('status',{status:'pending_review'})).status,409);
state.externalLink=null;
state.casFail=true;
assert.equal((await post('status',{status:'pending_review'})).status,409);
assert.equal(state.row.status,'draft');
state.casFail=false;
assert.equal((await post('status',{status:'pending_review'})).status,200);
assert.equal(state.row.status,'pending_review');
console.log('PASS historical publish guard rejects status/edit/reapproval; live draft submission is CAS-verified');

// The post-edit handler must only delete a matching old review gate, never
// reset a post that may have been approved or published after the edit.
const preceding={...state.row,status:'approved',approved_by:'reviewer@example.com',copy:'Earlier approved copy'};
state.row={...state.row,status:'published',published_at:'2026-10-24T09:00:00Z',copy:'Published concurrently'};
const writesBeforeInvalidation=state.writes.length;
await invalidateEditedPost(env,state.row.id,preceding);
assert.equal(state.writes.length,writesBeforeInvalidation+1);
const invalidateSql=state.writes.at(-1);
assert.match(invalidateSql,/^DELETE FROM social_post_review_gates/);
assert.match(invalidateSql,/content_fingerprint=\\?/);
assert.match(invalidateSql,/status='draft' AND approved_by IS NULL AND published_at IS NULL/);
assert.equal(state.row.status,'published');
const blockedInvalidation=state.writes.length;
await invalidateEditedPost(env,state.row.id,state.row);
assert.equal(state.writes.length,blockedInvalidation);
delete globalThis.__reviewTest;
console.log('PASS production API gate in isolation: direct draft approval, missing human checklist, unreviewed scheduling/publishing and stale fingerprints blocked; reviewed immediate publish bypasses future schedule; regeneration returns pending; no production/network writes');

// Partial platform publication is irreversible history, not an editable draft.
let flexibleSource=fs.readFileSync(new URL('../src/flexible-publish-entry.js',import.meta.url),'utf8');
flexibleSource=flexibleSource.replace("import app from './authority-entry.js';",
  "const app={fetch:async()=>Response.json({email:'reviewer@example.com',role:'owner'})};");
flexibleSource=flexibleSource.replace("import { publishPostById, publisherConfiguration } from './social-publisher.js';",
  "const publishPostById=async()=>{throw Error('No external sends in test')};const publisherConfiguration=()=>({platforms:{}});");
flexibleSource=flexibleSource.replace("import { validatePostPayload } from './product-authority.js';",
  "const validatePostPayload=()=>[];");
const manualStart=flexibleSource.indexOf('async function changeManualRequiredStatus(');
const manualEnd=flexibleSource.indexOf('async function flexiblePublishNow(',manualStart);
assert.ok(manualStart>=0&&manualEnd>manualStart);
assert.doesNotMatch(flexibleSource.slice(manualStart,manualEnd),/SET status='published'|UPDATE social_posts SET status='published'/,
  'A manual handoff must never manufacture a published status without official remote proof');
assert.match(flexibleSource.slice(manualStart,manualEnd),/if\(next==='published'\)return json\(\{error:/);
assert.doesNotMatch(flexibleSource,/async function completeManualDeliveries\(/);
const {changeManualRequiredStatus}=await import('data:text/javascript;base64,'+Buffer.from(flexibleSource).toString('base64'));

async function manualDraftScenario({publishedAt=null,receiptStatus='manual_required',receiptAt=null,remoteId='',attemptCount=0,lastAttempt=null,nextStatus='draft'}={}){
 let row={id:'TEST-PARTIAL',status:'manual_required',published_at:publishedAt,approved_by:'reviewer@example.com',image_approved:1};
 const deliveries=[{platform:'facebook',status:receiptStatus,published_at:receiptAt,remote_id:remoteId,
  attempt_count:attemptCount,last_attempt_at:lastAttempt}];
 const writes=[],db={prepare(sql){
  return {bind(){return this},async first(){return row},async all(){return{results:deliveries}},
    async run(){
      writes.push(sql);
      if(sql.includes("UPDATE social_posts SET")){
        assert.match(sql,/AND status='manual_required'/);
        assert.match(sql,/published_at IS NULL AND NOT EXISTS/);
        assert.match(sql,/d.status IN \('sending','retry','published'\)/);
        if(row.published_at||deliveries.some(d=>['sending','retry','published'].includes(d.status)||
          d.published_at||d.remote_id||d.attempt_count>0||d.last_attempt_at))
          return{success:true,meta:{changes:0}};
        row={...row,status:'draft',approved_by:null,image_approved:0};
      }
      return{success:true,meta:{changes:1}};
    }
  };
 }};
 const request=new Request('https://isolated.invalid/api/posts/TEST-PARTIAL/status',
   {method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({status:nextStatus})});
 const response=await changeManualRequiredStatus(request,{DB:db},{},row.id);
 return {response,row,writes};
}
for(const fixture of [
 {receiptStatus:'published',remoteId:'existing-remote'},
 {receiptStatus:'manual_required',receiptAt:'2026-10-23T09:00:00Z'},
 {receiptStatus:'manual_required',remoteId:'existing-remote'},
 {receiptStatus:'sending'},
 {receiptStatus:'retry'},
 {receiptStatus:'manual_required',attemptCount:1},
 {receiptStatus:'manual_required',lastAttempt:'2026-10-23T09:00:00Z'},
 {publishedAt:'2026-10-23T09:00:00Z'}
]){
 const outcome=await manualDraftScenario(fixture);
 assert.equal(outcome.response.status,409);
 assert.equal(outcome.row.status,'manual_required');
 assert.equal(outcome.writes.length,0,'Failed duplicate-replay guard must not mutate records');
}
const safeManual=await manualDraftScenario();
assert.equal(safeManual.response.status,200);
assert.equal(safeManual.row.status,'draft');
assert.ok(safeManual.writes.some(sql=>sql.includes('NOT EXISTS')));
const rejectedPublished=await manualDraftScenario({nextStatus:'published'});
assert.equal(rejectedPublished.response.status,409);
assert.equal(rejectedPublished.row.status,'manual_required');
assert.equal(rejectedPublished.writes.length,0,'Published requires official remote proof, not a status button');
console.log('PASS partial publication remains immutable, direct fake-published status rejected, unposted handoff may return to draft');

for(const [name,id] of [['龜鹿膠','guilu-jiao'],['龜鹿湯塊','guilu-tangkuai']]){
 const errors=productMatchErrors({...state.row,
   title:'仙加味 '+name,
   copy:'在家常料理桌介紹仙加味'+name+'的包裝與飲食文化。',
   image_alt:'仙加味'+name+'的實物大小示意，待正式圖片覆核',
   image_url:'https://example.invalid/'+id+'.jpg'
 });
 assert.equal(errors.some(message=>/已退出公開產品清單|禁止新貼文/.test(message)),false,
   name+' is an active official product; keep image and content review separate');
}
console.log('PASS active 龜鹿膠／龜鹿湯塊 names do not fail an obsolete retirement guard');
