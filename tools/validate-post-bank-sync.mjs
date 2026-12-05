import fs from 'node:fs';
import assert from 'node:assert/strict';
import vm from 'node:vm';
const read=path=>fs.readFileSync(path,'utf8');
const must=(ok,message)=>{if(!ok)throw new Error(message)};
const sync=read('assets/js/post-bank-sync.js');
const html=read('publishing.html');
const pkg=read('package.json');
const gate=read('src/publishing-review-gate-entry.js');
const productGuard=read('assets/js/product-authority-guard.js');
const mediaPolicy=read('assets/js/formal-media-policy-v20260810.js');

for(const token of ['ERP_ORIGIN','private-local','MAX_PRIVATE_FILE_BYTES',"file.type='file'","api('/me')","schema!=='xjw-post-bank-export-v1'",'validateExport(data)',"retired_assets_removed!==true",'products-v3','products-v2','post_count_matches_current_catalog','new Set(ids).size!==posts.length','WRITE_CONCURRENCY=4','protectedPost(post)','campaignHold(post)','existingIdentity(existing)','existingIds','legacyTitles','missingPosts(active,existing)',"SOURCE_PREFIX='公開母庫:'",'needs_generation','/regeneration-ready','data-sync-post-bank','window.confirm']) must(sync.includes(token),`目前貼文母庫同步缺少安全能力：${token}`);

const syncVersion=sync.match(/const VERSION=['\"]([^'\"]+)['\"]/i)?.[1]||'';
must(syncVersion&&/post-bank-sync/i.test(syncVersion),'貼文母庫同步工具必須有能力版本識別');
must(!/post-bank-export\.html|createElement\('iframe'\)|addEventListener\('message'/.test(sync),'不得再依賴公開匯出頁、跨站 iframe 或 postMessage');
must(!sync.includes('KNOWN_REGENERATION_MINIMUM'),'貼文母庫不得用歷史重生成數量門檻阻擋新版');
must(!sync.includes('event.data.runtime!==EXPORT_RUNTIME'),'貼文母庫不得要求 exporter 舊 runtime 逐字相等');
must(!sync.includes('event.data.product_image_version!==PRODUCT_IMAGE_VERSION'),'貼文母庫不得要求產品圖舊快取版號逐字相等');
must(!sync.includes('posts.length!==500')&&!sync.includes('posts.length===500'),'貼文母庫不得再把剛好500篇當正確性條件');
must(!sync.includes("post_count_500"),'貼文母庫不得再要求歷史500篇 capability');
must(sync.includes('if(posts.length<1)'),'目前母庫必須至少有可同步內容');
must(sync.includes('Number(data.post_count||posts.length)!==posts.length'),'母庫宣告數量必須跟目前實際內容一致');
must(sync.includes("new Set(ids).size!==posts.length"),'母庫ID重複時必須拒絕同步');
must(sync.includes("if(id)existingIds.add(id)"),'正式母庫資料必須以source id去重');
must(sync.includes("else{const title=titleOf(post);if(title)legacyTitles.add(title)}"),'只有無source id的舊資料才允許用標題相容去重');
must(!sync.includes("existingTitles=new Set(existing.map"),'不得用全部既有標題去重，避免不同ID同標題被誤刪');
must(sync.includes("filter(p=>!protectedPost(p)&&!campaignHold(p))"),'同步必須排除已發布鎖定與活動冷卻');
must(sync.includes("const requires=needsGeneration(post),image=requires?'':absoluteImage(post.image_url)"),'需重生成貼文不得帶入舊錯圖');
must(sync.includes("if(needsGeneration(post)&&image)"),'匯入前必須拒絕需重生成卻仍帶錯圖');
must(sync.includes("caps[key]!==true"),'同步端必須驗 exporter 目前安全能力，而非歷史版號');
must(!sync.includes('/publish-now'),'母庫同步不得呼叫立即發布');
must(!sync.includes("status:'approved'")&&!sync.includes("status:'scheduled'")&&!sync.includes("status:'published'"),'母庫同步不得自行建立已核准／排程／發布狀態');
must(gate.includes('/regeneration-ready')&&gate.includes("status='pending_review'"),'安全候選送待審核必須由正式review gate處理');

must(pkg.includes('assets/js/post-bank-sync.js'),'部署包沒有包含母庫同步工具');
must(!html.includes('<script src="/assets/js/post-bank-sync.js'),'手機正式首屏不得同步載入母庫工具；母庫同步保留在部署包並由後端／Workflow處理');
must(html.includes('母庫可持續增加')&&html.includes('不設固定篇數上限'),'貼文中心必須清楚表達母庫可持續增加且不鎖歷史固定篇數');
const normalized=html.replace(/\s+/g,'');
const hasAny=patterns=>patterns.some(p=>p.test(normalized));
must(hasAny([/圖不符合.*文案不符合.*全部重新生成/,/重新生成.*圖.*文案/]),'貼文系統沒有提供圖／文案重新生成入口');
must(/原核准自動失效/.test(normalized)||/撤銷舊核准/.test(normalized),'貼文系統沒有說明修改／重生成後舊核准會失效');
must(hasAny([/完成後.*重新進入AI品質流程/]),'貼文系統沒有說明重生成完成後必須重新進入AI品質流程');
must(html.includes('不自動取得發布核准')&&gate.includes("status='pending_review'"),'AI品質流程不得跳過重新驗證或獨立發布核准');
must(/不自動取得發布核准.{0,20}不自動排程.{0,20}不自動發布/.test(normalized),'貼文系統沒有說明重生成不得自動取得發布核准／排程／發布');
must(/16項/.test(normalized)&&(/重新完成/.test(normalized)||/重跑/.test(normalized)||/審核/.test(normalized)),'貼文系統沒有保留16項重新審核能力說明');

for(const token of ['customerProductImageAuthority','detailedDmAuthority','dm-final','trial-poster-small-boss-official-v20260814','productIdentityReference','products-v3']) must(productGuard.includes(token),`目前產品媒體角色權威缺少：${token}`);
must(/customerProductImageAuthority:['\"][^'\"]+-verified-original-full-package['\"]/.test(productGuard),'正式產品圖應跟隨新版已核准原始包裝主圖，不可鎖死20260812顧客圖版本');
must(!productGuard.includes('/images/products-v2/'),'產品媒體權威不得回退products-v2');
for(const token of ['formalProductMedia','actualProductReference','products-v3','user_zip_approved','needs_binary_sync','regenerate_if_missing']) must(mediaPolicy.includes(token),`正式媒體政策缺少目前能力：${token}`);
must(html.includes('products-v3只作產品本體身份、包裝與比例校正')||html.includes('products-v3只作產品身份、包裝與比例校正'),'貼文中心必須把products-v3說明為身份／包裝／比例校正，而不是一般顧客主圖');
must((html.includes('一般產品貼文只用六張正式產品圖')||html.includes('一般產品貼文使用正式產品原圖'))&&html.includes('詳細DM')&&(html.includes('試喝文固定用目前核准')||html.includes('試喝圖各自使用核准素材')),'貼文中心必須清楚分離一般產品圖、詳細DM與試喝圖角色');

console.log('PASS：貼文母庫採目前能力驗收：張數動態、ID唯一、需重生成清舊圖、已發布／活動冷卻保護、不自動核准／排程／發布；母庫同步不再佔用iPhone首屏，正式產品圖、詳細DM、試喝圖與products-v3參考角色仍分離。');

const good=(id,extra={})=>({id,title:id,copy:'隔離測試文案',...extra});
const fixture=posts=>({schema:'xjw-post-bank-export-v1',runtime:'isolated-test-export',retired_assets_removed:true,product_image_authority:'products-v3',post_count:posts.length,capabilities:Object.fromEntries(['current_post_count','post_count_matches_current_catalog','unique_post_ids','products_v3_authority','products_v2_forbidden','regeneration_clears_old_image'].map(k=>[k,true])),posts});
const localFile=data=>({size:JSON.stringify(data).length,text:async()=>JSON.stringify(data)});
const activeOwner={role:'owner',active:1};
function setup({actor=activeOwner,origin='https://xianjiawei-internal.tung314069.workers.dev',allow=true,http=200}={}){
 const calls=[],messages=[],confirmations=[];
 const window={location:{origin},confirm:text=>{confirmations.push(text);return allow;}};
 const root={appendChild:n=>messages.push(n.textContent)};
 const document={readyState:'loading',addEventListener(){},getElementById:()=>root,createElement:()=>({remove(){}}),querySelector:()=>null,dispatchEvent(){}};
 const fetch=async(path,options={})=>{
  calls.push([path,options.method??'GET']);
  let response;
  if(path==='/api/me'){response=JSON.stringify(actor);return {text:async()=>response,ok:http===200,status:http};}
  if(path.startsWith('/api/posts?'))response=JSON.stringify({items:[{title:'已存在',image_source:'公開母庫:existing|candidate'}],total:1});
  else if(path==='/api/posts'&&options.method==='POST'){assert.equal(JSON.parse(options.body).title,'new');response=JSON.stringify({id:'isolated-new'});}
  else throw new Error('unexpected request: '+path);
  return {text:async()=>response,ok:true,status:200};
 };
 vm.runInNewContext(sync,{window,document,fetch,setTimeout(){},CustomEvent:class{}});
 return {app:window.XJWPostBankSync,calls,messages,confirmations,button:{dataset:{},disabled:false,textContent:'匯入私人母庫'}};
}
const base=fixture([good('new',{image_status:'needs_generation'})]);
const loader=setup();
await assert.rejects(()=>loader.app.loadBank(),/先選擇/);
await assert.rejects(()=>loader.app.loadBank({size:1,text:async()=>'{'}),/JSON/);
await assert.rejects(()=>loader.app.loadBank({size:6*1024*1024,text:async()=>{throw Error('must not read')}}),/超過/);
await assert.rejects(()=>loader.app.loadBank(localFile(fixture([good('same'),good('same')]))),/重複ID/);
assert.equal((await loader.app.loadBank(localFile(base))).posts[0].id,'new');
for(const test of [
 {options:{origin:'https://ts15825868.github.io'},expected:[],file:localFile(base)},
 {options:{actor:{role:'content',active:1}},expected:[['/api/me','GET']],file:localFile(base)},
 {options:{actor:{role:'owner',active:0}},expected:[['/api/me','GET']],file:localFile(base)},
 {options:{http:401,actor:{error:'login required'}},expected:[['/api/me','GET']],file:localFile(base)},
 {options:{},expected:[['/api/me','GET']],file:undefined},
 {options:{allow:false},expected:[['/api/me','GET']],file:localFile(base)},
 {options:{},expected:[['/api/me','GET']],file:{size:1,text:async()=>'{'}},
 {options:{},expected:[['/api/me','GET']],file:localFile(fixture([good('dup'),good('dup')]))}
]){
 const run=setup(test.options);
 await run.app.sync(run.button,test.file,{apply:true});
 assert.deepEqual(run.calls,test.expected);
 assert.equal(run.button.disabled,false);
}
const approved=setup();
await approved.app.sync(approved.button,localFile(fixture([good('new',{image_status:'needs_generation'}),good('existing'),good('already-published',{status:'published'}),good('held',{campaign_hold:true})])),{apply:true});
assert.equal(approved.confirmations.length,1);
assert.deepEqual(approved.calls,[['/api/me','GET'],['/api/posts?limit=60&offset=0','GET'],['/api/posts','POST']]);
console.log('PASS: private local file, size, JSON, duplicate IDs, origin, live owner profile and cancellation guards; dedup and holds preserved in isolated mocked flow.');

const archiveFixture=()=>{
 const draft=Array.from({length:21},(_,n)=>good('isolate-draft-'+n,{status:'pending_review',publish_allowed:false,...(n===0?{campaign_hold:true}:{}),...(n===1?{product_refs:['guilu-jiao','guilu-drink-180']}:{}),...(n===2?{product_refs:['guilu-tangkuai']}:{}),...(n===3?{product_refs:['unknown-historical-item']}:{}),...(n===4?{product_refs:['guilu-gao','luerong-fen']}:{}),...(n===5?{product_refs:['guilu-drink-30']}:{}),...(n===6?{image_url:'invalid-non-live-path',auto_publish:false}:{}),}));
 const published=Array.from({length:2},(_,n)=>good('isolate-published-'+n,{status:'published',prevent_republish:true,do_not_republish:true,publish_allowed:false}));
 return {version:'current-public-posts-authority-20260820-v8-six-public-products',authority:'TS15825868/xianjiawei',privacy:'public-safe-marketing-content-only',updatedAt:'2026-08-20',productAuthority:{textAuthority:'public-product-master.json'},publishing_defaults:{publish_allowed:false,schedule_enabled:false,auto_publish:false,auto_schedule:false,auto_approve:false},counts:{total:23,pending_review:21,published_locked:2},posts:[...draft,...published]};
};
const archive=archiveFixture();
const archived=setup();
const summary=await archived.app.loadBank(localFile(archive));
assert.deepEqual(JSON.parse(JSON.stringify(summary)),{kind:'archive-preview',total:23,pending:21,published:2,held:1,retiredOrUnrecognized:3,actionable:0});
assert.equal(Object.isFrozen(summary),true);
await archived.app.sync(archived.button,localFile(archive),{apply:true});
assert.deepEqual(archived.calls,[['/api/me','GET']]);
assert.deepEqual(archived.confirmations,[]);
assert(archived.messages[0].includes('備份僅供核對'));
const defaultPreview=setup();
await defaultPreview.app.sync(defaultPreview.button,localFile(base));
assert.deepEqual(defaultPreview.calls,[['/api/me','GET']]);
assert.deepEqual(defaultPreview.confirmations,[]);
for(const mutate of [
 data=>{data.counts.pending_review=100;},
 data=>{data.posts[1].id=data.posts[0].id;},
 data=>{data.posts[0].auto_publish=true;},
 data=>{data.posts[21].prevent_republish=false;},
 data=>{data.productAuthority.textAuthority='untrusted';}
]){
 const invalid=archiveFixture();mutate(invalid);
 await assert.rejects(()=>archived.app.loadBank(localFile(invalid)),/歷史備份/);
}
console.log('PASS: historical archive is structurally validated, inert even with apply enabled, and normal file import previews without writes by default.');
