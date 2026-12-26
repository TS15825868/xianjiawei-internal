// Owner-only planning notebook. A data record never becomes an operational social post.
// No runtime DDL, no automatic scans, no new binding, no binary/video data.
export const foodPlannerPath='/food-planner.html';
export const foodPlannerApiPath='/api/food-planner';
export const plannerFields=Object.freeze(['title','kind','ingredients','visual','assetLink','season','flavor','temperature','method','culture','pairing','copy','script','ai','platforms','date','schedule','review','priority','notes']);
const choices=Object.freeze({
 kind:['食材圖鑑','料理搭配','短影音','節氣','節慶','品牌故事'],
 schedule:['企劃建議','素材待補','既有正式排程（待回執）','已發布（已核實）','暫緩／封存'],
 review:['待審閱','審閱中','證據待補','已審閱（僅企劃）','既有審核完成'],
 priority:['高','中','低']
});
const allowed=new Set(['id','revision','updated_at','uploadedImage',...plannerFields]);
const ID=/^[-a-zA-Z0-9_]{1,80}$/;
const limitBytes=262144;
const maxRevision=2147483646;
const maxImport=50;
const pageSize=25;
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','cross-origin-resource-policy':'same-origin','referrer-policy':'no-referrer'};
const out=(code,status,extra={})=>Response.json({code,reviewOnly:true,socialPublishing:false,...extra},{status,headers});
export function normalizePlannerTitle(title){return title.normalize('NFKC').replace(/[\s\p{P}]+/gu,'').toLocaleLowerCase('zh-Hant');}
function bad(code){throw Object.assign(new Error(code),{code});}
function isPlainObject(value){return value!==null&&typeof value==='object'&&!Array.isArray(value);}
function validDate(value){
 if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return false;
 const t=Date.parse(value+'T00:00:00Z');return Number.isFinite(t)&&new Date(t).toISOString().slice(0,10)===value;
}
function validTimestamp(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value))return false;
 const t=Date.parse(value);return Number.isFinite(t)&&new Date(t).toISOString()===value;
}
function validHttps(value){
 try{const u=new URL(value);return u.protocol==='https:'&&!!u.hostname&&!u.username&&!u.password&&!/[\x00-\x20\x7f]/.test(value)}catch{return false;}
}
// Validation does not normalize or truncate persisted strings. Exact source data
// survives migration, including optional fields that were absent on original seed.
export function validatePlannerEntry(x){
 if(!isPlainObject(x)||Object.keys(x).some(k=>!allowed.has(k)))bad('invalid_entry');
 if(typeof x.id!=='string'||!ID.test(x.id)||!Number.isInteger(x.revision)||x.revision<0||x.revision>maxRevision)bad('invalid_identity');
 for(const key of plannerFields){
  if(typeof x[key]!=='string'||x[key].length>(['title'].includes(key)?180:8000))bad('invalid_field');
 }
 if(!x.title.trim()||!normalizePlannerTitle(x.title)||normalizePlannerTitle(x.title).length>500)bad('invalid_title');
 for(const [key,options] of Object.entries(choices))if(!options.includes(x[key]))bad('invalid_choice');
 if(x.date&&!validDate(x.date))bad('invalid_date');
 if(x.visual&&!ID.test(x.visual))bad('invalid_visual_reference');
 if(x.assetLink&&(x.assetLink.length>2048||!validHttps(x.assetLink)))bad('invalid_asset_reference');
 // Uploads remain independent private backup artifacts, never in the ERP table.
 if(Object.hasOwn(x,'uploadedImage')&&x.uploadedImage!=='')bad('binary_not_allowed');
 if(Object.hasOwn(x,'updated_at')&&!validTimestamp(x.updated_at))bad('invalid_updated_at');
 if(new TextEncoder().encode(JSON.stringify(x)).length>32768)bad('entry_too_large');
 return {...x};
}
export function validatePlannerImport(entries){
 if(!Array.isArray(entries)||entries.length<1||entries.length>maxImport)bad('invalid_import_size');
 const ids=new Set(),titles=new Set();
 return entries.map(row=>{
  const e=validatePlannerEntry(row);const key=normalizePlannerTitle(e.title);
  if(ids.has(e.id)||titles.has(key))bad('duplicate_in_import');
  ids.add(e.id);titles.add(key);return e;
 });
}
export async function checkFoodPlannerOwner(request,env,authenticate){
 if(String(env?.TEMP_DISABLE_ACCESS||'').toLowerCase()==='true')return out('maintenance_locked',423);
 if(typeof authenticate!=='function')return out('access_unavailable',503);
 let actor;try{actor=await authenticate(request,env);}catch{return out('access_required',401);}
 if(actor?.role!=='owner'||Number(actor?.active)!==1)return out('owner_required',403);
 return null;
}
async function boundedJson(request){
 const declared=request.headers.get('content-length');
 if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limitBytes))bad('body_too_large');
 if(!request.body)bad('invalid_body');
 const reader=request.body.getReader();let offset=0;const chunks=[];
 try{for(;;){const {done,value}=await reader.read();if(done)break;offset+=value.length;if(offset>limitBytes){await reader.cancel();bad('body_too_large');}chunks.push(value);}}
 finally{reader.releaseLock();}
 const bytes=new Uint8Array(offset);let n=0;for(const chunk of chunks){bytes.set(chunk,n);n+=chunk.length;}
 try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{bad('invalid_body');}
}
function dbFailure(error){
 if(/UNIQUE constraint failed/i.test(String(error?.message||error)))return out('conflict_no_changes',409);
 return out('storage_unavailable',503);
}
function validateMediaReference(x){
 if(!isPlainObject(x)||Object.keys(x).length!==3||typeof x.path!=='string'||!/^\/media\/IMG-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x.path)||typeof x.sha256!=='string'||!/^[0-9a-f]{64}$/.test(x.sha256)||!Number.isSafeInteger(x.bytes)||x.bytes<1||x.bytes>8388608)bad('invalid_media_reference');
 return {path:x.path,sha256:x.sha256,bytes:x.bytes};
}
function validateMediaReferences(x,entries){
 if(x===undefined)return new Map();
 if(!isPlainObject(x)||Object.keys(x).length>entries.length)bad('invalid_media_reference');
 const ids=new Set(entries.map(e=>e.id)),map=new Map();
 for(const [id,value] of Object.entries(x)){
  if(!ids.has(id))bad('invalid_media_reference');
  map.set(id,validateMediaReference(value));
 }
 return map;
}
function insert(db,entry,reference=null){
 return db.prepare('INSERT INTO xjw_food_planner_entries(id,title_key,revision,data,media_reference) VALUES(?,?,?,?,?)')
 .bind(entry.id,normalizePlannerTitle(entry.title),entry.revision,JSON.stringify(entry),reference?JSON.stringify(reference):null);
}
function decodeRow(row){
 const x=validatePlannerEntry(JSON.parse(row.data));
 if(x.id!==row.id||x.revision!==row.revision)bad('stored_record_mismatch');
 return x;
}
export async function foodPlannerApi(request,env,{authenticate}={}){
 const url=new URL(request.url);
 if(url.pathname!==foodPlannerApiPath)return out('not_found',404);
 if(!['GET','POST'].includes(request.method))return out('method_not_allowed',405);
 const denied=await checkFoodPlannerOwner(request,env,authenticate);if(denied)return denied;
 const db=env?.DB;if(!db?.prepare)return out('storage_unavailable',503);
 if(request.method==='GET'){
  if([...url.searchParams.keys()].some(k=>!['cursor','limit'].includes(k))||url.searchParams.getAll('cursor').length>1||url.searchParams.getAll('limit').length>1)return out('invalid_pagination',400);
  const cursor=url.searchParams.get('cursor')||'';
  const size=url.searchParams.get('limit')||String(pageSize);
  if((cursor&&!ID.test(cursor))||!/^\d+$/.test(size)||Number(size)<1||Number(size)>pageSize)return out('invalid_pagination',400);
  const n=Number(size);
  try{
   const {results}=await db.prepare('SELECT id,revision,data,media_reference FROM xjw_food_planner_entries WHERE id>? ORDER BY id LIMIT ?').bind(cursor,n+1).all();
   const page=(results||[]).slice(0,n);const entries=page.map(decodeRow);
   const mediaReferences=Object.fromEntries(page.filter(r=>r.media_reference!==null).map(r=>[r.id,validateMediaReference(JSON.parse(r.media_reference))]));
   return out('ok',200,{entries,mediaReferences,nextCursor:results.length>n?entries.at(-1).id:null});
  }catch(error){return dbFailure(error);}
 }
 if(url.search||request.headers.get('origin')!==url.origin)return out('same_origin_required',403);
 if(request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()!=='application/json')return out('invalid_content_type',415);
 let body;
 try{body=await boundedJson(request);}catch(error){return out(error?.code||'invalid_body',error?.code==='body_too_large'?413:400);}
 if(!isPlainObject(body)||!['create','edit','import'].includes(body.action)||request.headers.get('x-xjw-food-planner-action')!==body.action)return out('explicit_action_required',400);
 // Do not silently accept extra request properties (e.g. publish, schedule operations).
 try{
  if(body.action==='import'){
   if(Object.keys(body).some(k=>!['action','confirm','version','entries','mediaReferences'].includes(k))||body.confirm!=='preserve-exact-review-only'||body.version!==1)return out('explicit_import_confirmation_required',403);
   const entries=validatePlannerImport(body.entries);
   const mediaReferences=validateMediaReferences(body.mediaReferences,entries);
   if(typeof db.batch!=='function')return out('transaction_unavailable',503);
   // D1 batch commits all inserts as a transaction, or rolls all of them back.
   // No upsert/ignore/replace: concurrent ID or normalized-title conflict aborts all.
   try{
    const results=await db.batch(entries.map(e=>insert(db,e,mediaReferences.get(e.id))));
    if(!Array.isArray(results)||results.length!==entries.length||results.some(r=>Number(r?.meta?.changes)!==1))return out('import_readback_required',503);
    return out('imported',201,{imported:entries.length});
   }catch(error){return dbFailure(error);}
  }
  if(Object.keys(body).some(k=>!['action','entry'].includes(k)))return out('invalid_action_fields',400);
  const e=validatePlannerEntry(body.entry);
  if(body.action==='create'){
   if(e.revision!==0||e.schedule!=='企劃建議'||e.review!=='待審閱')return out('new_entry_requires_draft',400);
   if(e.updated_at!==undefined)return out('new_entry_has_timestamp',400);
   const next={...e,updated_at:new Date().toISOString()};
   try{
    const r=await insert(db,next).run();
    if(Number(r?.meta?.changes)!==1)return out('storage_readback_required',503);
    return out('created',201,{entry:next});
   }catch(error){return dbFailure(error);}
  }
  if(e.revision>=maxRevision)return out('revision_limit',409);
  const next={...e,revision:e.revision+1,updated_at:new Date().toISOString()};
  try{
   // A sidecar certifies only the original visual/source association. CAS and
   // the association comparison execute in the same statement; a stale edit
   // cannot detach a newer record or retain an unrelated original.
   const r=await db.prepare("UPDATE xjw_food_planner_entries SET media_reference=CASE WHEN json_extract(data,'$.visual')=? AND json_extract(data,'$.assetLink')=? THEN media_reference ELSE NULL END,title_key=?,revision=?,data=? WHERE id=? AND revision=?")
    .bind(next.visual,next.assetLink,normalizePlannerTitle(next.title),next.revision,JSON.stringify(next),e.id,e.revision).run();
   if(Number(r?.meta?.changes)!==1)return out('revision_conflict_no_changes',409);
   return out('updated',200,{entry:next});
  }catch(error){return dbFailure(error);}
 }catch(error){return out(error?.code||'invalid_entry',400);}
}
