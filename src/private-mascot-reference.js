// Private reference, never a public /media/ asset or a publishable candidate.
import authority from '../config/mascot-authority-current.json' with {type:'json'};
export const mascotReferencePath='/api/private-mascot-reference';
const reference=authority.reference;
const headers={'cache-control':'private, no-store','x-content-type-options':'nosniff','cross-origin-resource-policy':'same-origin'};
const out=(code,status,extra={})=>Response.json({code,public:false,publishable:false,...extra},{status,headers});
async function hash(bytes){
 return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),b=>b.toString(16).padStart(2,'0')).join('');
}
function encode(bytes){let s='';for(let i=0;i<bytes.length;i+=32768)s+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(s);}
function decode(value){return Uint8Array.from(atob(value),x=>x.charCodeAt(0));}
async function valid(bytes){return bytes.length===reference.bytes&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255&&await hash(bytes)===reference.sha256;}
async function boundedBody(request){
 if(!request.body)return null;
 const reader=request.body.getReader(), bytes=new Uint8Array(reference.bytes);let offset=0;
 try{for(;;){const {done,value}=await reader.read();if(done)break;if(offset+value.length>bytes.length){await reader.cancel();return null;}bytes.set(value,offset);offset+=value.length;}return offset===bytes.length?bytes:null;}
 finally{reader.releaseLock();}
}
export async function privateMascotReference(request,env,{authenticate}={}){
 const url=new URL(request.url);
 if(url.pathname!==mascotReferencePath||url.search)return out('not_found',404);
 if(!['GET','POST'].includes(request.method))return out('method_not_allowed',405);
 if(typeof authenticate!=='function')return out('access_unavailable',503);
 let actor;try{actor=await authenticate(request,env);}catch{return out('access_required',401);}
 // Keep the private reference owner-only, including reads.
 if(actor?.role!=='owner'||Number(actor.active)!==1)return out('owner_required',403);
 if(!env?.DB?.prepare)return out('storage_unavailable',503);
 const select=()=>env.DB.prepare('SELECT data_base64 FROM xjw_private_mascot_reference WHERE sha256=? LIMIT 1').bind(reference.sha256).first();
 if(request.method==='POST'){
  if(request.headers.get('origin')!==url.origin||request.headers.get('x-xjw-confirm-private-reference')!==reference.sha256)return out('explicit_same_origin_confirmation_required',403);
  if(request.headers.get('content-type')!==reference.mime)return out('invalid_mime',415);
  const declared=request.headers.get('content-length');
  if(declared!==null&&Number(declared)!==reference.bytes)return out('invalid_size',413);
  let bytes;try{bytes=await boundedBody(request);if(!bytes||!await valid(bytes))return out('reference_mismatch',422);}catch{return out('invalid_body',400);}
  // Only an explicitly authenticated import creates the table; never on GET or cron.
  // Single content-addressed record, no general upload or public media table.
  try{
   await env.DB.exec('CREATE TABLE IF NOT EXISTS xjw_private_mascot_reference (sha256 TEXT PRIMARY KEY, data_base64 TEXT NOT NULL, imported_at TEXT NOT NULL)');
   const existing=await select();
   if(existing){if(!await valid(decode(existing.data_base64)))return out('stored_reference_integrity_failure',409);return out('already_imported',200,{sha256:reference.sha256,bytes:reference.bytes});}
   const result=await env.DB.prepare('INSERT OR IGNORE INTO xjw_private_mascot_reference(sha256,data_base64,imported_at) VALUES(?,?,?)').bind(reference.sha256,encode(bytes),new Date().toISOString()).run();
   const saved=await select();
   if(!saved||!await valid(decode(saved.data_base64)))return out('storage_integrity_failure',503);
   return out(result?.meta?.changes===1?'imported':'already_imported',result?.meta?.changes===1?201:200,{sha256:reference.sha256,bytes:reference.bytes});
  }catch{return out('storage_unavailable',503);}
 }
 try{
  const row=await select();
  if(!row)return out('reference_not_imported',404);
  const bytes=decode(row.data_base64);
  if(!await valid(bytes))return out('stored_reference_integrity_failure',409);
  return new Response(bytes,{headers:{...headers,'content-type':reference.mime,'content-length':String(reference.bytes),'content-disposition':'attachment; filename="xjw-private-mascot-reference.jpg"'}});
 }catch(error){return out(/no such table/i.test(String(error?.message||error))?'reference_not_imported':'storage_unavailable',/no such table/i.test(String(error?.message||error))?404:503);}
}
