import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const html=readFileSync(new URL('../publishing.html',import.meta.url),'utf8');
const source=readFileSync(new URL('../assets/js/publishing-app-v2.js',import.meta.url),'utf8');

test('publishing quick filters use real status values, and missing media is scoped to loaded posts',async()=>{
  const statusButtons=['pending_review','scheduled','failed'].map(status=>({
    dataset:{filterStatus:status},attrs:{},setAttribute(key,value){this.attrs[key]=value;}
  }));
  for(const b of statusButtons)assert.ok(html.includes(`data-filter-status="${b.dataset.filterStatus}" aria-pressed="false"`));
  assert.match(html,/缺素材（已載入）/);
  const missing={disabled:true,attrs:{},setAttribute(key,value){this.attrs[key]=value;}};
  const note={textContent:''},root={dataset:{},innerHTML:'',querySelectorAll:()=>[]};
  const drop={value:'all',addEventListener(){}},search={value:'',addEventListener(){}};
  const filters={querySelectorAll:()=>statusButtons,querySelector:q=>q==='[data-filter-missing-media]'?missing:null};
  const map={'#postQuickFilters':filters,'#postFilterResult':note,'#listRoot':root,'#statusFilter':drop,'#searchInput':search};
  const listeners={};
  const document={
    readyState:'loading',querySelector:q=>map[q]||null,querySelectorAll:()=>[],
    addEventListener:(n,fn)=>{listeners[n]=fn;},dispatchEvent(){}
  };
  const ctx=vm.createContext({document,window:{},URLSearchParams,requestAnimationFrame:()=>0,CustomEvent:function(){}});
  vm.runInContext(source+'\n;globalThis.t={state,renderList,renderQuickFilters,hasAttachedMedia,bind,queryPath};load=async()=>{globalThis.loads=(globalThis.loads||0)+1};',ctx);
  const {state,renderList,renderQuickFilters,hasAttachedMedia,bind,queryPath}=ctx.t;
  renderQuickFilters();
  assert.equal(missing.disabled,true);
  assert.equal(hasAttachedMedia({video_url:'https://test.invalid/a.mp4'}),true);
  assert.equal(hasAttachedMedia({media_set:[{url:'https://test.invalid/a.jpg'}]}),true);
  assert.equal(hasAttachedMedia({image_url:' ',media_set:[{}]}),false);
  state.items=[{id:'a',title:'完整素材',status:'pending_review',image_url:'https://test.invalid/a.jpg'}];
  state.total=7;
  state.listLoaded=true;
  renderList();
  assert.equal(missing.disabled,false);
  bind();

  const click=(selector,button)=>listeners.click({target:{closest:q=>q===selector?button:null}});
  click('[data-filter-missing-media]',missing);
  assert.equal(missing.attrs['aria-pressed'],'true');
  assert.match(root.innerHTML,/已載入的貼文沒有缺素材/);
  assert.match(root.innerHTML,/data-load-more/);
  assert.match(note.textContent,/1／7 篇，其中 0 篇/);
  assert.equal(ctx.loads,undefined,'local media filter does not query D1');
  state.items.push({id:'b',title:'需要補素材',status:'pending_review'});
  renderList();
  assert.match(root.innerHTML,/需要補素材/);
  assert.doesNotMatch(root.innerHTML,/完整素材/);
  assert.match(note.textContent,/2／7 篇，其中 1 篇/);

  search.value='萬華';
  click('[data-filter-status]',statusButtons[1]);
  assert.equal(drop.value,'scheduled');
  assert.equal(statusButtons[1].attrs['aria-pressed'],'true');
  const params=new URLSearchParams(queryPath().split('?')[1]);
  assert.equal(params.get('status'),'scheduled');
  assert.equal(params.get('q'),'萬華');
  assert.equal(ctx.loads,1);
});

test('live Threads external route is labeled pending, never as verified or direct-connected',async()=>{
  const readinessSource=readFileSync(new URL('../assets/js/publishing-readiness-ui.js',import.meta.url),'utf8');
  const root={dataset:{},innerHTML:'',querySelectorAll:()=>[],append(){}};
  const summary={dataset:{},innerHTML:''};
  const external={mode:'metricool_external',externalScheduler:'Metricool',directConfigured:false,configured:false,connected:null,verified:false,operational:false,unconfigured:true,verificationRequired:true,reason:'尚未核對遠端發布回執'};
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
  assert.deepEqual(fixture.platformProbe.platforms.Threads,external);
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

test('partial public receipt card uses the server reason, hides mutations and preserves viewing',()=>{
  const document={readyState:'loading',querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){}};
  const ctx=vm.createContext({document,window:{}});
  vm.runInContext(source+'\n;globalThis.t={card,state};',ctx);
  const evidence={partial:true,reason:'Instagram／Threads 已讀回相同文案，Facebook 個別貼文回執及外部媒體位元尚未獨立核對。<script>alert(1)</script>'};
  const original={id:'exact-held',title:'測試料理',copy:'家常料理',status:'pending_review',platforms:['Facebook','Instagram','Threads']};
  for(const status of ['draft','pending_review','approved','scheduled','manual_required']){
    const html=ctx.t.card({...original,status,partial_public_receipt_hold:evidence});
    assert.match(html,/data-partial-public-receipt-hold="1"/);
    assert.match(html,/data-locked="true"/);
    assert.match(html,/外部發布回執核對中｜僅供查看/);
    assert.match(html,/Facebook 個別貼文回執及外部媒體位元尚未獨立核對/);
    assert.match(html,/&lt;script&gt;/);
    assert.match(html,/data-post-view=/);
    assert.doesNotMatch(html,/data-post-edit=|data-post-status=|data-post-schedule=|data-post-publish-now=|data-post-approve-now=|data-post-prepare-human-review=/);
  }
  const normal=ctx.t.card(original);
  assert.match(normal,/data-post-edit=/);
  assert.match(normal,/data-post-approve-now=/);
  assert.doesNotMatch(normal,/data-partial-public-receipt-hold/);
});

test('every content-audit action is disabled directly in new card markup, while edit/view and rollback remain available',()=>{
 const document={readyState:'loading',querySelector:()=>null,querySelectorAll:()=>[],addEventListener(){}};
 const ctx=vm.createContext({document,window:{}});
 vm.runInContext(source+'\n;globalThis.t={card,state};',ctx);
 const base={id:'isolated',updated_at:'current',title:'測試料理',copy:'家常料理',image_url:'https://example.invalid/image.jpg',image_alt:'家常料理',platforms:['Facebook'],approved_by:'owner@example.invalid'};
 for(const [status,count] of [['draft',1],['pending_review',3],['approved',2],['scheduled',2]]){
  const html=ctx.t.card({...base,status});
  assert.match(html,/data-content-audit="pending"/);
  const buttons=[...html.matchAll(/<button[^>]*>/g)].map(x=>x[0]);
  const gated=buttons.filter(x=>/data-post-status="(?:pending_review|approved)"|data-post-approve-now=|data-post-schedule=|data-post-publish-now=/.test(x));
  assert.equal(gated.length,count,status);
  for(const button of gated){assert.match(button,/\bdisabled\b/);assert.match(button,/data-content-audit-disabled="1"/);}
  for(const button of buttons.filter(x=>/data-post-edit=|data-post-view=|data-post-status="draft"/.test(x)))assert.doesNotMatch(button,/\bdisabled\b/);
 }
});
