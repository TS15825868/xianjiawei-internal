import { approvedAiImageSource, aiApprovedChannels, imageHash } from './ai-quality-review.js';
import { matchesBoundMediaSet, resolveOriginalMediaSet } from './post-media-set.js';

export const VERSIONED_ARCHIVE_GAP_SCHEMA='xjw-owner-versioned-archive-gap-v1';
const sha=/^[a-f0-9]{64}$/;
const channelsOk=new Set(['facebook','instagram','threads']);
const latestSql='SELECT * FROM social_post_quality_reviews WHERE post_id=? ORDER BY reviewed_at DESC,created_at DESC,id DESC LIMIT 1';
const parse=value=>{try{return JSON.parse(value)}catch{return null}};
export function archiveGapEligibility(row,fp,review,checks,{collisions=[],notes=[],errors=[],held=false}={}){
  const channels=aiApprovedChannels(row);
  if(collisions.length)return {state:'collision_blocked'};
  if(notes.some(n=>n.outcome==='possible_duplicate'&&n.fingerprint===fp&&n.image_url===row.image_url))return {state:'suspected_collision'};
  if(held||errors.length||!['clear','passed'].includes(row.image_quality_status)||!channels?.length||channels.some(c=>!channelsOk.has(c))||
    !approvedAiImageSource(row.image_url)||row.video_url||/^(video|reel|reels|short_video)$/i.test(row.media_type||'')||
    /\.(mp4|mov|m4v|webm)(?:$|[?#])/i.test(row.media_url||row.image_url))return {state:'other_blocker'};
  const e=parse(review?.evidence_json);
  if(!review?.id||review.reviewer_type!=='AI'||review.decision!=='NEEDS_HUMAN_REVIEW'||review.content_fingerprint!==fp||
     review.image_url!==row.image_url||review.policy_version!=='2026-10-31-ai-deferral-only-v1'||!sha.test(review.image_sha256||'')||e?.content_fingerprint!==fp||e.image_url!==row.image_url||
     e.image_sha256!==review.image_sha256||e.requested_decision!=='defer'||e.publication?.approved!==false||e.publication?.auto_publish!==false||
     checks.some(k=>e.checks?.[k]?.result!==(k==='duplicate'?'DEFER':'PASS')))return {state:'unverified'};
  // Accept only explicitly identified coverage gaps. Unknown or multiple risks must be investigated.
  const gap=e.risk?.uncertainties;
  const duplicate=String(e.checks.duplicate.evidence||'');
  const archiveOnly=Array.isArray(gap)&&gap.length===1&&/(歷史媒體|歷史原圖|舊輪播)/.test(gap[0])&&/(缺|未取得|無法取得)/.test(gap[0])&&
    /(歷史媒體|歷史原圖|舊輪播)/.test(duplicate)&&!/(疑似|可能重複|過度相似|possible.duplicate|suspected)/i.test(gap[0]+' '+duplicate)&&
    (e.risk.archive_gap_only===true||/正式資料無目前版本已知碰撞，但未證明全量去重。$/.test(gap[0]));
  if(!archiveOnly)return {state:'unverified'};
  const media=row.media_set_json?parse(row.media_set_json):[];
  if(!Array.isArray(media)||(media.length!==0&&(media.length<2||media.length>10||media[0]?.sha256!==review.image_sha256)))return {state:'other_blocker'};
  return {state:'archive_only',media,channels};
}

export function loadLatestArchiveReview(env,id){
  return env.DB.prepare(latestSql).bind(id).first();
}
export async function loadArchiveNotes(env,id){
  const notes=await env.DB.prepare("SELECT after_json FROM audit_logs WHERE entity_id=? AND action='人工歷史去重覆核'").bind(id).all();
  // Corrupt existing records are unresolved; never use them to silently clear risk.
  return (notes.results||[]).map(n=>parse(n.after_json));
}
export async function verifyArchiveAssets(env,row,review,eligible){
  if(await imageHash(row.image_url,env)!==review.image_sha256)throw Error('目前主圖實體與 AI 證據不符');
  if(eligible.media.length){
    const set=await resolveOriginalMediaSet(env,eligible.media,new URL(row.image_url).origin);
    if(!matchesBoundMediaSet(row,set))throw Error('目前輪播與原圖順序證據不符');
    for(const item of set.slice(1))if(await imageHash(item.url,env)!==item.sha256)throw Error('輪播圖實體與原圖證據不符');
  }
}
export function canRecordVersionedArchiveGap(row){
  return row.status==='pending_review'&&!row.approved_at&&!row.approved_by&&!row.scheduled_at&&!row.published_at&&!Number(row.image_approved||0);
}
export function matchesArchiveGapReceipt(grant,row,fp,review,eligible){
  return grant?.schema===VERSIONED_ARCHIVE_GAP_SCHEMA&&grant.post_id===row.id&&grant.fingerprint===fp&&grant.ai_review_id===review.id&&
    grant.image_url===row.image_url&&grant.image_sha256===review.image_sha256&&grant.historical_duplicate_result==='DEFER'&&
    grant.approved===false&&grant.auto_schedule===false&&grant.auto_publish===false&&
    JSON.stringify(grant.platforms)===JSON.stringify(eligible.channels);
}
export async function readVersionedArchiveGap(env,row,fp,review,eligible,id=null){
  if(eligible.state!=='archive_only')return null;
  const notes=await env.DB.prepare("SELECT id,after_json FROM audit_logs WHERE entity_id=? AND action='品牌擁有者確認歷史缺件（非發布核准）' ORDER BY rowid DESC LIMIT 20").bind(row.id).all();
  for(const n of notes.results||[]){
    if(id&&n.id!==id)continue;
    const grant=parse(n.after_json);
    if(matchesArchiveGapReceipt(grant,row,fp,review,eligible))return {id:n.id,...grant};
  }
  return null;
}
export async function recordVersionedArchiveGap(env,row,fp,review,eligible,profile){
  if(profile.role!=='owner'||!canRecordVersionedArchiveGap(row)||eligible.state!=='archive_only')throw Error('只有目前待審版本的品牌擁有者可以確認歷史缺件');
  const existing=await readVersionedArchiveGap(env,row,fp,review,eligible);
  await verifyArchiveAssets(env,row,review,eligible);
  if(existing)return existing;
  const id='ARCHIVE-GAP-'+crypto.randomUUID();
  const grant={schema:VERSIONED_ARCHIVE_GAP_SCHEMA,post_id:row.id,fingerprint:fp,ai_review_id:review.id,image_url:row.image_url,image_sha256:review.image_sha256,platforms:eligible.channels,
    historical_duplicate_result:'DEFER',approved:false,auto_schedule:false,auto_publish:false};
  const result=await env.DB.prepare(`INSERT INTO audit_logs(id,actor_email,action,entity_type,entity_id,after_json,ip)
    SELECT ?,?,'品牌擁有者確認歷史缺件（非發布核准）','貼文',?,?,''
    WHERE EXISTS(SELECT 1 FROM social_posts WHERE id=? AND updated_at IS ? AND status='pending_review'
      AND COALESCE(approved_by,'')='' AND COALESCE(approved_at,'')='' AND COALESCE(scheduled_at,'')='' AND COALESCE(published_at,'')='' AND COALESCE(image_approved,0)=0)
      AND ?=(SELECT id FROM social_post_quality_reviews WHERE post_id=? ORDER BY reviewed_at DESC,created_at DESC,id DESC LIMIT 1)`)
    .bind(id,profile.email,row.id,JSON.stringify(grant),row.id,row.updated_at,review.id,row.id).run();
  if(Number(result.meta?.changes||0)!==1)throw Error('貼文版本已變更，未寫入缺件確認');
  const saved=await readVersionedArchiveGap(env,row,fp,review,eligible,id);
  if(!saved)throw Error('缺件確認未能讀回');
  return saved;
}
