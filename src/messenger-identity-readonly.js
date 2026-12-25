// Owner-only identity reconciliation before any Messenger permission probe.
// The two published provider records disagree. Neither numeric ID is an
// authorization by itself. No Messenger Profile/inbox/send calls are made.
const EXPECTED_VANITY='xjw00702569';
// Metricool brand 6889683 settings facebookData, checked 2026-12-25.
const METRICOOL_PAGE_ID='411869648852531';
// Metricool published post 472848301 Facebook provider permalink path prefix,
// checked 2026-12-25. This is receipt evidence, NOT a validated Page mapping.
const RECEIPT_PAGE_PREFIX='1475619177921633';
const CACHE_MS=10*60*1000, TIMEOUT_MS=8000;
const records=new WeakMap();
const numeric=x=>typeof x==='string'&&/^[1-9][0-9]{4,24}$/.test(x);
function canonicalLinkMatches(value){
  if(typeof value!=='string'||value.length>200)return false;
  try{
    const u=new URL(value);
    return u.protocol==='https:'&&['www.facebook.com','facebook.com'].includes(u.hostname)
      &&!u.username&&!u.password&&!u.port&&!u.search&&!u.hash
      &&[('/'+EXPECTED_VANITY),('/'+EXPECTED_VANITY+'/')].includes(u.pathname.toLowerCase());
  }catch{return false;}
}
function result(status,extra={}){
  return {ok:true,readOnly:true,customerDataRead:false,customerSend:false,writes:0,modelCalls:0,
    messengerPermissionVerified:false,profileProbePerformed:false,liveWebhookVerified:false,autoReplyEnabled:false,
    externalEvidenceConflict:METRICOOL_PAGE_ID!==RECEIPT_PAGE_PREFIX,
    checkedAt:new Date().toISOString(),status,...extra};
}
function safeHttp(value){return Number.isInteger(value)&&value>=100&&value<=599?value:0;}
async function runIdentity(env,fetcher){
  const token=typeof env?.META_PAGE_ACCESS_TOKEN==='string'?env.META_PAGE_ACCESS_TOKEN.trim():'';
  if(!token)return result('token_missing');
  const version=env?.META_GRAPH_VERSION===undefined?'v25.0':env.META_GRAPH_VERSION;
  if(typeof version!=='string'||!/^v[0-9]{1,3}\.[0-9]{1,3}$/.test(version))return result('invalid_graph_version');
  const url=new URL('https://graph.facebook.com/'+version+'/me');
  url.searchParams.set('fields','id,username,link');
  const controller=new AbortController();
  let timer;
  try{
    const timeout=new Promise(resolve=>{timer=setTimeout(()=>{controller.abort();resolve(result('identity_timeout_or_network_error'))},TIMEOUT_MS)});
    const request=(async()=>{
      try{
        // Production compatibility date 2026-07-24 predates fetch_redirect_error.
        // Legacy Workers reject redirect:error before sending. Manual mode is
        // compatible and never follows redirects; deny every non-2xx response.
        const response=await fetcher(url.href,{method:'GET',headers:{Authorization:'Bearer '+token,Accept:'application/json'},redirect:'manual',signal:controller.signal});
        const httpStatus=safeHttp(response.status);
        if(response.ok!==true||httpStatus<200||httpStatus>=300)return result('identity_request_denied',{httpStatus});
        let data;try{data=await response.json()}catch{return result('identity_response_invalid',{httpStatus})}
        if(!data||typeof data!=='object'||Array.isArray(data)||data.error||!numeric(data.id))
          return result('identity_response_invalid',{httpStatus});
        const usernameMatches=typeof data.username==='string'&&data.username.toLowerCase()===EXPECTED_VANITY;
        const canonicalMatches=canonicalLinkMatches(data.link);
        const metricoolIdMatches=data.id===METRICOOL_PAGE_ID;
        const receiptPrefixMatches=data.id===RECEIPT_PAGE_PREFIX;
        const configuredIdMatches=typeof env?.META_PAGE_ID==='string'&&env.META_PAGE_ID.length
          ? numeric(env.META_PAGE_ID)&&env.META_PAGE_ID===data.id:null;
        const status=!(usernameMatches&&canonicalMatches)?'official_vanity_not_verified'
          :configuredIdMatches===false?'configured_identity_mismatch'
          :!(metricoolIdMatches||receiptPrefixMatches)?'page_id_not_supported_by_evidence'
          :'external_page_identity_conflict';
        return result(status,{httpStatus,usernameMatches,canonicalMatches,metricoolIdMatches,receiptPrefixMatches,configuredIdMatches});
      }catch{return result('identity_timeout_or_network_error')}
    })();
    return await Promise.race([timeout,request]);
  }finally{clearTimeout(timer);}
}
// Only sanitized booleans/status are cached. The owner explicitly requests
// this from the internal UI; no cron, automatic probes, provider writes or D1.
export async function probeMessengerIdentity(env,{fetcher=fetch}={}){
  if(!env||typeof env!=='object')return result('token_missing');
  let state=records.get(env);
  if(state?.active)return {...await state.active,cached:true};
  if(state?.report&&Date.now()-state.at<CACHE_MS)return {...state.report,cached:true};
  state={active:runIdentity(env,fetcher),report:null,at:0};records.set(env,state);
  const report=await state.active;
  state.active=null;state.report=report;state.at=Date.now();
  return {...report,cached:false};
}
