import {businessInquiryManagement,managementPath} from "../edge/business-inquiry-management.mjs";
import {sweepExpiredBusinessNotifications} from "../edge/business-inquiries.mjs";
import {businessInquiryIntake} from "../edge/business-inquiry-intake.mjs";
import {deliverBusinessInquiryCrm} from "../edge/business-inquiry-crm.mjs";
import publishingApp from './publishing-content-audit-entry.js';
import productionApp,{verifyFastAccess} from './production-entry.js';
import {socialAiDraft} from './social-ai-draft.js';
import {socialContentDraft} from './social-content-draft.js';
import {privateMascotReference,mascotReferencePath} from './private-mascot-reference.js';
import {foodPlannerApi,foodPlannerApiPath,foodPlannerPath,checkFoodPlannerOwner} from './food-planner.js';
import {collectMetaHistoryOnce} from './meta-history-readonly.js';
import {collectNativeBrandRouteOnce} from './meta-native-readiness-audit.js';
import {aiOperationsReadiness} from './ai-operations-readiness.js';
import {lineHandoffApi} from './line-handoff.js';
import {lineSupportTopics} from './line-support-topics.js';
import {historicalArchive,API as historicalArchiveApi} from './historical-archive.js';
import {lineSupportKnowledge} from './line-support-knowledge.js';
import {acquisitionDataReadiness,acquisitionPath} from './acquisition-data-readiness.js';
import {socialFactSuggestion} from './social-fact-suggestion.js';
import {publisherConfiguration} from './social-publisher.js';
import {probePublisherConnections} from './platform-connection-probe.js';
import {readFormalFirstPost,FIRST_POST_ID,FIRST_POST_SCHEDULED_AT,FIRST_POST_IMAGE_URL} from './social-first-post-bootstrap.js';
import {syncMetricool,metricoolConfiguration} from './metricool-sync.js';
import {ensureAiSchema} from './ai-quality-review.js';
import {gateState,fingerprint} from './publishing-review-gate-entry.js';

const VERSION='2026-09-14-full-system-entry-v6-platform-connection-health';
const HOME_PATH='/index.html';
const ERP_PATH='/erp.html';
const PUBLISHING_PATH='/publishing.html';
const SUPPORT_PATH='/social-support.html';
const LINE_SUPPORT_UI='/line-support.html';
const LINE_SUPPORT_SCRIPT='/assets/js/line-support-topics.js';
const SOCIAL_SCHEDULE_POLICY='每週一般 2 篇：週二／週五 10:00；特殊週最多 3 篇，可加週日 10:00（Asia/Taipei）。AI 審核合格後仍須使用者人工核准目前圖文版本，才可設定對外排程；未核准一律不得發布。';
const SOCIAL_FIXED_FREQUENCY='每週 2 篇（週二／週五 10:00），特殊週最多 3 篇（可加週日 10:00），Asia/Taipei；人工核准後才可排程';
const SOCIAL_FIRST_PUBLISH_AT='2026-09-04T09:00:00+08:00';
const SOCIAL_POLICY_VERSION='2026-11-05-human-approval-before-scheduling';
const HEADERS={'cache-control':'no-store','x-content-type-options':'nosniff','x-xianjiawei-full-system':VERSION};
const POST_STATUSES=new Set(['draft','pending_review','approved','scheduled','published','manual_required','failed']);

function json(data,status=200){return new Response(JSON.stringify(data),{status,headers:{...HEADERS,'content-type':'application/json; charset=utf-8'}})}
function clean(value=''){return String(value??'').trim()}
function int(value,fallback=0){const n=Number(value);return Number.isFinite(n)?Math.trunc(n):fallback}
function isHomeUi(path){return path==='/'||path===HOME_PATH}
function isErpUi(path){return path==='/erp'||path==='/erp/'||path===ERP_PATH}
function isPublishingUi(path){return path==='/publishing'||path==='/publishing/'||path===PUBLISHING_PATH}
function isSupportUi(path){return path==='/social-support'||path==='/social-support/'||path===SUPPORT_PATH}
function isFullErpApi(path){
  return path==='/api/overview'||path==='/api/settings'||path==='/api/brand-content'||
    path==='/api/assets'||path.startsWith('/api/modules/')||path.startsWith('/media/');
}
function maintenanceNoLogin(env){return String(env?.TEMP_DISABLE_ACCESS||'').toLowerCase()==='true'}
function maintenanceProfile(){
  return{
    email:'maintenance-readonly@xianjiawei.local',
    display_name:'系統整理模式（唯讀）',
    role:'viewer',
    role_label:'僅檢視',
    active:1,
    maintenance_readonly:true,
    maintenance_no_login:true,
    version:VERSION
  };
}
function mapMaintenancePost(row){
  let platforms=[];try{platforms=JSON.parse(row.platforms_json||'[]')}catch{}
  return{
    id:row.id,
    title:row.title||'',
    headline:row.headline||'',
    copy:row.copy||'',
    category:row.category||'日常節奏',
    platforms,
    status:row.status||'draft',
    scheduled_at:row.scheduled_at||'',
    proposed_scheduled_at:row.proposed_scheduled_at||'',
    approved_by:row.approved_by||'',
    approved_at:row.approved_at||'',
    published_at:row.published_at||'',
    image_url:row.image_url||'',
    image_alt:row.image_alt||'',
    image_source:row.image_source||'官方素材',
    image_approved:Number(row.image_approved||0)===1,
    image_width:int(row.image_width),
    image_height:int(row.image_height),
    image_bytes:int(row.image_bytes),
    image_quality_status:row.image_quality_status||'unknown',
    created_by:row.created_by||'',
    created_at:row.created_at||'',
    updated_at:row.updated_at||'',
    owner_review_required:!['published','archived'].includes(row.status),
    auto_approve:false,
    auto_schedule:false,
    auto_publish:false,
    line_voom_manual_only:true,
    maintenance_readonly:true
  };
}
async function maintenancePosts(request,env){
  if(!env?.DB)return json({error:'D1 資料庫尚未綁定',maintenance_readonly:true},503);
  const url=new URL(request.url);
  const limit=Math.min(60,Math.max(1,int(url.searchParams.get('limit'),18)));
  const offset=Math.max(0,int(url.searchParams.get('offset'),0));
  const status=clean(url.searchParams.get('status'));
  const q=clean(url.searchParams.get('q')).slice(0,100);
  const where=["status<>'archived'"];
  const binds=[];
  if(POST_STATUSES.has(status)){where.push('status=?');binds.push(status)}
  if(q){
    where.push('(title LIKE ? OR headline LIKE ? OR copy LIKE ? OR category LIKE ? OR image_alt LIKE ?)');
    const like=`%${q}%`;binds.push(like,like,like,like,like);
  }
  const clause=where.join(' AND ');
  const fields='id,title,headline,copy,category,platforms_json,status,scheduled_at,proposed_scheduled_at,approved_by,approved_at,published_at,created_by,created_at,updated_at,image_url,image_alt,image_source,image_approved,image_width,image_height,image_bytes,image_quality_status';
  const [rows,totalRow,grouped]=await Promise.all([
    env.DB.prepare(`SELECT ${fields} FROM social_posts WHERE ${clause} ORDER BY updated_at DESC,created_at DESC,id DESC LIMIT ? OFFSET ?`).bind(...binds,limit,offset).all(),
    env.DB.prepare(`SELECT COUNT(*) AS count FROM social_posts WHERE ${clause}`).bind(...binds).first(),
    env.DB.prepare("SELECT status,COUNT(*) AS count FROM social_posts WHERE status<>'archived' GROUP BY status").all()
  ]);
  const counts={draft:0,pending_review:0,approved:0,scheduled:0,published:0,manual_required:0,failed:0};
  for(const row of grouped.results||[])counts[row.status]=Number(row.count||0);
  return json({
    items:(rows.results||[]).map(mapMaintenancePost),
    total:Number(totalRow?.count||0),limit,offset,counts,query:q,
    status:POST_STATUSES.has(status)?status:'all',
    maintenance_readonly:true,
    maintenance_no_login:true,
    version:VERSION
  });
}
async function maintenancePostById(env,id){
  if(!env?.DB)return json({error:'D1 資料庫尚未綁定',maintenance_readonly:true},503);
  const row=await env.DB.prepare("SELECT * FROM social_posts WHERE id=? AND status<>'archived' LIMIT 1").bind(id).first();
  return row?json(mapMaintenancePost(row)):json({error:'找不到可檢視的貼文',maintenance_readonly:true},404);
}
async function maintenanceDeliveries(env,id){
  if(!env?.DB)return json({error:'D1 資料庫尚未綁定',maintenance_readonly:true},503);
  const post=await env.DB.prepare("SELECT id FROM social_posts WHERE id=? AND status<>'archived' LIMIT 1").bind(id).first();
  if(!post)return json({error:'找不到可檢視的貼文',maintenance_readonly:true},404);
  const rows=await env.DB.prepare('SELECT platform,status,attempt_count,last_attempt_at,published_at,remote_id,error_text,updated_at FROM social_publish_deliveries WHERE post_id=? ORDER BY platform').bind(id).all();
  return json({post_id:id,platforms:(rows.results||[]),maintenance_readonly:true,maintenance_no_login:true});
}
function maintenanceLocked(path,{privateRead=false}={}){
  return json({
    error:privateRead?'系統整理期間已暫時關閉登入；ERP／客戶／財務等內部資料不對外開放。':'系統整理期間目前為免登入唯讀模式；新增、修改、審核、排程與發布暫時鎖定。',
    code:privateRead?'XJW_MAINTENANCE_PRIVATE_READ_LOCKED':'XJW_MAINTENANCE_READ_ONLY',
    path,
    maintenance_readonly:true,
    maintenance_no_login:true
  },423);
}
function publicFirstPost(result){
  const post=result?.post||{};
  return{
    ok:Boolean(result?.ok),
    error:result?.ok?'':String(result?.error||''),
    removedInvalidCount:0,
    historicalSnapshotOnly:true,
    exists:result?.exists===true,
    id:post.id||'',
    title:post.title||'',
    headline:post.headline||'',
    copy:post.copy||'',
    status:post.status||'',
    scheduled_at:post.scheduled_at||'',
    platforms_json:post.platforms_json||'[]',
    image_url:post.image_url||FIRST_POST_IMAGE_URL,
    image_alt:post.image_alt||'',
    image_source:post.image_source||'',
    image_approved:Number(post.image_approved||0),
    image_width:Number(post.image_width||0),
    image_height:Number(post.image_height||0),
    image_bytes:Number(post.image_bytes||0),
    image_quality_status:post.image_quality_status||'',
    reviewGateReady:Boolean(result?.gate?.ready),
    reviewed_at:result?.gate?.reviewed_at||''
  };
}
async function serveAsset(request,env,target){
  if(!env?.ASSETS?.fetch)return json({error:'內部系統靜態資源尚未就緒',code:'XJW_ASSET_UNAVAILABLE'},503);
  const url=new URL(request.url);url.pathname=target;url.search='';url.hash='';
  const asset=await env.ASSETS.fetch(new Request(url.toString(),{method:'GET',headers:request.headers}));
  if(!asset.ok)return json({error:`${target} 載入失敗`,code:'XJW_ASSET_LOAD_FAILED',status:asset.status},503);
  const headers=new Headers(asset.headers);for(const [k,v] of Object.entries(HEADERS))headers.set(k,v);
  headers.set('x-xianjiawei-ui',target===HOME_PATH?'home':target===ERP_PATH?'erp':target==='/historical-archive.html'?'historical-archive':(target===LINE_SUPPORT_UI||target===LINE_SUPPORT_SCRIPT)?'line-support':'publishing');
  return new Response(asset.body,{status:200,headers});
}
async function currentSettings(request,env,ctx){
  const response=await productionApp.fetch(request,env,ctx);
  if(!response.ok)return response;
  try{
    const body=await response.clone().json();
    const settings=body?.settings&&typeof body.settings==='object'?body.settings:{};
    return json({...body,settings:{...settings,
      schedule_policy:SOCIAL_SCHEDULE_POLICY,
      fixed_posting_frequency:SOCIAL_FIXED_FREQUENCY,
      social_policy_version:SOCIAL_POLICY_VERSION,
      social_first_publish_at:SOCIAL_FIRST_PUBLISH_AT
    }},response.status);
  }catch{return response}
}
async function firstPostHealth(request,env,ctx){
  let upstream={};
  try{
    const url=new URL('/healthz',request.url);
    const response=await publishingApp.fetch(new Request(url,{method:'GET',headers:request.headers}),env,ctx);
    upstream=await response.json().catch(()=>({}));
  }catch{}
  const result=await readFormalFirstPost(env);
  return json({
    ok:Boolean(result?.ok),
    fullSystemVersion:VERSION,
    fixedPostingFrequency:SOCIAL_FIXED_FREQUENCY,
    socialFirstPublishAt:SOCIAL_FIRST_PUBLISH_AT,
    firstPost:publicFirstPost(result),
    socialPublisher:upstream?.socialPublisher||upstream?.publisher||null
  },result?.ok?200:503);
}
async function platformConnectionHealth(env){
  const probe=await probePublisherConnections(env);
  return json({
    ...probe,
    fullSystemVersion:VERSION,
    maintenance_readonly:maintenanceNoLogin(env),
    configuration:publisherConfiguration(env)
  });
}

export default{
  async fetch(request,env,ctx){
    const path=new URL(request.url).pathname;
    const maintenance=maintenanceNoLogin(env);

    if(maintenance&&['POST','PUT','PATCH','DELETE'].includes(request.method)&&path.startsWith('/api/'))return maintenanceLocked(path);
    if(path==='/api/line-support-topics'){if(maintenance)return maintenanceLocked(path,{privateRead:true});return lineSupportTopics(request,env,{authenticate:verifyFastAccess});}
    if(path==='/api/line-support-knowledge'){if(maintenance)return maintenanceLocked(path,{privateRead:true});return lineSupportKnowledge(request,env,verifyFastAccess);}
    if(path===managementPath && !maintenance)return businessInquiryManagement(request,env,verifyFastAccess);
    if(path==='/api/internal/business-inquiries')return businessInquiryIntake(request,env);
    if(path===acquisitionPath){if(maintenance)return maintenanceLocked(path,{privateRead:true});return acquisitionDataReadiness(request,env,{authenticate:verifyFastAccess});}
    if(path===mascotReferencePath){if(maintenance)return maintenanceLocked(path,{privateRead:true});return privateMascotReference(request,env,{authenticate:verifyFastAccess});}
    if(path===historicalArchiveApi){if(maintenance)return maintenanceLocked(path,{privateRead:true});return historicalArchive(request,env,{authenticate:verifyFastAccess});}
    if(path==='/historical-archive.html'||path==='/historical-archive'||path==='/historical-archive/'){
      if(maintenance)return maintenanceLocked(path,{privateRead:true});
      if(request.method!=='GET')return json({code:'method_not_allowed'},405);
      let profile;try{profile=await verifyFastAccess(request,env)}catch{return json({code:'access_required'},401)}
      if(profile?.role!=='owner'||Number(profile?.active)!==1)return json({code:'owner_only'},403);
      const asset=await serveAsset(request,env,'/historical-archive.html');
      const headers=new Headers(asset.headers);
      headers.set('cache-control','private, no-store');
      headers.set('cross-origin-resource-policy','same-origin');
      headers.set('referrer-policy','no-referrer');
      headers.set('x-frame-options','DENY');
      headers.set('content-security-policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
      return new Response(asset.body,{status:asset.status,headers});
    }
    if(path===foodPlannerApiPath)return foodPlannerApi(request,env,{authenticate:verifyFastAccess});
    if(path===foodPlannerPath||path==='/food-planner'||path==='/food-planner/'){
      if(request.method!=='GET')return json({error:'Method not allowed'},405);
      const denied=await checkFoodPlannerOwner(request,env,verifyFastAccess);if(denied)return denied;
      const asset=await serveAsset(request,env,foodPlannerPath);
      const headers=new Headers(asset.headers);
      headers.set('cache-control','private, no-store');
      headers.set('cross-origin-resource-policy','same-origin');
      headers.set('referrer-policy','no-referrer');
      headers.set('x-frame-options','DENY');
      headers.set('content-security-policy',"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
      return new Response(asset.body,{status:asset.status,headers});
    }
    if(path==='/api/ai-ops/readiness')return aiOperationsReadiness(request,env,{authenticate:verifyFastAccess});
    if(path==='/api/line-handoff'||path.startsWith('/api/line-handoff/'))return lineHandoffApi(request,env,{authenticate:verifyFastAccess});
    if(path==='/api/social-ai/draft')return socialAiDraft(request,env,{authenticate:verifyFastAccess});
    if(path==='/api/social-content/draft')return socialContentDraft(request,env,{authenticate:verifyFastAccess});
    if(path==='/api/social-facts/suggest')return socialFactSuggestion(request,env,{authenticate:verifyFastAccess});
    if(request.method==='GET'&&path==='/api/ai-quality-reviews'){
      const auth=await productionApp.fetch(new Request(new URL('/api/me',request.url),{headers:request.headers}),env,ctx);if(!auth.ok)return auth;
      await ensureAiSchema(env);const reviews=await env.DB.prepare('SELECT id,post_id,reviewer_type,decision,content_fingerprint,image_url,image_sha256,model,policy_version,reviewed_at,old_status,new_status FROM social_post_quality_reviews ORDER BY reviewed_at DESC LIMIT 100').all();return json({reviews:reviews.results||[],approvalDoesNotImpersonateHuman:true});
    }
    if(request.method==='GET'&&path==='/api/metricool-sync'){
      const auth=await productionApp.fetch(new Request(new URL('/api/me',request.url),{headers:request.headers}),env,ctx);if(!auth.ok)return auth;
      let rows=[];try{rows=(await env.DB.prepare('SELECT m.post_id,p.title,p.status AS post_status,p.image_url,p.copy,m.metricool_id,m.uuid,m.publication_at,m.state,m.attempts,m.last_error,m.last_sync_at FROM social_metricool_sync m JOIN social_posts p ON p.id=m.post_id ORDER BY m.publication_at').all()).results||[]}catch(error){if(!/no such table/.test(String(error)))throw error}
      return json({configuration:metricoolConfiguration(env),posts:rows});
    }

    if(request.method==='GET'&&path==='/healthz/social-first-post')return firstPostHealth(request,env,ctx);
    if(request.method==='GET'&&path==='/healthz/platform-connections')return platformConnectionHealth(env);
    if(request.method==='GET'&&isHomeUi(path))return serveAsset(request,env,HOME_PATH);
    if(request.method==='GET'&&isErpUi(path))return serveAsset(request,env,ERP_PATH);
    if(request.method==='GET'&&isPublishingUi(path))return serveAsset(request,env,PUBLISHING_PATH);
    if(request.method==='GET'&&isSupportUi(path))return serveAsset(request,env,SUPPORT_PATH);
    if(request.method==='GET'&&(path===LINE_SUPPORT_UI||path===LINE_SUPPORT_SCRIPT))return serveAsset(request,env,path);

    if(maintenance&&request.method==='GET'){
      if(path==='/api/me')return json(maintenanceProfile());
      if(path==='/api/posts')return maintenancePosts(request,env);
      if(path==='/api/platform-authorization')return json({...publisherConfiguration(env),maintenance_readonly:true,maintenance_no_login:true,version:VERSION});
      const deliveryMatch=path.match(/^\/api\/posts\/([^/]+)\/deliveries$/);
      if(deliveryMatch)return maintenanceDeliveries(env,decodeURIComponent(deliveryMatch[1]));
      const postMatch=path.match(/^\/api\/posts\/([^/]+)$/);
      if(postMatch)return maintenancePostById(env,decodeURIComponent(postMatch[1]));
      if(path==='/api/settings'||path==='/api/overview'||path==='/api/brand-content'||path==='/api/assets'||path.startsWith('/api/modules/'))return maintenanceLocked(path,{privateRead:true});
      if(path.startsWith('/api/'))return maintenanceLocked(path,{privateRead:true});
    }

    // The current social schedule shown in ERP must always come from the latest formal policy.
    if(request.method==='GET'&&path==='/api/settings')return currentSettings(request,env,ctx);

    // Full ERP modules must bypass the historical publishing-only blocker.
    if(isFullErpApi(path))return productionApp.fetch(request,env,ctx);

    // Current publishing, review, regeneration and media-audit behavior stays on the latest chain.
    const response=await publishingApp.fetch(request,env,ctx);
    if(request.method==='GET'&&['/healthz','/healthz/core'].includes(path)){
      try{
        const body=await response.clone().json();
        const firstPost=await readFormalFirstPost(env);
        return json({...body,
          fullSystem:true,
          fullSystemVersion:VERSION,
          metricool:metricoolConfiguration(env),
          internalHomeEnabled:true,
          internalHomePath:'/',
          erpUiEnabled:true,
          erpPath:ERP_PATH,
          erpApisEnabled:true,
          publishingCenterEnabled:true,
          publishingPath:PUBLISHING_PATH,
          publishingCenterIndependent:true,
          qixuanPublicVisible:false,
          internalDeferredProductDataAllowed:true,
          fixedPostingFrequency:SOCIAL_FIXED_FREQUENCY,
          socialSchedulePolicy:SOCIAL_SCHEDULE_POLICY,
          socialPolicyVersion:SOCIAL_POLICY_VERSION,
          socialFirstPublishAt:SOCIAL_FIRST_PUBLISH_AT,
          platformConnectionProbePath:'/healthz/platform-connections',
          firstPost:publicFirstPost(firstPost),
          maintenanceNoLogin:maintenance,
          maintenanceReadOnly:maintenance
        },response.status);
      }catch{return response}
    }
    return response;
  },
  async scheduled(controller,env,ctx){
    // Housekeeping is not time-critical: avoid two D1 write scans every minute.
    // Keep the minute-level publishing chain unchanged below.
    const time=Number(controller?.scheduledTime||Date.now());
    if(env.XJW_B2B_INTAKE_ENABLED==='true'&&Number.isFinite(time)&&new Date(time).getUTCMinutes()%15===0){
      ctx.waitUntil(sweepExpiredBusinessNotifications(env.DB).catch(()=>console.error('[XJW_B2B] notification sweep failed')));
    }
    // Metricool Free uses manual Work transfer, not a background publishing API.
    // Reconcile local evidence at most once per 15-minute slot. Due posts
    // still enter the normal minute-level safety/publisher chain below.
    if(Number.isFinite(time)&&new Date(time).getUTCMinutes()%15===0){
      if(env.XJW_B2B_CRM_ENABLED==='true')ctx.waitUntil(deliverBusinessInquiryCrm(env).catch(()=>console.error('[XJW_B2B_CRM] delivery unavailable')));
      try{
        await ensureAiSchema(env);
        await syncMetricool(env,{gateState,fingerprint},new Date(time));
      }catch(error){console.error('Metricool排程同步錯誤',String(error?.message||error))}
    }
    // Recover official FB/IG historical carousel metadata exactly once today, on existing free cron.
    // This is read-only for public brand posts and cannot approve or dispatch anything.
    if(env?.XJW_META_HISTORY_READONLY_DATE==='2026-11-05'&&
       new Date(time).toISOString().slice(0,10)==='2026-11-05'&&
       new Date(time).getUTCMinutes()%5===0&&typeof ctx?.waitUntil==='function'){
      ctx.waitUntil(collectMetaHistoryOnce(env).catch(()=>console.warn('meta_history_readonly_unavailable')));
    }
    if(env?.XJW_META_NATIVE_AUDIT_DATE==='2026-11-13'&&new Date(time).toISOString().slice(0,10)==='2026-11-13'&&new Date(time).getUTCMinutes()%5===0&&typeof ctx?.waitUntil==='function'){
      ctx.waitUntil(collectNativeBrandRouteOnce(env).catch(()=>console.warn('meta_native_readiness_audit_unavailable')));
    }
    // Never resurrect the September historical first post on every tick.
    if(typeof publishingApp.scheduled==='function')return publishingApp.scheduled(controller,env,ctx);
    if(typeof productionApp.scheduled==='function')return productionApp.scheduled(controller,env,ctx);
  }
};

export {VERSION,HOME_PATH,SOCIAL_SCHEDULE_POLICY,SOCIAL_FIXED_FREQUENCY,SOCIAL_FIRST_PUBLISH_AT,SOCIAL_POLICY_VERSION};
