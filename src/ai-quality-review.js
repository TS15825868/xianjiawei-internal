import evidence from './ai-quality-evidence.cjs';
import {serveStoredMedia} from './media-upload.js';
const INTERNAL_MEDIA_HOST='xianjiawei-internal.tung314069.workers.dev';
export const AI_POLICY_VERSION='2026-10-27-ai-evidence-channel-bound-v2';
const AI_CHANNELS=new Set(['facebook','instagram','threads']);
export function aiApprovedChannels(row){
  try{
    const raw=JSON.parse(row?.platforms_json||'[]');
    if(!Array.isArray(raw)||raw.length===0||raw.length>AI_CHANNELS.size)return null;
    const channels=raw.map(item=>String(item||'').trim().toLowerCase());
    if(channels.some(item=>!AI_CHANNELS.has(item))||new Set(channels).size!==channels.length)return null;
    return channels.sort();
  }catch{return null}
}

export async function ensureAiSchema(env){await env.DB.prepare(`CREATE TABLE IF NOT EXISTS social_post_quality_reviews(id TEXT PRIMARY KEY,post_id TEXT NOT NULL,reviewer_type TEXT NOT NULL CHECK(reviewer_type IN ('AI','HUMAN')),decision TEXT NOT NULL CHECK(decision IN ('AI_APPROVED','HUMAN_APPROVED','PENDING_REVIEW','REJECTED','NEEDS_HUMAN_REVIEW')),content_fingerprint TEXT NOT NULL,image_url TEXT NOT NULL,image_sha256 TEXT NOT NULL,evidence_json TEXT NOT NULL,model TEXT NOT NULL,policy_version TEXT NOT NULL,authorized_by TEXT NOT NULL,reviewed_at TEXT NOT NULL,old_status TEXT NOT NULL,new_status TEXT NOT NULL,created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();await env.DB.prepare('CREATE INDEX IF NOT EXISTS idx_social_quality_latest ON social_post_quality_reviews(post_id,reviewed_at DESC,created_at DESC,id DESC)').run()}
export function approvedAiImageSource(url){
  try{
    const u=new URL(url);
    if(u.protocol!=='https:'||u.username||u.password||u.port)return false;
    // ERP device uploads use immutable UUID media paths.
    if(u.hostname===INTERNAL_MEDIA_HOST)return !u.search&&!u.hash&&/^\/media\/IMG-(?:ORIG-)?[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(u.pathname);
    if(u.hostname==='static.metricool.com')return u.pathname.startsWith('/planner/');
    if(u.hostname==='ts15825868.github.io')return u.pathname.startsWith('/xianjiawei/images/');
    if(u.hostname==='raw.githubusercontent.com')return /^\/TS15825868\/(?:xianjiawei|xianjiawei-internal)\/(?:main|[0-9a-f]{40})\//i.test(u.pathname);
    return false;
  }catch{return false}
}
export async function imageHash(url,env){
  if(!approvedAiImageSource(url))throw Error('圖片來源不在仙加味正式允許範圍');
  const u=new URL(url);
  // Verify bytes in this Worker's existing store for its own canonical uploads.
  // No public routes or access rules change; third-party sources never use D1.
  const r=u.hostname===INTERNAL_MEDIA_HOST&&env?.DB
    ?await serveStoredMedia(env,u.pathname.slice('/media/'.length))
    :await fetch(u,{redirect:'manual',signal:AbortSignal.timeout(20000)});
  if(!r.ok||!/^image\//.test(r.headers.get('content-type')||''))throw Error('圖片無法讀取');
  const b=await r.arrayBuffer();
  if(!b.byteLength||b.byteLength>12*1024*1024)throw Error('圖片大小無效');
  return[...new Uint8Array(await crypto.subtle.digest('SHA-256',b))].map(x=>x.toString(16).padStart(2,'0')).join('');
}
export async function verifyCurrentAiQuality(env,row,fp){
  await ensureAiSchema(env);
  const r=await env.DB.prepare("SELECT * FROM social_post_quality_reviews WHERE post_id=? ORDER BY reviewed_at DESC,created_at DESC,id DESC LIMIT 1").bind(row.id).first();
  if(!r||r.reviewer_type!=='AI'||r.decision!=='AI_APPROVED'||r.policy_version!==AI_POLICY_VERSION||!r.authorized_by)return{ok:false,reason:'未取得目前版本的完整AI審核證據'};
  let e;try{e=JSON.parse(r.evidence_json)}catch{return{ok:false,reason:'AI審核證據格式錯誤'}};
  if(e.model!==r.model)return{ok:false,reason:'AI審核證據與原核准身分不一致'};
  const result=evidence.assess(e,row.id,fp,row.image_url);
  const reviewed=Date.parse(r.reviewed_at||'');
  if(!Number.isFinite(reviewed)||reviewed>Date.now()+60000||Date.now()-reviewed>24*3600000)return{ok:false,reason:'AI審核紀錄已過期或時間不正確'};
  if(r.content_fingerprint!==fp||r.image_url!==row.image_url||r.image_sha256!==e.image_sha256)return{ok:false,reason:'AI審核紀錄與目前圖文不一致'};
  const channels=aiApprovedChannels(row);
  if(!channels||JSON.stringify(channels)!==JSON.stringify(e.approved_channels))
    return{ok:false,reason:'AI授權平台與原審核時不一致，禁止擴大發布對象'};
  if(!['ok','clear','approved','passed','high'].includes(String(row.image_quality_status||'').toLowerCase()))
    return{ok:false,reason:'圖片品質缺少正式合格紀錄'};
  const mediaSet=evidence.reviewedMediaSet(e);
  if(row.media_set_json&&row.media_set_json!=='[]'){const {matchesBoundMediaSet}=await import('./post-media-set.js');if(!matchesBoundMediaSet(row,mediaSet))return{ok:false,reason:'AI審核整組圖片與正式編輯版本不一致'};}
  try{
    if(await imageHash(row.image_url,env)!==r.image_sha256)return{ok:false,reason:'正式發布圖片實體已變更，舊AI審核失效'};
    if(Array.isArray(mediaSet))for(const item of mediaSet.slice(1))if(await imageHash(item.url,env)!==item.sha256)return{ok:false,reason:'多圖原始內容已變更，須重新審核整組圖片'};
  }catch{return{ok:false,reason:'正式發布圖片無法重新驗證'}}
  if(result.decision!=='AI_APPROVED')return{ok:false,reason:result.reasons.join('；')};
  return{ok:true,reviewer_type:'AI',decision:'AI_APPROVED',reviewed_by:`ai:${r.model}`,reviewed_at:r.reviewed_at,fingerprint:fp,image_sha256:r.image_sha256,review_id:r.id,authorized_by:r.authorized_by,channels,...(mediaSet?{media_set:mediaSet}:{})};
}
// Existing human approval gate remains unchanged in scope; quality verification alone cannot publish.
export async function aiGate(env,row,fp){
  if(!['approved','scheduled'].includes(row.status)||Number(row.image_approved)!==1)return{ok:false,reason:'貼文尚未完成正式核准及圖片確認，不得使用AI證據發布'};
  if(!String(row.review_note||'').startsWith('AI審核：AI_APPROVED；'))return{ok:false,reason:'AI審核證據與原核准身分不一致'};
  const result=await verifyCurrentAiQuality(env,row,fp);
  if(!result.ok)return result;
  if(!row.approved_by||row.approved_by!==result.authorized_by)return{ok:false,reason:'未取得目前版本的完整AI審核證據'};
  return result;
}
export async function recordAiReview(env,row,e,profile,checks){
  if(!['owner','admin'].includes(profile?.role))throw Error('只有正式管理者能提交AI審核證據');
  const ownerEmail=String(profile?.email||'').trim();
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail))throw Error('AI委託核准必須綁定正式管理者的有效帳號');
  if(!['draft','pending_review'].includes(row.status))throw Error('只接受未核准內容；已排程、已發布及歷史人工核准不得被覆蓋');
  const existing=await env.DB.prepare('SELECT state,metricool_id FROM social_metricool_sync WHERE post_id=? LIMIT 1').bind(row.id).first().catch(err=>{if(String(err).includes('no such table'))return null;throw err});
  if(existing&&(existing.metricool_id||['scheduled','awaiting_work','awaiting_verification','cancel_required','unknown','published'].includes(existing.state)))throw Error('已有外部排程紀錄，禁止覆蓋核准狀態');
  // A previous network attempt can have succeeded despite an ambiguous response.
  // Refuse AI reapproval until every existing platform receipt is reconciled.
  // Missing delivery storage fails closed instead of assuming the post is new.
  const pastDelivery=await env.DB.prepare(
    "SELECT platform,status FROM social_publish_deliveries WHERE post_id=? AND (COALESCE(attempt_count,0)>0 OR last_attempt_at IS NOT NULL OR published_at IS NOT NULL OR TRIM(COALESCE(remote_id,''))<>'' OR status IN ('sending','retry','published','manual_required','permanent_failed')) LIMIT 1"
  ).bind(row.id).first();
  if(pastDelivery)throw Error('此篇已有平台發送嘗試或結果不明，必須先核對原始回執，不能重新AI核准');
  if(row.published_at)throw Error('已有正式發布紀錄，不能重新AI核准');
  const fp=await checks.fingerprint(row),result=evidence.assess(e,row.id,fp,row.image_url);
  if(row.media_set_json&&row.media_set_json!=='[]'){const {matchesBoundMediaSet}=await import('./post-media-set.js');if(!matchesBoundMediaSet(row,evidence.reviewedMediaSet(e)))throw Error('AI審核整組圖片與正式編輯版本不一致');}
  const errors=checks.productMatchErrors(row);errors.push(...await checks.duplicatePostErrors(env,row));
  if(/(治療|改善|關節|卡卡|疲勞|精神不濟|補氣|生津|膠原蛋白|鈣質|台興山產有限公司)/.test([row.title,row.headline,row.copy,row.image_alt].join(' ')))errors.push('療效／不適合公開的品牌用語阻擋');
  if(errors.length){result.decision='REJECTED';result.reasons.push(...errors)}
  // Tiered approval is fail-closed: commercial, new-product, weather and text-only cases need manual review.
  const material=[row.title,row.headline,row.copy,row.category,row.image_alt,row.review_note].join(' ');
  const highRisk=/(優惠|折扣|促銷|特價|限時|售價|價格|元整|批發|經銷|加盟|首次上架|新品上市|新上市|預購|現貨|免運|買一送一|折價|折扣碼|柒玄茶|龜鹿調飲粉|藥品|許可證|療效|醫療|代工|委託製造)/.test(material);
  const unsupportedClaims=/(保證|根治|預防疾病|改善疾病|醫治|促進關節|膠原蛋白|鈣質)/.test(material);
  if(unsupportedClaims){result.decision='REJECTED';result.reasons.push('禁止未經確認的醫療或食品功效宣稱')}
  const approvedChannels=aiApprovedChannels(row);
  const imageQualityOk=['ok','clear','approved','passed','high'].includes(String(row.image_quality_status||'').toLowerCase());
  if(result.decision==='AI_APPROVED'&&(!approvedChannels||!imageQualityOk)){
    result.decision='NEEDS_HUMAN_REVIEW';
    result.reasons.push(!approvedChannels?'AI委託授權僅涵蓋 Facebook／Instagram／Threads，其他平台須人工確認':'圖片品質狀態尚未正式合格');
  }
  if(result.decision==='AI_APPROVED'&&(highRisk||!String(row.image_url||'').trim()||checks.isWeatherPost(row))){
    result.decision='NEEDS_HUMAN_REVIEW';
    result.reasons.push(highRisk?'涉及商業／新商品／法規敏感內容':!String(row.image_url||'').trim()?'純文字發布平台尚未完成正式驗證':'天氣時效內容須人工確認');
  }
  if(result.decision==='AI_APPROVED'){
    if(await imageHash(row.image_url,env)!==e.image_sha256)throw Error('成圖內容與審核雜湊不一致');
    const mediaSet=evidence.reviewedMediaSet(e);
    if(Array.isArray(mediaSet))for(const item of mediaSet.slice(1))if(await imageHash(item.url,env)!==item.sha256)throw Error('多圖成圖與審核雜湊不一致');
    if(await imageHash(e.visual.mascot_reference.url,env)!==e.visual.mascot_reference.sha256)throw Error('角色原始參考雜湊不一致');
    for(const asset of e.visual.product_assets||[])if(await imageHash(asset.url,env)!==asset.sha256)throw Error('正式產品原圖雜湊不一致');
    if(checks.isWeatherPost(row)&&Date.now()-Date.parse(e.reviewed_at)>12*3600000){result.decision='NEEDS_HUMAN_REVIEW';result.reasons.push('天氣需重新查證')}
    if(!Number.isFinite(Date.parse(e.reviewed_at))||Date.parse(e.reviewed_at)>Date.now()+60000||Date.now()-Date.parse(e.reviewed_at)>24*3600000){result.decision='NEEDS_HUMAN_REVIEW';result.reasons.push('AI審核證據已過期或時間不合法')}
  }
  await ensureAiSchema(env);const id='AI-REVIEW-'+crypto.randomUUID(),now=new Date().toISOString(),approved=false,next='pending_review',aiIdentity=null;
  // AI_APPROVED is only a quality result; it never grants a human approval, marks
  // the image as human-approved, or makes the post eligible for scheduling.
  // D1 batch is transactional. Compare-and-set the post FIRST and only
  // record review evidence when the updated row still matches this approval.
  // A raced or externally modified post must not acquire phantom AI evidence.
  const saved=await env.DB.batch([
    env.DB.prepare("UPDATE social_posts SET status=?,approved_by=?,approved_at=?,image_approved=?,scheduled_at=NULL,review_note=?,updated_at=? WHERE id=? AND updated_at=? AND status IN ('draft','pending_review') AND published_at IS NULL").bind(next,aiIdentity,approved?now:null,approved?1:0,'AI審核：'+result.decision+'；'+result.reasons.join('；'),now,row.id,row.updated_at),
    env.DB.prepare("INSERT INTO social_post_quality_reviews(id,post_id,reviewer_type,decision,content_fingerprint,image_url,image_sha256,evidence_json,model,policy_version,authorized_by,reviewed_at,old_status,new_status) SELECT ?,?,?,?,?,?,?,?,?,?,?,?,?,? WHERE changes()=1 AND EXISTS (SELECT 1 FROM social_posts WHERE id=? AND status=? AND updated_at=? AND approved_by IS ? AND image_approved=?)").bind(id,row.id,'AI',result.decision,fp,row.image_url,e?.image_sha256||'',JSON.stringify({...e,assessment:result,approved_channels:approvedChannels}),e?.model||'unverified',AI_POLICY_VERSION,ownerEmail,e?.reviewed_at||now,row.status,next,row.id,next,now,aiIdentity,approved?1:0)
  ]);
  if(saved[0]?.meta?.changes!==1||saved[1]?.meta?.changes!==1)throw Error('正式內容已變更或審核紀錄未成功寫入；舊核准證據不生效');
  return{ok:true,review_id:id,reviewer_type:'AI',...result,status:next,human_review_required:true,auto_schedule:false,external_scheduled:false};
}
