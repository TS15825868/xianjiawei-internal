const assert=require('assert/strict'),{CHECKS,assess}=require('../src/ai-quality-evidence.cjs');
const e={reviewer_type:'AI',model:'ChatGPT-Work',post_id:'TEST',content_fingerprint:'b'.repeat(64),image_url:'https://raw.githubusercontent.com/example/image.jpg',image_sha256:'a'.repeat(64),reviewed_at:new Date().toISOString(),checks:Object.fromEntries(CHECKS.map(k=>[k,{result:'PASS',evidence:'測試證據：逐項比對目前圖文及正式品牌參考，已確認本項符合。'}])),risk:{level:'LOW',uncertainties:[],flags:[]},visual:{image_sha256:'a'.repeat(64),scene_summary:'測試證據：完整生活場景呈現小老闆整理桌面，角色、動作、光影與圖文一致，沒有產品或包裝。',mascot_reference:{url:'https://raw.githubusercontent.com/example/reference.png',sha256:'c'.repeat(64)},products_visible:false,product_assets:[]}};
const run=x=>assess(x,'TEST','b'.repeat(64),e.image_url).decision;
assert.equal(run(e),'AI_APPROVED');
assert.equal(run({...e,checks:{...e.checks,brand:{result:'FAIL',evidence:'品牌Logo錯誤，禁止公開發布。'}}}),'REJECTED');
assert.equal(run({...e,checks:{...e.checks,action:{result:'UNKNOWN',evidence:'無法確認角色是否真的在翻閱筆記。'}}}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...e,risk:{level:'HIGH',uncertainties:['天氣未查證'],flags:[]}}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...e,image_sha256:'unknown'}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...e,content_fingerprint:'edited'}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...e,reviewer_type:'HUMAN'}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...e,publication:{approved:true}}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...e,publication:{auto_publish:true}}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...e,reviewed_at:'invalid-time'}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...e,visual:{...e.visual,products_visible:true}}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...e,visual:{...e.visual,products_visible:true,product_assets:[{product_id:'guilu-jiao',url:'https://example.com/a.jpg',sha256:'d'.repeat(64),original_photo_verified:true,pixel_preservation_evidence:'不可公開的舊產品'}]}}),'NEEDS_HUMAN_REVIEW');
const gapNote='舊歷史圖片來源不可取得，保留缺件而非完整去重通過。';
const gap={...e,checks:{...e.checks,duplicate:{result:'DEFER',evidence:gapNote}},risk:{level:'MEDIUM',uncertainties:[gapNote],flags:[]},historical_gap:{schema:'xjw-historical-gap-v2',authorization_ref:'owner-chat-2026-11-29',content_fingerprint:e.content_fingerprint,image_sha256:e.image_sha256,compared_posts:162,compared_image_hashes:169,missing_historical_media:15,known_duplicate:false,unresolved_similarity_candidates:0,current_media_verified:true,historical_only:true,comparison_scope:'比較現有正式貼文、可讀取圖片雜湊及已知相似候選，不宣稱不可取得的歷史資料已驗證。',missing_source_note:gapNote}};
assert.equal(run(gap),'AI_APPROVED');
assert.equal(assess(gap,'TEST',e.content_fingerprint,e.image_url).historical_gap_accepted,true);
assert.equal(gap.checks.duplicate.result,'DEFER');
for(const change of [{known_duplicate:true},{unresolved_similarity_candidates:1},{current_media_verified:false},{historical_only:false},{compared_posts:0},{image_sha256:'f'.repeat(64)},{authorization_ref:'invalid'}])assert.equal(run({...gap,historical_gap:{...gap.historical_gap,...change}}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...gap,risk:{...gap.risk,flags:['unverified product']}}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...gap,risk:{...gap.risk,uncertainties:[gapNote,'unknown current media']}}),'NEEDS_HUMAN_REVIEW');
assert.equal(run({...gap,checks:{...gap.checks,brand:{result:'FAIL',evidence:'品牌錯誤不可因歷史缺件放行。'}}}),'REJECTED');
console.log('PASS AI evidence: all16 + current hash + source + risk; FAIL rejects; UNKNOWN/higher risk needs human; edited content and unverified/retired packaging blocked; no human impersonation');
(async()=>{
  const {recordAiReview,aiGate,AI_POLICY_VERSION}=await import('../src/ai-quality-review.js');
  const {createHash}=require('node:crypto');
  const bytes=Buffer.from('test image bytes'),hash=createHash('sha256').update(bytes).digest('hex');
  const proof={...e,image_sha256:hash,visual:{...e.visual,image_sha256:hash,mascot_reference:{...e.visual.mascot_reference,sha256:hash}}};
  const owner='owner@example.com',post={id:'TEST',status:'pending_review',updated_at:'before',image_url:e.image_url};
  let review;
  const DB={prepare:sql=>({bind(...values){this.values=values;return this},async run(){},async first(){return review},sql}),async batch(statements){
    const update=statements[0].values,insert=statements[1].values;
    // Model identities are not profiles: this reproduces the production FK constraint.
    assert.equal(update[0],'pending_review');
    assert.equal(update[1],null,'AI must not impersonate human approval');
    assert.equal(update[2],null);
    assert.equal(update[3],0);
    assert.equal(insert[2],'AI');assert.equal(insert[8],'ChatGPT-Work');
    review={decision:insert[3],model:insert[8],policy_version:insert[9],authorized_by:insert[10],reviewed_at:insert[11],evidence_json:insert[7],image_sha256:hash};
    Object.assign(post,{status:update[0],approved_by:update[1],review_note:update[4]});
    return[{meta:{changes:1}},{meta:{changes:1}}];
  }};
  const oldFetch=global.fetch;
  global.fetch=async()=>new Response(bytes,{headers:{'content-type':'image/png'}});
  try{
    await recordAiReview({DB},post,proof,{role:'owner',email:owner},{fingerprint:async()=>e.content_fingerprint,productMatchErrors:()=>[],duplicatePostErrors:async()=>[],isWeatherPost:()=>false});
    assert.equal(review.policy_version,AI_POLICY_VERSION);
    assert.equal((await aiGate({DB},post,e.content_fingerprint)).ok,false);
    assert.equal((await aiGate({DB},{...post,status:'approved',image_approved:0,approved_by:owner},e.content_fingerprint)).ok,false,'unconfirmed image must fail');
    assert.equal((await aiGate({DB},{...post,status:'draft',image_approved:1,approved_by:owner},e.content_fingerprint)).ok,false,'draft must fail');
    assert.equal((await aiGate({DB},{...post,status:'approved',image_approved:1,approved_by:owner},'changed')).ok,false,'changed content must fail');
    assert.equal((await aiGate({DB},post,'changed')).ok,false);
    assert.equal((await aiGate({DB},{...post,approved_by:'other@example.com'},e.content_fingerprint)).ok,false);
    review.decision='REJECTED';assert.equal((await aiGate({DB},post,e.content_fingerprint)).ok,false);
    console.log('PASS AI approval FK, distinct AI reviewer, edited evidence and different authorizer blocked');
  }finally{global.fetch=oldFetch}
})().catch(error=>{console.error(error);process.exitCode=1});
