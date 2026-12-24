// Free plan: Work's official connector transfers approved posts. Workers never
// invoke Metricool's paid API or a browser session. External results need evidence.
import { partialPublishedReceiptHold } from './external-published-receipt-holds.js';
const BRAND='6889683';
const clean=x=>String(x??'').trim();
export function requiresDatedSchedule(row){return /(元旦|除夕|元宵|春節|過年|走春|農曆年|中秋|端午|聖誕|冬至)/.test([row?.title,row?.headline,row?.category,row?.copy].join(' '))}
function hasExplicitFutureDate(row,now){return [row?.scheduled_at,row?.proposed_scheduled_at].some(x=>Date.parse(x)>now.getTime())}
export const metricoolConfiguration=()=>({version:'2026-11-05-human-gated-free-20-limit-v4',brandId:BRAND,mode:'free_work_handoff',enabled:false,paidApiRequired:false,serverApiEnabled:false,connectorExecution:'Work 執行期間',externalScheduling:'Metricool 免費排程器',monthlyPublishedPlatformLimit:20,perThreePlatformPostCost:3,backgroundResultSync:false,timezone:'Asia/Taipei',defaultPolicy:'週二／週五台灣時間10:00；特殊週最多3篇；已核准既有日期優先',humanReviewRequired:true,evidenceApprovalRequired:true,approvalModes:['AI_QUALITY_THEN_HUMAN_APPROVED'],uncertainContentRequiresHuman:true,message:'AI僅品質預審；每篇須使用者人工核准當前圖文版本才可排程。Metricool免費20篇/月按實際發布平台分別計數，三平台同發每篇占3額度；每週2–3篇三平台同發可能超額，須保留阻擋或改用已驗證的免費原生排程，不可偷開付費。'});
export async function ensureMetricoolSchema(env){
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS social_metricool_sync(post_id TEXT PRIMARY KEY,metricool_id INTEGER,uuid TEXT UNIQUE,publication_at TEXT,content_fingerprint TEXT NOT NULL DEFAULT '',state TEXT NOT NULL DEFAULT 'pending_review',attempts INTEGER NOT NULL DEFAULT 0,last_error TEXT NOT NULL DEFAULT '',template_json TEXT NOT NULL DEFAULT '{}',lease_until TEXT,last_sync_at TEXT,updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS social_metricool_control(setting_key TEXT PRIMARY KEY,setting_value TEXT NOT NULL DEFAULT '')`).run();
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS social_metricool_evidence(batch TEXT,post_id TEXT,evidence_json TEXT,before_json TEXT,verified_at TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(batch,post_id))`).run();
}
export async function metricoolOwns(env,id){
  try{return Boolean(await env.DB.prepare('SELECT post_id FROM social_metricool_sync WHERE post_id=?').bind(id).first())}catch(error){if(/no such table/.test(String(error)))return false;throw error}
}
export function nextMetricoolSlot(now=new Date(),reserved=[],{canUseSlot}={}){
  const occupied=new Set(reserved.filter(x=>Number.isFinite(Date.parse(x))).map(x=>new Date(Date.parse(x)+8*3600000).toISOString().slice(0,10)));
  const local=new Date(now.getTime()+8*3600000);
  for(let d=0;d<366;d++){
    // `day` is an Asia/Taipei wall-clock value represented in UTC fields;
    // subtract eight hours below exactly once to obtain 02:00 UTC / 10:00 Taiwan.
    const day=new Date(Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),local.getUTCDate()+d,10));
    const date=day.toISOString().slice(0,10),at=new Date(day.getTime()-8*3600000);
    const candidate=at.toISOString();
    if([2,5].includes(day.getUTCDay())&&at>now&&!occupied.has(date)&&
       (typeof canUseSlot!=='function'||canUseSlot(candidate)))return candidate;
  }
  throw new Error('找不到未來一年內符合免費額度與時段規則的可用正式時段');
}
// Metricool Free counts one publication PER connected network; 3-network posts
// cost three slots, and uncertain states reserve quota until verified.
// This checks the local linked records only: Work must still read the actual
// external planner/counter before creating or updating any remote UUID.
const localDay=value=>{const t=Date.parse(value);return Number.isFinite(t)?new Date(t+8*3600000).toISOString().slice(0,10):null};
export function metricoolScheduleCapacity(links,at,{monthlyLimit=20,postCost=3}={}){
 const target=localDay(at);
 if(!target)return {ok:false,reason:'invalid_schedule_time',localEvidenceOnly:true};
 if(!Array.isArray(links)||!Number.isSafeInteger(monthlyLimit)||monthlyLimit<1||
    !Number.isSafeInteger(postCost)||postCost<1)return{ok:false,reason:'invalid_quota_evidence',localEvidenceOnly:true};
 const active=new Set(['awaiting_work','queued','scheduled','blocked_config','awaiting_verification','published','unknown','cancel_required']);
 let count=0,slotConflict=false;
 for(const item of links){
  if(item?.state&&!active.has(item.state))continue;
  const day=localDay(typeof item==='string'?item:item?.publication_at);
  if(!day)return{ok:false,reason:'invalid_existing_schedule',localEvidenceOnly:true};
  // Historical network counts are not proven by this local index: reserve
  // three per historical post until Metricool's external receipt is reconciled.
  // Candidate cost is separately calculated from its approved network list.
  if(day.slice(0,7)===target.slice(0,7))count+=3;
  if(day===target)slotConflict=true;
 }
 return {ok:count+postCost<=monthlyLimit,reason:count+postCost<=monthlyLimit?'local_capacity_available':'local_free_quota_exceeded',
  usedKnown:count,withCandidate:count+postCost,monthlyLimit,slotConflict,localEvidenceOnly:true};
}
// An AI review is valid for only 24 hours. Never hand an older unverified
// approval to an external scheduler that could publish after it expires.
// Human-reviewed posts retain their existing scheduling policy.
export function aiScheduleFresh(row,reviewedAt,publicationAt,{reviewerType}={}){
  // A verified HUMAN gate takes precedence over an older AI quality review_note.
  if(reviewerType==='HUMAN')return{ok:true};
  // approved_by is the real owner email (FK profiles.email), not a synthetic
  // model identity. Distinguish AI via the verified reviewer type and stamp.
  const aiApproved=['AI','AI_DELEGATED'].includes(reviewerType)||
    String(row?.review_note||'').startsWith('AI審核：AI_APPROVED；')||
    String(row?.approved_by||'').startsWith('ai:');
  if(!aiApproved)return{ok:true};
  const reviewed=Date.parse(reviewedAt||''),published=Date.parse(publicationAt||'');
  if(!Number.isFinite(reviewed)||!Number.isFinite(published)||published<=reviewed||
     published>reviewed+23*3600000)
    return{ok:false,reason:'AI審核憑證在預定發文前可能過期；請於發文前23小時內重新完成AI審核，再進行外部排程'};
  return{ok:true};
}
// Preserve the exact approved audience. In particular, a one-network
// approval must never become a three-network Metricool post.
const METRICOOL_CHANNELS=new Set(['facebook','instagram','threads']);
export function metricoolChannels(row){
  try{
    const raw=JSON.parse(row?.platforms_json||'[]');
    if(!Array.isArray(raw)||raw.length<1||raw.length>METRICOOL_CHANNELS.size)return null;
    const items=raw.map(x=>String(x||'').trim().toLowerCase());
    if(items.some(x=>!METRICOOL_CHANNELS.has(x))||new Set(items).size!==items.length)return null;
    return items;
  }catch{return null}
}
// Owner-confirmed metadata only. Never change the approved caption, image,
// channel set or delivery ownership to satisfy a people-tag preference.
const OWNER_INSTAGRAM_USERNAME='ct314069';
export function ownerInstagramTagData(row,prior={}){
  const existing=prior.instagramData||{};
  // This handoff uses one image. Preserve the original active tags for that
  // media item; never silently transfer a different image's tags.
  const previousMedia=Array.isArray(prior.media)?prior.media:[];
  const tags=existing.carouselTags||{};
  if(Object.keys(tags).some(k=>k!=='0'&&Array.isArray(tags[k])&&tags[k].some(t=>!t.deleted)))
    throw Error('舊輪播標註無法安全映射到單張正式圖片，須核對原媒體');
  const list=Array.isArray(tags['0'])?tags['0'].map(t=>({...t})):[];
  if(list.some(t=>!t.deleted)&&previousMedia.length&&
      (previousMedia.length!==1||clean(previousMedia[0])!==clean(row.image_url)))
    throw Error('舊媒體已有帳號標註，需先核對媒體映射，不得直接搬移標註');
  const active=list.find(t=>!t.deleted&&clean(t.username).replace(/^@/,'').toLowerCase()===OWNER_INSTAGRAM_USERNAME);
  const isImage=Number(row.image_width)>0&&Number(row.image_height)>0&&
    /\.(?:png|jpe?g|webp|avif)(?:[?#].*)?$/i.test(clean(row.image_url));
  if(isImage&&!active){
    // Work must visually verify the unobstructive tag location before sending.
    // Position is metadata, not burned into the approved product image.
    list.push({username:OWNER_INSTAGRAM_USERNAME,x:0.88,y:0.88,deleted:false});
  }
  return {...existing,type:'POST',autoPublish:true,carouselTags:list.length?{'0':list}:{}};
}
export function metricoolBody(row,link,at,{verifiedQuality,verifiedPlatformLimits}={}){
  const channels=metricoolChannels(row);
  if(!channels)throw Error('貼文指定平台含未授權項目、重複平台或無有效平台，不能移交 Metricool');
  const prior=JSON.parse(link?.template_json||'{}');
  if(!prior||typeof prior!=='object'||Array.isArray(prior))throw Error('既有 Metricool 範本格式不合法');
  // A historical draft may contain stale settings for other networks.
  // Remove ALL non-authorized platform fields, not merely twitterData:
  // providers is overwritten below but nested provider-specific payloads
  // must never accidentally target an additional account.
  const providerFields=['facebookData','instagramData','threadsData','twitterData','linkedinData',
    'tiktokData','pinterestData','youtubeData','googleData','gmbData','blueskyData',
    'twitchData','mastodonData'];
  for(const key of providerFields){
    if(!channels.includes(key.replace(/Data$/,'').toLowerCase()))delete prior[key];
  }
  if(!Number.isFinite(Date.parse(at)))throw Error('Metricool 排程日期不合法');
  const dateTime=new Date(Date.parse(at)+8*3600000).toISOString().slice(0,19);
  const body={...prior,id:link?.metricool_id||undefined,uuid:link?.uuid||undefined,publicationDate:{dateTime,timezone:'Asia/Taipei'},text:row.copy,providers:channels.map(network=>({network})),media:[row.image_url],mediaAltText:[row.image_alt],saveExternalMediaFiles:true,draft:false,autoPublish:true};
  const set=verifiedQuality?.media_set;
  if(row.media_set_json&&row.media_set_json!=='[]'){
    let bound;try{bound=JSON.parse(row.media_set_json)}catch{throw Error('正式輪播格式異常')}
    if(!Array.isArray(bound)||bound.length<2||!Array.isArray(set)||bound.length!==set.length||bound.some((a,i)=>a.position!==i||a.url!==set[i]?.url||a.sha256!==set[i]?.sha256||a.alt!==set[i]?.alt))throw Error('正式輪播與審核版本不一致，禁止單圖降級或重新排序');
  }
  if(set!==undefined){
    if(verifiedQuality?.ok!==true||verifiedQuality.decision!=='AI_APPROVED'||!verifiedQuality.review_id||!Array.isArray(set)||set.length<2||set[0]?.url!==row.image_url||set[0]?.sha256!==verifiedQuality.image_sha256||!set.every(a=>typeof a.url==='string'&&a.url.startsWith('https://')&&/^[a-f0-9]{64}$/.test(a.sha256||'')&&typeof a.alt==='string'&&a.alt.trim())||new Set(set.map(a=>a.url)).size!==set.length||new Set(set.map(a=>a.sha256)).size!==set.length||JSON.stringify([...channels].sort())!==JSON.stringify([...(verifiedQuality.channels||[])].sort()))throw Error('多圖必須由完整現版AI證據及同一發布平台授權');
    if(channels.some(c=>!Number.isSafeInteger(verifiedPlatformLimits?.[c])||verifiedPlatformLimits[c]<set.length))throw Error('多圖需確認各平台實際輪播上限；禁止靜默截斷');
    body.media=set.map(a=>a.url);
    body.mediaAltText=set.map(a=>a.alt);
  }
  if(channels.includes('facebook'))body.facebookData={...(prior.facebookData||{}),type:'POST'};
  if(channels.includes('instagram')){
    if(!set)body.instagramData=ownerInstagramTagData(row,prior);
    else{
      const existing=prior.instagramData||{},tags=existing.carouselTags||{},old=Array.isArray(prior.media)?prior.media:[],mapped={};
      for(const [key,list] of Object.entries(tags)){
        if(!Array.isArray(list))throw Error('輪播標註格式錯誤');
        if(!list.some(t=>!t.deleted))continue;
        const index=body.media.indexOf(old[Number(key)]);
        if(index<0)throw Error('舊輪播標註缺少對應媒體；禁止搬移或丟棄');
        mapped[String(index)]=list.map(t=>({...t}));
      }
      if(!Object.values(mapped).flat().some(t=>!t.deleted&&clean(t.username).replace(/^@/,'').toLowerCase()===OWNER_INSTAGRAM_USERNAME)){
        mapped['0']=[...(mapped['0']||[]),{username:OWNER_INSTAGRAM_USERNAME,x:0.88,y:0.88,deleted:false}];
      }
      body.instagramData={...existing,type:'POST',autoPublish:true,carouselTags:mapped};
    }
  }
  if(channels.includes('threads'))body.threadsData={...(prior.threadsData||{}),type:'POST'};
  return body;
}
// External-only receipts are historical evidence, never a publication grant.
export function externalPublishedReservations(rows,linked=[]){
  const byUuid=new Map();
  for(const row of rows){
    const e=JSON.parse(row.evidence_json||'{}');
    if(e.source!=='Metricool live readback'||!Number.isSafeInteger(e.external_id)||e.external_id<1||
       row.post_id!=='METRICOOL-'+e.external_id||typeof e.uuid!=='string'||!e.uuid.trim()||
       !Array.isArray(e.providers)||e.providers.length<1||
       new Set(e.providers.map(p=>p.network)).size!==e.providers.length||
       !e.providers.every(p=>['facebook','instagram','threads'].includes(p.network)&&p.status==='PUBLISHED'&&p.id&&p.publicUrl)||
       !Array.isArray(e.media)||!e.media.length||typeof e.copy!=='string'||
       e.publicationDate?.timezone!=='Asia/Taipei'||
       !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(e.publicationDate.dateTime||''))
      throw Error('外部發布回執不完整，須先核對');
    const publication_at=new Date(Date.parse(e.publicationDate.dateTime+'+08:00')).toISOString();
    const prior=byUuid.get(e.uuid);
    if(prior&&prior.metricool_id!==e.external_id)throw Error('外部發布回執 UUID 與 ID 衝突');
    byUuid.set(e.uuid,{uuid:e.uuid,metricool_id:e.external_id,publication_at,state:'published',copy:e.copy,media:e.media});
  }
  const receipts=[...byUuid.values()];
  return {receipts,reservations:receipts.filter(e=>!linked.some(l=>String(l.uuid||'')===e.uuid||Number(l.metricool_id)===e.metricool_id))};
}

// A Work reservation which has never reached Metricool may be moved locally.
// Any remote ID, remote-shaped UUID, prior transfer/receipt, or lease requires
// the normal external reconciliation path instead. The post and reservation
// are changed together in one D1 batch; neither is an external schedule.
async function rescheduleUnsentMetricool(env,row,link,gate,fp,at,now,actorEmail){
  const conflict={ok:false,code:'mapping_changed_or_leased',error:'排程對應、核准或日期已變更；請重讀目前狀態，禁止重建外部貼文',externalScheduled:false};
  if(!clean(actorEmail)||gate.reviewer_type!=='HUMAN'||!gate.reviewed_at||gate.reviewed_by!==row.approved_by||
    !row.approved_at||!Number(row.image_approved)||!row.updated_at||row.published_at)return conflict;
  const activeSql="'awaiting_work','queued','scheduled','blocked_config','awaiting_verification','published','unknown','cancel_required'";
  const postGuard=`p.id=? AND p.status=? AND p.updated_at IS ? AND p.scheduled_at IS ? AND p.approved_by IS ? AND p.approved_at IS ? AND p.published_at IS NULL AND p.image_approved=1
    AND EXISTS(SELECT 1 FROM social_post_review_gates g WHERE g.post_id=p.id AND g.content_fingerprint=? AND g.reviewed_by=p.approved_by AND g.reviewed_at IS ? AND g.copy_image_match=1)
    AND NOT EXISTS(SELECT 1 FROM social_publish_deliveries d WHERE d.post_id=p.id AND (COALESCE(d.attempt_count,0)>0 OR d.last_attempt_at IS NOT NULL OR d.published_at IS NOT NULL OR TRIM(COALESCE(d.remote_id,''))<>'' OR d.status IN ('sending','retry','published','manual_required','permanent_failed')))`;
  const postArgs=[row.id,row.status,row.updated_at,row.scheduled_at??null,row.approved_by,row.approved_at,fp,gate.reviewed_at];
  const queueGuard=`m.post_id=? AND m.state IS ? AND m.uuid IS ? AND m.metricool_id IS NULL AND m.publication_at IS ? AND m.content_fingerprint=? AND m.updated_at IS ? AND m.lease_until IS NULL AND COALESCE(m.attempts,0)=0 AND m.last_sync_at IS NULL AND m.template_json='{}'`;
  const queueArgs=[row.id,link.state,link.uuid,link.publication_at??null,fp,link.updated_at??null];
  // Recheck local slot/quota at the time of the write, not only in preflight.
  // Work still verifies the external free quota and any external-only receipts.
  const slotGuard=`NOT EXISTS(SELECT 1 FROM social_metricool_sync other WHERE other.post_id<>p.id AND other.state IN (${activeSql}) AND date(other.publication_at,'+8 hours')=date(?,'+8 hours'))
    AND (SELECT COUNT(*)*3 FROM social_metricool_sync other WHERE other.post_id<>p.id AND other.state IN (${activeSql}) AND strftime('%Y-%m',other.publication_at,'+8 hours')=strftime('%Y-%m',?,'+8 hours'))+?<=20`;
  const stamp=now.toISOString(),auditId='AUD-'+crypto.randomUUID();
  const result=await env.DB.batch([
    env.DB.prepare(`UPDATE social_posts AS p SET status='scheduled',scheduled_at=?,updated_at=? WHERE ${postGuard}
      AND EXISTS(SELECT 1 FROM social_metricool_sync m WHERE ${queueGuard}) AND ${slotGuard}`).bind(at,stamp,...postArgs,...queueArgs,at,at,metricoolChannels(row).length),
    env.DB.prepare(`UPDATE social_metricool_sync AS m SET publication_at=?,state='awaiting_work',last_error='',updated_at=? WHERE ${queueGuard}
      AND EXISTS(SELECT 1 FROM social_posts p WHERE p.id=m.post_id AND p.status='scheduled' AND p.scheduled_at=? AND p.updated_at=? AND p.approved_by IS ? AND p.approved_at IS ? AND p.published_at IS NULL)`).bind(at,stamp,...queueArgs,at,stamp,row.approved_by,row.approved_at),
    env.DB.prepare(`INSERT INTO audit_logs(id,actor_email,action,entity_type,entity_id,before_json,after_json,ip)
      SELECT ?,?,'未送出排程改期同步','貼文',?,?,?,''
      WHERE EXISTS(SELECT 1 FROM social_metricool_sync WHERE post_id=? AND uuid=? AND metricool_id IS NULL AND state='awaiting_work' AND publication_at=? AND updated_at=? AND content_fingerprint=?)
      AND EXISTS(SELECT 1 FROM social_posts WHERE id=? AND status='scheduled' AND scheduled_at=? AND updated_at=?)`).bind(auditId,actorEmail,row.id,JSON.stringify({status:row.status,scheduled_at:row.scheduled_at??null,publication_at:link.publication_at??null,uuid:link.uuid}),JSON.stringify({status:'scheduled',scheduled_at:at,publication_at:at,uuid:link.uuid,externalScheduled:false}),row.id,link.uuid,at,stamp,fp,row.id,at,stamp)
  ]);
  if(result.some(r=>Number(r?.meta?.changes)!==1))return conflict;
  return{ok:true,id:row.id,status:'scheduled',scheduled_at:at,scheduledAt:at,queued:true,state:'awaiting_work',externalScheduled:false,message:'已同步貼文及待Work排程時間；尚未送入Metricool，不代表已正式排程。'};
}
export async function enqueueMetricool(env,row,{gateState,fingerprint},now=new Date(),{immediate=false,scheduleAt,actorEmail}={}){
  const partialHold=partialPublishedReceiptHold(row);if(partialHold)return{ok:false,code:'external_partial_public_receipt_hold',error:partialHold.reason,externalScheduled:false};
  if(!row||!['approved','scheduled'].includes(row.status))return{ok:false,error:'只有已完成有效核准、尚未發布的貼文能排程'};
  const explicit=scheduleAt!==undefined;
  if(explicit&&(!/^(?:\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2}))$/.test(clean(scheduleAt))||!Number.isFinite(Date.parse(scheduleAt))||Date.parse(scheduleAt)<=now.getTime()||immediate))
    return{ok:false,code:'invalid_schedule_time',error:'排程時間必須為含時區且晚於目前的有效日期',externalScheduled:false};
  if(!metricoolChannels(row))return{ok:false,error:'Metricool 只接受貼文原始審核指定的 Facebook／Instagram／Threads；不允許自動增加平台或轉為 LINE OA'};
  const gate=await gateState(env,row);if(!gate.ok)return{ok:false,error:gate.reason};
  await ensureMetricoolSchema(env);
  const link=await env.DB.prepare('SELECT * FROM social_metricool_sync WHERE post_id=?').bind(row.id).first();
  const mappingHold=partialPublishedReceiptHold(row,link);if(mappingHold)return{ok:false,code:'external_partial_public_receipt_hold',error:mappingHold.reason,externalScheduled:false};
  // A verified archived remote draft is retained by UUID but cannot be requeued.
  if(link?.state==='archived_draft')return{ok:false,error:'封存貼文的遠端草稿已確認停用；保留原UUID，不得重新排程或重建'};
  if(['published','unknown','failed','awaiting_verification','cancel_required'].includes(link?.state))return{ok:false,error:'已發布或存在未釐清結果；須先查證既有貼文，禁止重建'};
  const fp=await fingerprint(row);
  if(explicit&&(!link||!['awaiting_work','queued','blocked_config'].includes(link.state)||link.metricool_id!=null||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(clean(link.uuid))||
    link.lease_until!=null||Number(link.attempts||0)!==0||link.last_sync_at!=null||link.template_json!=='{}'||link.content_fingerprint!==fp))
    return{ok:false,code:'mapping_changed_or_leased',error:'這筆排程已送出、正在處理或對應證據不完整；須先核對原UUID，不可直接改期',externalScheduled:false};
  if(link?.state==='scheduled'&&link.content_fingerprint===fp&&link.metricool_id&&link.uuid)return{ok:true,alreadyScheduled:true,metricoolId:link.metricool_id};
  if(link?.state==='scheduled'&&(!link.metricool_id||!link.uuid))return{ok:false,error:'本地標記已排程，但缺少可信的 Metricool ID／UUID，禁止視為外部排程成功'};
  if(link?.state==='scheduled')return{ok:false,error:'既有外部排程版本已變更；請先透過Work取消／更新原UUID'};
  if(requiresDatedSchedule(row)&&!explicit&&!hasExplicitFutureDate(row,now))return{ok:false,error:'節慶內容需先指定符合節日的日期，禁止自動套用一般週間時段'};
  // Existing human approval cannot authorize a second identical post created
  // after the original review. Recheck before creating a new remote UUID.
  const norm=value=>String(value||'').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu,'');
  const copy=norm(row.copy),image=clean(row.image_url).split(/[?#]/)[0];
  const siblings=await env.DB.prepare("SELECT id,copy,image_url FROM social_posts WHERE id<>? AND status IN ('approved','scheduled','published')").bind(row.id).all();
  const duplicate=(siblings.results||[]).find(other=>
    (copy.length>=20&&copy===norm(other.copy))||
    (image&&image===clean(other.image_url).split(/[?#]/)[0]));
  if(duplicate)return{ok:false,error:'文案或主圖與現有已核准、已排程、已發布貼文重複；不得建立另一筆外部排程'};
  const reserved=await env.DB.prepare("SELECT publication_at,state,metricool_id,uuid FROM social_metricool_sync WHERE state IN ('awaiting_work','queued','scheduled','blocked_config','awaiting_verification','published','unknown','cancel_required') AND post_id<>?").bind(row.id).all();
  let linked=reserved.results||[];
  try{
    const external=await env.DB.prepare("SELECT post_id,evidence_json FROM social_metricool_evidence WHERE batch LIKE '%-external-publication' AND post_id LIKE 'METRICOOL-%'").all();
    const {receipts,reservations}=externalPublishedReservations(external.results||[],linked);
    if(receipts.some(e=>(copy.length>=20&&copy===norm(e.copy))||(image&&e.media.some(url=>image===clean(url).split(/[?#]/)[0]))))
      return{ok:false,code:'external_publication_duplicate',error:'文案或圖片與已有正式外部發布回執重複；禁止重建'};
    linked=[...linked,...reservations];
  }catch(error){return{ok:false,code:'external_publication_evidence_unverified',error:'外部發布回執無法核對，禁止重複排程'};}
  const preferred=explicit?new Date(Date.parse(scheduleAt)).toISOString():row.scheduled_at||row.proposed_scheduled_at||link?.publication_at;
  // Keep explicit future dates unchanged (especially holidays). For an expired
  // or absent preferred time, skip locally exhausted free-plan months rather
  // than returning a permanent quota block on the first Tuesday/Friday.
  // This is only a local reservation: Work must independently verify the real
  // Metricool plan quota and remote UUID before creating an external schedule.
  const futurePreferred=Date.parse(preferred)>now.getTime();
  let at;
  try{
    at=immediate?new Date(now.getTime()+60000).toISOString():
      futurePreferred?preferred:nextMetricoolSlot(now,linked.map(x=>x.publication_at),{
        canUseSlot:candidate=>metricoolScheduleCapacity(linked,candidate,{
          postCost:metricoolChannels(row).length
        }).ok
      });
  }catch(error){
    return{ok:false,code:'no_free_slot_in_next_year',error:String(error?.message||error),
      externalScheduled:false};
  }
  const freshness=aiScheduleFresh(row,gate.reviewed_at,at,{reviewerType:gate.reviewer_type});
  if(!freshness.ok)return{ok:false,code:'AI_REVIEW_WILL_EXPIRE',error:freshness.reason};
  // Reserve only the candidate's authorized networks. Keep unknown historical
  // reservations at the conservative three-network cost until reconciled.
  const capacity=metricoolScheduleCapacity(linked,at,{postCost:metricoolChannels(row).length});
  if(!capacity.ok)return{ok:false,code:capacity.reason,error:'Metricool 免費額度已滿或本地排程狀態無法確認；必須先由Work核對正式計數器與既有UUID',quota:capacity};
  if(!immediate&&Date.parse(preferred)>now.getTime()&&capacity.slotConflict)
    return{ok:false,code:'local_schedule_collision',error:'同一天已有排程；請先核對Metricool現有UUID與安排，避免一日多篇',quota:capacity};
  if(explicit)return rescheduleUnsentMetricool(env,row,link,gate,fp,at,now,actorEmail);
  // A second click or connector reconciliation may change the mapping after
  // the read above. Never overwrite a newly acquired UUID, lease or receipt.
  const changed=await env.DB.prepare(`INSERT INTO social_metricool_sync(post_id,uuid,publication_at,content_fingerprint,state) VALUES(?,?,?,?,?) ON CONFLICT(post_id) DO UPDATE SET publication_at=excluded.publication_at,content_fingerprint=excluded.content_fingerprint,state=excluded.state,attempts=0,last_error='',updated_at=datetime('now') WHERE ?=1 AND social_metricool_sync.state IS ? AND social_metricool_sync.uuid IS ? AND social_metricool_sync.metricool_id IS ? AND social_metricool_sync.content_fingerprint IS ? AND social_metricool_sync.publication_at IS ? AND social_metricool_sync.updated_at IS ? AND social_metricool_sync.state IN ('pending_review','blocked_context','awaiting_work','queued','blocked_config','expired') AND (social_metricool_sync.lease_until IS NULL OR datetime(social_metricool_sync.lease_until)<=datetime(?))`).bind(row.id,link?.uuid||crypto.randomUUID(),at,fp,'awaiting_work',link?1:0,link?.state??null,link?.uuid??null,link?.metricool_id??null,link?.content_fingerprint??null,link?.publication_at??null,link?.updated_at??null,now.toISOString()).run();
  if(Number(changed?.meta?.changes)!==1)return{ok:false,code:'mapping_changed_or_leased',error:'排程對應已變更或正在處理；請重新讀取原UUID及回執，不得重建',externalScheduled:false};
  return{ok:true,queued:true,state:'awaiting_work',scheduledAt:at,externalScheduled:false,message:'已完成有效核准並加入待Work排程；尚未送入Metricool，不代表已正式排程。'};
}
export async function syncMetricool(env,checks,now=new Date()){
  await ensureMetricoolSchema(env);
  const initialized=await env.DB.prepare("SELECT setting_value FROM social_metricool_control WHERE setting_key='initialized'").first();
  if(initialized?.setting_value!=='20261013-eight-recovery')return{ok:false,blocked:'METRICOOL_EXISTING_UUID_BOOTSTRAP_REQUIRED'};
  const approved=await env.DB.prepare("SELECT p.* FROM social_posts p LEFT JOIN social_metricool_sync m ON p.id=m.post_id WHERE p.status='approved' AND (m.post_id IS NULL OR m.state IN ('pending_review','blocked_context')) ORDER BY p.approved_at LIMIT 20").all();
  const approvedErrors=[];
  for(const row of approved.results||[]){
    try{const gate=await checks.gateState(env,row);if(!gate.ok){approvedErrors.push({id:row.id,reason:gate.reason||'approval_not_current'});continue}const queued=await enqueueMetricool(env,row,checks,now);if(!queued.ok)approvedErrors.push({id:row.id,reason:queued.code||queued.error||'enqueue_blocked'});}
    catch(error){approvedErrors.push({id:row.id,reason:'temporary_approval_or_queue_error'});console.warn('Metricool 單篇核准或佇列暫時無法核對；繼續其他貼文',row.id);}
  }
  const result=await env.DB.prepare("SELECT * FROM social_metricool_sync WHERE state IN ('awaiting_work','queued','blocked_config','scheduled','expired') ORDER BY publication_at LIMIT 100").all();
  for(const link of result.results||[]){
    // A partial public receipt is a reconciliation hold, not a cancellation,
    // new queue entry, or assertion of success. Preserve its original mapping.
    if(partialPublishedReceiptHold(null,link))continue;
    let state=link.state,error='';
    const at=Date.parse(link.publication_at);
    // An external UUID past its target time might already be public. Reconcile
    // first, even if approval expired or a later review is unavailable. Never
    // return an ambiguous remote delivery to a queue that could recreate it.
    if(link.metricool_id&&link.uuid&&Number.isFinite(at)&&at<=now.getTime()){
      state='awaiting_verification';error='原外部排程時間已到；先查證原UUID及逐平台發布回執，不取消、不重建、不重發。';
      if(state!==link.state)await env.DB.prepare("UPDATE social_metricool_sync SET state=?,last_error=?,lease_until=NULL,updated_at=datetime('now') WHERE post_id=? AND state=?").bind(state,error,link.post_id,link.state).run();
      continue;
    }
    let row,valid;
    try{
      row=await env.DB.prepare('SELECT * FROM social_posts WHERE id=?').bind(link.post_id).first();
      valid=row&&['approved','scheduled'].includes(row.status)&&(await checks.gateState(env,row)).ok&&(await checks.fingerprint(row))===link.content_fingerprint;
    }catch(error){
      // Temporary D1 or review failure is not a revoked approval. Preserve
      // this external UUID and let other independent links be checked.
      console.warn('Metricool暫時無法核對；保留原排程',link.post_id);
      continue;
    }
    if(!valid){state=link.metricool_id&&link.state==='scheduled'?'cancel_required':'pending_review';error=state==='cancel_required'?'人工審核或圖文版本已失效；需Work立即處理既有Metricool排程，Worker不能取消外部排程。':'未取得有效的人工或AI核准，禁止送出';}
    else if(!link.metricool_id&&requiresDatedSchedule(row)&&!hasExplicitFutureDate(row,now)){state='blocked_context';error='節慶內容未指定符合節日的日期；禁止使用一般週間自動時段，等待日期核對。';}
    else if(Date.parse(link.publication_at)<=now.getTime()){state=link.metricool_id?'awaiting_verification':'expired';error=link.metricool_id?'排程時間已到；尚未查證平台結果，不標記成功，不重發。':'待Work排程已過期；先查是否已發布，再決定補排。';}
    else if(['queued','blocked_config'].includes(state))state='awaiting_work';
    if(state!==link.state)await env.DB.prepare("UPDATE social_metricool_sync SET state=?,last_error=?,lease_until=NULL,updated_at=datetime('now') WHERE post_id=? AND state=?").bind(state,error,link.post_id,link.state).run();
  }
  return{ok:true,mode:'free_work_handoff',externalRequests:0,checked:(result.results||[]).length,approvedErrors};
}
export async function metricoolImmediate(env,row,checks){
  const partialHold=partialPublishedReceiptHold(row);if(partialHold)return{ok:false,code:'external_partial_public_receipt_hold',error:partialHold.reason,externalScheduled:false};
  if(!['approved','scheduled'].includes(row?.status))return{ok:false,error:'已發布、未核准或異常的貼文不可重複立即發布'};
  const gate=await checks.gateState(env,row);if(!gate.ok)return{ok:false,error:gate.reason};
  const queued=await enqueueMetricool(env,row,checks,new Date(),{immediate:true});if(!queued.ok)return queued;
  // Existing external UUID returns alreadyScheduled without scheduledAt.
  // Immediate release must keep a valid new target and update THAT UUID.
  const at=Date.parse(queued.scheduledAt)>Date.now()?queued.scheduledAt:new Date(Date.now()+60000).toISOString();
  await env.DB.prepare("UPDATE social_metricool_sync SET publication_at=?,state='awaiting_work',attempts=0,last_error='' WHERE post_id=? AND state IN ('scheduled','awaiting_work')").bind(at,row.id).run();
  return{ok:true,immediateRequested:true,queued:true,externalScheduled:false,scheduledAt:at,message:'已加入立即發布待Work佇列，不受固定時段限制；Work須更新原UUID並查證保存，尚未實際發布。'};
}
