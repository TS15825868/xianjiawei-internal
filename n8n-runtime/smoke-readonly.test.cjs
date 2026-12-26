'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const vm=require('node:vm');
const script=readFileSync(join(__dirname,'smoke-readonly.js'),'utf8');
const base='https://ts15825868.github.io/xianjiawei/';
const lineUrl='https://ts-line.onrender.com/healthz';
const policyUrl=base+'config/public-content-policy.json';
const fixtureService={publicMode:'line_individual_confirmation',publicStorefrontHours:false,storefront:null,closed:null,lineOA:'歡迎透過官方 LINE 留言，我們將依序回覆您的訊息。',weekendFulfillment:'配送、取貨或面交依實際需求由官方 LINE 客服個別確認；不得承諾未確認的服務。'};
const supabaseUrl='https://iphexhvjhsmelbgwzhhr.supabase.co/functions/v1/xjw-social-receipt';
const cloudflareUrl='https://xianjiawei-social-receipt-fallback.tung314069.workers.dev/';
function fixtures(){
 const products=[
  {id:'guilu-gao'},{id:'guilu-drink-30',usage:['每日 1～2 罐']},
  {id:'guilu-drink-180'},{id:'luerong-fen'}
 ];
 return {
  [lineUrl]:{status:200,body:{ok:true,credentialsConfigured:true,orderOpen:true,
    productCount:4,storeHours:fixtureService.lineOA,storeHolidayNote:fixtureService.weekendFulfillment,publicProductAuthority:{products:products.map(p=>({...p}))}}},
  [policyUrl]:{status:200,body:{authority:'user-confirmed-current',brandNaming:{publicBrandName:'仙加味'},version:'fixture',serviceHours:{...fixtureService}}},
  [base+'public-product-master.json']:{status:200,body:{authority:'user-confirmed-current',
    brand:{name:'仙加味'},productCount:4,version:'fixture',products}},
  [base+'ai-answers.json']:{status:200,body:{sourceOfTruth:'public-product-master.json',version:'fixture'}},
  [base+'geo-data.json']:{status:200,body:{'@graph':[
   {'@type':'Organization',name:'仙加味'},
   {'@type':'ItemList',numberOfItems:4},
   {'@type':'Dataset',dateModified:'2026-10-23'}
  ]}},
  [base+'sitemap.xml']:{status:200,body:'<?xml version="1.0"?><urlset></urlset>'},
  [supabaseUrl]:{status:503,body:{accepted:false,code:'receipt_disabled',sent:false}},
  [cloudflareUrl]:{status:503,body:{accepted:false,code:'disabled',sent:false}}
 };
}
async function exercise(mutate,options={}){
 const routes=fixtures();
 let virtualNow=Date.now();
 class VirtualDate extends Date{
  constructor(...args){super(...(args.length?args:[virtualNow]));}
  static now(){return virtualNow;}
 }
 if(mutate)mutate(routes);
 const output=[],errors=[],exits=[],requests=[];
 const fakeFetch=async url=>{
  requests.push(String(url));
  if(String(url)===lineUrl && options.lineLatencyMs)virtualNow+=options.lineLatencyMs;
  const entry=routes[String(url)];
  if(!entry)throw Error('Unexpected destination (network forbidden): '+url);
  if(entry.transportFailure)throw Error('simulated transport error: never expose details');
  return {status:entry.status,ok:entry.status>=200&&entry.status<300,
   text:async()=>typeof entry.body==='string'?entry.body:JSON.stringify(entry.body)};
 };
 const ctx={fetch:fakeFetch,AbortController,setTimeout,clearTimeout,Date:VirtualDate,
  process:{env:options.expectedLineSha?{XJW_LINE_EXPECTED_SHA:options.expectedLineSha}:{},
    exit:code=>{exits.push(code);throw Error('mock process.exit '+code);}},
  console:{log:(...args)=>output.push(args.join(' ')),
   error:(...args)=>errors.push(args.join(' '))}};
 try { await vm.runInNewContext(script,ctx,{filename:'smoke-readonly.js',timeout:2000}); }
 catch(err){if(!String(err.message).includes('mock process.exit'))throw err;}
 const record=output.find(line=>line.startsWith('[readonly-smoke] '));
 assert.ok(record,'Expected a structured read-only health report');
 const report=JSON.parse(record.slice('[readonly-smoke] '.length));
 assert.equal(requests.length,8,'Only the eight known public GET destinations are allowed');
 assert.ok(requests.includes(supabaseUrl)&&requests.includes(cloudflareUrl));
 return {report,exits,errors,requests};
}
test('normal public endpoints pass with exact LINE credential, order and product evidence',async()=>{
 const result=await exercise();
 assert.equal(result.report.ok,true);
 assert.deepEqual(result.report.errors,[]);
 assert.deepEqual(result.exits,[]);
 assert.equal(result.report.line.bodyOk,true);
});
test('HTTP 200 HTML masquerading as LINE health is rejected',async()=>{
 const x=await exercise(r=>{r[lineUrl].body='<html>Login required</html>';});
 assert.equal(x.report.ok,false);
 assert.ok(x.report.errors.some(t=>t.includes('LINE healthz')));
 assert.deepEqual(x.exits,[1,1]);
});
test('missing or false LINE ok flag is never treated as healthy',async()=>{
 for(const status of [undefined,false,null]){
  const x=await exercise(r=>{r[lineUrl].body.ok=status;});
  assert.equal(x.report.ok,false);
  assert.ok(x.report.errors.some(t=>t.includes('ok 未明確為 true')));
 }
});
test('credentials missing or disabled orders are detected independently',async()=>{
 for(const key of ['credentialsConfigured','orderOpen']){
  const x=await exercise(r=>{r[lineUrl].body[key]=false;});
  assert.equal(x.report.ok,false);
  assert.ok(x.report.errors.some(t=>t.includes(key==='orderOpen'?'接單':'憑證')));
 }
});
test('LINE and public product counts cannot quietly diverge',async()=>{
 const x=await exercise(r=>{r[lineUrl].body.productCount=3;});
 assert.equal(x.report.ok,false);
 assert.ok(x.report.errors.some(t=>t.includes('LINE 產品筆數')));
});
test('public product brand mismatch cannot pass',async()=>{
 const x=await exercise(r=>{r[base+'public-product-master.json'].body.brand.name='wrong';});
 assert.equal(x.report.ok,false);
 assert.ok(x.report.errors.some(t=>t.includes('品牌錯誤')));
});
test('GEO and AI authority regressions fail without touching live accounts',async()=>{
 const x=await exercise(r=>{
  r[base+'ai-answers.json'].body.sourceOfTruth='stale';
  r[base+'geo-data.json'].body['@graph'][1].numberOfItems=99;
 });
 assert.equal(x.report.ok,false);
 assert.ok(x.report.errors.some(t=>t.includes('AI answers')));
 assert.ok(x.report.errors.some(t=>t.includes('GEO ItemList')));
});
test('LINE 503 and sitemap downtime both fail the backup checks',async()=>{
 const x=await exercise(r=>{
  r[lineUrl].status=503;
  r[base+'sitemap.xml'].status=404;
 });
 assert.equal(x.report.ok,false);
 assert.ok(x.report.errors.some(t=>t.includes('LINE healthz')));
 assert.ok(x.report.errors.some(t=>t.includes('sitemap')));
});


test('Meta receivers both reject unsigned public GET without accepting or sending a customer event',async()=>{
 const {report,requests}=await exercise();
 assert.equal(report.ok,true);
 assert.equal(report.metaReceipts.supabase.safelyBlocked,true);
 assert.equal(report.metaReceipts.cloudflare.safelyBlocked,true);
 assert.equal(report.metaReceipts.supabase.liveSendingVerified,false);
 assert.equal(report.metaReceipts.cloudflare.liveSendingVerified,false);
 assert.deepEqual(requests.slice(-2),[supabaseUrl,cloudflareUrl]);
});
test('a public receiver that accepts a request or loses fail-closed status fails the entire backup',async()=>{
 for(const url of [supabaseUrl,cloudflareUrl]){
  for(const mutation of [
   {status:200,body:{accepted:true,sent:false,code:'ok'}},
   {status:503,body:{accepted:false,sent:true,code:'disabled'}},
   {status:200,body:'<html>Login</html>'},
   {status:503,body:{accepted:false,code:'unconfigured',sent:false}}
  ]){
   const x=await exercise(r=>{r[url]=mutation});
   assert.equal(x.report.ok,false);
   assert.equal(x.report.metaReceipts[url===supabaseUrl?'supabase':'cloudflare'].safelyBlocked,false);
   assert.ok(x.report.errors.some(t=>t.includes('收件備援')));
   assert.deepEqual(x.exits,[1,1]);
  }
 }
});
test('verified-enabled receivers still reject unauthenticated GET without claiming auto-reply',async()=>{
 const r=await exercise(routes=>{
  routes[supabaseUrl]={status:400,body:{accepted:false,sent:false,code:'verification_rejected'}};
  routes[cloudflareUrl]={status:400,body:{accepted:false,sent:false,code:'invalid_event'}};
 });
 assert.equal(r.report.ok,true);assert.equal(r.report.metaReceipts.supabase.liveSendingVerified,false);
});

test('LINE transport outage cannot hide successful independent Supabase/Cloudflare safety probes',async()=>{
 const x=await exercise(r=>{r[lineUrl].transportFailure=true;});
 assert.equal(x.report.ok,false);
 assert.equal(x.report.line.status,0);
 assert.equal(x.report.line.transportFailure,true);
 assert.equal(x.report.metaReceipts.supabase.safelyBlocked,true);
 assert.equal(x.report.metaReceipts.cloudflare.safelyBlocked,true);
 assert.ok(x.report.errors.some(e=>e.includes('LINE healthz')));
 assert.equal(x.requests.length,8);
 assert.doesNotMatch(JSON.stringify(x.report),/simulated transport error|secret|token/i);
});
test('independent receiver outage is reported while remaining health checks still complete',async()=>{
 const x=await exercise(r=>{r[supabaseUrl].transportFailure=true;});
 assert.equal(x.report.ok,false);
 assert.equal(x.report.metaReceipts.supabase.status,0);
 assert.equal(x.report.metaReceipts.supabase.transportFailure,true);
 assert.equal(x.report.metaReceipts.supabase.safelyBlocked,false);
 assert.equal(x.report.metaReceipts.cloudflare.safelyBlocked,true);
 assert.equal(x.report.line.bodyOk,true);
 assert.ok(x.report.errors.some(e=>e.includes('Supabase Meta 收件備援')));
 assert.equal(x.requests.length,8);
});
test('both failed providers still produce a complete nonpassing safety report',async()=>{
 const x=await exercise(r=>{r[lineUrl].transportFailure=true;r[cloudflareUrl].transportFailure=true;});
 assert.equal(x.report.ok,false);
 assert.equal(x.report.metaReceipts.supabase.safelyBlocked,true);
 assert.equal(x.report.metaReceipts.cloudflare.safelyBlocked,false);
 assert.equal(x.report.metaReceipts.cloudflare.transportFailure,true);
 assert.equal(x.requests.length,8);
 assert.ok(x.report.errors.some(e=>e.includes('Cloudflare Meta 收件備援')));
});

test('enabled receipt without independent Meta E2E/overlap gate is still safely blocked',async()=>{
 const x=await exercise(r=>{r[supabaseUrl]={status:503,body:{accepted:false,code:'verification_required',sent:false}};});
 assert.equal(x.report.ok,true);
 assert.equal(x.report.metaReceipts.supabase.safelyBlocked,true);
 assert.equal(x.report.metaReceipts.supabase.liveSendingVerified,false);
});
test('wrong code or misleading send state cannot masquerade as independently gated receipt',async()=>{
 for(const body of [
  {accepted:true,code:'verification_required',sent:false},
  {accepted:false,code:'verification_required',sent:true},
  {accepted:false,code:'verification_required'},
 ]){
  const x=await exercise(r=>{r[supabaseUrl]={status:503,body};});
  assert.equal(x.report.ok,false);
  assert.equal(x.report.metaReceipts.supabase.safelyBlocked,false);
 }
});

test('line health 8+ second latency is visible and fails even if HTTP 200 eventually succeeds',async()=>{
 const x=await exercise(null,{lineLatencyMs:9000});
 assert.equal(x.report.line.status,200);
 assert.equal(x.report.line.healthLatencyMs,9000);
 assert.equal(x.report.line.slowHealth,true);
 assert.equal(x.report.line.customerReplyE2EVerified,false);
 assert.equal(x.report.ok,false);
 assert.ok(x.report.errors.some(t=>t.includes('超過 8 秒')));
 assert.deepEqual(x.exits,[1,1]);
});
test('line response errors surface as a privacy-safe warning not guessed customer failure',async()=>{
 const x=await exercise(routes=>{
  routes[lineUrl].body.lastWebhookAt=new Date().toISOString();
  routes[lineUrl].body.lastReplySuccessAt='2026-10-01T00:00:00Z';
  routes[lineUrl].body.lastReplyError='PRIVATE TOKEN / PRIVATE CUSTOMER MESSAGE';
 });
 assert.equal(x.report.ok,true,'Unsupported follow/unfollow events can have no expected reply');
 assert.equal(x.report.line.replyFailureUnresolved,true);
 assert.ok(x.report.warnings.some(t=>t.includes('回覆失敗紀錄')));
 assert.doesNotMatch(JSON.stringify(x.report),/PRIVATE TOKEN|PRIVATE CUSTOMER MESSAGE/);
});
test('historical reply errors and successfully recovered LINE conversations are not recent incidents',async()=>{
 for(const fix of [
  {lastWebhookAt:'2026-09-01T00:00:00Z',lastReplySuccessAt:''},
  {lastWebhookAt:new Date(Date.now()-1000).toISOString(),
   lastReplySuccessAt:new Date().toISOString()}
 ]){
  const x=await exercise(routes=>Object.assign(routes[lineUrl].body,fix,
   {lastReplyError:'PRIVATE REPLY DETAIL'}));
  assert.equal(x.report.ok,true);
  assert.equal(x.report.line.replyFailureUnresolved,false);
  assert.deepEqual(x.report.warnings,[]);
  assert.doesNotMatch(JSON.stringify(x.report),/PRIVATE REPLY DETAIL/);
 }
});
test('LINE health data transfer failure is flagged without exposing URL secrets',async()=>{
 const x=await exercise(r=>{r[lineUrl].transportFailure=true;});
 assert.equal(x.report.line.customerReplyE2EVerified,false);
 assert.ok(Number.isFinite(x.report.line.healthLatencyMs));
 assert.equal(x.report.line.transportFailure,true);
});

test('new deployment uses boolean LINE error state without leaking a raw SDK message',async()=>{
 const x=await exercise(routes=>{
  routes[lineUrl].body.lastWebhookAt=new Date().toISOString();
  routes[lineUrl].body.lastReplySuccessAt='2026-10-01T00:00:00Z';
  routes[lineUrl].body.lastReplyErrorPresent=true;
  routes[lineUrl].body.lastReplyError='PRIVATE LINE SDK ERROR';
 });
 assert.equal(x.report.ok,true);
 assert.equal(x.report.line.replyFailureUnresolved,true);
 assert.ok(x.report.warnings.length>0);
 assert.doesNotMatch(JSON.stringify(x.report),/PRIVATE LINE SDK ERROR/);
});
test('recent slow customer event to LINE reply API acceptance is an actual latency incident',async()=>{
 const at=new Date().toISOString();
 const x=await exercise(routes=>Object.assign(routes[lineUrl].body,{
  lastCustomerReplyDisposition:'acknowledged',
  lastCustomerReplyDispositionAt:at,
  lastCustomerReplyAcknowledgedAt:at,
  lastCustomerReplyAckApproxMs:13740,
  lastCustomerResponseAccepted:true
 }));
 assert.equal(x.report.ok,false);
 assert.equal(x.report.line.recentCustomerReplyAckMs,13740);
 assert.equal(x.report.line.slowRecentCustomerReply,true);
 assert.equal(x.report.line.customerReplyE2EVerified,false);
 assert.ok(x.report.errors.some(e=>e.includes('客戶事件至回覆 API')));
});
test('recent customer event without LINE acceptance acknowledgement is surfaced independently',async()=>{
 const x=await exercise(routes=>Object.assign(routes[lineUrl].body,{
  lastCustomerEventProcessedAt:new Date().toISOString(),
  lastEventToLineAckApproxMs:600,
  lastCustomerResponseAccepted:false
 }));
 assert.equal(x.report.ok,false);
 assert.equal(x.report.line.recentReplyUnconfirmed,true);
 assert.equal(x.report.line.slowRecentCustomerReply,false);
 assert.ok(x.report.errors.some(e=>e.includes('沒有回覆 API 成功確認')));
});
test('new LINE silent or no-evidence event does not reuse legacy ACK or failure signals',async()=>{
 for(const disposition of ['silent','no_evidence']){
  const x=await exercise(r=>Object.assign(r[lineUrl].body,{
   lastCustomerReplyDisposition:disposition,lastCustomerReplyDispositionAt:new Date().toISOString(),
   lastCustomerReplyAcknowledgedAt:new Date().toISOString(),lastCustomerReplyAckApproxMs:99999,
   lastCustomerEventProcessedAt:new Date().toISOString(),lastEventToLineAckApproxMs:99999,
   lastCustomerResponseAccepted:false,lastWebhookAt:new Date().toISOString(),lastReplyErrorPresent:true,
   lastCustomerReplyFailureAt:'',lastCustomerReplySuccessAt:'',lastCustomerReplyFailureUnresolved:false
  }));
  assert.equal(x.report.ok,true);
  assert.equal(x.report.line.replyDispositionState,disposition);
  assert.equal(x.report.line.recentReplyAckObserved,false);
  assert.equal(x.report.line.recentCustomerReplyAckMs,null);
  assert.equal(x.report.line.recentReplyUnconfirmed,false);
  assert.equal(x.report.line.replyFailureUnresolved,false);
  assert.equal(x.report.line.customerReplyE2EVerified,false);
  assert.equal(x.requests.length,8);
 }
});
test('actual SDK failure survives a later silent event and only actual SDK ACK clears it',async()=>{
 const at=new Date(Date.now()-1000).toISOString();
 for(const [unresolved,successAt,expected] of [[true,'',true],[true,at,true],[false,at,false]]){
  const x=await exercise(r=>Object.assign(r[lineUrl].body,{
   lastCustomerReplyDisposition:'silent',lastCustomerReplyDispositionAt:new Date().toISOString(),
   lastCustomerReplyFailureAt:at,lastCustomerReplySuccessAt:successAt,lastCustomerReplyFailureUnresolved:unresolved,
   lastCustomerResponseAccepted:true,lastReplyErrorPresent:false
  }));
  assert.equal(x.report.ok,true,'silent event itself is not a reply failure');
  assert.equal(x.report.line.recentReplyUnconfirmed,false);
  assert.equal(x.report.line.recentReplyAckObserved,false);
  assert.equal(x.report.line.replyFailureEvidence,'explicit_sdk_history');
  assert.equal(x.report.line.replyFailureUnresolved,expected);
  assert.equal(x.report.warnings.some(m=>m.includes('回覆失敗紀錄')),expected);
 }
});
test('a stale SDK failure cannot become recent just because a new silent webhook arrives',async()=>{
 const x=await exercise(r=>Object.assign(r[lineUrl].body,{
  lastCustomerReplyDisposition:'silent',lastCustomerReplyDispositionAt:new Date().toISOString(),
  lastCustomerReplyFailureAt:'2026-09-01T00:00:00Z',lastCustomerReplySuccessAt:'',lastCustomerReplyFailureUnresolved:true,
  lastWebhookAt:new Date().toISOString(),lastReplyErrorPresent:true
 }));
 assert.equal(x.report.ok,true);
 assert.equal(x.report.line.replyFailureEvidence,'explicit_sdk_history');
 assert.equal(x.report.line.replyFailureUnresolved,false);
});
test('invalid or absent SDK history preserves legacy operational warning separately from a silent event',async()=>{
 for(const history of [{},{lastCustomerReplyFailureAt:'',lastCustomerReplySuccessAt:'',lastCustomerReplyFailureUnresolved:true}]){
  const x=await exercise(r=>Object.assign(r[lineUrl].body,{
   lastCustomerReplyDisposition:'silent',lastCustomerReplyDispositionAt:new Date().toISOString(),
   lastWebhookAt:new Date().toISOString(),lastReplyErrorPresent:true,...history
  }));
  assert.equal(x.report.ok,true);
  assert.equal(x.report.line.replyFailureEvidence,'legacy_unverified');
  assert.equal(x.report.line.replyFailureUnresolved,true);
  assert.equal(x.report.line.recentReplyUnconfirmed,false);
  assert.equal(x.report.line.recentReplyAckObserved,false);
 }
});
test('fresh explicit failure surfaces even if legacy success exists; stale failure is not a fresh incident',async()=>{
 for(const fresh of [true,false]){
  const x=await exercise(r=>Object.assign(r[lineUrl].body,{
   lastCustomerReplyDisposition:'failed',lastCustomerReplyDispositionAt:new Date(Date.now()-(fresh?0:3*3600000)).toISOString(),
   lastCustomerResponseAccepted:true,lastCustomerReplyAckApproxMs:30
  }));
  assert.equal(x.report.ok,!fresh);
  assert.equal(x.report.line.recentReplyUnconfirmed,fresh);
  assert.equal(x.report.line.recentReplyAckObserved,false);
 }
});
test('explicit ACK needs fresh ordered timestamps, never certifies phone delivery, and legacy success remains unverified',async()=>{
 const at=new Date().toISOString();
 for(const [patch,expected] of [
  [{lastCustomerReplyDisposition:'acknowledged',lastCustomerReplyDispositionAt:at,lastCustomerReplyAcknowledgedAt:at,lastCustomerReplyAckApproxMs:500},true],
  [{lastCustomerReplyDisposition:'acknowledged',lastCustomerReplyDispositionAt:at,lastCustomerReplyAcknowledgedAt:'',lastCustomerReplyAckApproxMs:500},false],
  [{lastCustomerReplyDisposition:'acknowledged',lastCustomerReplyDispositionAt:at,lastCustomerReplyAcknowledgedAt:new Date(Date.now()+1000).toISOString()},false],
  [{lastCustomerReplyDisposition:'acknowledged',lastCustomerReplyDispositionAt:'2026-09-01T00:00:00Z',lastCustomerReplyAcknowledgedAt:'2026-09-01T00:00:00Z'},false],
  [{lastCustomerReplyDisposition:'PRIVATE EVENT TEXT'},false],
  [{},false]
 ]){
  const x=await exercise(r=>Object.assign(r[lineUrl].body,{
   lastCustomerEventProcessedAt:at,lastCustomerResponseAccepted:true,lastEventToLineAckApproxMs:99999,...patch
  }));
  assert.equal(x.report.ok,true);
  assert.equal(x.report.line.recentReplyAckObserved,expected);
  assert.equal(x.report.line.customerReplyE2EVerified,false);
  assert.equal(x.report.line.lineReleaseReady,false);
  assert.doesNotMatch(JSON.stringify(x.report),/PRIVATE EVENT TEXT/);
 }
});
test('legacy live service without new latency counters stays unverified, not falsely zero',async()=>{
 const x=await exercise();
 assert.equal(x.report.line.recentCustomerReplyAckMs,null);
 assert.equal(x.report.line.customerReplyE2EVerified,false);
 assert.equal(x.report.line.slowRecentCustomerReply,false);
 assert.equal(x.report.ok,true);
});
test('old slow-event telemetry is not treated as a fresh customer incident',async()=>{
 const x=await exercise(routes=>Object.assign(routes[lineUrl].body,{
  lastCustomerEventProcessedAt:'2026-09-01T00:00:00Z',
  lastEventToLineAckApproxMs:65000,
  lastCustomerResponseAccepted:false
 }));
 assert.equal(x.report.ok,true);
 assert.equal(x.report.line.slowRecentCustomerReply,false);
 assert.equal(x.report.line.recentReplyUnconfirmed,false);
});


test('new user-approved public product is accepted when LINE actually matches latest authority',async()=>{
 const x=await exercise(routes=>{
  const master=routes[base+'public-product-master.json'].body;
  const newProduct={id:'new-approved-release',name:'新版核准商品',spec:'10g／包',usage:['每日一包']};
  master.products.push(newProduct);
  master.productCount=5;
  const line=routes[lineUrl].body;
  line.productCount=5;
  line.publicProductAuthority.products.push({...newProduct});
  // GEO is an independent authority consumer and must also reflect the
  // newly approved fifth public item in this fully-consistent fixture.
  routes[base+'geo-data.json'].body['@graph']
    .find(node=>node['@type']==='ItemList').numberOfItems=5;
 });
 assert.equal(x.report.ok,true);
 assert.deepEqual(x.report.errors,[]);
 assert.equal(x.report.master.productCount,5);
});

test('replacing an old item with a newly approved public item is not blocked by stale ID constants',async()=>{
 const x=await exercise(routes=>{
  const master=routes[base+'public-product-master.json'].body;
  const updated={id:'new-approved-product',name:'新版商品',spec:'100g／盒'};
  master.products[0]=updated;
  routes[lineUrl].body.publicProductAuthority.products[0]={...updated};
 });
 assert.equal(x.report.ok,true);
 assert.deepEqual(x.report.errors,[]);
});

test('LINE missing a newly approved public item is still a real cross-system mismatch',async()=>{
 const x=await exercise(routes=>{
  const master=routes[base+'public-product-master.json'].body;
  master.products.push({id:'new-approved-product',name:'新品',spec:'20g／包'});
  master.productCount=5;
 });
 assert.equal(x.report.ok,false);
 assert.ok(x.report.errors.some(s=>s.includes('LINE 產品筆數')));
 assert.ok(x.report.errors.some(s=>s.includes('LINE 公開商品 ID')));
});

test('actual LINE name, specification and latest approved daily-use mismatches are rejected',async()=>{
 for(const change of [
  (line,master)=>{master.products[0].name='正式新版名稱';line.publicProductAuthority.products[0].name='舊名稱';},
  (line,master)=>{master.products[0].spec='新版規格';line.publicProductAuthority.products[0].spec='舊規格';},
  (line,master)=>{master.products[1].usage=['每日 2 罐'];line.publicProductAuthority.products[1].usage=['每日 1～2 罐'];}
 ]){
  const x=await exercise(routes=>{
    change(routes[lineUrl].body,routes[base+'public-product-master.json'].body);
  });
  assert.equal(x.report.ok,false);
  assert.ok(x.report.errors.some(s=>/LINE 公開商品名稱|LINE 公開商品規格|LINE 商品每日使用文案/.test(s)));
 }
});

test('a working health endpoint with no customer chat proof is explicitly marked unverified',async()=>{
 const x=await exercise();
 assert.equal(x.report.ok,true,'Keep network health separate from customer E2E proof');
 assert.equal(x.report.line.webhookObservedSinceRestart,false);
 assert.equal(x.report.line.recentReplyAckObserved,false);
 assert.equal(x.report.line.customerReplyE2EVerified,false);
});


test('GitHub main and live Render SHA equality is required to confirm deployment',async()=>{
 const latest='a'.repeat(40);
 const current=await exercise(routes=>{
  routes[lineUrl].body.deploymentCommit=latest;
 },{expectedLineSha:latest});
 assert.equal(current.report.ok,true);
 assert.equal(current.report.line.deploymentCurrentVerified,true);
 assert.equal(current.report.line.deploymentDriftDetected,false);
 assert.equal(current.report.line.lineReleaseReady,false,'Unverified end-to-end customer reply prevents launch');
 assert.equal(current.report.line.customerReplyE2EVerified,false);
});
test('HTTP 200 from stale Render does not count as current LINE code',async()=>{
 const latest='b'.repeat(40),stale='c'.repeat(40);
 const x=await exercise(routes=>{
  routes[lineUrl].body.deploymentCommit=stale;
 },{expectedLineSha:latest});
 assert.equal(x.report.ok,true,'Read-only web health should remain separately observable');
 assert.equal(x.report.line.deploymentCurrentVerified,false);
 assert.equal(x.report.line.deploymentDriftDetected,true);
 assert.equal(x.report.line.latestMainCommit,'bbbbbbb');
 assert.equal(x.report.line.deployedCommit,'ccccccc');
 assert.ok(x.report.warnings.some(m=>m.includes('Render 線上版本落後')));
 assert.equal(x.report.line.lineReleaseReady,false);
});
test('missing or malformed Render commit cannot be misrepresented as a verified deployment',async()=>{
 for(const deploymentCommit of [undefined,'', 'shortsha','g'.repeat(40)]){
  const x=await exercise(routes=>{
   routes[lineUrl].body.deploymentCommit=deploymentCommit;
  },{expectedLineSha:'d'.repeat(40)});
  assert.equal(x.report.line.deploymentCurrentVerified,false);
  assert.equal(x.report.line.deploymentDriftDetected,false);
  assert.ok(x.report.warnings.some(m=>m.includes('未提供有效正式部署 SHA')));
 }
});
test('an ERP checkout SHA is not a LINE commit authority',async()=>{
 const x=await exercise(routes=>{
  routes[lineUrl].body.deploymentCommit='e'.repeat(40);
 });
 assert.equal(x.report.ok,true);
 assert.equal(x.report.line.deploymentCurrentVerified,false);
 assert.equal(x.report.line.latestMainCommit,null);
 assert.equal(x.report.line.deploymentDriftDetected,false);
});
test('the hourly monitor only resolves LINE main via read-only git; never deploys or contacts paying APIs',()=>{
 const yaml=readFileSync(join(__dirname,'../.github/workflows/n8n-readonly-monitor-scheduler.yml'),'utf8');
 assert.match(yaml,/git ls-remote https:\/\/github\.com\/TS15825868\/TS-LINE\.git refs\/heads\/main/);
 assert.match(yaml,/XJW_LINE_EXPECTED_SHA=/);
 assert.doesNotMatch(yaml,/render\.com\/deploy\/|trigger_deploy\(|cloudflare deploy/);
});

test('B2B ready uses existing GET, current LINE SHA and fresh signed receipt; no writes certified',async()=>{
 const latest='a'.repeat(40);
 const x=await exercise(r=>Object.assign(r[lineUrl].body,{deploymentCommit:latest,b2bPersistenceEnabled:true,b2bTransport:{verified:true,intakeEnabled:true,checkedAt:new Date().toISOString()}}),{expectedLineSha:latest});
 assert.equal(x.report.line.b2bTransport.state,'verified_readonly');
 assert.equal(x.report.line.b2bTransport.readOnlyReady,true);
 assert.equal(x.report.line.b2bTransport.actualOrderWriteVerified,false);
 assert.equal(x.report.line.b2bTransport.googleCrmWriteVerified,false);
 assert.equal(x.requests.length,8);
});
test('B2B missing, stale, future, unsigned, disabled or wrong deployment never certify readiness',async()=>{
 const latest='a'.repeat(40);
 for(const patch of [{b2bTransport:undefined},{b2bTransport:{verified:true,intakeEnabled:true,checkedAt:new Date(Date.now()-21*60000).toISOString()}},{b2bTransport:{verified:true,intakeEnabled:true,checkedAt:new Date(Date.now()+120000).toISOString()}},{b2bTransport:{verified:false,intakeEnabled:true,checkedAt:new Date().toISOString()}},{b2bPersistenceEnabled:false},{deploymentCommit:'b'.repeat(40)},{ok:false},{credentialsConfigured:false},{orderOpen:false}]){
  const x=await exercise(r=>Object.assign(r[lineUrl].body,{deploymentCommit:latest,b2bPersistenceEnabled:true,b2bTransport:{verified:true,intakeEnabled:true,checkedAt:new Date().toISOString()}},patch),{expectedLineSha:latest});
  assert.equal(x.report.line.b2bTransport.readOnlyReady,false);
  assert.equal(x.report.line.b2bTransport.googleCrmWriteVerified,false);
 }
});


test('public service policy checks live LINE against the latest website authority without publishing or writing',async()=>{
 const x=await exercise();
 assert.equal(x.report.line.publicServicePolicy.readOnlyVerified,true);
 assert.ok(x.requests.includes(policyUrl));
 assert.equal(x.report.line.customerReplyE2EVerified,false);
 for(const key of ['storeHours','storeHolidayNote']){
  const y=await exercise(r=>{r[lineUrl].body[key]='舊固定營業時間';});
  assert.equal(y.report.ok,false);assert.equal(y.report.line.publicServicePolicy.state,'runtime_mismatch');
 }
});
test('a new approved service wording is accepted without freezing legacy hours',async()=>{
 const x=await exercise(r=>{
  r[policyUrl].body.serviceHours.lineOA='新版正式客服服務說明';
  r[lineUrl].body.storeHours='新版正式客服服務說明';
 });
 assert.equal(x.report.ok,true);assert.equal(x.report.line.publicServicePolicy.readOnlyVerified,true);
});
test('missing or unsupported website authority is never a verified public service policy',async()=>{
 for(const patch of [{status:403},{body:'<html>not found</html>'},{body:{authority:'old',serviceHours:fixtureService}},{body:{authority:'user-confirmed-current',brandNaming:{publicBrandName:'仙加味'},serviceHours:{...fixtureService,publicStorefrontHours:true}}}]){
  const x=await exercise(r=>Object.assign(r[policyUrl],patch));
  assert.equal(x.report.ok,false);assert.equal(x.report.line.publicServicePolicy.state,'authority_unverified');
 }
});
