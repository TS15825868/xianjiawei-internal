import evidence from './ai-quality-evidence.cjs';
// Internal quality workflow only; never grants scheduling, publication or human approval.
const CHECKS=['brand','product','specification','pricing_activity','season','weather','occasion','location','scene_environment','temperature','expression','action','mascot_companions','physical_scale','duplicate','compliance_final'];
const parse=x=>{try{return JSON.parse(x)}catch{return null}};
export function classifyAiQualityFlow(row,review,notes,fp,auditOk){
 const out=(state,reason)=>({state,reason,quality_complete:state==='AI_QUALITY_COMPLETE'||state==='AI_QUALITY_COMPLETE_WITH_ACCEPTED_GAPS',human_quality_review_required:false,publication_authorized:false,auto_schedule:false,auto_publish:false});
 if(!row||!['draft','pending_review','approved'].includes(row.status))return out('NOT_IN_REVIEW','非未發布品質工作');
 if(!auditOk)return out('AI_REPAIR_REQUIRED','正式圖文檢查未通過，由AI修復');
 if(!review||review.reviewer_type!=='AI'||review.content_fingerprint!==fp||review.image_url!==row.image_url||!(/^[a-f0-9]{64}$/.test(review.image_sha256||'')))return out('AI_EVIDENCE_REQUIRED','目前版本缺少AI證據');
 const e=parse(review.evidence_json);
 if(!e||e.content_fingerprint!==fp||e.image_sha256!==review.image_sha256)return out('AI_EVIDENCE_REQUIRED','AI證據未綁定目前版本');
 const unresolved=CHECKS.filter(k=>e.checks?.[k]?.result!=='PASS');
 if(review.decision==='REJECTED'||unresolved.some(k=>['FAIL','REJECT'].includes(e.checks?.[k]?.result)))return out('AI_REPAIR_REQUIRED','AI已判定不合格');
 if(review.decision==='AI_APPROVED'&&CHECKS.every(k=>e.checks?.[k]?.result==='PASS'))return out('AI_QUALITY_COMPLETE','目前版本完整AI品質審核通過');
 if(review.decision==='AI_APPROVED'&&unresolved.length===1&&unresolved[0]==='duplicate'&&evidence.assess(e,row.id,fp,row.image_url).historical_gap_accepted===true)return out('AI_QUALITY_COMPLETE_WITH_ACCEPTED_GAPS','現版品質已通過；不可取得歷史來源缺件保留，不冒充完整去重');
 if(review.decision==='NEEDS_HUMAN_REVIEW'&&CHECKS.every(k=>e.checks?.[k]?.result===(k==='duplicate'?'DEFER':'PASS'))){
  const accepted=notes.some(n=>{const a=parse(n.after_json);return a?.schema==='xjw-owner-delegated-historical-gap-acceptance-v1'&&a.outcome==='owner_gap_accepted_for_human_review'&&a.fingerprint===fp&&a.image_url===row.image_url&&a.image_sha256===review.image_sha256&&a.ai_review_id===review.id&&Number.isSafeInteger(a.historical_media_missing)&&a.historical_media_missing>0&&a.ai_approved===false&&a.human_approved===false&&a.auto_schedule===false&&a.auto_publish===false});
  if(accepted)return out('AI_QUALITY_COMPLETE_WITH_ACCEPTED_GAPS','AI品質流程完成；歷史缺件依既有授權保留，並非完整AI歷史去重通過');
 }
 if(unresolved.length===1&&unresolved[0]==='duplicate')return out('AI_EVIDENCE_REQUIRED','目前版本只缺歷史去重證據');
 return {...out('AI_EVIDENCE_REQUIRED','由AI補齊或修復證據，不列例行人工品質待審'),unresolved_checks:unresolved};
}

// Reuse only persisted, version-bound single-image historical gap acknowledgements.
// This never creates a grant, approves a post or sends it. The authenticated
// owner must still explicitly accept the current evidence at publication approval.
export async function readBoundSingleOwnerGap(env,row,fp,imageHash,receiptId=null){
 if(!row?.id||!['pending_review','approved','scheduled'].includes(row.status)||row.published_at||row.image_quality_status!=='clear'||!row.image_url||typeof imageHash!=='function')return null;
 if(row.media_set_json&&row.media_set_json!=='[]')return null;
 if(row.video_url||/^(video|reel|reels|short_video)$/i.test(row.media_type||'')||/\.(mp4|mov|m4v|webm)(?:$|[?#])/i.test(row.media_url||row.image_url))return null;
 let channels;try{channels=JSON.parse(row.platforms_json||'[]').map(x=>String(x).toLowerCase())}catch{return null}
 if(!channels.length||new Set(channels).size!==channels.length||channels.some(x=>!['facebook','instagram','threads'].includes(x)))return null;
 const review=await env.DB.prepare('SELECT * FROM social_post_quality_reviews WHERE post_id=? ORDER BY reviewed_at DESC,created_at DESC,id DESC LIMIT 1').bind(row.id).first();
 if(review?.decision!=='NEEDS_HUMAN_REVIEW')return null;
 const notes=await env.DB.prepare("SELECT id,after_json FROM audit_logs WHERE entity_id=? AND action='歷史缺件授權覆核' ORDER BY rowid DESC LIMIT 20").bind(row.id).all();
 for(const note of notes.results||[]){
  if(receiptId&&note.id!==receiptId)continue;
  const grant=parse(note.after_json);
  if(!grant||grant.ai_duplicate!=='DEFER'||!String(grant.authorization_ref||'').trim()||!String(grant.authorization_actor||'').trim())continue;
  // Only the original recorded authorizations for these existing reviewed
  // versions are recognized; new evidence must use the explicit owner flow.
  if(!((grant.authorization_ref==='2026-11-25 user confirmation for exactly 46 current named versions'&&note.id==='HIST-OWNER-GAP-20261125-'+review.id)||(grant.authorization_ref==='ops/request-owner-history-gap-acceptance-20261112.json'&&/^HIST-OWNER-GAP-[a-f0-9]{64}$/.test(note.id))))continue;
  const classification=classifyAiQualityFlow({...row,status:'pending_review'},review,[note],fp,true);
  if(classification.state!=='AI_QUALITY_COMPLETE_WITH_ACCEPTED_GAPS')continue;
  if(await imageHash(row.image_url,env)!==review.image_sha256)throw Error('正式圖片實體已變更，舊缺件授權失效');
  return {id:note.id,...grant};
 }
 return null;
}
