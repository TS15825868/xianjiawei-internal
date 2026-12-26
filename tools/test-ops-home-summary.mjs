import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const html=readFileSync('index.html','utf8');
const script=html.match(/<script id="ops-home-summary">([\s\S]*?)<\/script>/)?.[1];
assert.ok(script,'native operations summary not found');
const ids=['opsPending','opsScheduled','opsDelivery','opsLine','opsMeta','opsReply','opsAI','opsSource'];
const snapshot={
 ok:true,readOnly:true,customerSend:false,writes:0,modelCalls:0,checkedAt:'2026-12-26T02:00:00Z',
 data:{d1:'query_succeeded',postStatusCounts:{pending_review:7,scheduled:3},publicationQueue:{schema:'available',total:8,waitingRetry:1,manualReview:2,staleSending:1,publishedMissingRemoteId:1},
  lineReceiptInbox:{schema:'available',unhandled:0},metaReceiptInbox:{schema:'available',total:4}},
 socialReplyReadiness:{autoReplyEnabled:false},capabilities:{generativeDraft:'disabled_or_free_account_unconfirmed'}
};
function harness(responses){
 let now=Date.parse('2026-12-26T02:00:00Z'),calls=[],timers=[],handler;
 const elements=Object.fromEntries([...ids,'opsFeedback','opsRefresh'].map(id=>[id,{textContent:'—',dataset:{},disabled:false, addEventListener(type,fn){assert.equal(type,'click');handler=fn}}]));
 const output=id=>elements[id].textContent;
 class FakeDate extends Date{static now(){return now}}
 const fetch=async(url,opt)=>{calls.push({url,opt});const r=responses.shift();if(r instanceof Error)throw r;const {data,status=200,type='basic',mime='application/json'}=r;return{status,type,ok:status===200,headers:{get:k=>k==='content-type'?mime:null},json:async()=>data}};
 const context={document:{getElementById:id=>elements[id]},fetch,Date:FakeDate,AbortController,setTimeout:(fn,delay)=>{timers.push({fn,delay});return timers.length},clearTimeout:()=>{}};
 vm.runInNewContext(script,context);
 return {calls,timers,elements,output,click:()=>handler(),advance:ms=>{now+=ms}};
}
test('summary integrates into formal root, preserves key native destinations and does not poll',()=>{
 const h=harness([]);assert.equal(h.calls.length,0);assert.equal(h.timers.length,0);
 for(const path of ['/erp.html','/erp.html#assets','/erp.html#tasks','/erp.html#calendar','/publishing.html','/social-support.html','/line-support.html','/business-inquiries.html'])assert.ok(html.includes('href="'+path+'"'),path);
 assert.ok(html.includes('legacy-workspaces'));
 assert.doesNotMatch(script,/setInterval|localStorage|sessionStorage|innerHTML|\.run\(/);
 assert.equal([...script.matchAll(/fetch\(/g)].length,1);
});
test('on-demand read displays precise counts and explicit limits, and blocks rapid repeat',async()=>{
 const h=harness([{data:snapshot}]);await h.click();assert.equal(h.calls.length,1);
 assert.equal(h.calls[0].url,'/api/ai-ops/readiness');assert.equal(h.calls[0].opt.method,'GET');
 assert.equal(h.calls[0].opt.credentials,'same-origin');assert.equal(h.calls[0].opt.redirect,'manual');
 assert.equal(h.output('opsPending'),'7');assert.equal(h.output('opsScheduled'),'3');assert.equal(h.output('opsDelivery'),'5');assert.equal(h.output('opsLine'),'0');assert.equal(h.output('opsMeta'),'4');
 assert.equal(h.output('opsReply'),'待實測');assert.equal(h.output('opsAI'),'尚未啟用');assert.equal(h.output('opsSource'),'D1 唯讀');
 assert.equal(h.elements.opsFeedback.dataset.state,'ready');await h.click();assert.equal(h.calls.length,1);
 assert.ok(h.elements.opsRefresh.disabled);
});
test('missing optional tables, malformed or inconsistent counts display unknown not zero',async()=>{
 const altered=structuredClone(snapshot);altered.data.lineReceiptInbox={schema:'unavailable',unhandled:0};altered.data.metaReceiptInbox={schema:'unavailable',total:0};
 altered.data.publicationQueue.total=2;altered.data.postStatusCounts.pending_review='7';
 const h=harness([{data:altered}]);await h.click();
 for(const id of ['opsPending','opsDelivery','opsLine','opsMeta'])assert.equal(h.output(id),'未確認');
 assert.equal(h.output('opsScheduled'),'3');
});
test('permission failure, HTML redirect, malformed envelope, and network error do not show stale data',async()=>{
 for(const item of [{status:403,data:{}},{status:302,type:'opaqueredirect',mime:'text/html'},{status:200,mime:'text/html'},{data:{...snapshot,writes:1}},Error('network')]){
  const h=harness([item]);await h.click();assert.equal(h.elements.opsFeedback.dataset.state,'error');for(const id of ids)assert.equal(h.output(id),'未確認');
  assert.equal(h.calls.length,1);
 }
});
test('quota exhaustion prevents retries until future reset and does not schedule requests',async()=>{
 const h=harness([{status:503,data:{code:'d1_free_read_quota_exhausted',retryAfterUtc:'2026-12-27T00:00:00Z'}}]);
 await h.click();await h.click();assert.equal(h.calls.length,1);assert.ok(h.output('opsFeedback').includes('用量限制'));
 assert.ok(h.timers.some(t=>t.delay>120000));assert.ok(h.elements.opsRefresh.disabled);
 h.advance(600000);await h.click();assert.equal(h.calls.length,1);for(const id of ids)assert.equal(h.output(id),'未確認');
});
test('risk view is a dated, static source guide, not fabricated quota telemetry',()=>{
 const block=html.match(/<details class="ops-help risk-panel" id="free-plan-risks">([\s\S]*?)<\/details>/)?.[1];assert.ok(block);
 for(const link of ['developers.cloudflare.com/workers/platform/limits/','developers.cloudflare.com/d1/platform/pricing/','learn.chatgpt.com/docs/sites/usage-and-cost','render.com/docs/free','supabase.com/pricing','metricool.com/pricing/','docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits','docs.n8n.io/deploy/host-n8n.md','/historical-archive.html'])assert.ok(block.includes(link),link);
 for(const label of ['不是帳戶即時使用量','無永久免費','2027/1/1','1/31','2/1','125 credits','不自行停用或升級','750 免費執行小時','100,000 次／日','5,000,000 列／日','每月最多 20 篇'])assert.ok(block.includes(label),label);
 assert.match(block,/<time datetime="2026-12-26T16:42:29\+08:00">/);
 assert.doesNotMatch(block,/<script|<form|<iframe|<img|<link|\bonclick=|\bfetch\(|localStorage/);
 assert.match(html,/\.risk-link\{[^}]*min-height:48px/);
 assert.match(html,/@media\(max-width:680px\)\{\.risk-grid\{grid-template-columns:1fr/);
});
