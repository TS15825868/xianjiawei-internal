const PLATFORM_CONFIG = Object.freeze({
  Facebook:{direct:'facebook',url:'FACEBOOK_PUBLISH_WEBHOOK_URL',token:'FACEBOOK_PUBLISH_WEBHOOK_TOKEN'},
  Instagram:{direct:'instagram',url:'INSTAGRAM_PUBLISH_WEBHOOK_URL',token:'INSTAGRAM_PUBLISH_WEBHOOK_TOKEN'},
  Threads:{url:'THREADS_PUBLISH_WEBHOOK_URL',token:'THREADS_PUBLISH_WEBHOOK_TOKEN',route:'metricool'},
  'LINE OA':{direct:'line_oa',url:'LINE_OA_PUBLISH_WEBHOOK_URL',token:'LINE_OA_PUBLISH_WEBHOOK_TOKEN'},
  'LINE OA 廣播':{direct:'line_oa',url:'LINE_OA_PUBLISH_WEBHOOK_URL',token:'LINE_OA_PUBLISH_WEBHOOK_TOKEN'},
  'LINE VOOM':{manual:true,manualReason:'LINE VOOM 目前沒有提供官方帳號建立貼文的公開 API，需在 LINE Official Account Manager 人工發布。'},
  'Google 商家':{direct:'google_business',url:'GOOGLE_BUSINESS_PUBLISH_WEBHOOK_URL',token:'GOOGLE_BUSINESS_PUBLISH_WEBHOOK_TOKEN'}
});
const REQUEST_TIMEOUT_MS=20000;
const MAX_RETRY_ATTEMPTS=8;
const RETRY_DELAYS_MINUTES=[5,15,30,60,180,360,720,1440];
const MAX_SCHEDULE_LATENESS_MINUTES=15;
const sleep=(ms)=>new Promise((resolve)=>setTimeout(resolve,ms));
const clean=(value)=>String(value||'').trim();

function parsePlatformSelection(value){
  try{
    const selected=Array.isArray(value)?value:JSON.parse(value||'[]');
    if(!Array.isArray(selected))return{platforms:[],invalid:true};
    const names=selected.map(clean);
    return{platforms:[...new Set(names.filter(name=>Object.hasOwn(PLATFORM_CONFIG,name)))],
      invalid:names.some(name=>!Object.hasOwn(PLATFORM_CONFIG,name))};
  }catch{return{platforms:[],invalid:true};}
}
function parsePlatforms(value){return parsePlatformSelection(value).platforms;}
function postText(post){
  return [post.headline,post.copy].map(clean).filter((value,index,values)=>value&&values.indexOf(value)===index).join('\n\n');
}
function mediaUrl(post){return clean(post.video_url||post.media_url||post.image_url);}
function isVideoPost(post){
  const declared=clean(post.media_type).toLowerCase();
  if(['video','reel','reels','short_video'].includes(declared))return true;
  return /\.(?:mp4|mov|m4v|webm)(?:$|[?#])/i.test(mediaUrl(post));
}
function withTimeout(){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort('timeout'),REQUEST_TIMEOUT_MS);
  return {controller,done:()=>clearTimeout(timer)};
}
async function responseResult(response,platform){
  const responseText=(await response.text()).slice(0,8000);
  let responseData=null;
  try{responseData=responseText?JSON.parse(responseText):{};}catch{}
  if(!response.ok){
    // Meta/Google publish POSTs have no validated replay-safe key here.
    // A 408/409/425/429/5xx response can have an ambiguous write outcome.
    // Never blindly issue a second public post; request operator verification.
    const ambiguous=!['LINE OA','LINE OA 廣播'].includes(platform)&&
      ([408,409,425,429].includes(response.status)||response.status>=500);
    return {platform,ok:false,retryable:!ambiguous&&([408,409,425,429].includes(response.status)||response.status>=500),
      ...(ambiguous?{manual_required:true,delivery_outcome_unverified:true}:{}),
      status:response.status,error:responseData?.error?.message||responseData?.error_description||responseText||response.statusText,response:responseData||responseText};
  }
  return {platform,ok:true,status:response.status,remote_id:responseData?.id||responseData?.post_id||responseData?.video_id||responseData?.name||response.headers.get('x-remote-post-id')||response.headers.get('x-line-request-id')||'',response:responseData||responseText};
}
function verifiedPublication(result,{webhook=false,allowAcceptedReel=false}={}){
  if(!result?.ok)return result;
  const remoteId=clean(result.remote_id);
  const body=result.response&&typeof result.response==='object'&&!Array.isArray(result.response)
    ?result.response:{};
  // Webhook 200 can mean queued, not delivered. No remote post ID means no proof.
  const confirmed=webhook
    ?body.published===true||body.status==='published'||body.delivery_status==='published'
    :allowAcceptedReel?body.success!==false:true;
  if(remoteId&&confirmed)return result;
  return {...result,ok:false,retryable:false,manual_required:true,
    delivery_outcome_unverified:true,error:webhook
      ?'Webhook 未提供已發布狀態與正式遠端貼文 ID；等待外部回執及人工查證'
      :'平台雖回傳成功 HTTP，但未取得有效正式發布回執；需人工核對，禁止重複送出'};
}

function graphVersion(env){return clean(env.META_GRAPH_VERSION||'v25.0').replace(/^\/+|\/+$/g,'');}
async function resolveMetaIdentity(env){
  const token=clean(env.META_PAGE_ACCESS_TOKEN);
  const configuredPageId=clean(env.META_PAGE_ID);
  const configuredInstagramUserId=clean(env.META_INSTAGRAM_USER_ID);
  if(!token)return{pageId:configuredPageId,instagramUserId:configuredInstagramUserId,error:'缺少 META_PAGE_ACCESS_TOKEN'};
  if(configuredPageId&&configuredInstagramUserId)return{pageId:configuredPageId,instagramUserId:configuredInstagramUserId};
  const timeout=withTimeout();
  try{
    const fields='id,name,instagram_business_account,connected_instagram_account';
    const response=await fetch(`https://graph.facebook.com/${graphVersion(env)}/me?fields=${encodeURIComponent(fields)}&access_token=${encodeURIComponent(token)}`,{signal:timeout.controller.signal});
    const data=await response.json().catch(()=>({}));
    if(!response.ok)return{pageId:configuredPageId,instagramUserId:configuredInstagramUserId,error:data?.error?.message||'Meta 身分解析失敗'};
    const pageId=configuredPageId||clean(data.id);
    let instagramUserId=configuredInstagramUserId||clean(data.instagram_business_account?.id)||clean(data.connected_instagram_account?.id);
    if(pageId&&!instagramUserId){
      const pageFields='instagram_business_account,connected_instagram_account';
      const pageResponse=await fetch(`https://graph.facebook.com/${graphVersion(env)}/${encodeURIComponent(pageId)}?fields=${encodeURIComponent(pageFields)}&access_token=${encodeURIComponent(token)}`,{signal:timeout.controller.signal});
      const pageData=await pageResponse.json().catch(()=>({}));
      if(pageResponse.ok)instagramUserId=clean(pageData.instagram_business_account?.id)||clean(pageData.connected_instagram_account?.id);
    }
    return{pageId,instagramUserId,name:clean(data.name)};
  }catch(error){return{pageId:configuredPageId,instagramUserId:configuredInstagramUserId,error:String(error?.message||error)};}finally{timeout.done();}
}
function directReadiness(env,direct){
  if(direct==='facebook') return Boolean(clean(env.META_PAGE_ACCESS_TOKEN));
  if(direct==='instagram') return Boolean(clean(env.META_PAGE_ACCESS_TOKEN));
  if(direct==='threads') return false;
  if(direct==='line_oa') return Boolean(clean(env.LINE_CHANNEL_ACCESS_TOKEN));
  if(direct==='google_business') return ['GOOGLE_OAUTH_CLIENT_ID','GOOGLE_OAUTH_CLIENT_SECRET','GOOGLE_OAUTH_REFRESH_TOKEN','GOOGLE_BUSINESS_ACCOUNT_ID','GOOGLE_BUSINESS_LOCATION_ID'].every((name)=>Boolean(clean(env[name])));
  return false;
}
function webhookReady(env,config){return Boolean(clean(env[config.url])&&clean(env[config.token]));}
function payloadFor(post,platform){
  const video=isVideoPost(post),url=mediaUrl(post);
  return {event:'publish_social_post',idempotency_key:`${post.id}:${platform}`,platform,route:platform==='Threads'?'metricool':'default',post:{id:post.id,title:post.title||'',headline:post.headline||'',copy:post.copy||'',category:post.category||'',media_type:video?'video':'image',media_url:url,video_url:video?url:'',image_url:video?'':url,image_alt:post.image_alt||'',scheduled_at:post.scheduled_at||'',approved_by:post.approved_by||'',approved_at:post.approved_at||''}};
}

async function dispatchFacebookImage(env,post){
  const platform='Facebook',timeout=withTimeout();let writeAttempted=false;
  try{
    const identity=await resolveMetaIdentity(env);
    const pageId=clean(identity.pageId);
    if(!pageId)return{platform,ok:false,retryable:false,error:identity.error||'無法由 Meta Page Access Token 解析 Facebook Page ID'};
    writeAttempted=true;const response=await fetch(`https://graph.facebook.com/${graphVersion(env)}/${encodeURIComponent(pageId)}/photos`,{method:'POST',signal:timeout.controller.signal,headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({url:mediaUrl(post),caption:postText(post),access_token:clean(env.META_PAGE_ACCESS_TOKEN)})});
    return verifiedPublication(await responseResult(response,platform));
  }catch(error){return{platform,ok:false,retryable:!writeAttempted,
    ...(writeAttempted?{manual_required:true,delivery_outcome_unverified:true}:{}),
    error:String(error?.message||error)};}finally{timeout.done();}
}
async function dispatchFacebookReel(env,post){
  const platform='Facebook',token=clean(env.META_PAGE_ACCESS_TOKEN),version=graphVersion(env),timeout=withTimeout();let writeAttempted=false;
  try{
    const reelEndpoint=`https://graph.facebook.com/${version}/me/video_reels`;
    writeAttempted=true;const startResponse=await fetch(reelEndpoint,{method:'POST',signal:timeout.controller.signal,headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({access_token:token,upload_phase:'start'})});
    const started=await responseResult(startResponse,platform);
    if(!started.ok)return started;
    const videoId=clean(started.response?.video_id||started.remote_id);
    const uploadUrl=clean(started.response?.upload_url)||`https://rupload.facebook.com/video-upload/${version}/${encodeURIComponent(videoId)}`;
    if(!videoId)return{platform,ok:false,retryable:false,manual_required:true,delivery_outcome_unverified:true,error:'Facebook Reel 初始請求已成功，但沒有取得 video_id，先核對官方狀態'};
    const uploadResponse=await fetch(uploadUrl,{method:'POST',signal:timeout.controller.signal,headers:{authorization:`OAuth ${token}`,file_url:mediaUrl(post)}});
    const uploaded=await responseResult(uploadResponse,platform);
    if(!uploaded.ok)return uploaded;
    const finishResponse=await fetch(reelEndpoint,{method:'POST',signal:timeout.controller.signal,headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({access_token:token,video_id:videoId,upload_phase:'finish',video_state:'PUBLISHED',description:postText(post),title:clean(post.title)})});
    const finished=await responseResult(finishResponse,platform);
    return finished.ok?verifiedPublication({...finished,remote_id:finished.remote_id||videoId,media_type:'reel'},{allowAcceptedReel:true}):finished;
  }catch(error){return{platform,ok:false,retryable:!writeAttempted,
    ...(writeAttempted?{manual_required:true,delivery_outcome_unverified:true}:{}),
    error:String(error?.message||error)};}finally{timeout.done();}
}
async function dispatchFacebook(env,post){return isVideoPost(post)?dispatchFacebookReel(env,post):dispatchFacebookImage(env,post);}

async function dispatchInstagram(env,post){
  const platform='Instagram',timeout=withTimeout();let writeAttempted=false;
  try{
    const identity=await resolveMetaIdentity(env);
    const instagramUserId=clean(identity.instagramUserId);
    if(!instagramUserId)return{platform,ok:false,retryable:false,error:identity.error||'無法由 Facebook Page 解析 Instagram Business Account ID'};
    const base=`https://graph.facebook.com/${graphVersion(env)}/${encodeURIComponent(instagramUserId)}`;
    const token=clean(env.META_PAGE_ACCESS_TOKEN),video=isVideoPost(post);
    const params=video
      ? {media_type:'REELS',video_url:mediaUrl(post),caption:postText(post),share_to_feed:'true',access_token:token}
      : {image_url:mediaUrl(post),caption:postText(post),access_token:token};
    writeAttempted=true;const createResponse=await fetch(`${base}/media`,{method:'POST',signal:timeout.controller.signal,headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams(params)});
    const created=await responseResult(createResponse,platform);
    if(!created.ok) return created;
    const creationId=clean(created.remote_id);
    if(!creationId) return{platform,ok:false,retryable:false,manual_required:true,delivery_outcome_unverified:true,error:'Instagram 建立容器成功但未取得容器 ID；停止重試並查核'};
    for(let attempt=0;attempt<8;attempt+=1){
      await sleep(attempt===0?1000:1800);
      const statusResponse=await fetch(`https://graph.facebook.com/${graphVersion(env)}/${encodeURIComponent(creationId)}?fields=status_code,status&access_token=${encodeURIComponent(token)}`,{signal:timeout.controller.signal});
      const statusData=await statusResponse.json().catch(()=>({}));
      if(statusData.status_code==='FINISHED')break;
      if(['ERROR','EXPIRED'].includes(statusData.status_code))return{platform,ok:false,retryable:false,error:statusData.status||`Instagram 容器狀態：${statusData.status_code}`};
      if(attempt===7)return{platform,ok:false,retryable:true,error:`Instagram ${video?'Reel':'圖片'}處理尚未完成，稍後會自動重試`};
    }
    const publishResponse=await fetch(`${base}/media_publish`,{method:'POST',signal:timeout.controller.signal,headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({creation_id:creationId,access_token:token})});
    const result=await responseResult(publishResponse,platform);
    return result.ok?verifiedPublication({...result,media_type:video?'reel':'image'}):result;
  }catch(error){return{platform,ok:false,retryable:!writeAttempted,
    ...(writeAttempted?{manual_required:true,delivery_outcome_unverified:true}:{}),
    error:String(error?.message||error)};}finally{timeout.done();}
}

// One LINE broadcast request must use the same retry key across runtime
// restarts and HTTP timeouts. An arbitrary new UUID for each attempt can
// double-send an accepted broadcast. Hashing the stable approved post ID
// gives a syntactically valid v4 UUID without storing or exposing tokens.
export async function lineBroadcastRetryKey(post){
  const id=clean(post?.id);
  if(!id||id.length>500)throw Error('LINE 廣播缺少合法貼文識別碼');
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode('仙加味:line-oa-broadcast:v1:'+id)));
  const bytes=digest.slice(0,16);
  bytes[6]=(bytes[6]&15)|64;
  bytes[8]=(bytes[8]&63)|128;
  const hex=Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}

async function dispatchLineOfficialAccount(env,post,platform){
  const timeout=withTimeout();
  try{
    const messages=[],video=isVideoPost(post),media=mediaUrl(post),text=postText(post).slice(0,5000);
    if(video){
      const combined=[text,media&&`觀看影片：${media}`].filter(Boolean).join('\n\n').slice(0,5000);
      if(combined)messages.push({type:'text',text:combined});
    }else{
      if(text)messages.push({type:'text',text});
      if(media&&/^https:\/\//i.test(media))messages.push({type:'image',originalContentUrl:media,previewImageUrl:media});
    }
    if(!messages.length) return{platform,ok:false,retryable:false,error:'LINE OA 貼文沒有可發布內容'};
    const retryKey=await lineBroadcastRetryKey(post);
    const response=await fetch('https://api.line.me/v2/bot/message/broadcast',{method:'POST',signal:timeout.controller.signal,headers:{authorization:`Bearer ${clean(env.LINE_CHANNEL_ACCESS_TOKEN)}`,'content-type':'application/json; charset=utf-8','x-line-retry-key':retryKey},body:JSON.stringify({messages:messages.slice(0,5),notificationDisabled:false})});
    // LINE's official 409 + x-line-accepted-request-id is proof the
    // SAME logical broadcast was already accepted, not a new failed send.
    if(response.status===409){
      const accepted=clean(response.headers.get('x-line-accepted-request-id'));
      if(accepted)return{platform,ok:true,status:409,remote_id:accepted,already_accepted:true};
      return{platform,ok:false,retryable:false,manual_required:true,status:409,
        error:'LINE 409 未附已受理請求 ID；停止重試，須人工核對官方發送紀錄'};
    }
    const accepted=await responseResult(response,platform);
    if(accepted.ok&&!clean(accepted.remote_id)){
      const messageId=clean(accepted.response?.sentMessages?.[0]?.id);
      return verifiedPublication({...accepted,remote_id:messageId});
    }
    return verifiedPublication(accepted);
  }catch(error){return{platform,ok:false,retryable:true,error:String(error?.message||error)};}finally{timeout.done();}
}
async function googleAccessToken(env){
  const timeout=withTimeout();
  try{
    const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',signal:timeout.controller.signal,headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:clean(env.GOOGLE_OAUTH_CLIENT_ID),client_secret:clean(env.GOOGLE_OAUTH_CLIENT_SECRET),refresh_token:clean(env.GOOGLE_OAUTH_REFRESH_TOKEN),grant_type:'refresh_token'})});
    const text=await response.text(); let data={}; try{data=JSON.parse(text);}catch{}
    if(!response.ok||!data.access_token) return{ok:false,retryable:response.status>=500||response.status===429,error:data.error_description||data.error||text||'Google OAuth 失敗'};
    return{ok:true,token:data.access_token};
  }catch(error){return{ok:false,retryable:true,error:String(error?.message||error)};}finally{timeout.done();}
}
async function dispatchGoogleBusiness(env,post){
  const platform='Google 商家';
  if(isVideoPost(post))return{platform,ok:false,retryable:false,manual_required:true,error:'Google 商家目前這條正式發布流程只處理已核准圖片；短影片不強制套用圖片 API。'};
  const tokenResult=await googleAccessToken(env); if(!tokenResult.ok) return{platform,...tokenResult};
  const timeout=withTimeout();let writeAttempted=false;
  try{
    const accountId=encodeURIComponent(clean(env.GOOGLE_BUSINESS_ACCOUNT_ID));
    const locationId=encodeURIComponent(clean(env.GOOGLE_BUSINESS_LOCATION_ID));
    const body={languageCode:'zh-TW',summary:postText(post).slice(0,1500),topicType:'STANDARD',media:[{mediaFormat:'PHOTO',sourceUrl:mediaUrl(post)}]};
    writeAttempted=true;const response=await fetch(`https://mybusiness.googleapis.com/v4/accounts/${accountId}/locations/${locationId}/localPosts`,{method:'POST',signal:timeout.controller.signal,headers:{authorization:`Bearer ${tokenResult.token}`,'content-type':'application/json; charset=utf-8'},body:JSON.stringify(body)});
    return verifiedPublication(await responseResult(response,platform));
  }catch(error){return{platform,ok:false,retryable:!writeAttempted,
    ...(writeAttempted?{manual_required:true,delivery_outcome_unverified:true}:{}),
    error:String(error?.message||error)};}finally{timeout.done();}
}
async function dispatchWebhook(env,post,platform,config){
  const timeout=withTimeout();let writeAttempted=false;
  try{
    writeAttempted=true;const response=await fetch(clean(env[config.url]),{method:'POST',signal:timeout.controller.signal,headers:{'content-type':'application/json; charset=utf-8',authorization:`Bearer ${clean(env[config.token])}`,'idempotency-key':`${post.id}:${platform}`,'x-xianjiawei-post-id':post.id,'x-xianjiawei-platform':encodeURIComponent(platform)},body:JSON.stringify(payloadFor(post,platform))});
    return verifiedPublication(await responseResult(response,platform),{webhook:true});
  }catch(error){return{platform,ok:false,retryable:!writeAttempted,
    ...(writeAttempted?{manual_required:true,delivery_outcome_unverified:true}:{}),
    error:String(error?.message||error)};}finally{timeout.done();}
}
async function dispatchPlatform(env,post,platform){
  const config=PLATFORM_CONFIG[platform];
  if(!config) return{platform,ok:false,retryable:false,error:'不支援的發布平台'};
  if(platform==='Threads'&&isVideoPost(post))return{platform,ok:false,retryable:false,manual_required:true,error:'Threads 影片須先驗收 Metricool API 媒體欄位，再啟用自動發布。'};
  if(config.manual) return{platform,ok:false,retryable:false,manual_required:true,error:config.manualReason};
  if(config.direct&&directReadiness(env,config.direct)){
    let directResult=null;
    if(config.direct==='facebook') directResult=await dispatchFacebook(env,post);
    else if(config.direct==='instagram') directResult=await dispatchInstagram(env,post);
    else if(config.direct==='line_oa') directResult=await dispatchLineOfficialAccount(env,post,platform);
    else if(config.direct==='google_business') directResult=await dispatchGoogleBusiness(env,post);
    if(directResult?.ok) return directResult;
    const fallbackAllowed=(platform==='Instagram'&&/解析 Instagram|Instagram (?:Business Account|專業帳號).*ID|缺少 META_INSTAGRAM_USER_ID/i.test(clean(directResult?.error)));
    if(fallbackAllowed&&webhookReady(env,config)){
      const webhookResult=await dispatchWebhook(env,post,platform,config);
      return webhookResult.ok
        ? {...webhookResult,fallback_from:'official_api_identity',direct_error:clean(directResult?.error)}
        : {...webhookResult,direct_error:clean(directResult?.error)};
    }
    if(directResult) return directResult;
  }
  if(webhookReady(env,config)) return dispatchWebhook(env,post,platform,config);
  if(config.route==='metricool')return{platform,ok:false,retryable:false,manual_required:true,external_scheduler:'Metricool',account:'xianjiawei.tw',error:'Threads 正式發布固定走 Metricool xianjiawei.tw；尚未設定伺服器端 Metricool Webhook 時不得改走 Threads Graph API。'};
  return{platform,ok:false,retryable:false,manual_required:true,error:`尚未設定 ${platform} 官方 API 或 Webhook；已改走人工發布包，不阻擋其他已授權平台。`};
}

function retryDelayMs(attemptCount){const index=Math.min(Math.max(Number(attemptCount||1)-1,0),RETRY_DELAYS_MINUTES.length-1);return RETRY_DELAYS_MINUTES[index]*60000;}
function retryAllowed(prior,now,platform){
  if(!prior) return{allowed:true};
  if(prior.status==='published'){
    // Legacy status-only data is not proof of a platform acceptance.
    if(!clean(prior.remote_id))return{allowed:false,reason:'published_receipt_missing',manual_required:true};
    return{allowed:false,reason:'published'};
  }
  if(['manual_required','permanent_failed'].includes(prior.status)) return{allowed:false,reason:prior.status};
  // 'sending' is a durable pre-send claim. Never auto-recover it by
  // guessing that the prior network request failed, even after a crash.
  // Only an explicitly persisted retry can enter a new dispatch.
  if(prior.status!=='retry')return{allowed:false,reason:'delivery_unconfirmed_or_in_flight'};
  // LINE's retry-key deduplication expires 24 hours after the first send.
  // Never silently broadcast again with the same key outside a safe window.
  if(['LINE OA','LINE OA 廣播'].includes(platform)&&prior.status==='retry'){
    const first=Date.parse(prior.created_at||'');
    if(!Number.isFinite(first)||now.getTime()-first>=23*3600000)
      return{allowed:false,reason:'line_retry_window_expired_manual_verification'};
  }
  const attempts=Number(prior.attempt_count||0); if(attempts>=MAX_RETRY_ATTEMPTS) return{allowed:false,reason:'max_attempts'};
  const last=Date.parse(prior.last_attempt_at||''); if(!Number.isFinite(last)) return{allowed:true};
  const next=last+retryDelayMs(attempts); if(now.getTime()<next) return{allowed:false,reason:'backoff',next_retry_at:new Date(next).toISOString()};
  return{allowed:true};
}
async function deliveryRecord(env,postId,platform){return env.DB.prepare('SELECT * FROM social_publish_deliveries WHERE post_id=? AND platform=? LIMIT 1').bind(postId,platform).first();}
// Reserve before ANY outbound platform POST: a D1 unique (post_id,platform)
// claim prevents two workers / instant-publish requests sending concurrently.
// A worker crash leaves 'sending' for manual reconciliation, never blind retry.
async function reserveDelivery(env,postId,platform,prior,now){
  const at=now.toISOString();
  let result;
  if(!prior){
    result=await env.DB.prepare(
      "INSERT OR IGNORE INTO social_publish_deliveries(post_id,platform,status,attempt_count,last_attempt_at,published_at,remote_id,response_json,error_text,created_at,updated_at) VALUES(?,?,'sending',0,?,NULL,'','','',?,?)"
    ).bind(postId,platform,at,at,at).run();
  }else if(prior.status==='retry'){
    result=await env.DB.prepare(
      "UPDATE social_publish_deliveries SET status='sending',last_attempt_at=?,updated_at=? WHERE post_id=? AND platform=? AND status='retry' AND last_attempt_at IS ? AND attempt_count=?"
    ).bind(at,at,postId,platform,prior.last_attempt_at??null,Number(prior.attempt_count||0)).run();
  }else return false;
  if(result?.success!==true||!Number.isSafeInteger(result?.meta?.changes))
    throw Error('delivery_claim_unconfirmed');
  return result.meta.changes===1;
}
async function saveDelivery(env,postId,platform,result,now){
  const status=result.manual_required?'manual_required':result.ok?'published':result.retryable?'retry':'permanent_failed';
  const remoteId=clean(result.remote_id).slice(0,500),responseJson=JSON.stringify(result).slice(0,12000),errorText=result.ok?'':clean(result.error||'發布失敗').slice(0,2000);
  const saved=await env.DB.prepare(`INSERT INTO social_publish_deliveries(post_id,platform,status,attempt_count,last_attempt_at,published_at,remote_id,response_json,error_text,created_at,updated_at) VALUES(?,?,?,1,?,?,?,?,?,?,?) ON CONFLICT(post_id,platform) DO UPDATE SET status=excluded.status,attempt_count=CASE WHEN excluded.status='manual_required' THEN social_publish_deliveries.attempt_count ELSE social_publish_deliveries.attempt_count+1 END,last_attempt_at=excluded.last_attempt_at,published_at=CASE WHEN excluded.status='published' THEN excluded.published_at ELSE social_publish_deliveries.published_at END,remote_id=CASE WHEN excluded.status='published' THEN excluded.remote_id ELSE social_publish_deliveries.remote_id END,response_json=excluded.response_json,error_text=excluded.error_text,updated_at=excluded.updated_at`).bind(postId,platform,status,now,result.ok?now:null,remoteId,responseJson,errorText,now,now).run();
  if(saved?.success!==true||saved?.meta?.changes!==1)throw Error('delivery_receipt_not_persisted');
}
function scheduleLatenessMinutes(post,now){
  const scheduled=Date.parse(clean(post?.scheduled_at));
  if(!Number.isFinite(scheduled))return 0;
  return Math.max(0,(now.getTime()-scheduled)/60000);
}
async function expireLateScheduledPost(env,post,now){
  const selection=parsePlatformSelection(post.platforms_json);
  const platforms=selection.platforms;
  const rows=await env.DB.prepare('SELECT platform,status,remote_id,published_at FROM social_publish_deliveries WHERE post_id=?').bind(post.id).all();
  const byPlatform=new Map((rows.results||[]).map((row)=>[row.platform,row]));
  const publishedPlatforms=platforms.filter((platform)=>byPlatform.get(platform)?.status==='published'&&clean(byPlatform.get(platform)?.remote_id));
  const unresolvedPlatforms=platforms.filter((platform)=>!publishedPlatforms.includes(platform));
  const nowIso=now.toISOString();
  const lateness=Math.round(scheduleLatenessMinutes(post,now)*10)/10;
  // Unknown platform choices must never be silently dropped, especially
  // if an older attempt may have reached a real external platform.
  if(selection.invalid){
    const updated=await env.DB.prepare(
      "UPDATE social_posts SET status='manual_required',published_at=NULL,scheduled_at=NULL,updated_at=? WHERE id=? AND status='scheduled'"
    ).bind(nowIso,post.id).run();
    if(updated?.success!==true||updated?.meta?.changes!==1)
      return{id:post.id,ok:false,blocked:true,reason:'invalid_platform_selection',state_unconfirmed:true};
    return{id:post.id,ok:false,manual_required:true,expired:true,
      reason:'invalid_platform_selection',returned_to:'manual_required'};
  }
  // All requested platforms have official remote receipt IDs. If a Worker
  // crashed after persisting the per-platform receipts but before updating
  // social_posts, it is safe to finish the local state without another POST.
  if(platforms.length>0&&publishedPlatforms.length===platforms.length){
    const acceptedTimes=platforms.map(platform=>Date.parse(byPlatform.get(platform)?.published_at||''));
    const acceptedAt=acceptedTimes.every(Number.isFinite)
      ?new Date(Math.max(...acceptedTimes)).toISOString():nowIso;
    const updated=await env.DB.prepare(
      "UPDATE social_posts SET status='published',published_at=COALESCE(NULLIF(published_at,''),?),scheduled_at=NULL,updated_at=? WHERE id=? AND status='scheduled'"
    ).bind(acceptedAt,nowIso,post.id).run();
    if(updated?.success!==true||Number(updated?.meta?.changes)!==1)
      return{id:post.id,ok:false,state_unconfirmed:true,
        reason:'verified_delivery_recovery_write_unconfirmed',published_platforms:publishedPlatforms};
    return{id:post.id,ok:true,recovered:true,reason:'verified_delivery_recovery',
      published_platforms:publishedPlatforms,remote_receipts_verified:true,external_requests:0};
  }
  const reason=`已超過正式排程 ${MAX_SCHEDULE_LATENESS_MINUTES} 分鐘自動發布窗口（目前延遲約 ${lateness} 分鐘）；為避免非預期晚發，系統已停止自動補發。`;
  const uncertainPlatforms=unresolvedPlatforms.filter((platform)=>
    ['sending','retry','manual_required','published'].includes(byPlatform.get(platform)?.status));
  // One uncertain platform send is enough to require human verification,
  // even when there is no confirmed published platform yet.
  if(publishedPlatforms.length||uncertainPlatforms.length){
    for(const platform of unresolvedPlatforms){
      await env.DB.prepare(`INSERT INTO social_publish_deliveries(post_id,platform,status,attempt_count,last_attempt_at,published_at,remote_id,response_json,error_text,created_at,updated_at) VALUES(?,?,'manual_required',0,NULL,NULL,'','',?,?,?) ON CONFLICT(post_id,platform) DO UPDATE SET status='manual_required',response_json='',error_text=excluded.error_text,updated_at=excluded.updated_at`).bind(post.id,platform,reason,nowIso,nowIso).run();
    }
    await env.DB.prepare("UPDATE social_posts SET status='manual_required',published_at=NULL,scheduled_at=NULL,updated_at=? WHERE id=?").bind(nowIso,post.id).run();
    return{id:post.id,ok:false,manual_required:true,expired:true,reason:'schedule_late_cutoff',lateness_minutes:lateness,published_platforms:publishedPlatforms,uncertain_platforms:uncertainPlatforms,manual_required_platforms:unresolvedPlatforms};
  }
  await env.DB.prepare("UPDATE social_posts SET status='pending_review',scheduled_at=NULL,approved_by=NULL,approved_at=NULL,image_approved=0,updated_at=? WHERE id=?").bind(nowIso,post.id).run();
  try{await env.DB.prepare('DELETE FROM social_post_review_gates WHERE post_id=?').bind(post.id).run();}catch{}
  return{id:post.id,ok:false,expired:true,reason:'schedule_late_cutoff',lateness_minutes:lateness,returned_to:'pending_review',message:reason};
}
async function publishOne(env,post,now){
  if(post.media_set_json&&post.media_set_json!=='[]')return{id:post.id,ok:false,blocked:true,reason:'carousel_requires_verified_route',error:'完整輪播須走已驗證多圖發布管道，禁止單圖降級',results:[]};
  // Final server-side safety gate for both cron and immediate direct publishing.
  // Historical AI_APPROVED status alone must never dispatch a public post.
  let manualGate;
  try{
    const {scheduledPublicationGate}=await import('./publishing-review-gate-entry.js');
    manualGate=await scheduledPublicationGate(env,post,now.getTime());
  }catch(error){return{id:post.id,ok:false,blocked:true,reason:'human_gate_unavailable',error:String(error?.message||error),results:[]};}
  const delegated=manualGate?.ok===true&&manualGate.reviewer_type==='AI_DELEGATED'&&env?.XJW_AI_DELEGATED_PUBLICATION_ENABLED==='true';
  if(!manualGate?.ok||(!delegated&&(manualGate.reviewer_type!=='HUMAN'||manualGate.reviewed_by!==post.approved_by)))
    return{id:post.id,ok:false,blocked:true,reason:'human_approval_required',error:manualGate?.reason||'未取得與目前圖文版本一致的人工審核及核准',results:[]};
  const media=mediaUrl(post);
  if(!media)return{id:post.id,ok:false,blocked:true,reason:'missing_media',error:'缺少正式圖片或影片，依仙加味最新規則禁止發布。',results:[]};
  const selection=parsePlatformSelection(post.platforms_json);
  const platforms=selection.platforms;
  if(selection.invalid)return{id:post.id,ok:false,blocked:true,
    reason:'invalid_platform_selection',
    error:'包含不支援或無法辨識的發布平台，禁止忽略原設定而部分發布。請人工重新檢查完整平台清單。',results:[]};
  if(platforms.length===0)return{id:post.id,ok:false,blocked:true,reason:'no_valid_platforms',error:'未設定有效發布平台，禁止將貼文標記為已發布。',results:[]};
  if(delegated){
    // This path is native-only. Threads must first have a separately verified
    // external scheduler; do not partially publish a three-platform grant.
    const approved=manualGate.channels||[];
    if(media!==clean(post.image_url)||isVideoPost(post)||JSON.stringify(platforms.map(p=>p.toLowerCase()).sort())!==JSON.stringify([...approved].sort())||platforms.some(p=>!['Facebook','Instagram'].includes(p)))
      return{id:post.id,ok:false,blocked:true,reason:'delegated_native_route_not_verified',results:[]};
    const {probePublisherConnections}=await import('./platform-connection-probe.js');
    const probe=await probePublisherConnections(env);
    if(platforms.some(p=>probe.platforms?.[p]?.directConfigured!==true||probe.platforms?.[p]?.connected!==true||probe.platforms?.[p]?.verified!==true))
      return{id:post.id,ok:false,blocked:true,reason:'delegated_native_platform_not_verified',results:[]};
  }
  const results=[];
  for(const platform of platforms){
    const prior=await deliveryRecord(env,post.id,platform);
    const allowed=retryAllowed(prior,now,platform);
    if(!allowed.allowed){
      results.push({platform,skipped:true,reason:allowed.reason,status:prior?.status||'',
        ...(allowed.manual_required?{manual_required:true,delivery_outcome_unverified:true}:{})});
      continue;
    }
    let claimed=false;
    try{claimed=await reserveDelivery(env,post.id,platform,prior,now)}
    catch{results.push({platform,ok:false,skipped:true,reason:'delivery_claim_unavailable',retryable:false});continue}
    if(!claimed){results.push({platform,ok:false,skipped:true,reason:'delivery_claim_conflict',retryable:false});continue}
    // Delegation may use only the individually verified official native route.
    const result=delegated?(platform==='Facebook'?await dispatchFacebook(env,post):await dispatchInstagram(env,post)):await dispatchPlatform(env,post,platform);
    try{await saveDelivery(env,post.id,platform,result,now.toISOString());results.push(result)}
    catch{
      // The remote platform may have accepted this send; leave the durable
      // claim in an unverified state, never retry or mark published.
      results.push({platform,ok:false,manual_required:true,delivery_outcome_unverified:true,
        retryable:false,reason:'delivery_receipt_persist_failed',
        error:'對外發布結果未能存入 D1；停止重發，請人工核對平台回執'});
    }
  }
  const manual=results.filter((item)=>item.manual_required||item.reason==='manual_required');
  const automatic=results.filter((item)=>!item.manual_required&&item.reason!=='manual_required');
  const failed=automatic.filter((item)=>item.ok===false||Boolean(item.skipped&&item.reason!=='published'));
  const allAutomaticDone=failed.length===0;
  if(allAutomaticDone&&manual.length){
    await env.DB.prepare("UPDATE social_posts SET status='manual_required',published_at=NULL,scheduled_at=NULL,updated_at=? WHERE id=?").bind(now.toISOString(),post.id).run();
  }else if(allAutomaticDone){
    await env.DB.prepare("UPDATE social_posts SET status='published',published_at=COALESCE(NULLIF(published_at,''),?),scheduled_at=NULL,updated_at=? WHERE id=?").bind(now.toISOString(),now.toISOString(),post.id).run();
  }
  // A post awaiting even one human reconciliation is not 'ok' as a whole,
  // regardless of successful deliveries to other platforms.
  return{id:post.id,ok:allAutomaticDone&&manual.length===0,manual_required:manual.length>0,results};
}

export function publisherConfiguration(env){
  const platforms={};
  for(const [name,config] of Object.entries(PLATFORM_CONFIG)){
    if(config.manual){platforms[name]={mode:'manual',ready:false,manualRequired:true,reason:config.manualReason};continue;}
    const directConfigured=config.direct&&directReadiness(env,config.direct);
    const webhookConfigured=webhookReady(env,config);
    const ready=Boolean(directConfigured||webhookConfigured);
    const metricoolRoute=config.route==='metricool';
    platforms[name]={mode:metricoolRoute?(webhookConfigured?'metricool_webhook':'metricool_external'):directConfigured?'official_api':webhookConfigured?'webhook':'unconfigured',directConfigured:Boolean(directConfigured),webhookConfigured,tokenConfigured:ready,ready,manualRequired:!ready,externalScheduler:metricoolRoute?'Metricool':'',account:metricoolRoute?'xianjiawei.tw':'',reason:metricoolRoute?(webhookConfigured?'Threads 固定走 Metricool Webhook。':'Threads 固定走 Metricool xianjiawei.tw；伺服器端未設定Webhook時由外部正式排程處理，禁止改走Graph API。'):directConfigured?'官方 API 必要設定已存在。':webhookConfigured?'Webhook 備援設定已存在。':'尚未完成伺服器端設定；發布時會轉人工發布包，不阻擋其他平台。'};
  }
  return{cronEnabled:true,approvalGate:true,mediaRequired:true,onlyScheduledDuePosts:true,idempotencyProtection:true,preDispatchAtomicClaim:true,crashRecoveryManualOnly:true,perPlatformDeliveryTracking:true,retryBackoffEnabled:true,maximumRetryAttempts:MAX_RETRY_ATTEMPTS,maximumScheduleLatenessMinutes:MAX_SCHEDULE_LATENESS_MINUTES,lateScheduleGuardEnabled:true,requestTimeoutSeconds:REQUEST_TIMEOUT_MS/1000,officialApiPreferred:true,webhookFallbackEnabled:true,shortVideoReelsSupported:true,threadsSupported:true,threadsFormalRoute:'Metricool xianjiawei.tw',lineVoomManualOnly:true,partialDeliveryStatus:'manual_required',platforms,fullyConfigured:Object.entries(platforms).filter(([name])=>!['LINE VOOM','Threads'].includes(name)).every(([,item])=>item.ready)};
}
export async function publishPostById(env,postId,now=new Date()){
  try{const owned=await env.DB.prepare('SELECT post_id FROM social_metricool_sync WHERE post_id=?').bind(postId).first();if(owned)return{ok:false,id:postId,external_scheduler:'Metricool',error:'此貼文由Metricool唯一排程管理，禁止由第二路徑重複發布'};}catch(error){if(!/no such table/.test(String(error)))throw error}
  const post=await env.DB.prepare("SELECT * FROM social_posts WHERE id=? AND status IN ('approved','scheduled') LIMIT 1").bind(postId).first();
  if(!post) return{ok:false,error:'找不到已核准或已排程貼文',id:postId};
  return publishOne(env,post,now);
}
export async function publishDuePosts(env,now=new Date()){
  const rows=await env.DB.prepare("SELECT * FROM social_posts WHERE status='scheduled' AND scheduled_at IS NOT NULL AND datetime(scheduled_at)<=datetime(?) AND NOT EXISTS(SELECT 1 FROM social_metricool_sync WHERE post_id=social_posts.id) ORDER BY datetime(scheduled_at) ASC,id ASC LIMIT 20").bind(now.toISOString()).all();
  const results=[];
  for(const post of rows.results||[]){
    try{const owned=await env.DB.prepare('SELECT post_id FROM social_metricool_sync WHERE post_id=?').bind(post.id).first();if(owned){results.push({id:post.id,external_scheduler:'Metricool',skipped:true});continue;}}catch(error){if(!/no such table/.test(String(error)))throw error}
    if(scheduleLatenessMinutes(post,now)>MAX_SCHEDULE_LATENESS_MINUTES)results.push(await expireLateScheduledPost(env,post,now));
    else results.push(await publishOne(env,post,now));
  }
  return{checked_at:now.toISOString(),due_count:(rows.results||[]).length,maximum_schedule_lateness_minutes:MAX_SCHEDULE_LATENESS_MINUTES,results};
}
