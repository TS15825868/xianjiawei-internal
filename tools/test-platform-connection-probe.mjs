import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {probePublisherConnections} from '../src/platform-connection-probe.js';
import {probePlatforms,blockingPlatformFailures} from '../src/system-readiness.js';

test('Threads Work handoff never claims a remote verified or automatically publishing channel',async()=>{
 const result=await probePublisherConnections({});
 const t=result.platforms.Threads;
 assert.equal(t.externalScheduler,'Metricool');
 assert.equal(t.account,'xianjiawei.tw');
 assert.equal(t.directConfigured,false);
 assert.equal(t.connected,null);
 assert.equal(t.verified,false);
 assert.equal(t.externalSchedulerReady,false);
 assert.equal(t.externalSchedulerLiveVerified,false);
 assert.equal(t.operational,false);
 assert.equal(t.verificationRequired,true);
 assert.equal(t.status,'metricool_external_publish_unverified');
 assert.equal(result.all_automatic_channels_configured,false);
 assert.equal(result.all_external_schedulers_verified,false);
 assert.ok(result.verification_required_platforms.includes('Threads'));
 assert.ok(!result.operational_platforms.includes('Threads'));
 assert.equal(result.publishes_content,false);
});
test('configuring a Threads webhook without official remote proof remains unverified',async()=>{
 const env={THREADS_PUBLISH_WEBHOOK_URL:'https://example.test/disabled-threads',
  THREADS_PUBLISH_WEBHOOK_TOKEN:'dummy-local-only'};
 const result=await probePublisherConnections(env),t=result.platforms.Threads;
 assert.equal(t.webhookConfigured,true);
 assert.equal(t.operational,false);
 assert.equal(t.verified,false);
 assert.equal(t.connected,null);
 assert.equal(t.verificationRequired,true);
 assert.equal(result.all_configured_channels_operational,false);
 assert.equal(result.all_external_schedulers_verified,false);
});
test('Threads proof pending does not disable other platforms or permit publication',async()=>{
 const readiness=await probePlatforms({});
 const t=readiness.platforms.Threads;
 assert.equal(t.ok,false);
 assert.equal(t.verified,false);
 assert.equal(t.operational,false);
 assert.equal(t.name,'Threads');
 assert.equal(readiness.publishes_content,false);
 assert.deepEqual(blockingPlatformFailures(readiness),[]);
});
test('LINE VOOM manual-only channel remains manual, never automatic',async()=>{
 const readiness=await probePublisherConnections({});
 const item=readiness.platforms['LINE VOOM'];
 assert.equal(item.manualRequired,true);
 assert.equal(item.mode,'manual');
 assert.equal(item.verified,false);
 assert.equal(item.directConfigured,false);
});

const googleEnv={
 GOOGLE_OAUTH_CLIENT_ID:'mock',GOOGLE_OAUTH_CLIENT_SECRET:'mock',
 GOOGLE_OAUTH_REFRESH_TOKEN:'mock',GOOGLE_BUSINESS_ACCOUNT_ID:'accounts/123',GOOGLE_BUSINESS_LOCATION_ID:'locations/10'
};
async function mockGoogleProbe(t,accountResponse,env=googleEnv){
 const calls=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  calls.push([new URL(url).hostname,options?.method||'GET']);
  if(calls.length===1)return Response.json({access_token:'synthetic'});
  if(calls.length===2)return accountResponse();
  assert.fail('Unexpected extra network call');
 });
 const result=await probePublisherConnections(env);
 assert.deepEqual(calls,[['oauth2.googleapis.com','POST'],['mybusinessaccountmanagement.googleapis.com','GET']]);
 assert.equal(result.publishes_content,false);
 return result.platforms['Google 商家'];
}
test('Google OAuth refresh success with account API 403 is not operational',async(t)=>{
 const google=await mockGoogleProbe(t,()=>Response.json({}, {status:403}));
 assert.equal(google.oauthRefreshVerified,true);
 assert.equal(google.accountApiStatus,403);
 assert.equal(google.accountIdentityVerified,false);
 assert.equal(google.connected,false);
 assert.equal(google.operational,false);
 assert.equal(google.status,'google_account_api_unavailable');
});
test('Google OAuth refresh success with accounts timeout is not operational',async(t)=>{
 const google=await mockGoogleProbe(t,()=>{throw new DOMException('Timed out','AbortError');});
 assert.equal(google.oauthRefreshVerified,true);
 assert.equal(google.accountApiStatus,0);
 assert.equal(google.accountIdentityVerified,false);
 assert.equal(google.connected,false);
 assert.equal(google.operational,false);
 assert.equal(google.status,'google_account_probe_timeout_or_network_error');
});
test('Google successful account list with unexpected account does not verify identity',async(t)=>{
 const google=await mockGoogleProbe(t,()=>Response.json({accounts:[{name:'accounts/999'}],nextPageToken:'unread'}));
 assert.equal(google.accountApiReachable,true);
 assert.equal(google.accountIdentityVerified,false);
 assert.equal(google.connected,false);
 assert.equal(google.operational,false);
 assert.equal(google.status,'google_configured_account_not_verified');
});
test('Google successful account list verifies the configured account only',async(t)=>{
 const google=await mockGoogleProbe(t,()=>Response.json({accounts:[{name:'accounts/123'}]}),{
   ...googleEnv,GOOGLE_BUSINESS_ACCOUNT_ID:'123'
 });
 assert.equal(google.oauthRefreshVerified,true);
 assert.equal(google.accountApiReachable,true);
 assert.equal(google.accountIdentityVerified,true);
 assert.equal(google.connected,true);
 assert.equal(google.operational,true);
 assert.equal(google.status,'connected');
});

test('live Threads external route is labeled pending, never as verified or direct-connected',async()=>{
  const readinessSource=readFileSync(new URL('../assets/js/publishing-readiness-ui.js',import.meta.url),'utf8');
  const root={dataset:{},innerHTML:'',querySelectorAll:()=>[],append(){}};
  const summary={dataset:{},innerHTML:''};
  const external={mode:'metricool_external',externalScheduler:'Metricool',directConfigured:false,configured:false,connected:null,verified:false,operational:false,unconfigured:true,verificationRequired:true,reason:'尚未核對遠端發布回執'};
  const externalBefore=JSON.stringify(external);
  const fixture={ok:true,worker:{ok:true},d1:{ok:true},access:{ok:true},login:{ok:true},platformProbe:{platforms:{Threads:external,Instagram:{configured:true,degraded:true,operational:true},'Google 商家':{configured:false,unconfigured:true,operational:false},Facebook:{configured:true,operational:true,ok:true}}},blockingPlatformFailures:['Threads']};
  const document={readyState:'loading',documentElement:{dataset:{}},querySelector:s=>s==='#readinessSummary'?root:s==='#platformSummary'?summary:null,querySelectorAll:()=>[],addEventListener(){},dispatchEvent(){}};
  const window={};
  const context=vm.createContext({document,window,AbortController,fetch:async url=>({ok:true,text:async()=>JSON.stringify(url.includes('readiness')?fixture:{ok:true})}),setTimeout:()=>0,clearTimeout(){},setInterval:()=>0,queueMicrotask,MutationObserver:class{observe(){}},CustomEvent:class{}});
  vm.runInContext(readinessSource,context);
  await window.XJWPublishingReadiness.runBlocking({full:true});
  assert.match(root.innerHTML,/Threads<\/strong><small>Metricool 待回執/);
  assert.match(root.innerHTML,/直接發布 API 未設定/);
  assert.match(root.innerHTML,/尚未驗證外部正式排程與發布回執/);
  assert.match(summary.innerHTML,/class="platform-chip manual"[^>]*>Threads：Metricool 外部排程｜待回執/);
  assert.doesNotMatch(summary.innerHTML,/Threads：未設定|Threads：Metricool 已連線/);
  assert.match(summary.innerHTML,/Instagram：Webhook 備援/);
  assert.match(summary.innerHTML,/Google 商家：未設定/);
  assert.match(summary.innerHTML,/Facebook：已連線/);
  assert.equal(window.XJWPublishingReadiness.isPublishReady(),false,'existing blocking gate remains active');
  assert.equal(JSON.stringify(fixture.platformProbe.platforms.Threads),externalBefore);
  // Do not infer an external route from an unrelated unconfigured item.
  fixture.platformProbe.platforms.Threads={mode:'unconfigured',configured:false,operational:false,unconfigured:true};
  await window.XJWPublishingReadiness.runBlocking({full:true});
  assert.match(summary.innerHTML,/Threads：未設定/);
  // Preserve the existing verified state when probe evidence explicitly marks it operational.
  fixture.platformProbe.platforms.Threads={...external,operational:true,ok:true,externalSchedulerLiveVerified:true,unconfigured:false};
  await window.XJWPublishingReadiness.runBlocking({full:true});
  assert.match(summary.innerHTML,/class="platform-chip ready"[^>]*>Threads：Metricool 已連線/);
  assert.equal(window.XJWPublishingReadiness.isPublishReady(),false,'rendered verified label cannot alter independent blocking gate');
});
