import test from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {archiveGapEligibility,canRecordVersionedArchiveGap,matchesArchiveGapReceipt,recordVersionedArchiveGap,VERSIONED_ARCHIVE_GAP_SCHEMA} from '../src/owner-versioned-archive-gap.js';

const fp='a'.repeat(64), hash='b'.repeat(64);
const image='https://xianjiawei-internal.tung314069.workers.dev/media/IMG-01000000-0000-0000-0000-000000000000';
const checks=['brand','product','specification','pricing_activity','season','weather','occasion','location','scene_environment','temperature','expression','action','mascot_companions','physical_scale','duplicate','compliance_final'];
const row={id:'fixture',status:'pending_review',image_url:image,image_quality_status:'passed',platforms_json:'["facebook","instagram","threads"]'};
const evidence={content_fingerprint:fp,image_url:image,image_sha256:hash,requested_decision:'defer',
  publication:{approved:false,auto_publish:false},
  checks:Object.fromEntries(checks.map(k=>[k,{result:k==='duplicate'?'DEFER':'PASS',evidence:'歷史媒體回收仍缺 15 份與舊輪播子圖；去重結果維持 DEFER。'}])),
  risk:{uncertainties:['第一方歷史媒體清冊仍缺 15 份本體及部分舊輪播子圖，比對不完整；正式資料無目前版本已知碰撞，但未證明全量去重。']}};
const review={id:'AI-DEFER-test',reviewer_type:'AI',decision:'NEEDS_HUMAN_REVIEW',policy_version:'2026-10-31-ai-deferral-only-v1',content_fingerprint:fp,image_url:image,image_sha256:hash,evidence_json:JSON.stringify(evidence)};
const evaluate=(r=row,ctx={},v=review)=>archiveGapEligibility(r,fp,v,checks,ctx);
test('single and multi image: requestable archive acknowledgment is not approval',()=>{
  assert.equal(evaluate().state,'archive_only');
  assert.equal(evaluate({...row,media_set_json:JSON.stringify([{sha256:hash},{sha256:'c'.repeat(64)},{sha256:'d'.repeat(64)}])}).state,'archive_only');
  assert.equal(canRecordVersionedArchiveGap(row),true);
  assert.equal(canRecordVersionedArchiveGap({...row,approved_by:'owner'}),false);
  assert.equal(canRecordVersionedArchiveGap({...row,scheduled_at:'2027-01-05'}),false);
});
test('confirmed and suspected collisions, stale evidence and receipt holds block',()=>{
  assert.equal(evaluate(row,{collisions:['確認重複']}).state,'collision_blocked');
  assert.equal(evaluate(row,{notes:[{outcome:'possible_duplicate',fingerprint:fp,image_url:image}]}).state,'suspected_collision');
  assert.equal(evaluate(row,{errors:['商品錯誤']}).state,'other_blocker');
  assert.equal(evaluate(row,{held:true}).state,'other_blocker');
  assert.equal(evaluate({...row,platforms_json:'["line"]'}).state,'other_blocker');
  assert.equal(evaluate(row,{}, {...review,content_fingerprint:'d'.repeat(64)}).state,'unverified');
  assert.equal(evaluate(row,{}, {...review,evidence_json:JSON.stringify({...evidence,risk:{uncertainties:['歷史缺件及疑似重複']}})}).state,'unverified');
  assert.equal(evaluate(row,{}, {...review,evidence_json:JSON.stringify({...evidence,checks:{...evidence.checks,product:{result:'DEFER'}}})}).state,'unverified');
});
test('receipt only matches exact version, AI review, photo and platforms with all release flags off',()=>{
  const eligibility=evaluate();
  const exact={schema:VERSIONED_ARCHIVE_GAP_SCHEMA,post_id:row.id,fingerprint:fp,ai_review_id:review.id,image_url:image,image_sha256:hash,platforms:eligibility.channels,historical_duplicate_result:'DEFER',approved:false,auto_schedule:false,auto_publish:false};
  const matches=(grant)=>matchesArchiveGapReceipt(grant,row,fp,review,eligibility);
  assert.equal(matches(exact),true);
  for(const patch of [{fingerprint:'stale'},{ai_review_id:'other'},{image_sha256:'different'},{platforms:['threads']},{approved:true},{auto_schedule:true},{auto_publish:true},{historical_duplicate_result:'PASS'}])
    assert.equal(matches({...exact,...patch}),false);
});
test('archive receipt write is owner-only and blocks collisions without touching D1',async()=>{
  const neverConnect={get DB(){assert.fail('blocked cases must not write or query D1')}};
  await assert.rejects(recordVersionedArchiveGap(neverConnect,row,fp,review,evaluate(),{role:'admin'}),/只有/);
  await assert.rejects(recordVersionedArchiveGap(neverConnect,row,fp,review,evaluate(row,{collisions:['重複']}),{role:'owner'}),/只有/);
});

test('official entry GET reports archive state without writes; stale versions cannot record',async()=>{
  let contextRow={...row,copy:'一碗湯的日常',image_alt:'家常豆腐味噌湯圖卡'};
  let exactReview;
  let notes=[];
  const url='https://test.invalid/api/posts/fixture/';
  const apiSource=readFileSync(new URL('../src/publishing-review-gate-entry.js',import.meta.url),'utf8').replace(/^import .*;$/gm,'');
  const deps=`
    import {archiveGapEligibility,canRecordVersionedArchiveGap,loadLatestArchiveReview,loadArchiveNotes,readVersionedArchiveGap,recordVersionedArchiveGap} from ${JSON.stringify(new URL('../src/owner-versioned-archive-gap.js',import.meta.url).href)};
    const app={fetch:()=>Response.json({role:'owner',email:'owner@example.com'})};
    const hasUnconfirmedPublicServiceClaim=()=>false,hasPublicPhonePromotion=()=>false,
      productEqualityErrors=()=>[],classifyAiQualityFlow=()=>({state:'AI_EVIDENCE_REQUIRED'}),
      publishedPlatformReceiptHold=()=>null,metricoolOwns=()=>false;
  `;
  const {default:gate,fingerprint}=await import('data:text/javascript;base64,'+Buffer.from(deps+apiSource).toString('base64'));
  const current=await fingerprint(contextRow);
  exactReview={...review,content_fingerprint:current,evidence_json:JSON.stringify({...evidence,content_fingerprint:current})};
  const env={DB:{prepare(sql){return{bind(){return this},first:async()=>sql.includes('quality_reviews')?exactReview:sql.includes('social_posts')?contextRow:null,
    all:async()=>({results:sql.includes('quality_reviews')?[exactReview]:sql.includes('人工歷史去重覆核')?notes:[]}),run:async()=>assert.fail('no audit or release write expected')};}}};
  const state=async()=>{const response=await gate.fetch(new Request(url+'ai-quality-review'),env,{});assert.equal(response.status,200);return (await response.json()).historical_review;};
  for(const media of [undefined,[{sha256:hash},{sha256:'c'.repeat(64)}]]){
    contextRow={...contextRow,media_set_json:media?JSON.stringify(media):undefined};
    const updatedFp=await fingerprint(contextRow);
    exactReview={...exactReview,content_fingerprint:updatedFp,evidence_json:JSON.stringify({...evidence,content_fingerprint:updatedFp})};
    assert.equal((await state()).archive_gap_state,'archive_only');
    assert.equal((await state()).may_acknowledge_archive_gap,true);
    notes=[{id:'suspected',after_json:JSON.stringify({outcome:'possible_duplicate',fingerprint:updatedFp,image_url:image})}];
    assert.equal((await state()).archive_gap_state,'suspected_collision');
    assert.equal((await state()).may_acknowledge_archive_gap,false);
    notes=[];
  }
  const attempt=await gate.fetch(new Request(url+'historical-review',{method:'POST',body:JSON.stringify({acknowledge_archive_gap:true,content_fingerprint:'stale',ai_review_id:exactReview.id})}),env,{});
  assert.equal(attempt.status,409);
  const ui=readFileSync(new URL('../assets/js/publishing-review-gate.js',import.meta.url),'utf8');
  assert.ok(ui.includes('只確認本版歷史缺件'));
  assert.ok(ui.includes('acknowledge_archive_gap:true'));
  assert.ok(ui.includes('仍不會核准、排程或發布'));
});
