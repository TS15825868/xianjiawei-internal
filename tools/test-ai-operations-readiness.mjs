import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aiOperationsReadiness,isD1ReadQuotaExhausted,nextD1FreeResetUtc} from '../src/ai-operations-readiness.js';
const request=new Request('https://internal.example/api/ai-ops/readiness');
const owner=async()=>({role:'owner',active:1});
const fakeDB=(data=[{status:'pending_review',total:7},{status:'published',total:9}],line=[],meta=[])=>({prepare(sql){
 if(sql==='SELECT status,COUNT(*) AS total FROM social_posts GROUP BY status')
  return {all:async()=>({results:data})};
 if(sql==='SELECT handling_status,COUNT(*) AS total FROM xjw_line_receipt_inbox GROUP BY handling_status')
  return {all:async()=>({results:line})};
 if(sql==='SELECT platform,COUNT(*) AS total FROM xjw_webhook_receipts GROUP BY platform')
  return {all:async()=>({results:meta})};
 throw Error('unexpected query');
}});
test('public requests, wrong methods and non-staff roles are denied before D1',async()=>{
 const noDb={DB:{prepare:()=>assert.fail('D1 must not be queried')}};
 assert.equal((await aiOperationsReadiness(request,noDb,{})).status,503);
 assert.equal((await aiOperationsReadiness(request,noDb,{authenticate:async()=>{throw Error('denied')}})).status,401);
 for(const role of ['viewer','warehouse','accounting'])
   assert.equal((await aiOperationsReadiness(request,noDb,{authenticate:async()=>({role,active:1})})).status,403);
 assert.equal((await aiOperationsReadiness(new Request(request.url,{method:'POST'}),noDb,{authenticate:owner})).status,405);
});
test('reads only post status totals without spending neurons or sending any reply',async()=>{
 const env={DB:fakeDB(),AI:{run:()=>assert.fail('No AI calls are allowed')},XJW_AI_FREE_ACCOUNT_CONFIRMED:'false',XJW_SOCIAL_AI_DRAFT_ENABLED:'false'};
 const r=await aiOperationsReadiness(request,env,{authenticate:owner}),d=await r.json();
 assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
 assert.equal(d.ok,true);assert.equal(d.data.postStatusCounts.pending_review,7);assert.equal(d.data.postStatusCounts.published,9);
 assert.equal(d.modelCalls,0);assert.equal(d.writes,0);assert.equal(d.customerSend,false);
 assert.equal(d.capabilities.generativeDraft,'disabled_or_free_account_unconfirmed');
 assert.equal(d.capabilities.postReview,'human_or_verified_low_risk_ai_approval');
 assert.equal(d.capabilities.lowRiskAiApproval.supported,true);
 assert.equal(d.capabilities.lowRiskAiApproval.highRiskNeedsHuman,true);
 assert.equal(d.capabilities.pendingPostAutoApproval,false);
 assert.equal(d.capabilities.metricool,'external_queue_requires_live_review');
 assert.equal(d.capabilities.metaCommentAutoReply,'external_e2e_and_platform_control_unverified');
 assert.equal(d.allAutonomous,false);
});
test('AI binding plus private flags means configured, not falsely E2E or free quota verified',async()=>{
 const env={DB:fakeDB([]),AI:{run:()=>assert.fail('Read-only status cannot invoke inference')},XJW_AI_FREE_ACCOUNT_CONFIRMED:'true',XJW_SOCIAL_AI_DRAFT_ENABLED:'true'};
 const d=await (await aiOperationsReadiness(request,env,{authenticate:owner})).json();
 assert.equal(d.capabilities.generativeDraft,'configured_not_live_inference_verified');
 assert.equal(d.limits.freePlanVerifiedByThisEndpoint,false);
 assert.equal(d.safeguards.actualCustomerSendNotVerified,true);
});
test('D1 errors and missing binding fail closed',async()=>{
 assert.equal((await aiOperationsReadiness(request,{}, {authenticate:owner})).status,503);
 const bad={DB:{prepare:()=>({all:async()=>{throw Error('hidden secret');}})}};
 const r=await aiOperationsReadiness(request,bad,{authenticate:owner});
 assert.equal(r.status,503);const payload=await r.text();assert.equal(JSON.parse(payload).code,'d1_status_unavailable');
 assert.ok(!payload.includes('hidden secret'));
});
test('unknown post states ignored; no customer text or DB fields leak',async()=>{
 const env={DB:fakeDB([{status:'unknown_state',total:999},{status:'draft',total:2,secret:'private'}])};
 const d=await (await aiOperationsReadiness(request,env,{authenticate:owner})).json();
 assert.equal(d.data.postStatusCounts.draft,2);
 assert.equal(d.data.postStatusCounts.unknown_state,undefined);
 assert.ok(!JSON.stringify(d).includes('private'));
});

test('staff-only LINE standby data exposes counts, never raw customer messages',async()=>{
 const DB=fakeDB([],[{handling_status:'unhandled',total:3,customer:'private line token'},
  {handling_status:'handled',total:2}]);
 const r=await aiOperationsReadiness(request,{DB},{authenticate:owner}),d=await r.json();
 assert.equal(r.status,200);
 assert.equal(d.data.lineReceiptInbox.schema,'available');
 assert.equal(d.data.lineReceiptInbox.total,5);
 assert.equal(d.data.lineReceiptInbox.unhandled,3);
 assert.equal(d.data.lineReceiptInbox.liveWebhookVerified,false);
 assert.equal(d.data.lineReceiptInbox.canReply,false);
 assert.ok(!JSON.stringify(d).includes('private line token'));
 assert.equal(d.customerSend,false);
});
test('LINE inbox missing or read error is an unavailable table, never falsely live',async()=>{
 const db={prepare(sql){
  if(sql.includes('FROM social_posts '))return{all:async()=>({results:[]})};
  return {all:async()=>{throw Error('no such table: xjw_line_receipt_inbox')}};
 }};
 const d=await (await aiOperationsReadiness(request,{DB:db},{authenticate:owner})).json();
 assert.equal(d.ok,true);
 assert.equal(d.data.lineReceiptInbox.schema,'unavailable');
 assert.equal(d.data.lineReceiptInbox.liveWebhookVerified,false);
 assert.equal(d.data.lineReceiptInbox.total,0);
});
test('invalid LINE counts fail closed and do not leak foreign content',async()=>{
 const db=fakeDB([],[{handling_status:'unhandled',total:'NaN',event_json:'private msg'}]);
 const d=await (await aiOperationsReadiness(request,{DB:db},{authenticate:owner})).json();
 assert.equal(d.data.lineReceiptInbox.schema,'unavailable');
 assert.ok(!JSON.stringify(d).includes('private msg'));
});

test('staff-only Meta receipt summary never exposes private payload content',async()=>{
 const DB=fakeDB([],[],[
  {platform:'facebook',total:2,payload_json:'private message'},
  {platform:'instagram',total:3},
  {platform:'threads',total:1}
 ]);
 const response=await aiOperationsReadiness(request,{DB},{authenticate:owner});
 assert.equal(response.status,200);
 const data=await response.json(),meta=data.data.metaReceiptInbox;
 assert.equal(meta.schema,'available');
 assert.equal(meta.total,6);
 assert.deepEqual(meta.platformCounts,{facebook:2,instagram:3,threads:1});
 assert.equal(meta.liveWebhookVerified,false);
 assert.equal(meta.canReply,false);
 assert.equal(data.customerSend,false);
 assert.ok(!JSON.stringify(data).includes('private message'));
});
test('Meta D1 table failure is reported as unavailable, not as successful E2E',async()=>{
 const DB={prepare(sql){
  if(sql.includes('FROM social_posts'))return{all:async()=>({results:[]})};
  if(sql.includes('FROM xjw_line_receipt_inbox'))return{all:async()=>({results:[]})};
  throw Error('no such meta table or access denied');
 }};
 const data=await (await aiOperationsReadiness(request,{DB},{authenticate:owner})).json();
 assert.equal(data.ok,true);
 assert.equal(data.data.metaReceiptInbox.schema,'unavailable');
 assert.equal(data.data.metaReceiptInbox.liveWebhookVerified,false);
 assert.ok(!JSON.stringify(data).includes('access denied'));
});

test('handoff metrics count only active claims and distinguish unassigned work',async()=>{
 const DB={prepare(sql){
  if(sql.includes('FROM social_posts'))return {all:async()=>({results:[]})};
  if(sql.includes('GROUP BY handling_status'))return {all:async()=>({results:[{handling_status:'unhandled',total:5}]})};
  if(sql.includes('FROM xjw_line_handoff_claims'))return {first:async()=>({total:2})};
  if(sql.includes('FROM xjw_webhook_receipts'))return {all:async()=>({results:[]})};
  throw Error('unexpected query');
 }};
 const response=await aiOperationsReadiness(request,{DB},{authenticate:owner});
 const data=await response.json();
 assert.equal(response.status,200);
 assert.equal(data.data.lineHandoff.schema,'available');
 assert.equal(data.data.lineHandoff.activeClaims,2);
 assert.equal(data.data.lineHandoff.unassigned,3);
 assert.equal(data.customerSend,false);
});
test('claim-table failure is marked unverified instead of reporting zero',async()=>{
 const DB={prepare(sql){
  if(sql.includes('FROM social_posts'))return {all:async()=>({results:[]})};
  if(sql.includes('GROUP BY handling_status'))return {all:async()=>({results:[{handling_status:'unhandled',total:5}]})};
  if(sql.includes('FROM xjw_line_handoff_claims'))return {first:async()=>{throw Error('private D1 reason')}};
  if(sql.includes('FROM xjw_webhook_receipts'))return {all:async()=>({results:[]})};
  throw Error('unexpected query');
 }};
 const d=await (await aiOperationsReadiness(request,{DB},{authenticate:owner})).json();
 assert.equal(d.data.lineHandoff.schema,'unavailable');
 assert.equal(d.data.lineHandoff.activeClaims,null);
 assert.equal(d.data.lineHandoff.unassigned,null);
 assert.equal(JSON.stringify(d).includes('private D1 reason'),false);
});

test('sales support role can view aggregate ops status without raw LINE or Meta customer data',async()=>{
 const DB=fakeDB([{status:'pending_review',total:2}],[
  {handling_status:'unhandled',total:3}
 ],[{platform:'facebook',total:1}]);
 const r=await aiOperationsReadiness(request,{DB},{authenticate:async()=>({role:'sales',active:1,email:'sales@example.test'})});
 assert.equal(r.status,200);
 const data=await r.json();
 assert.equal(data.customerSend,false);
 assert.equal(data.modelCalls,0);
 assert.equal(data.data.lineReceiptInbox.unhandled,3);
 assert.equal(data.data.metaReceiptInbox.platformCounts.facebook,1);
 assert.ok(!JSON.stringify(data).includes('event_json'));
 assert.ok(!JSON.stringify(data).includes('replyToken'));
 assert.equal(data.capabilities.metaCommentAutoReply,'external_e2e_and_platform_control_unverified');
});

test('inactive or incompletely verified staff profiles cannot access aggregate operations',async()=>{
 let dbReads=0;
 const env={DB:{prepare(){dbReads++;throw Error('inactive staff must never reach private D1')}}};
 for(const role of ['owner','admin','content','sales']){
  for(const active of [0,'0',false,null,undefined]){
   const res=await aiOperationsReadiness(request,env,{authenticate:async()=>({role,active})});
   assert.equal(res.status,403,role+':'+String(active));
   assert.equal((await res.json()).code,'role_denied');
  }
 }
 assert.equal(dbReads,0);
});

test('staff-only publication backlog returns aggregate counts without customer/private content',async()=>{
 const sql="SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status='retry' THEN 1 ELSE 0 END),0) AS waiting_retry, COALESCE(SUM(CASE WHEN status='manual_required' THEN 1 ELSE 0 END),0) AS manual_review, COALESCE(SUM(CASE WHEN status='sending' AND (updated_at IS NULL OR datetime(updated_at)<=datetime('now','-15 minutes')) THEN 1 ELSE 0 END),0) AS stale_sending, COALESCE(SUM(CASE WHEN status='published' AND TRIM(COALESCE(remote_id,''))='' THEN 1 ELSE 0 END),0) AS published_no_remote_id FROM social_publish_deliveries";
 const DB={prepare(q){
  if(q==='SELECT status,COUNT(*) AS total FROM social_posts GROUP BY status')
   return{all:async()=>({results:[{status:'scheduled',total:5}]})};
  if(q===sql)return{first:async()=>({
   total:17,waiting_retry:3,manual_review:4,stale_sending:2,published_no_remote_id:1,
   private_post_text:'PRIVATE CUSTOMER COPY',reply_token:'DO NOT SHOW'})};
  throw Error('other optional standby tables unavailable');
 }};
 const response=await aiOperationsReadiness(request,{DB},{authenticate:owner});
 const data=await response.json();
 assert.equal(response.status,200);
 assert.deepEqual(data.data.publicationQueue,{
  schema:'available',total:17,waitingRetry:3,manualReview:4,staleSending:2,publishedMissingRemoteId:1
 });
 assert.equal(data.readOnly,true);
 assert.equal(data.modelCalls,0);
 assert.equal(data.writes,0);
 assert.equal(data.customerSend,false);
 assert.ok(!JSON.stringify(data).includes('PRIVATE CUSTOMER COPY'));
 assert.ok(!JSON.stringify(data).includes('DO NOT SHOW'));
});
test('bad or inconsistent publish backlog cannot be reported as a healthy zero',async()=>{
 const sql="SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN status='retry' THEN 1 ELSE 0 END),0) AS waiting_retry, COALESCE(SUM(CASE WHEN status='manual_required' THEN 1 ELSE 0 END),0) AS manual_review, COALESCE(SUM(CASE WHEN status='sending' AND (updated_at IS NULL OR datetime(updated_at)<=datetime('now','-15 minutes')) THEN 1 ELSE 0 END),0) AS stale_sending, COALESCE(SUM(CASE WHEN status='published' AND TRIM(COALESCE(remote_id,''))='' THEN 1 ELSE 0 END),0) AS published_no_remote_id FROM social_publish_deliveries";
 for(const value of [
  {total:10,waiting_retry:'bad',manual_review:0,stale_sending:0,published_no_remote_id:0},
  {total:3,waiting_retry:2,manual_review:2,stale_sending:2,published_no_remote_id:2},
  null
 ]){
  const DB={prepare(q){
   if(q==='SELECT status,COUNT(*) AS total FROM social_posts GROUP BY status')
    return{all:async()=>({results:[]})};
   if(q===sql)return{first:async()=>value};
   throw Error('private D1 failure');
  }};
  const data=await (await aiOperationsReadiness(request,{DB},{authenticate:owner})).json();
  assert.equal(data.ok,true);
  assert.equal(data.data.publicationQueue.schema,'unavailable');
  assert.equal(data.data.publicationQueue.manualReview,null);
  assert.ok(!JSON.stringify(data).includes('private D1 failure'));
 }
});


test('D1 7500 code is recognized but unrelated errors are not',()=>{
 assert.equal(isD1ReadQuotaExhausted(Object.assign(Error('temporary'),{code:7500})),true);
 assert.equal(isD1ReadQuotaExhausted(Error('D1 exceeded read limit 7500')),true);
 assert.equal(isD1ReadQuotaExhausted(Error('some unrelated 7500 tag')),false);
 assert.equal(isD1ReadQuotaExhausted(Error('no such table')),false);
 assert.equal(nextD1FreeResetUtc(Date.parse('2026-11-22T13:59:59Z')),Date.parse('2026-11-23T00:00:00Z'));
 assert.equal(nextD1FreeResetUtc(Date.parse('2026-11-22T00:00:00Z')),Date.parse('2026-11-23T00:00:00Z'));
});
test('quota exhausted status query pauses repeated calls without more D1 reads',async()=>{
 let reads=0;
 const DB={prepare(){return{all:async()=>{reads++;throw Object.assign(Error('D1_ERROR'),{code:7500});}}}};
 const env={DB};
 const first=await aiOperationsReadiness(request,env,{authenticate:owner});
 assert.equal(first.status,503);const p=await first.json();
 assert.equal(p.code,'d1_free_read_quota_exhausted');
 assert.equal(p.readOnly,true);assert.equal(p.customerSend,false);
 assert.equal(p.writes,0);assert.equal(p.modelCalls,0);
 assert.ok(Number(first.headers.get('retry-after'))>0);
 assert.ok(Date.parse(p.retryAfterUtc)>Date.now());
 const second=await aiOperationsReadiness(request,env,{authenticate:owner});
 assert.equal(second.status,503);assert.equal(reads,1);
});
test('quota exhausted optional LINE query halts later dashboard queries',async()=>{
 let calls=0;
 const DB={prepare(sql){
    calls++;
    if(sql==='SELECT status,COUNT(*) AS total FROM social_posts GROUP BY status')
      return{all:async()=>({results:[{status:'pending_review',total:5}]})};
    if(sql.includes('FROM xjw_line_receipt_inbox'))
      return{all:async()=>{throw Error('D1 daily limit exceeded: 7500')}};
    throw Error('unexpected query after quota failure');
 }};
 const resp=await aiOperationsReadiness(request,{DB},{authenticate:owner});
 assert.equal(resp.status,503);assert.equal((await resp.json()).code,'d1_free_read_quota_exhausted');
 assert.equal(calls,2);
});
test('quota pause is per database binding, not global for unrelated accounts',async()=>{
 const DB={prepare(sql){
    if(sql.includes('FROM social_posts'))return{all:async()=>({results:[]})};
    return{all:async()=>({results:[]})};
 }};
 const response=await aiOperationsReadiness(request,{DB},{authenticate:owner});
 assert.equal(response.status,200);
});

test('nonzero Meta receipt counts cannot activate or prove platform replies',async()=>{
 const DB=fakeDB([],[],[{platform:'facebook',total:1},{platform:'instagram',total:1},{platform:'threads',total:1}]);
 const response=await aiOperationsReadiness(request,{DB},{authenticate:owner});
 const data=await response.json();
 assert.equal(response.status,200);
 assert.deepEqual(data.socialReplyReadiness,{
  facebookMessenger:'official_account_permission_and_delivery_unverified',
  facebookComments:'official_account_permission_and_delivery_unverified',
  instagramDirect:'official_account_permission_and_delivery_unverified',
  instagramComments:'official_account_permission_and_delivery_unverified',
  threadsReplies:'official_read_manage_and_delivery_unverified',autoReplyEnabled:false
 });
 assert.equal(data.data.metaReceiptInbox.total,3);
 assert.equal(data.data.metaReceiptInbox.canReply,false);
 assert.equal(data.customerSend,false);
 assert.equal(data.writes,0);
 assert.equal(data.modelCalls,0);
});

test('social channel helper copies only curated safe replies and never calls a network',async()=>{
 const {readFileSync}=await import('node:fs'),{runInNewContext}=await import('node:vm');
 const html=readFileSync(new URL('../social-support.html',import.meta.url),'utf8');
 const body=html.match(/<script id="social-reply-shortcuts-script">([\s\S]*?)<\/script>/)?.[1];
 assert.ok(body);
 for(const i of ['pasteUsage','blockUsage','potUsage'])assert.ok(html.includes(`<option value="${i}">`));
 const ids=['reply-channel','reply-intent','reply-draft','reply-copy','reply-note','reply-keyword','reply-keyword-tip','reply-keyword-clear'];
 const nodes=Object.fromEntries(ids.map(id=>[id,{disabled:false,value:'',textContent:'',handlers:{},addEventListener(ev,fn){this.handlers[ev]=fn;}}]));
 const copied=[];let calls=0;
 const channel=nodes['reply-channel'],intent=nodes['reply-intent'],draft=nodes['reply-draft'],copy=nodes['reply-copy'];
 channel.value='facebookComment';intent.value='product';
 const cards=Array.from(html.matchAll(/<button type="button" data-reply-intent="([^"]+)"/g),m=>({dataset:{replyIntent:m[1]},handlers:{},addEventListener(ev,fn){this.handlers[ev]=fn;},setAttribute(name,value){this[name]=value;}}));
 assert.equal(cards.length,13);
 runInNewContext(body,{document:{getElementById:id=>nodes[id],querySelectorAll:selector=>{assert.equal(selector,'[data-reply-intent]');return cards;}},fetch(){calls++;throw Error('network forbidden');},navigator:{clipboard:{writeText:async value=>copied.push(value)}}});
 assert.match(draft.textContent,/官方 LINE 私訊/);
 await copy.handlers.click();
 assert.equal(copied.length,1);
 for(const c of ['facebookComment','facebookDirect','instagramComment','instagramDirect','threadsReply']){
  channel.value=c; channel.handlers.change();
  for(const i of ['product','purchase','partner','pasteUsage','blockUsage','potUsage','trial','selection','storage']){
   intent.value=i; intent.handlers.change();
   assert.equal(copy.disabled,false);
   assert.match(draft.textContent,/https:\/\/lin\.ee\/sHZW7NkR/);
   assert.doesNotMatch(draft.textContent,/改善|治療|電話|訂單編號|地址|NT\$/);
   if(i==='trial')assert.match(draft.textContent,/官方 LINE.*申請試喝/);
   else if(c.endsWith('Direct'))assert.match(draft.textContent,/官方 LINE 聯絡/);
   else assert.match(draft.textContent,/官方 LINE 私訊/);
   if(i==='pasteUsage'){
    assert.match(draft.textContent,/龜鹿膏可直接.*同鍋煮/);
    assert.match(draft.textContent,/溫熱湯.*化開再拌回去/);
    assert.match(draft.textContent,/個人習慣/);
   }
   if(i==='blockUsage'){
    assert.match(draft.textContent,/二珍寶和四珍寶膏湯塊選其中一款/);
    assert.match(draft.textContent,/煮滾撇沫後轉小火/);
    assert.match(draft.textContent,/不必把一人份乘上人數/);
   }
   if(i==='potUsage')assert.match(draft.textContent,/份量少不代表肉的熟成時間要減半/);
  }
  for(const i of ['refund','health','unknown','unrecognized']){
   intent.value=i; intent.handlers.change(); assert.equal(copy.disabled,true);
   await copy.handlers.click();
  }
 }
 channel.value='not-a-channel';intent.value='purchase';intent.handlers.change();
 assert.equal(copy.disabled,true);
 await copy.handlers.click();
 assert.equal(calls,0);assert.equal(copied.length,1);
});

test('antler follow-up keeps same inquiry, and only manually confirmed private exact weights produce a quote',async()=>{
 const {readFileSync}=await import('node:fs'),{runInNewContext}=await import('node:vm');
 const html=readFileSync(new URL('../social-support.html',import.meta.url),'utf8');
 const body=html.match(/<script id="antler-inquiry-script">([\s\S]*?)<\/script>/)?.[1];
 assert.ok(body);
 assert.match(html,/<option value="fulfillment">[^<]+<\/option>/);
 assert.match(html,/<fieldset id="antler-followup-fields" disabled hidden>/);
 assert.match(html,/<label for="antler-followup-quantity">[^<]+<\/label>/);
 assert.match(html,/<label class="antler-confirm-label"><input id="antler-followup-confirm" type="checkbox">/);
 assert.match(html,/<button id="antler-copy" type="button" class="secondary" disabled>/);
 const ids=['channel','stage','fields','jin','liang','rate','final','final-confirm','confirm','draft','copy','reset','note','followup-fields','followup-quantity','followup-confirm'];
 const nodes=Object.fromEntries(ids.map(id=>[id,{value:'',checked:false,disabled:false,textContent:'',handlers:{},addEventListener(ev,fn){this.handlers[ev]=fn;}}]));
 const {channel,stage,jin,liang,rate,final,confirm,draft,copy,reset,note,fields}=nodes;const finalConfirm=nodes['final-confirm'];
 channel.value='public';stage.value='stock';const clipboard=[];let finishCopy;let calls=0;
 runInNewContext(body,{document:{getElementById:id=>nodes[id.replace('antler-','')]},fetch(){calls++;throw Error('network forbidden');},navigator:{clipboard:{writeText:value=>{clipboard.push(value);return new Promise(resolve=>{finishCopy=resolve})}}}});
 const set=(n,v,event='input')=>{n.value=v;n.handlers[event]()};
 assert.match(draft.textContent,/尚未核對鹿角現貨/);
 set(stage,'photo','change');
 assert.equal(draft.textContent,'照片有收到，我先確認您詢問的鹿角、重量及價格。');
 assert.doesNotMatch(draft.textContent,/哪一支|這支|這一支/);
 assert.doesNotMatch(draft.textContent,/你好|LINE|NT\$|元|有現貨/);
 set(channel,'private','change');set(stage,'quote','change');assert.equal(copy.disabled,true);
 assert.equal(fields.disabled,false);assert.equal(rate.value,'');
 set(jin,'4');set(liang,'5');set(rate,'1500');assert.equal(copy.disabled,true);
 confirm.checked=true;confirm.handlers.change();
 assert.equal(draft.textContent,'您詢問的鹿角重量 4 台斤 5 兩，單價 1,500 元／台斤，合計 6,468.75 元。');
 assert.equal(copy.disabled,false);
 assert.equal(final.value,'');set(final,'6500');confirm.checked=true;confirm.handlers.change();assert.equal(copy.disabled,true);
 finalConfirm.checked=true;finalConfirm.handlers.change();assert.equal(copy.disabled,false);
 assert.equal(draft.textContent,'您詢問的鹿角重量 4 台斤 5 兩，單價 1,500 元／台斤，合計 6,468.75 元；人工確認報價 6,500 元。');
 set(rate,'1501');assert.equal(finalConfirm.checked,false);assert.equal(confirm.checked,false);assert.equal(copy.disabled,true);
 set(rate,'1500');set(final,'6,500');confirm.checked=true;confirm.handlers.change();finalConfirm.checked=true;finalConfirm.handlers.change();assert.equal(copy.disabled,true);
 set(final,'');confirm.checked=true;confirm.handlers.change();assert.equal(copy.disabled,false);
 const pending=copy.handlers.click();
 set(jin,'4.5');assert.equal(copy.disabled,true);assert.equal(confirm.checked,false);
 finishCopy();await pending;assert.doesNotMatch(note.textContent,/已複製，尚未發送/);
 for(const invalid of ['4.05','4斤5','-1','0.5','1e2','4,5']){
  set(jin,invalid);confirm.checked=true;confirm.handlers.change();assert.equal(copy.disabled,true);
 }
 set(jin,'4');for(const invalid of ['16','20','-1','']){set(liang,invalid);confirm.checked=true;confirm.handlers.change();assert.equal(copy.disabled,true);}
 set(liang,'5');set(rate,'0');confirm.checked=true;confirm.handlers.change();assert.equal(copy.disabled,true);
 set(rate,'7');confirm.checked=true;confirm.handlers.change();assert.equal(copy.disabled,false);assert.match(draft.textContent,/合計 30.1875 元/);
 set(channel,'public','change');assert.equal(copy.disabled,true);assert.equal(fields.disabled,true);assert.equal(rate.value,'');
 reset.handlers.click();assert.match(draft.textContent,/尚未核對鹿角現貨/);
 assert.equal(clipboard.length,1);assert.equal(calls,0);
 // A confirmed buyer's post-quote follow-up is private only, without any entered or guessed price/rate/address.
 const ff=nodes['followup-fields'],fq=nodes['followup-quantity'],fc=nodes['followup-confirm'];
 assert.equal(ff.hidden,true);assert.equal(ff.disabled,true);
 set(stage,'fulfillment','change');assert.equal(ff.hidden,false);assert.equal(ff.disabled,true);
 assert.equal(copy.disabled,true);assert.doesNotMatch(draft.textContent,/配送方式及運費/);
 await copy.handlers.click();assert.equal(clipboard.length,1);
 set(channel,'private','change');assert.equal(ff.disabled,false);assert.equal(fields.disabled,true);assert.equal(fields.hidden,true);
 assert.equal(fq.value,'');assert.equal(fc.checked,false);assert.equal(copy.disabled,true);
 set(fq,'pair','change');assert.equal(copy.disabled,true);
 fc.checked=true;fc.handlers.change();assert.equal(copy.disabled,false);
 assert.match(draft.textContent,/兩支鹿角攤開拍照，並分別量好長度/);
 assert.match(draft.textContent,/縣市及區域/);assert.match(draft.textContent,/運費另計/);
 assert.doesNotMatch(draft.textContent,/元|地址|LINE|黑貓|宅配|親送|保留|現貨/);
 const pendingFulfillment=copy.handlers.click();
 assert.equal(clipboard.length,2);
 set(fq,'general','change');assert.equal(fc.checked,false);assert.equal(copy.disabled,true);
 finishCopy();await pendingFulfillment;assert.doesNotMatch(note.textContent,/已複製，尚未發送/);
 fc.checked=true;fc.handlers.change();assert.equal(copy.disabled,false);
 assert.match(draft.textContent,/您詢問的鹿角拍照，並量好長度/);
 assert.doesNotMatch(draft.textContent,/兩支|一支|元|地址|LINE|保留|現貨/);
 set(fq,'unrecognized','change');fc.checked=true;fc.handlers.change();assert.equal(copy.disabled,true);
 set(fq,'pair','change');fc.checked=true;fc.handlers.change();assert.equal(copy.disabled,false);
 set(channel,'public','change');assert.equal(copy.disabled,true);assert.equal(ff.disabled,true);
 assert.equal(fq.value,'');assert.equal(fc.checked,false);
 set(channel,'private','change');assert.equal(copy.disabled,true);
 set(stage,'quote','change');assert.equal(ff.hidden,true);assert.equal(ff.disabled,true);assert.equal(fields.hidden,false);
 assert.equal(rate.value,'');assert.equal(confirm.checked,false);assert.equal(copy.disabled,true);
 set(stage,'fulfillment','change');set(fq,'pair','change');fc.checked=true;fc.handlers.change();
 reset.handlers.click();assert.equal(ff.hidden,true);assert.equal(fq.value,'');assert.equal(fc.checked,false);
 assert.match(draft.textContent,/尚未核對鹿角現貨/);assert.equal(calls,0);assert.equal(clipboard.length,2);
});

import {probeMessengerIdentity} from '../src/messenger-identity-readonly.js';
test('Messenger identity-only probe fails closed on conflicting provider IDs without reading inbox',async()=>{
 const seen=[];const env={META_PAGE_ACCESS_TOKEN:'test-token',DB:{prepare:()=>assert.fail('no D1')}};
 const fetcher=async(url,opts)=>{seen.push([url,opts]);return Response.json({id:'411869648852531',username:'XJW00702569',link:'https://www.facebook.com/XJW00702569',extra:'DO_NOT_LEAK'})};
 const [a,b]=await Promise.all([probeMessengerIdentity(env,{fetcher}),probeMessengerIdentity(env,{fetcher})]);
 assert.equal(seen.length,1);assert.equal(new URL(seen[0][0]).pathname,'/v25.0/me');assert.equal(new URL(seen[0][0]).searchParams.get('fields'),'id,username,link');
 assert.equal(seen[0][1].method,'GET');assert.equal(seen[0][1].redirect,'manual');assert.ok(seen[0][1].signal);assert.equal(seen[0][1].headers.Authorization,'Bearer test-token');
 assert.equal(a.status,'external_page_identity_conflict');assert.equal(b.cached,true);
 assert.equal(a.canonicalMatches,true);assert.equal(a.metricoolIdMatches,true);assert.equal(a.receiptPrefixMatches,false);
 for(const k of ['messengerPermissionVerified','profileProbePerformed','liveWebhookVerified','autoReplyEnabled','customerDataRead','customerSend'])assert.equal(a[k],false);
 assert.equal(a.writes,0);assert.equal(a.modelCalls,0);assert.doesNotMatch(JSON.stringify(a),/DO_NOT_LEAK|test-token|411869648852531/);
});
test('Messenger identity rejects canonical lookalikes and unknown IDs, handles missing token and provider denial safely',async()=>{
 const check=async(data,env={META_PAGE_ACCESS_TOKEN:'test-token'})=>probeMessengerIdentity(env,{fetcher:async()=>Response.json(data)});
 const base={id:'1475619177921633',username:'XJW00702569',link:'https://facebook.com/XJW00702569'};
 assert.equal((await check(base)).status,'external_page_identity_conflict');
 assert.equal((await check({...base,id:'9999999999'})).status,'page_id_not_supported_by_evidence');
 assert.equal((await check(base,{META_PAGE_ACCESS_TOKEN:'test-token',META_PAGE_ID:'411869648852531'})).status,'configured_identity_mismatch');
 for(const link of ['https://facebook.com.evil.example/XJW00702569','https://example@facebook.com/XJW00702569','https://facebook.com/XJW00702569?secret=1','https://facebook.com/other'])
  assert.equal((await check({...base,link})).status,'official_vanity_not_verified');
 assert.equal((await check({...base,error:'foreign text'})).status,'identity_response_invalid');
 assert.equal((await probeMessengerIdentity({},{fetcher:()=>assert.fail('must not call')})).status,'token_missing');
 const denied=await probeMessengerIdentity({META_PAGE_ACCESS_TOKEN:'test-token'},{fetcher:async()=>Response.json({error:{message:'PRIVATE'}},{status:403})});
 assert.equal(denied.status,'identity_request_denied');assert.equal(denied.httpStatus,403);assert.doesNotMatch(JSON.stringify(denied),/PRIVATE/);
});
test('Messenger identity endpoint needs owner plus explicit same-origin opt-in; ordinary status never probes',async()=>{
 const env={DB:{prepare:()=>assert.fail('no D1')}}, headers={'X-XJW-Messenger-Probe':'1'};
 let calls=0;const messengerProbe=async()=>({ok:true,readOnly:true,called:++calls});
 const req=(q='?probeMessenger=1',h=headers)=>new Request(request.url+q,{headers:h});
 const options={authenticate:owner,messengerProbe};
 assert.equal((await aiOperationsReadiness(req(),env,{authenticate:async()=>({role:'sales',active:1}),messengerProbe})).status,403);
 for(const r of [req('?probeMessenger=1',{}),req('?probeMessenger=1&probeMessenger=1'),req('?probeMessenger=1&recoveryPost=1'),req('?probeMessenger=1',{...headers,origin:'https://other.example'}),req('?probeMessenger=1',{...headers,'sec-fetch-site':'cross-site'})])assert.equal((await aiOperationsReadiness(r,env,options)).status,400);
 assert.equal(calls,0);
 assert.equal((await aiOperationsReadiness(req(),env,options)).status,200);assert.equal(calls,1);
 await aiOperationsReadiness(request,{DB:fakeDB()},options);assert.equal(calls,1);
});
test('Messenger identity UI makes only explicit opt-in requests and never labels permission verified',async()=>{
 const {readFile}=await import('node:fs/promises'),{runInNewContext}=await import('node:vm');
 const html=await readFile(new URL('../social-support.html',import.meta.url),'utf8');
 const script=html.match(/<script id="messenger-identity-probe-script">([\s\S]*?)<\/script>/)[1];
 const button={disabled:false,addEventListener:(_,fn)=>button.click=fn},output={textContent:''};let calls=0;
 const data={ok:true,readOnly:true,externalEvidenceConflict:true,customerDataRead:false,customerSend:false,autoReplyEnabled:false,messengerPermissionVerified:false,profileProbePerformed:false,liveWebhookVerified:false,writes:0,modelCalls:0,status:'external_page_identity_conflict',canonicalMatches:true,usernameMatches:true,metricoolIdMatches:true,receiptPrefixMatches:false};
 runInNewContext(script,{document:{getElementById:id=>id==='check-messenger-identity'?button:output},fetch:async(url,opts)=>{calls++;assert.equal(url,'/api/ai-ops/readiness?probeMessenger=1');assert.equal(opts.headers['X-XJW-Messenger-Probe'],'1');return {ok:true,json:async()=>data}}});
 assert.equal(calls,0);await button.click();assert.equal(calls,1);assert.match(output.textContent,/官方網址及名稱：相符/);assert.match(output.textContent,/發布回執：未證實/);assert.match(output.textContent,/權限及實際收發尚未驗證/);
 data.messengerPermissionVerified=true;await button.click();assert.match(output.textContent,/暫時無法完成/);assert.match(output.textContent,/尚未驗證/);
});

test('Messenger identity diagnostic labels only existing safe status enums and integer HTTP, fail closed on unknown and non-owner',async()=>{
 const {readFile}=await import('node:fs/promises'),{runInNewContext}=await import('node:vm');
 const html=await readFile(new URL('../social-support.html',import.meta.url),'utf8');
 const script=html.match(/<script id="messenger-identity-probe-script">([\s\S]*?)<\/script>/)[1];
 const button={disabled:false,addEventListener:(_,fn)=>button.click=fn},output={textContent:''};
 const safe={ok:true,readOnly:true,externalEvidenceConflict:true,customerDataRead:false,customerSend:false,autoReplyEnabled:false,messengerPermissionVerified:false,profileProbePerformed:false,liveWebhookVerified:false,writes:0,modelCalls:0};
 let response;
 runInNewContext(script,{document:{getElementById:id=>id==='check-messenger-identity'?button:output},fetch:async()=>response});
 for(const [status,httpStatus,expected] of [
  ['identity_request_denied',403,/Meta 拒絕帳號身分核對（HTTP 403）/],
  ['identity_request_denied','403<script>',/Meta 拒絕帳號身分核對。/],
  ['identity_request_denied',5000,/Meta 拒絕帳號身分核對。/],
  ['identity_response_invalid',200,/帳號身分資料格式無法核實/],
  ['identity_timeout_or_network_error',undefined,/逾時或連線異常/],
  ['invalid_graph_version',undefined,/版本設定不符合格式/],
  ['token_missing',undefined,/缺少既有帳號授權設定/],
  ['UNKNOWN_PRIVATE_STATUS',undefined,/ERP 核對狀態無法辨識/]
 ]){
  response={ok:true,json:async()=>({...safe,status,httpStatus,error:'PRIVATE_MESSAGE',id:'PRIVATE_ID',token:'PRIVATE_TOKEN'})};
  await button.click();assert.match(output.textContent,expected);
  assert.match(output.textContent,/Messenger 權限及實際收發尚未驗證/);
  assert.doesNotMatch(output.textContent,/PRIVATE_|<script>|HTTP 5000/);
 }
 response={status:403,ok:false,json:()=>assert.fail('no error response body read')};
 await button.click();assert.match(output.textContent,/僅業主可執行此核對/);assert.match(output.textContent,/尚未驗證/);
 response={ok:false,status:502,json:()=>assert.fail('no error response body read')};await button.click();assert.match(output.textContent,/ERP 核對介面暫時無法完成（HTTP 502）/);
 response={ok:true,json:async()=>{throw Error('PRIVATE_PARSE')}};await button.click();assert.match(output.textContent,/ERP 核對回應格式異常/);assert.doesNotMatch(output.textContent,/PRIVATE/);
 for(const body of [null,[],{...safe,customerSend:true},{...safe,ok:false}]){response={ok:true,json:async()=>body};await button.click();assert.match(output.textContent,/ERP 核對回應未通過安全驗證/);assert.match(output.textContent,/尚未驗證/);}
 response={ok:false,status:'PRIVATE_STATUS'};await button.click();assert.doesNotMatch(output.textContent,/PRIVATE|HTTP/);
});

test('legacy Workers manual redirect mode preserves no-follow and denies redirect without accessing location or body',async()=>{
 const env={META_PAGE_ACCESS_TOKEN:'synthetic-token'};let fetchCalls=0,redirectBodyReads=0;
 const result=await probeMessengerIdentity(env,{fetcher:async(url,options)=>{
  fetchCalls++;assert.equal(new URL(url).host,'graph.facebook.com');assert.equal(new URL(url).pathname,'/v25.0/me');
  assert.equal(new URL(url).searchParams.has('access_token'),false);
  if(options.redirect==='error')throw TypeError('unsupported redirect mode before request');
  assert.equal(options.redirect,'manual');assert.equal(options.headers.Authorization,'Bearer synthetic-token');
  return {status:302,ok:false,get headers(){assert.fail('must never access redirect destination')},json:async()=>{redirectBodyReads++;assert.fail('must never read redirect body')}};
 }});
 assert.equal(fetchCalls,1);assert.equal(redirectBodyReads,0);assert.equal(result.status,'identity_request_denied');assert.equal(result.httpStatus,302);
 assert.equal(result.messengerPermissionVerified,false);assert.equal(result.profileProbePerformed,false);assert.equal(result.customerDataRead,false);assert.equal(result.customerSend,false);
 assert.doesNotMatch(JSON.stringify(result),/synthetic-token|location/);
 const inconsistent=await probeMessengerIdentity({META_PAGE_ACCESS_TOKEN:'synthetic-token'},{fetcher:async()=>({status:302,ok:true,json:()=>assert.fail('redirect must never be accepted even if response.ok is inconsistent')})});
 assert.equal(inconsistent.status,'identity_request_denied');
});
