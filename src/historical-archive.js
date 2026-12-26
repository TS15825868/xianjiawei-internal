// Independent private historical archive; never reads/writes operational ERP tables.
const API='/api/historical-archive';
const SCHEMA='xjw-private-sites-archive-v1';
const scopes=Object.freeze({
  risk_history:'historical_not_current',
  pending_review_history:'historical_not_current',
  operations_baseline:'source_seed_baseline_not_current_erp',
  content_hub_unverified_baseline:'browser_local_state_not_verified'
});
const MAX_BATCH=10, MAX_BODY_BYTES=100*1024, MAX_ITEM_BYTES=20*1024, WINDOW=20;
const fields=['scope','source_id','source_native_id','source_site_id','source_site_version','source_commit','source_snapshot_at','source_collection','source_refs','title','historical_status','historical','read_only','authority','asset_hashes','record','record_sha256'];
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','cross-origin-resource-policy':'same-origin','referrer-policy':'no-referrer'};
const respond=(body,status=200)=>Response.json(body,{status,headers});
const owns=(obj,key)=>Object.prototype.hasOwnProperty.call(obj,key);
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)&&Object.getPrototypeOf(value)===Object.prototype;
const bounded=(v,n)=>typeof v==='string'&&v.length>0&&v.length<=n;
const hex=(v,l)=>typeof v==='string'&&v.length===l&&/^[a-f0-9]+$/.test(v);
const encoder=new TextEncoder();
export function canonical(value,depth=0){
  if(depth>32)throw Error('invalid_depth');
  if(value===null||typeof value==='string'||typeof value==='boolean')return JSON.stringify(value);
  if(typeof value==='number'&&Number.isFinite(value))return JSON.stringify(value);
  if(Array.isArray(value))return '['+value.map(v=>canonical(v,depth+1)).join(',')+']';
  if(plain(value))return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k],depth+1)).join(',')+'}';
  throw Error('invalid_value');
}
export async function sha256(text){
  const buf=await crypto.subtle.digest('SHA-256',encoder.encode(text));
  return [...new Uint8Array(buf)].map(v=>v.toString(16).padStart(2,'0')).join('');
}
function isScope(v){return typeof v==='string'&&owns(scopes,v)}
function normalizeTimestamp(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:\d\d)$/.test(value))throw Error('invalid_date');
  try{dateBoundary(value.slice(0,10))}catch{throw Error('invalid_date')}
  const date=new Date(value);if(!Number.isFinite(date.getTime()))throw Error('invalid_date');
  return date.toISOString();
}
function validId(scope,id){return typeof id==='string'&&id.startsWith(scope+':')&&hex(id.slice(scope.length+1),40)}
function sameOrigin(request,write){
  const origin=request.headers.get('origin'),site=request.headers.get('sec-fetch-site');
  if(origin!==null&&origin!==new URL(request.url).origin)return false;
  if(site!==null&&site!=='same-origin')return false;
  if(write)return origin===new URL(request.url).origin&&request.headers.get('x-xjw-archive-import')==='confirm-v1';
  return request.headers.get('x-xjw-archive-read')==='1';
}
async function readBoundedJson(request){
  const contentType=(request.headers.get('content-type')||'').toLowerCase().split(';')[0].trim();
  if(contentType!=='application/json')throw Error('unsupported_media');
  const length=request.headers.get('content-length');
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_BODY_BYTES))throw Error('body_too_large');
  const reader=request.body?.getReader();
  if(!reader)throw Error('invalid_body');
  let n=0,chunks=[];
  try{
    while(true){
      const {value,done}=await reader.read();
      if(done)break;
      n+=value.byteLength;
      if(n>MAX_BODY_BYTES){await reader.cancel();throw Error('body_too_large')}
      chunks.push(value);
    }
  }finally{reader.releaseLock()}
  const buf=new Uint8Array(n);let i=0;for(const chunk of chunks){buf.set(chunk,i);i+=chunk.byteLength}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf))}catch{throw Error('invalid_body')}
}
export async function validateArchiveItem(item){
  if(!plain(item)||Object.keys(item).length!==fields.length||!fields.every(key=>owns(item,key))||
     !isScope(item.scope)||item.historical!==true||item.read_only!==true||item.authority!==scopes[item.scope]||
     !bounded(item.source_native_id,300)||!bounded(item.source_site_id,128)||!/^appgprj_[A-Za-z0-9_-]+$/.test(item.source_site_id)||
     !Number.isSafeInteger(item.source_site_version)||item.source_site_version<1||!hex(item.source_commit,40)||
     !bounded(item.source_collection,128)||!bounded(item.title,400)||!bounded(item.historical_status,160)||
     !Array.isArray(item.source_refs)||item.source_refs.length<1||item.source_refs.length>16||!item.source_refs.every(plain)||
     !Array.isArray(item.asset_hashes)||item.asset_hashes.length>32||!item.asset_hashes.every(plain)||
     !plain(item.record)||!hex(item.record_sha256,64)||!validId(item.scope,item.source_id))throw Error('invalid_item');
  const snapshot_at=normalizeTimestamp(item.source_snapshot_at);
  const envelope_json=canonical(item);
  if(encoder.encode(envelope_json).byteLength>MAX_ITEM_BYTES)throw Error('item_too_large');
  const idDigest=await sha256(canonical([item.source_site_id,item.source_collection,item.source_native_id]));
  if(item.source_id!==item.scope+':'+idDigest.slice(0,40))throw Error('source_id_mismatch');
  if(await sha256(canonical(item.record))!==item.record_sha256)throw Error('record_hash_mismatch');
  const envelope_sha256=await sha256(envelope_json);
  return {item,snapshot_at,envelope_json,envelope_sha256};
}
async function importBatch(request,env){
  let body;
  try{body=await readBoundedJson(request)}catch(error){
    const e=error.message;
    return respond({code:e==='body_too_large'?'body_too_large':e==='unsupported_media'?'unsupported_media':'invalid_body',archive_only:true},e==='body_too_large'?413:e==='unsupported_media'?415:400);
  }
  if(!plain(body)||body.schema!==SCHEMA||body.archive_only!==true||body.no_operational_overwrite!==true||body.no_publish!==true||
     !Array.isArray(body.records)||!body.records.length||body.records.length>MAX_BATCH)
    return respond({code:'invalid_batch',max_batch:MAX_BATCH,archive_only:true},400);
  const seen=new Set(),validated=[];
  for(let i=0;i<body.records.length;i++){
    let value;
    try{value=await validateArchiveItem(body.records[i])}catch(error){
      const code=['invalid_item','invalid_date','item_too_large','source_id_mismatch','record_hash_mismatch','invalid_depth'].includes(error.message)?error.message:'invalid_item';
      return respond({code,item_index:i,archive_only:true},code==='item_too_large'?413:400);
    }
    const {item}=value;
    if(seen.has(item.source_id))return respond({code:'duplicate_in_batch',item_index:i,archive_only:true},400);
    seen.add(item.source_id);validated.push(value);
  }
  const imported_at=new Date().toISOString();
  // D1 batch is atomic. Identical existing content selects no row (zero writes).
  // Same identifier with any differing envelope tries INSERT into the primary key,
  // fails and rolls back the entire batch. Never UPDATE/REPLACE/DELETE or ignore a changed item.
  const sql=`INSERT INTO xjw_historical_archive
    (scope,source_id,source_native_id,title,historical_status,snapshot_at,record_sha256,envelope_sha256,envelope_json,imported_at)
    SELECT ?,?,?,?,?,?,?,?,?,?
    WHERE NOT EXISTS (
      SELECT 1 FROM xjw_historical_archive
      WHERE scope=? AND source_id=? AND envelope_sha256=? AND envelope_json=?
    )`;
  const stmts=validated.map(({item,snapshot_at,envelope_json,envelope_sha256})=>
    env.DB.prepare(sql).bind(item.scope,item.source_id,item.source_native_id,item.title,item.historical_status,snapshot_at,item.record_sha256,envelope_sha256,envelope_json,imported_at,item.scope,item.source_id,envelope_sha256,envelope_json));
  try{
    const result=await env.DB.batch(stmts);
    if(!Array.isArray(result)||result.length!==stmts.length||result.some(r=>!r.success||!Number.isInteger(r.meta?.changes)||r.meta.changes<0||r.meta.changes>1))throw Error('unverified_result');
    const inserted=result.reduce((n,r)=>n+r.meta.changes,0);
    return respond({archive_only:true,inserted,already_identical:validated.length-inserted,examined:validated.length,source_ids:validated.map(v=>v.item.source_id)});
  }catch(error){return databaseFailure(error)}
}
function databaseFailure(error){
  const text=String(error?.message||'');
  if(/no such table/i.test(text))return respond({code:'archive_schema_not_ready',archive_only:true},503);
  if(/(?:unique|primary key|constraint)/i.test(text))return respond({code:'archive_conflict_batch_rolled_back',archive_only:true},409);
  return respond({code:'archive_database_unavailable',archive_only:true},503);
}
function dateBoundary(text,next=false){
  if(!/^\d{4}-\d\d-\d\d$/.test(text))throw Error('invalid_filter');
  const date=new Date(text+'T00:00:00.000Z');
  if(!Number.isFinite(date.getTime())||date.toISOString().slice(0,10)!==text)throw Error('invalid_filter');
  if(next)date.setUTCDate(date.getUTCDate()+1);
  return date.toISOString();
}
async function readArchive(request,env){
  const url=new URL(request.url), params=url.searchParams;
  for(const key of ['scope','source_id','status','q','from','to','cursor_at','cursor_id'])
    if(params.getAll(key).length>1)return respond({code:'invalid_filter',archive_only:true},400);
  const scope=params.get('scope');
  if(!isScope(scope))return respond({code:'invalid_scope',archive_only:true},400);
  if(params.has('source_id')){
    const id=params.get('source_id');
    if(!validId(scope,id))return respond({code:'invalid_id',archive_only:true},400);
    try{
      const found=await env.DB.prepare('SELECT envelope_json,envelope_sha256,imported_at FROM xjw_historical_archive WHERE scope=? AND source_id=?').bind(scope,id).first();
      if(!found)return respond({code:'not_found',archive_only:true},404);
      return respond({archive_only:true,record:JSON.parse(found.envelope_json),envelope_sha256:found.envelope_sha256,imported_at:found.imported_at});
    }catch(error){return databaseFailure(error)}
  }
  const q=params.get('q')||'',status=params.get('status')||'',from=params.get('from')||'',to=params.get('to')||'';
  if(q.length>100||status.length>160)return respond({code:'invalid_filter',archive_only:true},400);
  const parts=['scope=?'],args=[scope];
  try{
    if(from&&to&&from>to)throw Error('invalid_filter');
    if(from){parts.push('snapshot_at>=?');args.push(dateBoundary(from))}
    if(to){parts.push('snapshot_at<?');args.push(dateBoundary(to,true))}
    const cursor_at=params.get('cursor_at'),cursor_id=params.get('cursor_id');
    if(Boolean(cursor_at)!==Boolean(cursor_id))throw Error('invalid_cursor');
    if(cursor_at){
      if(normalizeTimestamp(cursor_at)!==cursor_at||!validId(scope,cursor_id))throw Error('invalid_cursor');
      parts.push('(snapshot_at,source_id)<(?,?)');args.push(cursor_at,cursor_id);
    }
  }catch{return respond({code:'invalid_filter',archive_only:true},400)}
  try{
    // At most 21 candidates via scope/date/keyset index. Filters on this window
    // deliberately avoid unbounded LIKE/COUNT scans. An empty match can have a next page.
    const s=await env.DB.prepare(`SELECT scope,source_id,source_native_id,title,historical_status,snapshot_at,record_sha256,envelope_sha256,imported_at
      FROM xjw_historical_archive INDEXED BY xjw_historical_archive_window WHERE ${parts.join(' AND ')}
      ORDER BY snapshot_at DESC,source_id DESC LIMIT ?`).bind(...args,WINDOW+1).all();
    if(!s.success||!Array.isArray(s.results))throw Error('unverified_result');
    const window=s.results.slice(0,WINDOW), last=window[window.length-1], needle=q.trim().toLowerCase();
    const records=window.filter(x=>(!status||x.historical_status===status)&&(!needle||(x.title+' '+x.source_native_id).toLowerCase().includes(needle)));
    const next=s.results.length>WINDOW&&last?{at:last.snapshot_at,id:last.source_id}:null;
    return respond({archive_only:true,records,scanned_window:window.length,max_window:WINDOW,next_cursor:next,filter_applies_to_current_bounded_window:true});
  }catch(error){return databaseFailure(error)}
}
export async function historicalArchive(request,env,{authenticate}={}){
  const method=request.method;
  if(new URL(request.url).pathname!==API)return respond({code:'not_found'},404);
  if(method!=='GET'&&method!=='POST')return respond({code:'method_not_allowed',archive_only:true},405);
  if(!sameOrigin(request,method==='POST'))return respond({code:'same_origin_required',archive_only:true},403);
  let profile;
  try{profile=await authenticate(request,env)}catch{return respond({code:'access_required',archive_only:true},401)}
  if(profile?.role!=='owner'||Number(profile?.active)!==1)return respond({code:'owner_only',archive_only:true},403);
  if(!env?.DB?.prepare||!env?.DB?.batch)return respond({code:'archive_database_unavailable',archive_only:true},503);
  return method==='POST'?importBatch(request,env):readArchive(request,env);
}
export { API,SCHEMA,MAX_BATCH,MAX_BODY_BYTES,MAX_ITEM_BYTES,WINDOW };
