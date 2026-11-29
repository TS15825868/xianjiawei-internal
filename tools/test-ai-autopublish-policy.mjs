import test from 'node:test';
import assert from 'node:assert/strict';
import {assessAutopublishCandidate} from '../src/ai-autopublish-policy.js';
import {aiApprovedChannels,approvedAiImageSource,ensureAiSchema} from '../src/ai-quality-review.js';
import {aiScheduleFresh,metricoolChannels,metricoolBody,metricoolScheduleCapacity} from '../src/metricool-sync.js';
import {recordAiReview,aiGate} from '../src/ai-quality-review.js';
import qualityEvidence from '../src/ai-quality-evidence.cjs';
import {createHash} from 'node:crypto';
const valid={status:'approved',approved_by:'owner@example.com',review_note:'AI審核：AI_APPROVED；',image_approved:1,copy:'在家準備一壺溫熱的紅棗茶，聊聊仙加味的漢方飲食文化。',image_url:'https://example.com/image.jpg',platforms:['facebook','instagram','threads']};
const checks=Object.fromEntries(['aiEvidenceValid','humanApprovalValid','humanGateValid','imageAuthentic','sceneMatches','productAuthorityValid','uniqueCopy','uniqueImage','rightsVerified','scheduledTimeValid','platformReady','quotaVerified','deliveryDedupReady'].map(x=>[x,true]));checks.reviewedAt=new Date().toISOString();
test('完整證據才可排程',()=>assert.equal(assessAutopublishCandidate(valid,checks).ok,true));
test('AI品質證據與人工核准必須是不同的授權',()=>{
  assert.equal(assessAutopublishCandidate(valid,{...checks,humanApprovalValid:false}).ok,false);
  assert.equal(assessAutopublishCandidate(valid,{...checks,humanGateValid:false}).ok,false);
});
test('沒有證據預設拒絕',()=>assert.equal(assessAutopublishCandidate(valid,{}).ok,false));
test('草稿或待審核、缺乏正式AI核准、圖片未核准都不得自動排程',()=>{
  assert.equal(assessAutopublishCandidate({...valid,status:'draft'},checks).ok,false);
  assert.equal(assessAutopublishCandidate({...valid,status:'pending_review'},checks).ok,false);
  assert.equal(assessAutopublishCandidate({...valid,approved_by:''},checks).ok,false);
  assert.equal(assessAutopublishCandidate({...valid,approved_by:'ai:fake-model'},checks).ok,false);
  assert.equal(assessAutopublishCandidate({...valid,review_note:''},{...checks,humanGateValid:false}).ok,false);
  assert.equal(assessAutopublishCandidate({...valid,approved_by:'wrong-profile'},checks).ok,false);
  assert.equal(assessAutopublishCandidate({...valid,image_approved:0},checks).ok,false);
  assert.equal(assessAutopublishCandidate({...valid,platforms:['Facebook','facebook']},checks).ok,false);
});

test('疾病療效阻擋',()=>assert.equal(assessAutopublishCandidate({...valid,copy:'治療高血壓'},checks).ok,false));
test('已發布不可重發',()=>assert.equal(assessAutopublishCandidate({...valid,status:'published'},checks).ok,false));
test('缺圖不可排程',()=>assert.equal(assessAutopublishCandidate({...valid,image_url:''},checks).ok,false));

test('正式資產品質 clear 與 ok 可驗證，待重製圖不可排程',()=>{
  assert.equal(assessAutopublishCandidate({...valid,image_quality_status:'clear'},checks).ok,true);
  assert.equal(assessAutopublishCandidate({...valid,image_quality_status:'ok'},checks).ok,true);
  assert.equal(assessAutopublishCandidate({...valid,image_quality_status:'needs_rework'},checks).ok,false);
});
test('AI委託僅可使用既有 Facebook Instagram Threads 平台',()=>{
  assert.deepEqual(aiApprovedChannels({platforms_json:'["Facebook","Threads","Instagram"]'}),['facebook','instagram','threads']);
  assert.equal(aiApprovedChannels({platforms_json:'["Facebook","LINE OA"]'}),null);
  assert.equal(aiApprovedChannels({platforms_json:'["Instagram","Instagram"]'}),null);
  assert.equal(aiApprovedChannels({platforms_json:'[]'}),null);
  assert.equal(aiApprovedChannels({platforms_json:'not JSON'}),null);
});
test('外部發送結果未知不可重發',()=>{
  assert.equal(assessAutopublishCandidate({...valid,externalStatus:'unknown'},checks).ok,false);
  assert.equal(assessAutopublishCandidate({...valid,published_at:'2026-10-20T01:00:00Z'},checks).ok,false);
  assert.equal(assessAutopublishCandidate({...valid,platforms:['Facebook','LINE OA']},checks).ok,false);
});

test('24小時AI證據不得用於逾期外部排程',()=>{
  const row={approved_by:'owner@example.com',review_note:'AI審核：AI_APPROVED；'};
  const reviewed='2026-10-27T12:00:00Z';
  assert.equal(aiScheduleFresh(row,reviewed,'2026-10-28T10:00:00Z').ok,true);
  assert.equal(aiScheduleFresh(row,reviewed,'2026-10-28T12:30:00Z').ok,false);
  assert.equal(aiScheduleFresh(row,reviewed,'2026-10-27T10:00:00Z').ok,false);
  assert.equal(aiScheduleFresh(row,'invalid','2026-10-28T10:00:00Z').ok,false);
  assert.equal(aiScheduleFresh({approved_by:'human@example.com'},reviewed,'2026-11-25T09:00:00Z').ok,true);
});

test('真正的低風險AI證據只核准原平台；更改發布對象立即失效',async()=>{
  const previousFetch=globalThis.fetch;
  const imageBytes=new TextEncoder().encode('isolated-approved-media-content');
  const digest=createHash('sha256').update(imageBytes).digest('hex');
  const imageUrl='https://raw.githubusercontent.com/TS15825868/xianjiawei/main/images/social/approved.jpg';
  const referenceUrl='https://raw.githubusercontent.com/TS15825868/xianjiawei/main/images/social/mascot.jpg';
  globalThis.fetch=async()=>new Response(imageBytes,{status:200,headers:{'content-type':'image/jpeg'}});
  const row={id:'TEST-AI-SAFE',status:'draft',title:'仙加味下午茶',headline:'在家溫熱飲用',copy:'下午在家準備溫熱飲品，分享仙加味的日常漢方飲食文化。',category:'生活情境',image_url:imageUrl,image_alt:'小老闆在家中準備溫熱飲品，分開的小鹿與小烏龜在一旁',image_quality_status:'ok',platforms_json:'["Facebook","Instagram","Threads"]',updated_at:'2026-10-27T12:00:00Z'};
  const fingerprint='f'.repeat(64),store={row:{...row},review:null};
  const env={DB:{
    prepare(sql){return{sql,args:[],bind(...args){this.args=args;return this},
      async first(){
        if(sql.includes('FROM social_metricool_sync'))return null;
        if(sql.includes('FROM social_post_quality_reviews'))return store.review;
        return null;
      },
      async run(){return{success:true,meta:{changes:1}}}
    }},
    async batch(stmts){
      const u=stmts[0].args;
      assert.match(stmts[0].sql,/^UPDATE social_posts/);
      assert.equal(u[7],store.row.updated_at);
      Object.assign(store.row,{status:u[0],approved_by:u[1],approved_at:u[2],image_approved:u[3],review_note:u[4],updated_at:u[5]});
      const v=stmts[1].args;
      assert.match(stmts[1].sql,/INSERT INTO social_post_quality_reviews.*WHERE changes\(\)=1 AND EXISTS/);
      assert.equal(v[14],row.id);
      assert.equal(v[15],store.row.status);
      assert.equal(v[16],store.row.updated_at);
      assert.equal(v[17],store.row.approved_by);
      assert.equal(v[18],store.row.image_approved);
      store.review={post_id:v[1],reviewer_type:v[2],decision:v[3],content_fingerprint:v[4],image_url:v[5],image_sha256:v[6],evidence_json:v[7],model:v[8],policy_version:v[9],authorized_by:v[10],reviewed_at:v[11]};
      return[{meta:{changes:1}},{meta:{changes:1}}];
    }
  }};
  const reviewedAt=new Date().toISOString();
  const evidence={
    reviewer_type:'AI',model:'isolated-verifier',post_id:row.id,
    content_fingerprint:fingerprint,image_url:imageUrl,image_sha256:digest,reviewed_at:reviewedAt,
    checks:Object.fromEntries(qualityEvidence.CHECKS.map(key=>[key,{result:'PASS',evidence:'已查核正式仙加味產品來源與對應場景影像'}])),
    risk:{level:'LOW',uncertainties:[],flags:[]},
    visual:{image_sha256:digest,scene_summary:'仙加味小老闆在下午的家中準備溫熱飲品，小鹿與小烏龜分開坐在桌邊，與文案一致。',mascot_reference:{url:referenceUrl,sha256:digest},products_visible:false,product_assets:[]},
    publication:{approved:false,auto_publish:false}
  };
  const checks={fingerprint:async()=>fingerprint,productMatchErrors:()=>[],duplicatePostErrors:async()=>[],isWeatherPost:()=>false};
  try{
    const result=await recordAiReview(env,row,evidence,{role:'owner',email:'owner@example.com'},checks);
    assert.equal(result.decision,'AI_APPROVED');
    assert.equal(store.row.status,'pending_review');
    assert.equal(store.row.approved_by,null);
    assert.equal(store.row.approved_at,null);
    assert.equal(store.row.image_approved,0);
    assert.equal(result.human_review_required,true);
    assert.equal(store.review.authorized_by,'owner@example.com');
    assert.equal((await aiGate(env,{...store.row,approved_by:'ai:isolated-verifier'},fingerprint)).ok,false);
    assert.deepEqual(JSON.parse(store.review.evidence_json).approved_channels,['facebook','instagram','threads']);
    assert.equal((await aiGate(env,store.row,fingerprint)).ok,false);
    assert.equal((await aiGate(env,{...store.row,platforms_json:'["Facebook","LINE OA"]'},fingerprint)).ok,false);
    assert.equal((await aiGate(env,{...store.row,image_quality_status:'needs_rework'},fingerprint)).ok,false);

    const pastDeliveryEnv={DB:{prepare(sql){return{bind(){return this},async first(){
      return sql.includes('FROM social_publish_deliveries')?{platform:'Facebook',status:'sending'}:null;
    }}}}};
    await assert.rejects(
      ()=>recordAiReview(pastDeliveryEnv,row,evidence,{role:'owner',email:'owner@example.com'},checks),
      /已有平台發送嘗試/
    );
    const racedEnv={DB:{prepare(sql){return{sql,bind(){return this},async first(){return null},async run(){return{meta:{changes:1}}}}},
      async batch(stmts){assert.match(stmts[0].sql,/^UPDATE social_posts/);
        assert.match(stmts[1].sql,/WHERE changes\(\)=1 AND EXISTS/);
        return[{meta:{changes:0}},{meta:{changes:0}}];
      }
    }};
    await assert.rejects(
      ()=>recordAiReview(racedEnv,row,evidence,{role:'owner',email:'owner@example.com'},checks),
      /正式內容已變更/
    );

  }finally{globalThis.fetch=previousFetch}
});

test('SQLite 批次 CAS 失敗不可產生第二筆 AI 核准證據',async t=>{
  const sqlite=await import('node:sqlite').catch(()=>null);
  if(!sqlite){t.skip('此 Node 版本未內建 SQLite');return;}
  const {readFileSync}=await import('node:fs');
  const source=readFileSync(new URL('../src/ai-quality-review.js',import.meta.url),'utf8');
  const updateSql=source.match(/env\.DB\.prepare\("(UPDATE social_posts[^"]+)"\)/)?.[1];
  const insertSql=source.match(/env\.DB\.prepare\("(INSERT INTO social_post_quality_reviews[^"]+)"\)/)?.[1];
  assert.ok(updateSql&&insertSql,'回歸測試需使用正式程式的 SQL');
  const db=new sqlite.DatabaseSync(':memory:');
  try{
    db.exec("PRAGMA foreign_keys=ON; CREATE TABLE profiles(email TEXT PRIMARY KEY); INSERT INTO profiles(email) VALUES('owner@example.com');");
    db.exec('CREATE TABLE social_posts(id TEXT PRIMARY KEY,status TEXT,approved_by TEXT REFERENCES profiles(email),approved_at TEXT,image_approved INTEGER,scheduled_at TEXT,review_note TEXT,updated_at TEXT,published_at TEXT)');
    db.exec('CREATE TABLE social_post_quality_reviews(id TEXT PRIMARY KEY,post_id TEXT,reviewer_type TEXT,decision TEXT,content_fingerprint TEXT,image_url TEXT,image_sha256 TEXT,evidence_json TEXT,model TEXT,policy_version TEXT,authorized_by TEXT,reviewed_at TEXT,old_status TEXT,new_status TEXT)');
    db.prepare("INSERT INTO social_posts(id,status,image_approved,updated_at) VALUES ('P','draft',0,'original')").run();
    assert.throws(()=>db.prepare(updateSql).run('approved','ai:fake-model','approved-now',1,'AI審核','saved-now','P','original'),/FOREIGN KEY/);
    for(const [rid,changes] of [['REVIEW-1',1],['REVIEW-2',0]]){
      const update=db.prepare(updateSql).run('pending_review',null,null,0,'AI審核：AI_APPROVED；','saved-now','P','original');
      const review=db.prepare(insertSql).run(rid,'P','AI','AI_APPROVED','fingerprint','image','hash','{}','verified','policy','staff','approved-now','draft','pending_review','P','pending_review','saved-now',null,0);
      assert.equal(update.changes,changes);
      assert.equal(review.changes,changes,'沒有更新貼文時不得新增 AI 核准證據');
    }
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM social_post_quality_reviews').get().c,1);
  }finally{db.close();}
});

test('Metricool只交付實際已核准平台，不得把FB一平台擴張三平台',()=>{
  const row={copy:'仙加味正式品牌故事',image_url:'https://raw.githubusercontent.com/brand/post.jpg',image_alt:'萬華工藝',platforms_json:'["Facebook"]'};
  const body=metricoolBody(row,{uuid:'existing-uuid',template_json:JSON.stringify({threadsData:{type:'POST'},instagramData:{type:'POST'},tiktokData:{type:'POST'},linkedinData:{type:'POST'}})},'2026-10-29T01:00:00Z');
  assert.deepEqual(body.providers,[{network:'facebook'}]);
  assert.equal(Object.hasOwn(body,'threadsData'),false);
  assert.equal(Object.hasOwn(body,'instagramData'),false);
  assert.equal(Object.hasOwn(body,'tiktokData'),false);
  assert.equal(Object.hasOwn(body,'linkedinData'),false);
  assert.equal(body.autoPublish,true);
  assert.deepEqual(metricoolChannels({...row,platforms_json:'["Instagram","Threads"]'}),['instagram','threads']);
  for(const invalid of ['["Facebook","LINE OA"]','["Facebook","facebook"]','[]','null']){
    assert.equal(metricoolChannels({...row,platforms_json:invalid}),null);
    assert.throws(()=>metricoolBody({...row,platforms_json:invalid},{template_json:'{}'},'2026-10-29T01:00:00Z'),/未授權|有效平台/);
  }
  assert.throws(()=>metricoolBody(row,{template_json:'{}'},'invalid'),/排程日期不合法/);
});

test('AI影像僅接受仙加味正式儲存來源',()=>{
  assert.equal(approvedAiImageSource('https://static.metricool.com/planner/202610/a.webp'),true);
  assert.equal(approvedAiImageSource('https://ts15825868.github.io/xianjiawei/images/product.jpg'),true);
  assert.equal(approvedAiImageSource('https://raw.githubusercontent.com/TS15825868/xianjiawei/main/images/product.jpg'),true);
  assert.equal(approvedAiImageSource('https://raw.githubusercontent.com/TS15825868/xianjiawei-internal/main/assets/photo.png'),true);
  assert.equal(approvedAiImageSource('https://raw.githubusercontent.com/TS15825868/xianjiawei-internal/318994bc6f608376ab477d54980a17361ea0542d/assets/post-images/2026-11-25/formal-production/XJW-CONV-chat-luerong-intro-label-v3.jpg'),true);
  for(const invalid of [
    'https://raw.githubusercontent.com/TS15825868/xianjiawei-internal/unreviewed-branch/photo.jpg',
    'https://raw.githubusercontent.com/elsewhere/other/318994bc6f608376ab477d54980a17361ea0542d/photo.jpg',
    'http://ts15825868.github.io/xianjiawei/images/product.jpg',
    'https://other.github.io/xianjiawei/images/product.jpg',
    'https://raw.githubusercontent.com/elsewhere/other/main/photo.jpg',
    'https://ts15825868.github.io/unrelated/photo.jpg',
    'https://static.metricool.com/unrelated/photo.jpg'
  ])assert.equal(approvedAiImageSource(invalid),false);
});

test('Metricool 免費額度依候選貼文實際核准平台數計算，歷史未知紀錄仍保守保留三平台',()=>{
  const existing=Array.from({length:6},(_,i)=>({
    publication_at:`2026-11-${String(2+i*3).padStart(2,'0')}T10:00:00+08:00`,
    state:'scheduled'
  }));
  const at='2026-11-23T10:00:00+08:00';
  const fbOnly=metricoolScheduleCapacity(existing,at,{postCost:1});
  assert.equal(fbOnly.ok,true);
  assert.equal(fbOnly.usedKnown,18);
  assert.equal(fbOnly.withCandidate,19);
  const fbIg=metricoolScheduleCapacity(existing,at,{postCost:2});
  assert.equal(fbIg.ok,true);
  assert.equal(fbIg.withCandidate,20);
  const triple=metricoolScheduleCapacity(existing,at,{postCost:3});
  assert.equal(triple.ok,false);
  assert.equal(triple.withCandidate,21);
});


test('知識圖卡必須具備來源、品牌、圖文、原創與配伍核對',()=>{
  const knowledge={...valid,knowledge_format:'food_faq'};
  const required={knowledgeSourceVerified:true,knowledgeBrandLinkVerified:true,knowledgeVisualTextVerified:true,knowledgeOriginalityVerified:true,knowledgeNoUnverifiedRecipe:true};
  assert.equal(assessAutopublishCandidate(knowledge,checks).ok,false);
  assert.equal(assessAutopublishCandidate(knowledge,{...checks,...required}).ok,true);
  for(const key of Object.keys(required)){
    const bad={...checks,...required,[key]:false};
    assert.equal(assessAutopublishCandidate(knowledge,bad).ok,false,key);
  }
  assert.equal(assessAutopublishCandidate({...knowledge,knowledge_format:'unknown'},{...checks,...required}).ok,false);
  assert.equal(assessAutopublishCandidate({...knowledge,status:'pending_review'},{...checks,...required}).ok,false);
});
test('既有未標示知識圖卡的貼文維持原審核規則',()=>{
  assert.equal(assessAutopublishCandidate(valid,checks).ok,true);
});


test('知識分類即使遺漏 knowledge_format 也不可繞過核對',()=>{
  for(const category of ['knowledge','knowledge_card','food_knowledge','知識圖卡','食材知識','產品知識']){
    const result=assessAutopublishCandidate({...valid,category},checks);
    assert.equal(result.ok,false,category);
    assert.ok(result.reasons.some(x=>x.includes('缺少明確圖卡形式')),category);
  }
  assert.equal(assessAutopublishCandidate({...valid,category:'生活情境'},checks).ok,true);
});


test('quality review index exists on new or existing schema and latest review uses indexed deterministic lookup',async()=>{
  const {DatabaseSync}=await import('node:sqlite');
  const db=new DatabaseSync(':memory:');
  try{
    const env={DB:{prepare(sql){return {async run(){return db.prepare(sql).run()}}}}};
    await ensureAiSchema(env);await ensureAiSchema(env);
    const index=db.prepare("PRAGMA index_list('social_post_quality_reviews')").all();
    assert.ok(index.some(x=>x.name==='idx_social_quality_latest'));
    const sql='SELECT id FROM social_post_quality_reviews WHERE post_id=? ORDER BY reviewed_at DESC,created_at DESC,id DESC LIMIT 1';
    const plan=db.prepare('EXPLAIN QUERY PLAN '+sql).all('p1').map(r=>r.detail).join(' ');
    assert.match(plan,/SEARCH.*idx_social_quality_latest/);assert.doesNotMatch(plan,/USE TEMP B-TREE/);
    const insert=db.prepare("INSERT INTO social_post_quality_reviews(id,post_id,reviewer_type,decision,content_fingerprint,image_url,image_sha256,evidence_json,model,policy_version,authorized_by,reviewed_at,old_status,new_status,created_at) VALUES (?,?,'AI','NEEDS_HUMAN_REVIEW','','','','{}','','','','2026-11-28T00:00:00Z','pending_review','pending_review','2026-11-28T00:00:00Z')");
    insert.run('a','p1');insert.run('b','p1');insert.run('c','p2');
    assert.equal(db.prepare(sql).get('p1').id,'b');
  }finally{db.close()}
});


test('ERP uploaded image sources accept only exact immutable UUID paths',async()=>{
 const url='https://xianjiawei-internal.tung314069.workers.dev/media/IMG-61b2a6c0-bdb1-4602-9c6d-73273b0cf984';
 assert.equal(approvedAiImageSource(url),true);
 for(const bad of [url+'?redirect=1',url+'#part',url+'/extra',url.replace('/media/','/api/'),url.replace('IMG-','VID-'),url.replace('https:','http:'),url.replace('workers.dev','workers.dev.evil.example'),url.replace('https://','https://user@')])assert.equal(approvedAiImageSource(bad),false,bad);
 const {imageHash}=await import('../src/ai-quality-review.js');const old=globalThis.fetch;
 try{globalThis.fetch=async()=>new Response('access required',{status:403,headers:{'content-type':'text/html'}});await assert.rejects(()=>imageHash(url),/圖片無法讀取/);const bytes=new TextEncoder().encode('isolated ERP image bytes');globalThis.fetch=async()=>new Response(bytes,{headers:{'content-type':'image/jpeg'}});assert.equal(await imageHash(url),createHash('sha256').update(bytes).digest('hex'));}finally{globalThis.fetch=old;}
});
